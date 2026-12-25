import React, {useLayoutEffect, useMemo, useRef, useState} from 'react';
import {fontOf, measureTexts, ProbeFont} from '@/Components/Common/TextProbe';
import {easeHeight} from '@/Components/Shell/easeHeight';
import {firstEntryDate, formatDuration, groupByTradeNumber, parseDate, safeNumber} from './Utils';
import {tip, TipData} from '@/Components/Common/Tooltip';
import {ChartTip, CtipRow} from '@/Components/Common/ChartTip';
import {calculateFeeMetrics} from './FeeMetrics';
import {calculateFundingMetrics} from './FundingMetrics';
import {calculateLeverageMetrics} from './LeverageMetrics';
import {calculateTotalProfitLossMetrics} from './TotalProfitLossMetrics';
import {calculateAverageProfitLossMetrics} from './AverageProfitLossMetrics';
import {calculateMaxProfitLossMetrics} from './MaxProfitLossMetrics';
import {calculateMaxProfitLossRateMetrics} from './MaxProfitLossRateMetrics';
import {calculateRiskRewardMetrics} from './RiskRewardMetrics';
import {calculateTradeCountMetrics} from './TradeCountMetrics';
import {calculateHoldingTimeMetrics} from './HoldingTimeMetrics';
import {calculateSymbolCountMetrics} from './SymbolCountMetrics';
import {calculateStreaks} from './Streaks';
import {FitValue, fmtNum, fmtPct, MINUS, pct, tone} from '@/Components/Overview/OverviewParts';
import {parseHoldingTime} from '@/Components/TradeFilter/ParseHoldingTime';
import {tradeLink} from '@/Components/Common/TradeLink';

/**
 * 성과 지표 화면 조각 · 계산 도우미
 * - 전체 · 롱 · 숏 비교는 기존 지표 계산 함수를 방향별 거래에 그대로 돌려서 얻음 (정의가 같도록)
 * - 월별 수익률 · 손익 분포는 화면용 보조 통계
 */

/* ------------------------------------------------------------------ */
/* 방향별 지표                                                          */
/* ------------------------------------------------------------------ */

export const SIDES = ['전체', '롱', '숏'] as const;

export interface SideData {
    rows: number;               // 거래 내역 줄 수 (분할 청산 포함)
    count: number;              // 진입 횟수 (거래 번호 기준)
    wins: number;
    losses: number;
    winRate: number;            // %
    net: number;                // 순손익 합계
    netPct: number;             // 초기 자금 대비 %
    totalProfit: number | string;
    totalProfitPercent: string;
    totalLoss: number | string;
    totalLossPercent: string;
    payoff: string;             // 손익비 (평균 순수익 ÷ 평균 순손실)
    profitFactor: number;       // 수익 팩터 (순수익 합계 ÷ 순손실 합계)
    expectancy: number;         // 기대값
    breakEvenWin: number;       // 손익분기 승률 % = 1 ÷ (1 + 손익비)
    kelly: number;              // 켈리 비율 % = 승률 − 패률 ÷ 손익비
    sqn: number;                // SQN = √min(N, 100) × 평균 ÷ 표준편차 (거래별 개별 순손익률)
    liquidations: number;
    maxWinStreak: number;
    maxLoseStreak: number;
    trade: ReturnType<typeof calculateTradeCountMetrics>;
    avg: ReturnType<typeof calculateAverageProfitLossMetrics>;
    max: ReturnType<typeof calculateMaxProfitLossMetrics>;
    maxRate: ReturnType<typeof calculateMaxProfitLossRateMetrics>;
    hold: ReturnType<typeof calculateHoldingTimeMetrics>;
    maxHold: string;            // 수익 · 손실 거래 중 더 긴 최대 보유 시간
    maxHoldNo?: number;         // 그 거래 번호
    avgEntryGap: string;        // 평균 진입 간격 (거래 번호별 첫 진입 시각 사이)
    maxIdle: string;            // 최장 공백 기간 (백테스팅 기간 중 포지션이 하나도 없던 가장 긴 구간)
    fee: ReturnType<typeof calculateFeeMetrics>;
    funding: ReturnType<typeof calculateFundingMetrics>;
    leverage: ReturnType<typeof calculateLeverageMetrics>;
    symbols: ReturnType<typeof calculateSymbolCountMetrics>;
}

// 진입 방향이 롱인 거래인지 (아니면 숏)
export const isLong = (t: any) => String(t["진입 방향"]) === '롱';

