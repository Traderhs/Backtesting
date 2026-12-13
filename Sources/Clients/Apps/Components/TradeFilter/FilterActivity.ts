import {useMemo} from "react";
import {useTradeFilter} from "./UseTradeFilter";
import {TradeFilter, TradeItem} from "./TradeFilterContext";
import {numericFilters} from "./NumericFilters";

/**
 * 필터가 실제로 거래를 거르고 있는지 (화면 표시용 · 필터 동작에는 관여하지 않음)
 * - 목록: 하나라도 빠졌으면
 * - 시각 범위: 데이터 처음 · 끝보다 안쪽이면 (바깥으로 넓힌 것은 거르는 게 없음)
 * - 고급 시각: 데이터에 있는 연도 · 가능한 월 · 일 · 요일 · 시 · 분 · 초 중 하나라도 빠졌으면
 * - 수치 · 보유 시간: 최소 · 최대 중 하나라도 입력됐으면
 */

export type TimeSide = 'entry' | 'exit';

export const DIRECTIONS = ["매수", "매도"];

const ADV_KEYS = ['Years', 'Months', 'Days', 'DayOfWeeks', 'Hours', 'Minutes', 'Seconds'] as const;
export const ADV_LABELS = ['연도', '월', '일', '요일', '시간', '분', '초'];
const range = (n: number, from = 0) => Array.from({length: n}, (_, i) => i + from);
const FULL: Record<string, number[]> = {
    Months: range(12, 1),
    Days: range(31, 1),
    DayOfWeeks: range(7),
    Hours: range(24),
    Minutes: range(60),
    Seconds: range(60),
};

const toMs = (s: string) => Date.parse(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);

interface TimeRange {
    min: number;
    max: number;
    years: number[];
}

function timeRange(trades: TradeItem[], key: string): TimeRange | null {
    let min = Infinity, max = -Infinity;
    for (const t of trades) {
        const s = String(t[key] ?? '');
        if (!s || s === '-') {
            continue;
        }
        const ms = toMs(s);
        if (isNaN(ms)) {
            continue;
        }
        min = Math.min(min, ms);
        max = Math.max(max, ms);
    }
    if (!isFinite(min)) {
        return null;
    }
    const y0 = new Date(min).getUTCFullYear(), y1 = new Date(max).getUTCFullYear();
    return {min, max, years: range(y1 - y0 + 1, y0)};
}

export interface TimeDistData {
    times: number[];        // 오름차순 ms
    week: number[];         // 요일(0 = 일)별 거래 수
    hour: number[];         // 시(0~23)별 거래 수
}

function timeDist(trades: TradeItem[], key: string): TimeDistData {
    const times: number[] = [], week = new Array(7).fill(0), hour = new Array(24).fill(0);
    for (const t of trades) {
        const s = String(t[key] ?? '');
        if (!s || s === '-') {
            continue;
        }
        const ms = toMs(s);
        if (isNaN(ms)) {
            continue;
        }
        times.push(ms);
        const d = new Date(ms);
        week[d.getUTCDay()]++;
        hour[d.getUTCHours()]++;
    }
    return {times: times.sort((a, b) => a - b), week, hour};
}

export const toTimeMs = (v: unknown) => v === undefined || v === null || String(v) === '' ? undefined : toMs(String(v));

// 고급 시각 조건 중 일부만 고른 항목 (이름 · 고른 수 · 전체 수)
export function advancedLimits(filter: TradeFilter, side: TimeSide, years: number[]) {
    const out: { label: string; n: number; total: number }[] = [];
    ADV_KEYS.forEach((k, i) => {
        const sel = new Set((filter[`${side}${k}` as keyof TradeFilter] as number[] | undefined) ?? []);
        const all = k === 'Years' ? years : FULL[k];
        if (all.some(v => !sel.has(v))) {
            out.push({label: ADV_LABELS[i], n: all.filter(v => sel.has(v)).length, total: all.length});
        }
    });
    return out;
}

const filled = (v: unknown) => v !== undefined && v !== null && String(v) !== '';

