import React, {memo, useRef, useState} from "react";
import {Calendar as CalendarIcon, ChevronRight, SlidersHorizontal} from "lucide-react";
import {CheckBox} from "@/Components/Common/CheckBox";
import {ChartTip, CtipRow} from "@/Components/Common/ChartTip";
import ResetFilterButton from "./ResetFilterButton";
import "./TradeFilter.css";

/* 거래 필터 패널 공용 모양 (상태 · 적용 로직은 각 필터 파일이 그대로 가짐) */

export {CheckBox};

const n = (v: number) => v.toLocaleString('en-US');

/* ---------- 막대 (분포 · 거래 수) ---------- */

export interface BarDatum {
    c: number;              // 거래 수
    on: boolean;            // 지금 필터 안쪽인가 (금색) / 바깥 (회색)
    tip: { title: string; rows: CtipRow[] };
}

/**
 * 세로 막대 묶음: 높이는 거래 수의 제곱근 비례(작은 값도 보이게), 마우스를 올리면 값 툴팁
 * - 막대 사이 틈에서도 가장 가까운 막대를 가리킴 (커서가 틈을 지날 때 툴팁이 깜빡이지 않게)
 */
export function Bars({data, height, gap = 1, className = ''}: {
    data: BarDatum[];
    height: number;
    gap?: number;
    className?: string;
}) {
    const ref = useRef<HTMLDivElement | null>(null);
    const [hover, setHover] = useState<{ i: number; x: number; y: number } | null>(null);
    const max = Math.max(1, ...data.map(d => d.c));

    const pick = (e: React.MouseEvent) => {
        const r = ref.current?.getBoundingClientRect();
        if (!r || data.length === 0) {
            return;
        }
        const i = Math.min(data.length - 1, Math.max(0, Math.floor((e.clientX - r.left) / r.width * data.length)));
        setHover({i, x: e.clientX, y: e.clientY});
    };

    const h = hover && data[hover.i];

    return (
        <>
            <div
                ref={ref}
                className={`tf-bars ${className}`}
                style={{height, gap}}
                onMouseMove={pick}
                onMouseLeave={() => setHover(null)}
                aria-hidden="true"
            >
                {data.map((d, i) => (
                    <i
                        key={i}
                        className={`${d.on ? 'on' : ''}${hover?.i === i ? ' hv' : ''}`}
                        style={{height: d.c > 0 ? `${Math.max(4, Math.sqrt(d.c / max) * 100)}%` : 0}}
                    />
                ))}
            </div>
            {h && hover && (
                <ChartTip
                    x={hover.x}
                    y={hover.y}
                    within={ref.current?.closest('.bb-fpanel, .bb-cal')}
                    title={h.tip.title}
                    rows={h.tip.rows}
                />
            )}
        </>
    );
}

/* ---------- 이름 목록 ---------- */

// 이름 목록 필터: 머리(전체 선택 · 고른 수) + 항목(체크 · 이름 · 거래 수 막대 · 거래 수)
export function CheckGroup({title, items, selected, onToggle, onAll, counts, render}: {
    title: string;
    items: string[];
    selected: string[];
    onToggle: (name: string, checked: boolean) => void;
    onAll: (checked: boolean) => void;
    counts?: Map<string, number>;
    render?: (name: string) => React.ReactNode;
}) {
    const picked = new Set(selected);
    const k = items.filter(i => picked.has(i)).length;
    const all = items.length > 0 && k === items.length;
    const some = k > 0 && k < items.length;
    const max = Math.max(1, ...items.map(i => counts?.get(i) ?? 0));

    return (
        <section className="tf-group">
            <label className="tf-group-h tf-check">
                <CheckBox checked={all} indeterminate={some} onChange={onAll} label={`${title} 전체`}/>
                <span className={`tf-group-t${all ? '' : ' on'}`}>{title}</span>
                <span className="tf-group-n num">{k} / {items.length}</span>
            </label>
            <div className="tf-opts" role="group" aria-label={title}>
                {items.map(name => {
                    const on = picked.has(name);
                    const c = counts?.get(name) ?? 0;
                    return (
                        <label key={name} className={`tf-opt tf-check${on ? '' : ' off'}`}>
                            <CheckBox checked={on} onChange={v => onToggle(name, v)}/>
                            <span className="tf-opt-name">{render ? render(name) : name}</span>
                            {counts && (
                                <>
                                    <span className="tf-opt-bar" aria-hidden="true"><i style={{width: `${c / max * 100}%`}}/></span>
                                    <span className="tf-opt-n num">{n(c)}</span>
                                </>
                            )}
                        </label>
                    );
                })}
            </div>
        </section>
    );
}