export const computeSide = (
    trades: any[],
    initialBalance: number,
    startDate: Date | null,
    endDate: Date | null,
    config?: any
): SideData => {
    const total = calculateTotalProfitLossMetrics(trades, initialBalance);
    const avg = calculateAverageProfitLossMetrics(trades);
    const rr = calculateRiskRewardMetrics(trades, avg);
    const trade = calculateTradeCountMetrics(trades, startDate as Date, endDate as Date);
    const hold = calculateHoldingTimeMetrics(trades, config);
    const streaks = calculateStreaks(trades);

    const profit = typeof total.totalProfit === 'number' ? total.totalProfit : 0;
    const loss = typeof total.totalLoss === 'number' ? total.totalLoss : 0;
    const net = profit + loss;

    // 기대값: 승률 × 평균 순수익 − 패률 × 평균 순손실
    //   승률은 반올림된 문자열('23.68%') 대신 거래 수로 정확히 (반올림 오차 방지)
    const tradeWins = parseInt(trade.profitTradeCount, 10) || 0;
    const tradeLosses = parseInt(trade.lossTradeCount, 10) || 0;
    const w = tradeWins + tradeLosses > 0 ? tradeWins / (tradeWins + tradeLosses) : 0;
    const avgWin = Number(avg.avgProfit);
    const avgLoss = Math.abs(Number(avg.avgLoss));
    const expectancy = trades.length === 0
        ? NaN
        : (isNaN(avgWin) ? 0 : w * avgWin) - (isNaN(avgLoss) ? 0 : (1 - w) * avgLoss);

    // 손익분기 승률 · 켈리 비율 · SQN: 거래 번호 단위 정확한 값으로 (반올림된 손익비 문자열 쓰지 않음)
    const groups = groupByTradeNumber(trades);
    const gw = groups.filter(g => g.pnl >= 0), gl = groups.filter(g => g.pnl < 0);
    const meanOf = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
    const payoffNum = gw.length === 0 ? 0
        : gl.length === 0 ? Infinity
            : meanOf(gw.map(g => g.pnl)) / Math.abs(meanOf(gl.map(g => g.pnl)));
    const breakEvenWin = groups.length === 0 ? NaN
        : payoffNum === Infinity ? 0 : 100 / (1 + payoffNum);
    const kelly = groups.length === 0 ? NaN
        : payoffNum === Infinity ? w * 100 : payoffNum > 0 ? (w - (1 - w) / payoffNum) * 100 : -100;

    // SQN (Van Tharp): 거래별 수익률의 평균 ÷ 표준편차 × √거래 수 (거래 수는 100에서 자름)
    const rets = groups.map(g => g.individualRate);
    const mean = rets.length ? meanOf(rets) : NaN;
    const sd = rets.length > 1 ? Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1)) : NaN;
    const sqn = sd > 0 ? Math.sqrt(Math.min(rets.length, 100)) * mean / sd : NaN;

    const pw = parseHoldingTime(hold.maxProfitHoldingTime) ?? -1;
    const pl = parseHoldingTime(hold.maxLossHoldingTime) ?? -1;
    const maxHold = pw < 0 && pl < 0 ? '-' : (pw >= pl ? hold.maxProfitHoldingTime : hold.maxLossHoldingTime);
    const maxHoldNo = pw >= pl ? hold.maxProfitHoldingNo : hold.maxLossHoldingNo;

    // 평균 진입 간격 · 최장 공백 기간
    const span = (ms: number) => (isFinite(ms) && ms >= 0 ? formatDuration(new Date(0), new Date(ms)) : '-');
    const entries = groups
        .map(g => Math.min(...g.rows.map((r: any) => parseDate(r['진입 시각'])?.getTime() ?? Infinity)))
        .filter(isFinite)
        .sort((a, b) => a - b);
    const avgEntryGap = entries.length > 1 ? span((entries[entries.length - 1] - entries[0]) / (entries.length - 1)) : '-';

    const period = config?.['엔진 설정']?.['백테스팅 기간'];
    const bs = parseDate(period?.['시작'])?.getTime() ?? startDate?.getTime() ?? NaN;
    const be = parseDate(period?.['종료'])?.getTime() ?? endDate?.getTime() ?? NaN;
    const ranges = trades
        .map(r => [parseDate(r['진입 시각'])?.getTime() ?? NaN, parseDate(r['청산 시각'])?.getTime() ?? NaN])
        .filter(([a, b]) => isFinite(a) && isFinite(b))
        .sort((x, y) => x[0] - y[0]);
    let maxIdleMs = NaN;
    if (ranges.length && isFinite(bs) && isFinite(be)) {
        let cursor = bs;    // 지금까지 포지션이 덮은 마지막 시각
        maxIdleMs = 0;
        for (const [a, b] of ranges) {
            maxIdleMs = Math.max(maxIdleMs, a - cursor);
            cursor = Math.max(cursor, b);
        }
        maxIdleMs = Math.max(maxIdleMs, be - cursor);
    }
    const maxIdle = span(maxIdleMs);

    const count = parseInt(trade.totalTradeCount, 10) || 0;

    return {
        rows: trades.length,
        count,
        wins: parseInt(trade.profitTradeCount, 10) || 0,
        losses: parseInt(trade.lossTradeCount, 10) || 0,
        winRate: count > 0 ? pct(rr.winRate) : NaN,
        net,
        netPct: initialBalance > 0 ? (net / initialBalance) * 100 : NaN,
        totalProfit: total.totalProfit,
        totalProfitPercent: total.totalProfitPercent,
        totalLoss: total.totalLoss,
        totalLossPercent: total.totalLossPercent,
        payoff: count > 0 ? rr.profitFactor : '-',
        profitFactor: loss < 0 ? profit / Math.abs(loss) : (profit > 0 ? Infinity : NaN),
        expectancy,
        breakEvenWin,
        kelly,
        sqn,
        liquidations: parseInt(trade.liquidationCount, 10) || 0,
        maxWinStreak: streaks.maxWinStreak,
        maxLoseStreak: streaks.maxLoseStreak,
        trade,
        avg,
        max: calculateMaxProfitLossMetrics(trades),
        maxRate: calculateMaxProfitLossRateMetrics(trades),
        hold,
        maxHold,
        maxHoldNo,
        avgEntryGap,
        maxIdle,
        fee: calculateFeeMetrics(trades),
        funding: calculateFundingMetrics(trades),
        leverage: calculateLeverageMetrics(trades),
        symbols: calculateSymbolCountMetrics(trades),
    };
};

/* ------------------------------------------------------------------ */
/* 월별 수익률                                                          */
/* ------------------------------------------------------------------ */

// 한 달(한 해): 수익률 · 그 기간 순손익 · 끝날 때 자금
export interface MonthCell {
    ret: number;
    net: number;
    end: number;
}