export function useFilterActivity() {
    const {filter, options, allTrades} = useTradeFilter();

    const trades = useMemo(() => allTrades.filter(t => Number(t["거래 번호"]) !== 0), [allTrades]);

    // 항목별 거래 수 (목록 오른쪽 숫자)
    const counts = useMemo(() => {
        const by = (key: string) => {
            const m = new Map<string, number>();
            for (const t of trades) {
                const v = String(t[key]);
                m.set(v, (m.get(v) ?? 0) + 1);
            }
            return m;
        };
        return {
            strategies: by("전략 이름"),
            symbols: by("심볼 이름"),
            entryNames: by("진입 이름"),
            exitNames: by("청산 이름"),
            entryDirections: by("진입 방향"),
        };
    }, [trades]);

    const ranges = useMemo(() => ({
        entry: timeRange(trades, "진입 시각"),
        exit: timeRange(trades, "청산 시각"),
    }), [trades]);

    // 시각 분포 (시간 필터 막대): 시각 목록 · 요일별 · 시별 거래 수
    const dist = useMemo(() => ({
        entry: timeDist(trades, "진입 시각"),
        exit: timeDist(trades, "청산 시각"),
    }), [trades]);

    return useMemo(() => {
        const missing = (sel: string[], all: string[]) => all.some(v => !sel.includes(v));

        const basic = {
            strategies: missing(filter.strategies, options.strategies.map(o => o.name)),
            symbols: missing(filter.symbols, options.symbols.map(o => o.name)),
            entryNames: missing(filter.entryNames, options.entryNames.map(o => o.name)),
            exitNames: missing(filter.exitNames, options.exitNames.map(o => o.name)),
            entryDirections: trades.length > 0 && missing(filter.entryDirections, DIRECTIONS),
        };

        const timeSide = (side: TimeSide) => {
            const r = ranges[side];
            if (!r) {
                return {range: false, advanced: [] as ReturnType<typeof advancedLimits>};
            }
            const lo = filter[`${side}TimeMin`], hi = filter[`${side}TimeMax`];
            const range = (filled(lo) && toMs(String(lo)) > r.min) || (filled(hi) && toMs(String(hi)) < r.max);
            return {range: Boolean(range), advanced: advancedLimits(filter, side, r.years)};
        };
        const entry = timeSide('entry');
        const exit = timeSide('exit');
        const time = {
            entry: entry.range || entry.advanced.length > 0,
            exit: exit.range || exit.advanced.length > 0,
            holding: filled(filter.holdingTimeMin) || filled(filter.holdingTimeMax),
        };

        const numeric: Record<string, boolean> = {};
        numericFilters.forEach(({label, minKey, maxKey}) => {
            // 자금 재계산 중에는 보유 심볼 수 필터가 없음
            if (label === "보유 심볼 수" && filter.recalculateBalance) {
                return;
            }
            numeric[label] = filled(filter[minKey]) || filled(filter[maxKey]);
        });

        const n = (o: Record<string, boolean>) => Object.values(o).filter(Boolean).length;
        const tabs = {basic: n(basic), time: n(time), numeric: n(numeric)};

        return {
            basic, time, numeric, tabs,
            total: tabs.basic + tabs.time + tabs.numeric,
            advanced: {entry: entry.advanced, exit: exit.advanced},
            counts, dist,
        };
    }, [filter, options, trades, ranges, counts, dist]);
}

// 수치 필터 분포: 항목 이름 → 값 목록 (오름차순, 숫자가 아닌 값은 뺌)
export function useNumericDist() {
    const {allTrades} = useTradeFilter();
    return useMemo(() => {
        const out = new Map<string, number[]>();
        const trades = allTrades.filter(t => Number(t["거래 번호"]) !== 0);
        numericFilters.forEach(({label}) => {
            const a: number[] = [];
            for (const t of trades) {
                const v = Number(t[label]);
                if (t[label] !== '' && t[label] !== null && t[label] !== undefined && Number.isFinite(v)) {
                    a.push(v);
                }
            }
            out.set(label, a.sort((x, y) => x - y));
        });
        return out;
    }, [allTrades]);
}