// 시각 · 보유 시간 머리: 이름(거르는 중이면 금색 점) + 초기화
export function GroupHead({title, active, onReset}: {
    title: string;
    active: boolean;
    onReset: () => void;
}) {
    return (
        <div className="tf-group-h">
            <span className={`tf-group-t${active ? ' on' : ''}`}>{title}</span>
            {active && <ResetFilterButton onClick={onReset} label={`${title} 초기화`}/>}
        </div>
    );
}

/* ---------- 시각 ---------- */

// 누름 → 뗌으로 여닫는 버튼 (기존 달력 · 고급 필터 버튼의 동작 그대로) + 키보드로 누를 때
export interface PressHandlers {
    onMouseDown: () => void;
    onMouseUp: () => void;
    onMouseLeave: () => void;
    onToggle: () => void;   // 키보드(Enter · Space)로 눌렀을 때
}

const press = ({onToggle, ...mouse}: PressHandlers) => ({
    ...mouse,
    // 마우스 클릭은 누름 · 뗌에서 이미 처리 (detail 0 = 키보드 · 보조 기기)
    onClick: (e: React.MouseEvent) => {
        if (e.detail === 0) {
            onToggle();
        }
    },
});

export interface RangeEnd {
    label: string;
    value: string;
    open: boolean;
    press: PressHandlers;
}

// 시작 · 종료 시각 (한 상자 안 두 줄)
export function TimeRangeBox({start, end}: { start: RangeEnd; end: RangeEnd }) {
    const row = (r: RangeEnd) => (
        <button
            type="button"
            className={`tf-range-end${r.open ? ' open' : ''}`}
            aria-expanded={r.open}
            aria-haspopup="dialog"
            {...press(r.press)}
        >
            <span className="tf-range-k">{r.label}</span>
            <span className="tf-range-v num">{r.value || '-'}</span>
            <CalendarIcon size={14} strokeWidth={1.75} className="tf-range-ic" aria-hidden="true"/>
        </button>
    );

    return (
        <div className="tf-range">
            {row(start)}
            {row(end)}
        </div>
    );
}

const pad = (v: number) => String(v).padStart(2, '0');
const ymd = (ms: number) => {
    const d = new Date(ms);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};

const DAY = 864e5;
const TIME_BINS = 72;

/**
 * 시각 분포: 데이터 처음 ~ 끝을 같은 길이 칸으로 나눈 거래 수 막대
 * - 시작 ~ 종료 범위에 걸친 칸은 금색, 바깥은 회색
 * - 아래 눈금: 기간이 길면 연도, 짧으면 월 · 일
 */