export interface MonthlyData {
    rows: { year: number; months: (MonthCell | null)[]; total: MonthCell }[];
    count: number;           // 기간 안 개월 수
    positive: number;        // 수익 월
    negative: number;
    best: { ret: number; label: string } | null;
    worst: { ret: number; label: string } | null;
    mean: number;
    std: number;
}

// 월 수익률 = 그 달 마지막 청산 시점 자금 ÷ 직전 달 말 자금 − 1 (거래가 없던 달은 0%)
export const computeMonthly = (trades: any[]): MonthlyData | null => {
    if (!trades || trades.length <= 1) {
        return null;
    }

    const initial = safeNumber(trades[0]["현재 자금"]);
    const actual = trades.slice(1);
    const endBal = new Map<number, number>();
    let firstKey = Infinity;
    let lastKey = -Infinity;

    const first = firstEntryDate(actual);
    if (first) {
        firstKey = first.getFullYear() * 12 + first.getMonth();
    }

    for (const t of actual) {
        const exit = parseDate(String(t["청산 시각"]));
        if (!exit) {
            continue;
        }

        const key = exit.getFullYear() * 12 + exit.getMonth();
        endBal.set(key, safeNumber(t["현재 자금"]));
        firstKey = Math.min(firstKey, key);
        lastKey = Math.max(lastKey, key);
    }

    if (!isFinite(firstKey) || !isFinite(lastKey)) {
        return null;
    }

    const byYear = new Map<number, { months: (MonthCell | null)[]; start: number; end: number }>();
    const rets: number[] = [];
    let best: MonthlyData['best'] = null;
    let worst: MonthlyData['worst'] = null;
    let prev = initial;

    for (let key = firstKey; key <= lastKey; key++) {
        const y = Math.floor(key / 12);
        const m = key % 12;
        const bal = endBal.get(key) ?? prev;
        const ret = prev > 0 ? (bal / prev - 1) * 100 : 0;

        let row = byYear.get(y);
        if (!row) {
            row = {months: Array(12).fill(null), start: prev, end: prev};
            byYear.set(y, row);
        }

        row.months[m] = {ret, net: bal - prev, end: bal};
        row.end = bal;
        rets.push(ret);

        const label = `${y}년 ${m + 1}월`;
        if (!best || ret > best.ret) {
            best = {ret, label};
        }
        if (!worst || ret < worst.ret) {
            worst = {ret, label};
        }

        prev = bal;
    }

    const mean = rets.reduce((s, v) => s + v, 0) / rets.length;
    const std = rets.length > 1
        ? Math.sqrt(rets.reduce((s, v) => s + (v - mean) ** 2, 0) / (rets.length - 1))
        : 0;

    return {
        rows: [...byYear.entries()].map(([year, r]) => ({
            year,
            months: r.months,
            total: {ret: r.start > 0 ? (r.end / r.start - 1) * 100 : 0, net: r.end - r.start, end: r.end},
        })),
        count: rets.length,
        positive: rets.filter(v => v > 0).length,
        negative: rets.filter(v => v < 0).length,
        best,
        worst,
        mean,
        std,
    };
};

/* ------------------------------------------------------------------ */
/* 거래별 손익률 분포                                                    */
/* ------------------------------------------------------------------ */

export interface DistData {
    bins: { lo: number; hi: number; n: number }[];
    lo: number;
    hi: number;
    clipLo: boolean;          // 왼쪽 끝 칸에 범위 밖 값이 모여 있음
    clipHi: boolean;
    count: number;
    mean: number;
    median: number;
    std: number;
}

const quantile = (sorted: number[], q: number) => {
    const pos = (sorted.length - 1) * q;
    const b = Math.floor(pos);
    const r = pos - b;
    return sorted[b + 1] !== undefined ? sorted[b] + r * (sorted[b + 1] - sorted[b]) : sorted[b];
};

// 거래 번호별 순손익률 합 (분할 청산 줄은 같은 기준이라 합이 거래 전체 수익률) → 히스토그램
export const computeDistribution = (
    trades: any[],
    field: '개별 순손익률' | '전체 순손익률' = '개별 순손익률',
    binCount = 28
): DistData | null => {
    if (!trades || trades.length <= 1) {
        return null;
    }

    const byNo = new Map<number, number>();
    for (const t of trades.slice(1)) {
        const no = safeNumber(t["거래 번호"]);
        if (no === 0) {
            continue;
        }
        const r = pct(t[field] ?? 0);
        byNo.set(no, (byNo.get(no) || 0) + (isFinite(r) ? r : 0));
    }

    const vals = [...byNo.values()].filter(v => isFinite(v));
    if (vals.length === 0) {
        return null;
    }

    const sorted = [...vals].sort((a, b) => a - b);
    const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
    const std = vals.length > 1 ? Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / (vals.length - 1)) : 0;

    // 양 끝 1%는 끝 칸에 모음 (한두 개 극단값 때문에 분포가 납작해지지 않게)
    let lo = sorted.length > 50 ? quantile(sorted, 0.01) : sorted[0];
    let hi = sorted.length > 50 ? quantile(sorted, 0.99) : sorted[sorted.length - 1];
    if (lo > 0) {
        lo = 0;
    }
    if (hi < 0) {
        hi = 0;
    }
    if (hi - lo < 1e-9) {
        lo -= 1;
        hi += 1;
    }

    const width = (hi - lo) / binCount;
    const bins = Array.from({length: binCount}, (_, i) => ({lo: lo + i * width, hi: lo + (i + 1) * width, n: 0}));
    for (const v of vals) {
        const i = Math.min(binCount - 1, Math.max(0, Math.floor((v - lo) / width)));
        bins[i].n++;
    }

    return {
        bins,
        lo,
        hi,
        clipLo: sorted[0] < lo,
        clipHi: sorted[sorted.length - 1] > hi,
        count: vals.length,
        mean,
        median: quantile(sorted, 0.5),
        std,
    };
};

/* ------------------------------------------------------------------ */
/* 표시 형식                                                            */
/* ------------------------------------------------------------------ */

// 금액 (부호 없는 양수, 음수는 −)
// sign: 부호가 의미인 값(순손익 등)은 양수에도 + 를 붙여 열마다 부호 자리를 맞춤
const signOf = (n: number, sign: boolean) => (n < 0 ? MINUS : sign && n > 0 ? '+' : '');

export const money = (v: number | string | undefined | null, sign = false) => {
    const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
    return isFinite(n) ? `${signOf(n, sign)}$${fmtNum(n)}` : '-';
};

// 칸이 좁을 때 쓰는 줄인 금액 → '$216.0M'
export const moneyShort = (v: number | string | undefined | null, sign = false) => {
    const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
    if (!isFinite(n)) {
        return undefined;
    }

    const a = Math.abs(n);
    const s = signOf(n, sign);
    for (const [u, k] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']] as [number, string][]) {
        if (a >= u) {
            const x = a / u;
            return `${s}$${x.toFixed(x < 10 ? 2 : 1)}${k}`;
        }
    }
    return undefined;
};

// 퍼센트 자릿수: 1,000% 이상은 소수점이 읽기만 방해 → 정수, 그 아래는 소수 둘째 자리
export const pctDigits = (n: number) => (Math.abs(n) >= 1000 ? 0 : 2);

// '12.34%' 문자열 · 숫자 → '12.34%' (음수 −, sign 이면 양수 +)
export const percent = (v: string | number | undefined | null, sign = false) => {
    const n = pct(v as any);
    return isFinite(n) ? fmtPct(n, sign, pctDigits(n)) : '-';
};

// 칸이 좁을 때 쓰는 줄인 퍼센트 → '2.16M%' · '330.2K%' (1만% 미만은 정수로 충분히 짧음)
export const percentShort = (v: string | number | undefined | null, sign = false) => {
    const n = pct(v as any);
    if (!isFinite(n) || Math.abs(n) < 10000) {
        return undefined;
    }
    const a = Math.abs(n);
    const [u, k] = a >= 1e6 ? [1e6, 'M'] : [1e3, 'K'];
    const x = a / u;
    return `${signOf(n, sign)}${x.toFixed(x < 10 ? 2 : 1)}${k}%`;
};

export const ratio = (v: number | string) => {
    if (v === '∞' || v === Infinity) {
        return '∞';
    }
    const n = typeof v === 'number' ? v : parseFloat(String(v));
    return isFinite(n) ? `${n < 0 ? MINUS : ''}${fmtNum(n)}` : '-';
};

export const times = (v: number | string, unit = '회', digits = 0) => {
    const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/,/g, ''));
    return isFinite(n)
        ? `${n.toLocaleString('en-US', {minimumFractionDigits: digits, maximumFractionDigits: digits})}${unit}`
        : '-';
};

// 'YYYY-MM-DD HH:MM:SS (요일)' → 'YYYY-MM-DD HH:MM' (좁으면 날짜만)
export const when = (s: string | undefined | null): { v: string; c?: string } | undefined =>
    s && s !== '-' ? {v: s.slice(0, 16), c: s.slice(0, 10)} : undefined;

export const toneOf = (v: number | string | undefined | null) => {
    const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[$,%]/g, ''));
    return isFinite(n) ? tone(n) : '';
};

/* ------------------------------------------------------------------ */
/* 표 · 칸                                                              */
/* ------------------------------------------------------------------ */

// 칸 하나: 값(넘치면 줄인 값 → 글자 축소) + 선택적으로 아래 줄(시각 등)
export interface Cell {
    v: string;
    c?: string;         // 좁을 때 쓰는 줄인 값
    t?: string;         // 색 (up · dn)
    w?: { v: string; c?: string };  // 아래 줄
    no?: number;        // 이 값이 거래 하나를 뜻하면 그 번호 (누르면 거래 메뉴)
}

export interface SideRow {
    k: string;
    sub?: boolean;      // 들여 쓴 하위 줄
    cells: Cell[];      // 비어 있으면 묶음 이름 줄 (아래 하위 줄들이 모두 동등한 값일 때)
}

// 툴팁 문구 (카드별: 줄 이름 → 문구, 하위 줄은 '상위 · 하위')
export type Tips = Record<string, TipData>;

// 하위 줄은 바로 위 상위 줄 이름을 앞에 붙여 이름을 만듦 ('수익 거래' → '시장 참여 비율 · 수익 거래')
const fullNames = (rows: { k: string; sub?: boolean }[]) => {
    let parent = '';
    return rows.map(r => {
        if (!r.sub) {
            parent = r.k;
            return r.k;
        }
        return parent ? `${parent} · ${r.k}` : r.k;
    });
};

// 이름 칸: 툴팁이 있으면 칸 전체(줄 높이)에서 열림
const Key = ({k, name, tips, extra, role}: { k: string; name: string; tips?: Tips; extra?: TipData; role?: string }) => {
    const data = extra ?? tips?.[name];
    return (
        <div className={`pf-k${data ? ' has-tip' : ''}`} role={role} data-tip={data ? tip({t: name, ...data}) : undefined} data-tip-align="start">
            <span>{k}</span>
        </div>
    );
};