export function TimeDist({times, lo, hi, what}: {
    times: number[];        // 오름차순 ms
    lo?: number;
    hi?: number;
    what: string;           // '진입' | '청산'
}) {
    if (times.length === 0) {
        return null;
    }
    const t0 = times[0], t1 = times[times.length - 1];
    const span = Math.max(1, t1 - t0);
    const bins = span < 1000 ? 1 : TIME_BINS;
    const w = span / bins;
    const cnt = new Array(bins).fill(0);
    for (const t of times) {
        cnt[Math.min(bins - 1, Math.floor((t - t0) / w))]++;
    }
    const from = lo ?? -Infinity, to = hi ?? Infinity;
    const data: BarDatum[] = cnt.map((c, i) => {
        const a = t0 + i * w, b = a + w;
        return {
            c,
            on: b >= from && a <= to,
            tip: {
                title: ymd(a) === ymd(b - 1) ? ymd(a) : `${ymd(a)} ~ ${ymd(b - 1)}`,
                rows: [{label: `${what} 거래`, value: `${n(c)}건`}],
            },
        };
    });

    // 눈금: 연 · 월 · 일 경계 중 기간에 맞는 것 (최대 7개)
    const ticks: { at: number; text: string }[] = [];
    const s0 = new Date(t0);
    if (span >= 730 * DAY) {
        for (let y = s0.getUTCFullYear() + 1; Date.UTC(y, 0, 1) < t1; y++) {
            ticks.push({at: Date.UTC(y, 0, 1), text: String(y)});
        }
    } else if (span >= 60 * DAY) {
        for (let m = s0.getUTCMonth() + 1, y = s0.getUTCFullYear(); Date.UTC(y, m, 1) < t1; m++) {
            const d = new Date(Date.UTC(y, m, 1));
            ticks.push({at: d.getTime(), text: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`});
        }
    } else if (span >= 2 * DAY) {
        for (let t = Date.UTC(s0.getUTCFullYear(), s0.getUTCMonth(), s0.getUTCDate() + 1); t < t1; t += DAY) {
            const d = new Date(t);
            ticks.push({at: t, text: `${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`});
        }
    }
    const step = Math.ceil(ticks.length / 7);
    const shown = ticks.filter((_, i) => i % step === 0);

    return (
        <div className="tf-tdist">
            <Bars data={data} height={40} gap={1}/>
            <div className="tf-ticks num" aria-hidden="true">
                {shown.map(t => {
                    const p = (t.at - t0) / span * 100;
                    // 글자 반쪽이 상자 밖으로 나가는 가장자리 눈금은 뺌
                    return p < 4 || p > 96 ? null : <span key={t.at} style={{left: `${p}%`}}>{t.text}</span>;
                })}
            </div>
        </div>
    );
}

const WEEK = [1, 2, 3, 4, 5, 6, 0];
const WEEK_NAME = ['일', '월', '화', '수', '목', '금', '토'];

/**
 * 고급 필터 미리보기: 요일 · 시간별 거래 수 (고급 필터에서 뺀 값은 회색) + 고급 필터 버튼
 */
export function AdvPreview({week, hour, days, hours, what, children}: {
    week: number[];         // 요일(0 = 일)별 거래 수
    hour: number[];         // 시(0~23)별 거래 수
    days?: number[];        // 고급 필터에서 고른 요일
    hours?: number[];       // 고급 필터에서 고른 시
    what: string;
    children: React.ReactNode;
}) {
    const dSel = new Set(days ?? WEEK), hSel = new Set(hours ?? hour.map((_, i) => i));
    const dN = WEEK.filter(d => dSel.has(d)).length, hN = hour.filter((_, i) => hSel.has(i)).length;

    return (
        <div className="tf-pv">
            <div className="tf-pv-h">
                <span>요일</span>
                <span className={`num${dN < 7 ? ' on' : ''}`}>{dN} / 7</span>
            </div>
            <Bars
                height={26}
                gap={6}
                data={WEEK.map(d => ({
                    c: week[d] ?? 0,
                    on: dSel.has(d),
                    tip: {title: `${WEEK_NAME[d]}요일`, rows: [{label: `${what} 거래`, value: `${n(week[d] ?? 0)}건`}]},
                }))}
            />
            <div className="tf-pv-l week" aria-hidden="true">
                {WEEK.map(d => <span key={d} className={dSel.has(d) ? '' : 'off'}>{WEEK_NAME[d]}</span>)}
            </div>

            <div className="tf-pv-h">
                <span>시간</span>
                <span className={`num${hN < 24 ? ' on' : ''}`}>{hN} / 24</span>
            </div>
            <Bars
                height={26}
                gap={2}
                data={hour.map((c, i) => ({
                    c,
                    on: hSel.has(i),
                    tip: {title: `${pad(i)}시`, rows: [{label: `${what} 거래`, value: `${n(c)}건`}]},
                }))}
            />
            <div className="tf-pv-l hour num" aria-hidden="true">
                <span>0시</span><span>6시</span><span>12시</span><span>18시</span><span>23시</span>
            </div>
            {children}
        </div>
    );
}

// 고급 필터 열기 (오른쪽에 지금 고른 조건 요약)
export function AdvancedButton({open, summary, tip, handlers}: {
    open: boolean;
    summary: string;
    tip?: string;           // 여러 종류를 골랐을 때 종류별 개수
    handlers: PressHandlers;
}) {
    return (
        <button
            type="button"
            className={`tf-adv${open ? ' open' : ''}`}
            aria-expanded={open}
            aria-haspopup="dialog"
            {...press(handlers)}
        >
            <SlidersHorizontal size={14} strokeWidth={1.75} className="tf-adv-ic" aria-hidden="true"/>
            <span className="tf-adv-t">고급 필터</span>
            {/* 종류별 개수 툴팁은 요약 글자 위에 */}
            <span className={`tf-adv-sum${summary ? ' on' : ''}`}>
                <span data-tip={open ? undefined : tip}>{summary || '제한 없음'}</span>
            </span>
            <ChevronRight size={14} strokeWidth={1.75} className="tf-adv-ic" aria-hidden="true"/>
        </button>
    );
}

/* ---------- 수치 ---------- */

// 값 표기: $ · # 는 앞에, 나머지 단위는 뒤에 (음수 기호는 맨 앞)
export const withUnit = (text: string, unit?: string) => {
    const neg = text.startsWith('-');
    const body = neg ? text.slice(1) : text;
    const s = unit === '$' || unit === '#' ? `${unit}${body}` : `${body}${unit ?? ''}`;
    return neg ? `-${s}` : s;
};

// 짧은 수 (1.2K · 3.99M)
export const compactNum = (v: number) => {
    const a = Math.abs(v), s = v < 0 ? '-' : '';
    if (a >= 1e9) return `${s}${+(a / 1e9).toFixed(2)}B`;
    if (a >= 1e6) return `${s}${+(a / 1e6).toFixed(2)}M`;
    if (a >= 1e4) return `${s}${+(a / 1e3).toFixed(1)}K`;
    if (a >= 1e3) return `${s}${(+a.toFixed(1)).toLocaleString('en-US')}`;
    if (a >= 100) return `${s}${+a.toFixed(1)}`;
    if (a >= 1 || a === 0) return `${s}${+a.toFixed(2)}`;
    return `${s}${+a.toPrecision(3)}`;
};

const NUM_BINS = 24;

/**
 * 수치 분포 막대: 적은 수의 정수면 값마다 한 칸, 아니면 24칸
 * - 한 칸에 절반 넘게 몰리면 가운데를 넓혀 보는 비선형(asinh) 축 (가격 · 금액처럼 치우친 값)
 * - 최소 · 최대 입력 범위에 걸친 칸은 금색
 */
function NumDistView({values, lo, hi, unit, integer}: {
    values: number[];       // 오름차순
    lo?: number;
    hi?: number;
    unit?: string;
    integer?: boolean;
}) {
    if (values.length === 0) {
        return null;
    }
    const v0 = values[0], v1 = values[values.length - 1];
    const from = lo ?? -Infinity, to = hi ?? Infinity;
    const fmt = (v: number) => withUnit(compactNum(v), unit);
    const perInt = Boolean(integer) && v1 - v0 + 1 <= 30;

    let edges: number[];
    let fx = (v: number) => v, inv = (x: number) => x;
    if (perInt) {
        edges = Array.from({length: v1 - v0 + 2}, (_, i) => v0 + i);
    } else {
        const lin = new Array(NUM_BINS).fill(0), w = (v1 - v0) / NUM_BINS || 1;
        values.forEach(v => lin[Math.min(NUM_BINS - 1, Math.floor((v - v0) / w))]++);
        if (Math.max(...lin) > values.length / 2) {
            const abs = values.map(Math.abs).filter(a => a > 0).sort((a, b) => a - b);
            const s = abs.length ? abs[Math.floor(abs.length / 2)] : 1;
            fx = v => Math.asinh(v / s);
            inv = x => Math.sinh(x) * s;
        }
        const x0 = fx(v0), dx = (fx(v1) - x0) / NUM_BINS;
        edges = Array.from({length: NUM_BINS + 1}, (_, i) => i === NUM_BINS ? v1 : inv(x0 + i * dx));
        if (integer) {
            // 정수 항목: 경계를 정수로 올리고 겹치는 경계는 합침 (값이 들 수 없는 빈 칸이 생기지 않게)
            edges = [...new Set(edges.map((e, i) => i === 0 ? v0 : i === NUM_BINS ? v1 + 1 : Math.ceil(e)))];
        }
    }

    const bins = edges.length - 1;
    const cnt = new Array(bins).fill(0);
    let j = 0;
    for (const v of values) {
        while (j < bins - 1 && v >= edges[j + 1]) {
            j++;
        }
        cnt[j]++;
    }

    // 칸 이름: 정수 항목은 칸 안에 드는 정수 범위로 (5 ~ 5.97 이 아니라 5)
    const binName = (i: number) => {
        const a = edges[i], b = edges[i + 1], last = i === bins - 1;
        if (perInt) return fmt(a);
        if (!integer) return `${fmt(a)} ~ ${fmt(b)}`;
        const x = Math.ceil(a), y = last ? v1 : Math.ceil(b) - 1;
        return y <= x ? fmt(x) : `${fmt(x)} ~ ${fmt(y)}`;
    };

    const data: BarDatum[] = cnt.map((c, i) => {
        // 칸이 덮는 값: 정수 항목은 [a, 다음 경계 - 1]
        const a = edges[i], b = perInt ? a : integer ? edges[i + 1] - 1 : edges[i + 1];
        return {
            c,
            on: b >= from && a <= to,
            tip: {title: binName(i), rows: [{label: '거래', value: `${n(c)}건`}]},
        };
    });

    // 눈금 5개 (축이 비선형이면 그 축에서 같은 간격)
    const x0 = fx(v0), x1 = fx(v1);
    const ticks = [0, 0.25, 0.5, 0.75, 1].map(p => p === 0 ? v0 : p === 1 ? v1 : inv(x0 + (x1 - x0) * p));
    const labels = [...new Set(ticks.map(t => fmt(integer ? Math.round(t) : t)))];

    return (
        <div className="tf-ndist">
            <Bars data={data} height={44} gap={2}/>
            <div className="tf-ndist-l num" aria-hidden="true">
                {labels.map(t => <span key={t}>{t}</span>)}
            </div>
        </div>
    );
}

// 수치 필터 분포: 값 · 범위가 그대로면 다시 그리지 않음 (다른 필터를 바꿀 때 25개 분포가 매번 다시 그려지지 않게)
export const NumDist = memo(NumDistView);

/**
 * 수치 필터 한 줄: 접으면 이름 + 요약(데이터 범위 또는 입력한 조건), 펼치면 분포 + 최소 · 최대
 * - 입력칸은 접혀도 그대로 살아 있음 (입력 중인 값 · 커서 처리 유지)
 */
export function NumRow({label, active, summary, onReset, dist, children}: {
    label: string;
    active: boolean;
    summary: string;
    onReset: () => void;
    dist: React.ReactNode;
    children: React.ReactNode;
}) {
    const [open, setOpen] = useState(false);

    return (
        <section className={`tf-num${open ? ' open' : ''}`}>
            <button type="button" className="tf-num-h" aria-expanded={open} onClick={() => setOpen(o => !o)}>
                <span className={`tf-num-t${active ? ' on' : ''}`}>{label}</span>
                <span className={`tf-num-sum num${active ? ' on' : ''}`}>{summary}</span>
                <ChevronRight size={14} strokeWidth={1.75} className="tf-num-ic" aria-hidden="true"/>
            </button>
            <div className="tf-num-body" hidden={!open}>
                {dist}
                <div className="tf-num-in">
                    {children}
                    <span className="tf-num-rs">{active && <ResetFilterButton onClick={onReset} label={`${label} 초기화`}/>}</span>
                </div>
            </div>
        </section>
    );
}