// 한 줄 안에서 하나라도 넘치면 그 줄 전체를 줄인 값으로 (칸마다 형식이 섞이지 않게)
// - 칸 폭 · 글꼴을 먼저 다 읽고, 글자 폭은 한 번에 잼 (칸마다 쓰고 읽기를 번갈아 하면 그때마다 배치가 다시 돌아 느림)
// - 폭이 그대로인 크기 알림(관찰 시작 직후 한 번 오는 것 포함)은 다시 재지 않음
const useRowFit = (rows: unknown) => {
    const ref = useRef<HTMLDivElement | null>(null);
    const [compact, setCompact] = useState<string>('');

    useLayoutEffect(() => {
        const box = ref.current;
        if (!box) {
            return;
        }

        let lastW = -1;
        const measure = () => {
            const bw = box.clientWidth;
            if (bw <= 0) {
                return; // 숨은 탭: 보일 때 다시 잼
            }
            lastW = bw;

            const cells: { row: number; text: string; avail: number; font: ProbeFont }[] = [];
            box.querySelectorAll<HTMLElement>('[data-row]').forEach(row => {
                const n = Number(row.dataset.row);
                row.querySelectorAll<HTMLElement>('[data-full]').forEach(c => {
                    cells.push({row: n, text: c.dataset.full || '', avail: c.getBoundingClientRect().width, font: fontOf(c)});
                });
            });
            const widths = measureTexts(cells);

            const hit: number[] = [];
            cells.forEach((c, i) => {
                if (widths[i] > c.avail - 0.1 && hit[hit.length - 1] !== c.row) {
                    hit.push(c.row);
                }
            });

            const key = hit.join(',');
            setCompact(prev => (prev === key ? prev : key));
        };

        measure();
        const ro = new ResizeObserver(() => {
            if (box.clientWidth !== lastW) {
                measure();
            }
        });
        ro.observe(box);

        return () => ro.disconnect();
    }, [rows]);

    const set = new Set(compact ? compact.split(',').map(Number) : []);
    return {ref, isCompact: (n: number) => set.has(n)};
};

// 칸 글자: 줄인 값을 쓰면 원래 값을 툴팁으로
const Text = ({className, full, short, use}: { className: string; full: string; short?: string; use: boolean }) => {
    const text = use && short ? short : full;
    return (
        <div className={className} data-full={full} data-tip={text !== full ? full : undefined}>
            <span>{text}</span>
        </div>
    );
};

const CellView = ({cell, compact}: { cell: Cell; compact: boolean }) => {
    const main = <Text className={`pf-c num${cell.t ? ` ${cell.t}` : ''}`} full={cell.v} short={cell.c} use={compact}/>;
    if (!cell.w && !cell.no) {
        return main;
    }

    return (
        <div {...tradeLink(cell.no, 'pf-c2')}>
            {main}
            {cell.w && <Text className="pf-w num" full={cell.w.v} short={cell.w.c} use={compact}/>}
        </div>
    );
};

// 아래 줄(시각)이 있는 칸이 하나라도 있으면 그 줄만 두 줄 높이
export function SideTable({rows, heads = SIDES as unknown as string[], headK = '지표', tips}: {
    rows: SideRow[];
    heads?: string[];
    headK?: string;
    tips?: Tips;
}) {
    const {ref, isCompact} = useRowFit(rows);
    const names = fullNames(rows);

    return (
        <div ref={ref} className="pf-tbl" role="table" style={{'--cols': heads.length, flexGrow: rows.length} as React.CSSProperties}>
            <div className="pf-tr pf-th" role="row">
                <div className="pf-k" role="columnheader"><span>{headK}</span></div>
                {heads.map(h => <div key={h} className="pf-c" role="columnheader"><span>{h}</span></div>)}
            </div>
            {rows.map((r, n) => (
                <div key={n} data-row={n} className={`pf-tr${r.sub ? ' sub' : ''}${r.cells.some(c => c.w) ? ' two' : ''}`} role="row">
                    <Key k={r.k} name={names[n]} tips={tips} role="rowheader"/>
                    {r.cells.map((c, i) => <CellView key={i} cell={c} compact={isCompact(n)}/>)}
                </div>
            ))}
        </div>
    );
}

// 이름 · 값 한 줄 (값 아래 보조 줄 선택)
export interface KvRow {
    k: string;
    tip?: TipData;      // 카드 문구 대신 쓸 문구 (값에 따라 바뀌는 참고 등)
    sub?: boolean;
    v: string;
    c?: string;
    t?: string;
    w?: React.ReactNode;
    wt?: string;
    no?: number;        // 거래 하나를 뜻하면 그 번호 (누르면 거래 메뉴)
}

export function KvList({rows, tips}: { rows: KvRow[]; tips?: Tips }) {
    const names = fullNames(rows);
    return (
        <div className="pf-kvs" style={{flexGrow: rows.length}}>
            {rows.map((r, n) => (
                <div key={r.k} {...tradeLink(r.no, `pf-kv${r.w !== undefined ? ' two' : ''}${r.sub ? ' sub' : ''}${r.no ? ' line' : ''}`)}>
                    <Key k={r.k} name={names[n]} tips={tips} extra={r.tip}/>
                    <div className="pf-kv-v">
                        <FitValue className={`pf-c num${r.t ? ` ${r.t}` : ''}`} full={r.v} compact={r.c}/>
                        {r.w !== undefined && <div className={`pf-w num${r.wt ? ` ${r.wt}` : ''}`}><span>{r.w}</span></div>}
                    </div>
                </div>
            ))}
        </div>
    );
}

// 카드 위쪽 요약 칸: 방향으로 나눌 수 없는 계좌 단위 값을 크게 (이름 · 값 · 시각)
export interface StripItem {
    k: string;
    v: string;
    c?: string;
    t?: string;
    w?: string;
    tip?: TipData;
    no?: number;        // 거래 하나를 뜻하면 그 번호 (누르면 거래 메뉴)
}

export function Strip({items, tips}: { items: StripItem[]; tips?: Tips }) {
    return (
        <div className="pf-strip" style={{'--n': items.length} as React.CSSProperties}>
            {items.map(i => (
                <div key={i.k} className="pf-strip-i">
                    <div {...tradeLink(i.no)}>
                        <Key k={i.k} name={i.k} tips={tips} extra={i.tip}/>
                        <FitValue className={`pf-strip-v num${i.t ? ` ${i.t}` : ''}`} full={i.v} compact={i.c}/>
                        {i.w && <div className="pf-w num"><span>{i.w}</span></div>}
                    </div>
                </div>
            ))}
        </div>
    );
}

export function Card({title, tips, children, className, aside}: {
    title: string;
    tips?: Tips;        // 제목 툴팁은 tips[''] (보조 설명은 화면에 따로 적지 않음)
    children: React.ReactNode;
    className?: string;
    aside?: React.ReactNode;
}) {
    return (
        <section className={`ov-card pf-card${className ? ` ${className}` : ''}`}>
            <header className="ov-card-h">
                <div className="ov-card-t">
                    <h3 className={tips?.[''] ? 'has-tip' : undefined} data-tip={tips?.[''] ? tip({t: title, ...tips['']}) : undefined} data-tip-align="start">{title}</h3>
                </div>
                {aside}
            </header>
            {children}
        </section>
    );
}

/* ------------------------------------------------------------------ */
/* 월별 수익률 표                                                        */
/* ------------------------------------------------------------------ */

const MONTHS = ['1월', '2월', '3월', '4월', '5월', '6월', '7월', '8월', '9월', '10월', '11월', '12월'];

// 칸 안 퍼센트: 양수는 부호 없이 (색으로 구분), 폭에 맞춰 자릿수 줄임
const cellPct = (v: number) => {
    // 표시 자릿수로 먼저 반올림해야 9.96 → '10.0%' 같은 경계 문제가 없음
    const a = Math.abs(v) >= 9.95 ? Math.abs(v) : Math.round(Math.abs(v) * 10) / 10;
    const s = v < 0 ? MINUS : '';
    if (a >= 1e5) {
        return `${s}${Math.round(a / 1e3).toLocaleString('en-US')}K%`;
    }
    if (a >= 1e3) {
        return `${s}${(a / 1e3).toFixed(1)}K%`;
    }
    if (a >= 9.95) {
        return `${s}${Math.round(a)}%`;
    }
    if (a < 0.05) {
        return '0.0%';
    }
    return `${s}${a.toFixed(1)}%`;
};

const heat = (v: number, scale: number) => {
    if (Math.abs(v) < 0.05) {
        return undefined;
    }
    const k = Math.min(1, Math.abs(v) / scale);
    const a = 0.14 + 0.5 * Math.sqrt(k);
    return v > 0 ? `rgb(47 203 140 / ${(a * 100).toFixed(0)}%)` : `rgb(245 80 106 / ${(a * 100).toFixed(0)}%)`;
};

export function MonthlyHeatmap({data}: { data: MonthlyData }) {
    const [hover, setHover] = useState<{ title: string; end: string; cell: MonthCell; x: number; y: number } | null>(null);

    // 색 강도 기준: 월은 상위 10% 크기, 연간은 최대 크기
    const scales = useMemo(() => {
        const ms = data.rows.flatMap(r => r.months.filter((v): v is MonthCell => v !== null).map(v => Math.abs(v.ret))).sort((a, b) => a - b);
        const m = ms.length ? ms[Math.floor((ms.length - 1) * 0.9)] : 1;
        const y = Math.max(...data.rows.map(r => Math.abs(r.total.ret)), 0.5);
        return {m: Math.max(m, 0.5), y};
    }, [data]);

    const over = (title: string, end: string, cell: MonthCell | null) => (e: React.MouseEvent) =>
        setHover(cell ? {title, end, cell, x: e.clientX, y: e.clientY} : null);
    const root = useRef<HTMLDivElement | null>(null);

    return (
        <div ref={root} className="pf-hm" role="table" aria-label="월별 수익률" onMouseLeave={() => setHover(null)}>
            <div className="pf-hm-r pf-hm-h" role="row" onMouseEnter={() => setHover(null)}>
                <div className="pf-hm-y" role="columnheader"><span>연도</span></div>
                {MONTHS.map(m => <div key={m} className="pf-hm-c" role="columnheader"><span>{m.slice(0, -1)}<i>월</i></span></div>)}
                <div className="pf-hm-c total" role="columnheader"><span>연간</span></div>
            </div>
            {data.rows.map(r => (
                <div key={r.year} className="pf-hm-r" role="row">
                    <div className="pf-hm-y num" role="rowheader" onMouseEnter={() => setHover(null)}><span>{r.year}</span></div>
                    {r.months.map((v, i) => (
                        <div
                            key={i}
                            role="cell"
                            className={`pf-hm-c num${v === null ? ' empty' : ''}${v !== null && Math.abs(v.ret) < 0.05 ? ' zero' : ''}`}
                            style={v !== null ? {background: heat(v.ret, scales.m)} : undefined}
                            onMouseMove={over(`${r.year}년 ${i + 1}월`, '월말 자금', v)}
                            data-full={v !== null ? fmtPct(v.ret, true) : undefined}
                        >
                            {v !== null && <span>{cellPct(v.ret)}</span>}
                        </div>
                    ))}
                    <div
                        role="cell"
                        className={`pf-hm-c total num${Math.abs(r.total.ret) < 0.05 ? ' zero' : ''}`}
                        style={{background: heat(r.total.ret, scales.y)}}
                        onMouseMove={over(`${r.year}년`, r.months[11] ? '연말 자금' : '최종 자금', r.total)}
                        data-full={fmtPct(r.total.ret, true)}
                    >
                        <span>{cellPct(r.total.ret)}</span>
                    </div>
                </div>
            ))}
            {hover && (
                <ChartTip x={hover.x} y={hover.y} within={root.current?.closest('.ov-card')} title={hover.title} rows={[
                    {label: '수익률', value: percent(hover.cell.ret, true), tone: tone(hover.cell.ret)},
                    {label: '순손익', value: money(hover.cell.net, true), tone: tone(hover.cell.net)},
                    {label: hover.end, value: money(hover.cell.end)},
                ]}/>
            )}
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* 손익률 분포 막대                                                      */
/* ------------------------------------------------------------------ */

export function Histogram({data}: { data: DistData }) {
    const W = 560;
    const H = 160;
    const max = Math.max(...data.bins.map(b => b.n), 1);
    const bw = W / data.bins.length;
    const zeroX = ((0 - data.lo) / (data.hi - data.lo)) * W;
    const label = (v: number) => (Math.abs(v) < 0.05 ? '0%' : fmtPct(v, true, Math.abs(v) >= 100 ? 0 : 1));
    const [hover, setHover] = useState<{ i: number; x: number; y: number } | null>(null);
    const bin = hover ? data.bins[hover.i] : undefined;

    const root = useRef<HTMLDivElement | null>(null);

    // 0% 이름이 양 끝 이름과 닿으면 숨김 (0선은 그대로 보임)
    const axis = useRef<HTMLDivElement | null>(null);
    useLayoutEffect(() => {
        const el = axis.current;
        if (!el) {
            return;
        }
        const fit = () => {
            const [a, z, b] = [...el.children].map(c => c.getBoundingClientRect());
            (el.children[1] as HTMLElement).style.visibility = z.left < a.right + 12 || z.right > b.left - 12 ? 'hidden' : '';
        };
        fit();
        const ro = new ResizeObserver(fit);
        ro.observe(el);

        return () => ro.disconnect();
    }, [data]);

    // 양 끝 칸은 범위 밖 값까지 모은 칸
    const range = (i: number) => {
        const b = data.bins[i];
        if (i === 0 && data.clipLo) {
            return `${label(b.hi)} 미만`;
        }
        return i === data.bins.length - 1 && data.clipHi ? `${label(b.lo)} 이상` : `${label(b.lo)} ~ ${label(b.hi)}`;
    };

    return (
        <div ref={root} className="pf-hist" onMouseLeave={() => setHover(null)}>
            <svg className="pf-hist-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img"
                 aria-label="거래별 손익률 분포">
                {/* 막대: 0에서 멀수록 진함 (성과 분석의 막대와 같은 규칙) */}
                {['up', 'dn'].map(t => (
                    <linearGradient key={t} id={`pf-fill-${t}`} x2="0" y2="1">
                        <stop offset="0" stopColor={`var(--bb-${t})`}/>
                        <stop offset="1" stopColor={`var(--bb-${t})`} stopOpacity="0.5"/>
                    </linearGradient>
                ))}
                {data.bins.map((b, i) => {
                    const h = b.n > 0 ? Math.max(2, (b.n / max) * (H - 2)) : 0;
                    const mid = (b.lo + b.hi) / 2;
                    return (
                        <g key={i} className={hover?.i === i ? 'on' : undefined}>
                            {/* 낮은 막대도 쉽게 올릴 수 있게 칸 높이 전체가 반응 */}
                            <rect className="hit" x={i * bw} y={0} width={bw} height={H}
                                  onMouseMove={e => setHover({i, x: e.clientX, y: e.clientY})}/>
                            <rect
                                className={`v ${mid >= 0 ? 'up' : 'dn'}`}
                                fill={`url(#pf-fill-${mid >= 0 ? 'up' : 'dn'})`}
                                x={i * bw + 1}
                                y={H - h}
                                width={Math.max(1, bw - 2)}
                                height={h}
                            />
                        </g>
                    );
                })}
                <line className="pf-hist-zero" x1={zeroX} x2={zeroX} y1={0} y2={H} vectorEffect="non-scaling-stroke"/>
            </svg>
            <div ref={axis} className="pf-hist-x num">
                <span>{data.clipLo ? '≤ ' : ''}{label(data.lo)}</span>
                <span className="zero" style={{left: `${(zeroX / W) * 100}%`}}>0%</span>
                <span>{data.clipHi ? '≥ ' : ''}{label(data.hi)}</span>
            </div>
            {hover && bin && (
                <ChartTip x={hover.x} y={hover.y} within={root.current?.closest('.ov-card')} title={range(hover.i)} rows={[
                    {label: '거래 수', value: times(bin.n)},
                    {label: '비율', value: fmtPct((bin.n / data.count) * 100)},
                ]}/>
            )}
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* 드로우다운 흐름                                                       */
/* ------------------------------------------------------------------ */

export interface DrawdownPoint {
    t: number;      // 구간 시작 시각 (ms)
    dd: number;     // 그 구간에서 가장 깊은 드로우다운 %
}

// 0%(고점)에서 아래로 깊어지는 면 차트. 가로는 시간, 남는 카드 높이를 채움
export function DrawdownChart({points, end}: { points: DrawdownPoint[]; end: number }) {
    const box = useRef<HTMLDivElement | null>(null);
    const [hover, setHover] = useState<{ i: number; x: number; y: number } | null>(null);
    const max = Math.max(...points.map(p => p.dd), 0);
    const start = points[0]?.t ?? 0;
    const span = Math.max(end - start, 1);

    const path = useMemo(() => {
        // 구간마다 값이 하나 → 계단 모양 (다음 구간까지 그대로)
        const px = (t: number) => ((t - start) / span) * 100;
        const py = (dd: number) => (max > 0 ? (dd / max) * 98 : 0);     // 바닥에 붙은 선이 잘리지 않게 2% 여유
        let d = '';
        points.forEach((p, i) => {
            const x1 = i + 1 < points.length ? px(points[i + 1].t) : 100;
            d += `${i === 0 ? 'M' : 'L'}${px(p.t)},${py(p.dd)} L${x1},${py(p.dd)} `;
        });
        return d;
    }, [points, start, span, max]);

    const onMove = (e: React.MouseEvent) => {
        const r = box.current!.getBoundingClientRect();
        const at = start + ((e.clientX - r.left) / r.width) * span;
        let lo = 0, hi = points.length - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (points[mid].t <= at) {
                lo = mid;
            } else {
                hi = mid - 1;
            }
        }
        setHover({i: lo, x: e.clientX, y: e.clientY});
    };

    const day = (ms: number) => {
        const d = new Date(ms);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const p = hover ? points[hover.i] : undefined;
    const to = hover ? points[hover.i + 1]?.t ?? end : 0;
    const left = box.current && hover ? hover.x - box.current.getBoundingClientRect().left : 0;

    return (
        <div className="pf-dd">
            <div ref={box} className="pf-dd-plot" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
                <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="드로우다운 흐름">
                    <linearGradient id="pf-fill-dd" x2="0" y2="1">
                        <stop offset="0" stopColor="var(--bb-dn)" stopOpacity="0.05"/>
                        <stop offset="1" stopColor="var(--bb-dn)" stopOpacity="0.3"/>
                    </linearGradient>
                    <path d={`${path}L100,0 L0,0 Z`} fill="url(#pf-fill-dd)"/>
                    <path d={path} className="line" vectorEffect="non-scaling-stroke"/>
                </svg>
                {hover && <i className="cross" style={{left}}/>}
            </div>
            <div className="pf-hist-x num">
                <span>{day(start)}</span>
                <span>{day(end)}</span>
            </div>
            {hover && p && (
                <ChartTip x={hover.x} y={hover.y} within={box.current?.closest('.ov-card')} title={day(p.t) === day(to) ? day(p.t) : `${day(p.t)} ~ ${day(to)}`}
                          rows={[{label: '드로우다운', value: fmtPct(p.dd), tone: p.dd > 0 ? 'dn' : 'up'}] as CtipRow[]}/>
            )}
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* 연승 · 연패 표                                                        */
/* ------------------------------------------------------------------ */

export function StreakTable({kind, map}: {
    kind: 'win' | 'lose';
    map: Record<number, { count: number; totalPnl: number }>;
}) {
    const all = Object.keys(map).map(Number).sort((a, b) => a - b);
    const [open, setOpen] = useState(false);
    const LIMIT = 10;
    const lens = open ? all : all.slice(0, LIMIT);
    const maxCount = Math.max(...all.map(l => map[l].count), 1);
    const word = kind === 'win' ? '연승' : '연패';
    const t = kind === 'win' ? 'up' : 'dn';
    const {ref, isCompact} = useRowFit(lens);
    const tallRef = useRef(0);      // 더 보기 · 접기를 누르기 직전의 표 높이

    useLayoutEffect(() => {
        if (tallRef.current && ref.current) {
            easeHeight(ref.current, ref.current.offsetHeight - tallRef.current);
        }
    }, [open, ref]);

    return (
        <div ref={ref} className="pf-tbl pf-stk" role="table" aria-label={word}>
            <div className="pf-tr pf-th" role="row">
                <div className="pf-k" role="columnheader"><span>{word}</span></div>
                <div className="pf-c" role="columnheader"><span>건수</span></div>
                <div className="pf-c" role="columnheader"><span>{kind === 'win' ? '순수익 합계' : '순손실 합계'}</span></div>
                <div className="pf-c" role="columnheader"><span>진입당 평균</span></div>
            </div>
            {lens.length === 0 && (
                <div className="pf-tr pf-none" role="row"><div className="pf-k"><span>{word} 없음</span></div></div>
            )}
            {lens.map(len => {
                const d = map[len];
                const avg = d.totalPnl / (len * d.count);
                return (
                    <div key={len} data-row={len} className="pf-tr" role="row">
                        <div className="pf-k num" role="rowheader"><span>{len.toLocaleString('en-US')}{word}</span></div>
                        <div className="pf-cnt" role="cell">
                            <i className={t} style={{width: `${(d.count / maxCount) * 100}%`}}/>
                            <b className="num"><span>{d.count.toLocaleString('en-US')}건</span></b>
                        </div>
                        <Text className={`pf-c num ${t}`} full={money(d.totalPnl)} short={moneyShort(d.totalPnl)} use={isCompact(len)}/>
                        <Text className={`pf-c num ${t}`} full={money(avg)} short={moneyShort(avg)} use={isCompact(len)}/>
                    </div>
                );
            })}
            {all.length > LIMIT && (
                <div className="pf-more">
                    <button type="button" className="ov-link" aria-expanded={open} onClick={() => {
                        tallRef.current = ref.current?.offsetHeight ?? 0;
                        setOpen(v => !v);
                    }}>
                        <span>{open ? '접기' : `${(all.length - LIMIT).toLocaleString('en-US')}개 더 보기`}</span>
                        <svg className="chev" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                            <path d="M4.5 6.5 8 10l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5"
                                  strokeLinecap="round" strokeLinejoin="round"/>
                        </svg>
                    </button>
                </div>
            )}
        </div>
    );
}
