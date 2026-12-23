import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {ChevronDown, Maximize2, X} from 'lucide-react';
import {
    BaselineSeries,
    ColorType,
    createChart,
    CrosshairMode,
    IChartApi,
    ISeriesApi,
    LineSeries,
    LineStyle,
    LineWidth,
    UTCTimestamp,
} from 'lightweight-charts';
import {attachPriceAxisShrink, axisLabelTop} from '@/Components/Common/ChartAxis';
import {swapChart} from '@/Components/Common/ChartSwap';
import {smoothWheel} from '@/Components/Common/SmoothScroll';
import Dropdown from '@/Components/Shell/Dropdown';
import {useFloat} from '@/Components/Shell/useFloat';
import {tip, type TipArea, TipData} from '@/Components/Common/Tooltip';
import {ChartTip, CtipRow} from '@/Components/Common/ChartTip';
import {Segmented} from '@/Components/StrategyEditor/EditorUI';
import '@/Components/StrategyEditor/StrategyEditor.css';

/* =================================================================
   성과 분석 공용 부품
   - 카드(제목 · 툴팁 · 조작 · 크게 보기), 화면에 가까워질 때만 그리기
   - 차트: 시계열 선(lightweight-charts), 막대(SVG), 칸 지도, 산점도(canvas)
   - 색 · 글꼴은 앱 토큰과 같은 값 (자산 곡선 차트와 같음)
   ================================================================= */

export const C = {
    font: "Geist, Pretendard, 'Noto Sans KR', system-ui, sans-serif",
    t1: '#f4f4f5',
    t2: '#c6c6cd',
    t3: '#9d9da7',
    t4: '#4a4a54',
    line: 'rgba(255, 255, 255, 0.07)',
    grid: 'rgba(255, 255, 255, 0.04)',
    // 0선 · 초기 자금선: 모든 차트 같은 색 · 실선 (점선은 최고 자금 · 기준값 · 추세 같은 참고선 전용)
    zero: 'rgba(255, 255, 255, 0.18)',
    cross: 'rgba(255, 255, 255, 0.28)',
    gold: '#e9b84e',
    gold2: '#f8d987',
    up: '#2fcb8c',
    dn: '#f5506a',
    pop: '#18181d',
    popLine: 'rgba(255, 255, 255, 0.12)',
    // 롱 · 숏 (손익 색과 겹치지 않게 청 · 자)
    long: '#5b9cf5',
    short: '#c084fc',
};

const MINUS = '−';

/* ---------- 숫자 ---------- */

export const sign = (v: number, plus = false) => (v < 0 ? MINUS : plus && v > 0 ? '+' : '');

export const fmtMoney = (v: number, plus = false) =>
    isFinite(v)
        ? `${sign(v, plus)}$${Math.abs(v).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`
        : '-';

// $216.0M · $12.3K · $950
export const fmtMoneyShort = (v: number, plus = false) => {
    if (!isFinite(v)) {
        return '-';
    }
    const a = Math.abs(v);
    for (const [u, k] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']] as [number, string][]) {
        if (a >= u) {
            const x = a / u;
            return `${sign(v, plus)}$${x.toFixed(x < 10 ? 2 : x < 100 ? 1 : 0)}${k}`;
        }
    }
    return `${sign(v, plus)}$${a.toLocaleString('en-US', {maximumFractionDigits: a < 10 ? 2 : 0})}`;
};

export const fmtPct = (v: number, plus = false, digits = 2) =>
    isFinite(v)
        ? `${sign(v, plus)}${Math.abs(v).toLocaleString('en-US', {
            minimumFractionDigits: Math.abs(v) >= 1000 ? 0 : digits,
            maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : digits,
        })}%`
        : '-';

export const fmtNum = (v: number, digits = 2) =>
    isFinite(v)
        ? `${sign(v)}${Math.abs(v).toLocaleString('en-US', {minimumFractionDigits: digits, maximumFractionDigits: digits})}`
        : v === Infinity ? '∞' : '-';

export const tone = (v: number) => (v > 0 ? 'up' : v < 0 ? 'dn' : '');

// 눈금: 보기 좋은 간격 (1 · 2 · 5 × 10ⁿ)
export const niceTicks = (min: number, max: number, count = 5) => {
    if (!isFinite(min) || !isFinite(max)) {
        return [0];
    }
    if (min === max) {
        const d = Math.abs(min) || 1;
        min -= d / 2;
        max += d / 2;
    }
    const raw = (max - min) / Math.max(count, 1);
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw) ?? 10 * p;
    const lo = Math.floor(min / step) * step;
    const hi = Math.ceil(max / step) * step;
    const out: number[] = [];
    for (let v = lo; v <= hi + step / 2; v += step) {
        out.push(Math.abs(v) < step / 1e6 ? 0 : v);
    }
    return out;
};

/* ---------- 거래 ---------- */

// 'YYYY-MM-DD HH:MM:SS' (UTC) → 초
export const utcSec = (s: unknown): number => {
    const m = String(s ?? '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000 : NaN;
};

// 시각 문자열 → '2024-06-02 11:56:00 (일)' (차트 축 · 툴팁 공통 형식)
export const withDow = (s: string) => {
    const t = utcSec(s);
    return isFinite(t) ? `${s.slice(0, 19)} (${'일월화수목금토'[new Date(t * 1000).getUTCDay()]})` : s;
};

export const num = (v: unknown) => {
    const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[$,%]/g, ''));
    return isFinite(n) ? n : 0;
};

export const isLong = (t: any) => t['진입 방향'] === '매수';

export interface Deal {
    no: number;
    pnl: number;            // 순손익 합 (분할 청산 합침)
    rate: number;           // 개별 순손익률 합
    totRate: number;        // 전체 순손익률 합
    entry: number;          // 첫 진입 시각 (초)
    exit: number;           // 마지막 청산 시각 (초)
    entryStr: string;
    exitStr: string;
    long: boolean;
    symbol: string;
    holdSec: number;        // 가장 긴 줄의 보유 시간 (초)
    holdStr: string;
    fee: number;            // 수수료 합 (진입 + 청산 + 강제 청산, 모든 줄)
    fundN: number;          // 펀딩 횟수 (줄 중 가장 많은 값, 성과 지표와 같음)
    fundSum: number;        // 펀딩비 합 (모든 줄)
    liq: number;            // 강제 청산된 줄 수
}

// 엔진 보유 시간 문자열 → 초 (엔진 단위: 1개월 = 30일, 1년 = 12개월, '0.5초' 같은 1초 미만 소수 있음)
const HOLD_UNITS: Record<string, number> = {년: 31104000, 개월: 2592000, 주: 604800, 일: 86400, 시간: 3600, 분: 60, 초: 1};
export const holdSeconds = (s: unknown) => {
    let x = 0;
    const re = /(\d+(?:\.\d+)?)\s*(년|개월|주|일|시간|분|초)/g;
    let m: RegExpExecArray | null;
    const str = String(s ?? '');
    while ((m = re.exec(str))) {
        x += +m[1] * HOLD_UNITS[m[2]];
    }
    return x;
};

// 거래 번호 단위로 묶기 (분할 청산은 1건) · 청산 시각 순
export const toDeals = (trades: any[]): Deal[] => {
    const map = new Map<number, Deal>();
    for (const t of trades) {
        const no = num(t['거래 번호']);
        if (no === 0) {
            continue;
        }
        const entry = utcSec(t['진입 시각']);
        const exit = utcSec(t['청산 시각']);
        // 보유 시간 = 청산 − 진입 (엔진 '보유 시간' 문자열은 큰 단위 두 개만 남아 아래 단위가 잘림)
        const hold = isFinite(entry) && isFinite(exit) ? Math.max(0, exit - entry) : holdSeconds(t['보유 시간']);
        let d = map.get(no);
        if (!d) {
            d = {
                no, pnl: 0, rate: 0, totRate: 0, entry, exit, entryStr: String(t['진입 시각']), exitStr: String(t['청산 시각']),
                long: isLong(t), symbol: String(t['심볼 이름'] ?? ''), holdSec: hold, holdStr: String(t['보유 시간'] ?? ''),
                fee: 0, fundN: 0, fundSum: 0, liq: 0,
            };
            map.set(no, d);
        }
        d.pnl += num(t['순손익']);
        d.rate += num(t['개별 순손익률']);
        d.totRate += num(t['전체 순손익률']);
        d.fee += num(t['진입 수수료']) + num(t['청산 수수료']) + num(t['강제 청산 수수료']);
        d.fundN = Math.max(d.fundN, num(t['펀딩 횟수']));
        d.fundSum += num(t['펀딩비']);
        if (String(t['청산 이름'] ?? '').includes('강제 청산')) {
            d.liq += 1;
        }
        if (entry < d.entry) {
            d.entry = entry;
            d.entryStr = String(t['진입 시각']);
        }
        if (exit > d.exit || !isFinite(d.exit)) {
            d.exit = exit;
            d.exitStr = String(t['청산 시각']);
        }
        if (hold > d.holdSec) {
            d.holdSec = hold;
            d.holdStr = String(t['보유 시간'] ?? '');
        }
    }
    return [...map.values()].sort((a, b) => a.exit - b.exit || a.no - b.no);
};

/* ---------- 화면 가까이 왔을 때만 그리기 ---------- */

export function useInView<T extends Element>(margin = '600px') {
    const ref = useRef<T | null>(null);
    const [seen, setSeen] = useState(false);
    useEffect(() => {
        if (seen || !ref.current) {
            return;
        }
        const io = new IntersectionObserver(es => {
            if (es.some(e => e.isIntersecting)) {
                setSeen(true);
                io.disconnect();
            }
        }, {rootMargin: margin});
        io.observe(ref.current);
        return () => io.disconnect();
    }, [seen, margin]);
    return {ref, seen};
}

// 요소 크기 (정수)
export function useSize<T extends HTMLElement>() {
    const ref = useRef<T | null>(null);
    const [size, setSize] = useState({w: 0, h: 0});
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) {
            return;
        }
        const ro = new ResizeObserver(() => setSize({w: Math.floor(el.clientWidth), h: Math.floor(el.clientHeight)}));
        ro.observe(el);
        setSize({w: Math.floor(el.clientWidth), h: Math.floor(el.clientHeight)});
        return () => ro.disconnect();
    }, []);
    return {ref, ...size};
}

/* ---------- 카드 ---------- */

export interface PaCardProps {
    id?: string;                // 구역 이동용 (머리 탭)
    title: string;
    tip?: TipData;
    sub?: React.ReactNode;      // 제목 옆 보조 글
    controls?: React.ReactNode;
    height?: number;            // 본문 높이 (기본: 두 칸 격자에서 짝이 맞도록 모든 카드 같은 값, 크게 보기에서는 창 높이)
    className?: string;
    children: (o: { expanded: boolean }) => React.ReactNode;
}

// 크게 보기: 같은 차트를 창 위 레이어에 새로 그림 (원래 자리는 같은 높이로 비워 둠)
//   본문이 컨테이너 쿼리 상자 안이라 고정 위치가 상자 기준이 되므로 레이어는 body 에 띄움
export const PA_CARD_H = 400;

export function PaCard({id, title, tip: tipData, sub, controls, height = PA_CARD_H, className, children}: PaCardProps) {
    const [expanded, setExpanded] = useState(false);
    const {shown, closing} = useFloat(expanded, 150);
    const {ref, seen} = useInView<HTMLDivElement>();

    useEffect(() => {
        if (!expanded) {
            return;
        }
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                setExpanded(false);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [expanded]);

    const head = (big: boolean) => (
        <header className="ov-card-h pa-card-h">
            <div className="ov-card-t">
                <h3 className={tipData ? 'has-tip' : undefined}
                    data-tip={tipData ? tip({t: title, ...tipData}) : undefined}>{title}</h3>
                {sub && <span className="num">{sub}</span>}
            </div>
            {controls && <div className="pa-ctrl">{controls}</div>}
            <button
                type="button"
                className="ov-chip pa-ib"
                aria-label={big ? '크게 보기 닫기' : '크게 보기'}
                data-tip={big ? '닫기 (Esc)' : '크게 보기'}
                onClick={() => setExpanded(!big)}
            >
                {big ? <X size={15} strokeWidth={1.75}/> : <Maximize2 size={14} strokeWidth={1.75}/>}
            </button>
        </header>
    );

    return (
        <section id={id ? `pa-${id}` : undefined} data-section={id} className={`ov-card pa-card${className ? ` ${className}` : ''}`}>
            {head(false)}
            <div ref={ref} className="pa-body" style={{height}}>
                {seen && !expanded && children({expanded: false})}
            </div>
            {shown && createPortal(
                <div className={`pa-max-back${closing ? ' closing' : ''}`} onMouseDown={e => e.target === e.currentTarget && setExpanded(false)}>
                    <section className={`ov-card pa-card pa-max${className ? ` ${className}` : ''}`} role="dialog" aria-label={title}>
                        {head(true)}
                        <div className="pa-body">{children({expanded: true})}</div>
                    </section>
                </div>,
                document.body
            )}
        </section>
    );
}

// 카드 머리 선택 (공용 드롭다운, 칩 모양)
export function PaSelect<T extends string>({value, options, onChange, label}: {
    value: T;
    options: { value: T; label: string }[];
    onChange: (v: T) => void;
    label: string;
}) {
    const cur = options.find(o => o.value === value);
    return (
        <Dropdown
            className="pa-dd"
            triggerClassName="ov-chip pa-sel"
            ariaLabel={label}
            align="right"
            value={value}
            options={options.map(o => ({value: o.value, label: o.label}))}
            onChange={onChange}
            renderTrigger={() => (
                <>
                    <i>{label}</i>
                    <span>{cur?.label ?? value}</span>
                    <ChevronDown size={14} strokeWidth={1.75} className="pa-chev"/>
                </>
            )}
        />
    );
}

// 머리 안 전환: 전략 에디터 · 성과 지표와 같은 공용 전환 버튼 (미끄러지는 선택 표시)
export const PaToggle = Segmented;

/* ---------- 휠: 페이지 스크롤 우선 (Ctrl + 휠만 차트) ---------- */

export const usePassWheel = (enabled: boolean) => useCallback((el: HTMLElement | null) => {
    if (!el || !enabled) {
        return;
    }
    el.addEventListener('wheel', e => {
        if (!e.ctrlKey) {
            e.stopPropagation();
            smoothWheel(e);   // 전파를 끊어 앱 전역 처리까지 안 가므로 여기서 부드러운 스크롤
        }
    }, {capture: true});
}, [enabled]);

/* ---------- 범례 (모든 카드: 제목 아래 한 줄, 표시 · 이름 · 값) ---------- */

export interface LegendItem {
    label: React.ReactNode;
    value?: string;
    color?: string;
    mark?: 'line' | 'dashed' | 'dot' | 'bar';
    tone?: string;          // 값 색 ('up' | 'dn')
}

export function PaLegend({items}: { items: LegendItem[] }) {
    return (
        <div className="pa-legend num" aria-live="off">
            {items.map((it, i) => (
                <span key={i}>
                    {it.color && <i className={it.mark && it.mark !== 'line' ? it.mark : undefined}
                                    style={it.mark === 'dashed' ? {borderTopColor: it.color} : {background: it.color}}/>}
                    <b>{it.label}</b>
                    {it.value !== undefined && <em className={it.tone || undefined}>{it.value}</em>}
                </span>
            ))}
        </div>
    );
}

// 범례 + 차트 (차트는 남은 높이를 채움)
export function PaStack({legend, children}: { legend: LegendItem[]; children: React.ReactNode }) {
    return (
        <div className="pa-lw">
            <PaLegend items={legend}/>
            <div className="pa-lw-chart">{children}</div>
        </div>
    );
}

/* ---------- 시계열 선 (lightweight-charts) ---------- */

export interface LineDef {
    key: string;
    label: string;
    color: string;
    data: { time: number; value: number }[];    // time: 초 (오름차순, 같은 초는 마지막 값)
    width?: number;
    dashed?: boolean;
}

// 같은 초 중복 제거 (마지막 값) · 정렬
const clean = (d: { time: number; value: number }[]) => {
    const m = new Map<number, number>();
    for (const p of d) {
        if (isFinite(p.time)) {
            m.set(p.time, p.value);
        }
    }
    return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([time, value]) => ({time: time as UTCTimestamp, value}));
};

/**
 * 세로축 최소 너비: 십자선 값 표시(.bb-axis-tip)가 축 안에 들어가도록
 * - 축 너비는 눈금 글자로만 정해져서, 눈금보다 긴 값(예: '1주 2일 3시간')이 나오면 표시가 그림 쪽으로 넘침
 * - 값 범위(위아래 여유 포함)를 고르게 훑어 가장 긴 표시 폭을 재고, 여백(좌우 8 + 테두리 2 + 축과 간격 2)을 더함
 */
let measureCtx: CanvasRenderingContext2D | null = null;
export const axisMinWidth = (values: number[], fmt: (v: number) => string) => {
    let lo = Infinity, hi = -Infinity;
    for (const v of values) {
        if (isFinite(v)) {
            lo = Math.min(lo, v);
            hi = Math.max(hi, v);
        }
    }
    if (!isFinite(lo)) {
        return 0;
    }
    const pad = (hi - lo || Math.abs(hi) || 1) * 0.3;
    lo -= pad;
    hi += pad;
    measureCtx = measureCtx ?? document.createElement('canvas').getContext('2d');
    if (!measureCtx) {
        return 0;
    }
    measureCtx.font = `500 12.5px ${C.font}`;
    let w = 0;
    for (let i = 0; i <= 200; i++) {
        w = Math.max(w, measureCtx.measureText(fmt(lo + (hi - lo) * i / 200)).width);
    }
    return Math.ceil(w) + 24;
};

// 십자선 시각: 2024-06-02 11:56:00 (일)  (UTC, 자산 곡선 차트와 같은 형식)
const fmtTime = (sec: number) => {
    const d = new Date(sec * 1000);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} (${'일월화수목금토'[d.getUTCDay()]})`;
};

export function LwLines({lines, format, axisFormat, expanded, zero = false, baseline}: {
    lines: LineDef[];
    format: (v: number) => string;              // 범례 · 십자선 값
    axisFormat?: (v: number) => string;         // 축 눈금
    expanded: boolean;
    zero?: boolean;                             // 0 기준선
    baseline?: { value: number; label: string }; // 점선 기준값 (예: 전체 평균)
}) {
    const box = useRef<HTMLDivElement | null>(null);
    const priceLab = useRef<HTMLDivElement | null>(null);
    const timeLab = useRef<HTMLDivElement | null>(null);
    const chartRef = useRef<IChartApi | null>(null);
    const seriesRef = useRef<ISeriesApi<'Line' | 'Baseline'>[]>([]);
    const [hover, setHover] = useState<{ vals: (number | null)[]; time: number; x: number; y: number; area: TipArea } | null>(null);
    const passWheel = usePassWheel(!expanded);

    const last = useMemo(() => lines.map(l => (l.data.length ? l.data[l.data.length - 1].value : null)), [lines]);

    useEffect(() => {
        const el = box.current;
        if (!el) {
            return;
        }
        const fmt = axisFormat ?? format;
        const cleaned = lines.map(l => clean(l.data));
        const chart = createChart(el, {
            autoSize: true,
            layout: {
                background: {type: ColorType.Solid, color: 'transparent'},
                textColor: C.t3,
                fontSize: 12,
                fontFamily: C.font,
                attributionLogo: false,
            },
            grid: {vertLines: {visible: false}, horzLines: {color: C.grid}},
            leftPriceScale: {visible: true, borderColor: C.line, scaleMargins: {top: 0.12, bottom: 0.08}, entireTextOnly: true},
            rightPriceScale: {visible: false},
            timeScale: {borderColor: C.line, timeVisible: false, fixLeftEdge: true, fixRightEdge: true, lockVisibleTimeRangeOnResize: true},
            crosshair: {
                mode: CrosshairMode.Normal,
                // 축 값 표시는 차트 기본 대신 앱 툴팁 모양 (아래 HTML 표시)
                vertLine: {color: C.cross, width: 1, style: LineStyle.Dashed, labelVisible: false},
                horzLine: {color: C.cross, width: 1, style: LineStyle.Dashed, labelVisible: false},
            },
            localization: {priceFormatter: fmt},
        });
        chartRef.current = chart;
        attachPriceAxisShrink(chart); // 축 초기화 후 너비 복구 (요소와 함께 해제)
        // 선 뒤의 옅은 빛: 모든 선보다 먼저 추가해야 뒤에 그려짐
        lines.forEach((l, i) => !l.dashed && chart.addSeries(LineSeries, {
            color: `${l.color}20`,
            lineWidth: 7 as LineWidth,      // 형식은 4까지지만 그리는 폭에는 제한이 없음
            priceScaleId: 'left',
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
        }).setData(cleaned[i]));
        seriesRef.current = lines.map((l, i) => {
            const common = {
                lineWidth: (l.width ?? 2) as LineWidth,
                lineStyle: l.dashed ? LineStyle.Dashed : LineStyle.Solid,
                priceScaleId: 'left',
                priceLineVisible: false,
                lastValueVisible: false,
                crosshairMarkerRadius: 3,
                crosshairMarkerBorderColor: C.pop,
            };
            // 기준값이 있는 선 하나: 기준보다 위는 금빛, 아래는 회색으로 채움
            const s = baseline && isFinite(baseline.value) && lines.length === 1
                ? chart.addSeries(BaselineSeries, {
                    ...common,
                    baseValue: {type: 'price', price: baseline.value},
                    topLineColor: l.color,
                    bottomLineColor: l.color,
                    topFillColor1: 'rgba(233, 184, 78, 0.24)',
                    topFillColor2: 'rgba(233, 184, 78, 0.03)',
                    bottomFillColor1: 'rgba(157, 157, 167, 0.02)',
                    bottomFillColor2: 'rgba(157, 157, 167, 0.16)',
                })
                : chart.addSeries(LineSeries, {...common, color: l.color});
            s.setData(cleaned[i]);
            return s;
        });
        chart.priceScale('left').applyOptions({minimumWidth: axisMinWidth(cleaned.flat().map(p => p.value), fmt)});
        const first = seriesRef.current[0];
        if (first && zero) {
            first.createPriceLine({price: 0, color: C.zero, lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: false});
        }
        if (first && baseline && isFinite(baseline.value)) {
            first.createPriceLine({
                price: baseline.value, color: C.gold, lineWidth: 1, lineStyle: LineStyle.Dashed,
                axisLabelVisible: true, axisLabelColor: C.pop, axisLabelTextColor: C.gold, title: '',
            });
        }
        chart.timeScale().fitContent();

        chart.subscribeCrosshairMove(p => {
            const pl = priceLab.current, tl = timeLab.current;
            if (!p.time || !p.seriesData || !p.point) {
                setHover(null);
                pl && (pl.style.display = 'none');
                tl && (tl.style.display = 'none');
                return;
            }
            // 십자선 축 값 (자산 곡선 차트와 같은 자리 · 형식)
            const psW = chart.priceScale('left').width();
            const tsH = chart.timeScale().height();
            const price = seriesRef.current[0]?.coordinateToPrice(p.point.y);
            if (pl && price !== null && price !== undefined) {
                pl.textContent = fmt(price);
                pl.style.display = 'block';
                pl.style.top = `${axisLabelTop(p.point.y, pl.offsetHeight, 0, el.clientHeight - tsH)}px`;
                pl.style.left = `${Math.round(Math.max(0, psW - pl.offsetWidth - 2))}px`;
            }
            if (tl) {
                tl.textContent = fmtTime(p.time as number);
                tl.style.display = 'block';
                const x = psW + p.point.x - tl.offsetWidth / 2;
                tl.style.left = `${Math.round(Math.max(psW, Math.min(el.clientWidth - tl.offsetWidth, x)))}px`;
                tl.style.top = `${Math.round(Math.min(el.clientHeight - tl.offsetHeight, el.clientHeight - tsH + Math.max(0, (tsH - tl.offsetHeight) / 2)))}px`;
            }
            // 그 시각에 점이 없는 선은 그때까지의 마지막 값 (누적 곡선이 '-' 로 비지 않게)
            const t = p.time as number;
            const vals = seriesRef.current.map((s, i) => {
                const d = p.seriesData.get(s) as { value?: number } | undefined;
                if (d && typeof d.value === 'number') {
                    return d.value;
                }
                const arr = cleaned[i];
                let lo = 0, hi = arr.length - 1, at = -1;
                while (lo <= hi) {
                    const mid = (lo + hi) >> 1;
                    if (arr[mid].time <= t) {
                        at = mid;
                        lo = mid + 1;
                    } else {
                        hi = mid - 1;
                    }
                }
                return at >= 0 ? arr[at].value : null;
            });
            setHover({vals, time: t, x: psW + p.point.x, y: p.point.y, area: {l: psW, t: 0, r: el.clientWidth, b: el.clientHeight - tsH}});
        });

        return () => {
            swapChart(el, chart);
            chart.remove();
            chartRef.current = null;
            seriesRef.current = [];
        };
    }, [lines, format, axisFormat, zero, baseline]);

    return (
        <div ref={passWheel} className="pa-lw">
            {/* 범례는 마지막 값 고정 (마우스를 올린 자리의 값은 차트 값 툴팁) */}
            <PaLegend items={[
                ...lines.map((l, i) => ({
                    label: l.label, color: l.color, mark: (l.dashed ? 'dashed' : 'line') as LegendItem['mark'],
                    value: last[i] === null ? '-' : format(last[i] as number),
                })),
                ...(baseline && isFinite(baseline.value)
                    ? [{label: baseline.label, color: C.gold, mark: 'dashed' as const, value: format(baseline.value)}] : []),
            ]}/>
            <div className="pa-lw-chart">
                <div ref={box} className="pa-lw-canvas"/>
                <div ref={priceLab} className="bb-axis-tip pa-axis-lab" style={{display: 'none'}}/>
                <div ref={timeLab} className="bb-axis-tip pa-axis-lab" style={{display: 'none'}}/>
                {hover && (
                    <ChartTip x={hover.x} y={hover.y} area={hover.area} title={fmtTime(hover.time)}
                              rows={[
                                  ...lines.map((l, i) => ({
                                      label: l.label, color: l.color,
                                      value: hover.vals[i] === null ? '-' : format(hover.vals[i] as number),
                                  })),
                                  ...(baseline && isFinite(baseline.value)
                                      ? [{label: baseline.label, color: C.gold, value: format(baseline.value)}] : []),
                              ]}/>
                )}
            </div>
        </div>
    );
}

/* ---------- 막대 (SVG) ---------- */

export interface BarDatum {
    label: string;
    value: number;
    rows: CtipRow[];        // 차트 값 툴팁 줄
}

const PAD = {l: 64, r: 8, t: 12, b: 28};

export function Bars({data, axisFormat}: { data: BarDatum[]; axisFormat: (v: number) => string }) {
    const {ref, w, h} = useSize<HTMLDivElement>();
    const [hover, setHover] = useState<{ i: number; x: number; y: number } | null>(null);
    const vals = data.map(d => d.value);
    const ticks = niceTicks(Math.min(0, ...vals), Math.max(0, ...vals), Math.max(3, Math.floor(h / 70)));
    const lo = ticks[0], hi = ticks[ticks.length - 1];
    const iw = Math.max(0, w - PAD.l - PAD.r), ih = Math.max(0, h - PAD.t - PAD.b);
    const y = (v: number) => PAD.t + (hi === lo ? ih / 2 : ((hi - v) / (hi - lo)) * ih);
    const step = data.length ? iw / data.length : 0;
    const bw = Math.max(1, Math.min(36, step * 0.66));
    // 글자가 겹치지 않게 x 이름 건너뛰기
    const every = Math.max(1, Math.ceil(46 / Math.max(step, 1)));

    return (
        <div ref={ref} className="pa-svg" onMouseLeave={() => setHover(null)}
             onMouseMove={e => !(e.target as Element).classList?.contains('pa-hit') && setHover(null)}>
            {w > 0 && h > 0 && (
                <svg width={w} height={h} role="img" style={{'--y0': `${Math.round(y(0))}px`} as React.CSSProperties}>
                    {/* 막대: 0에서 멀수록 진함 */}
                    <linearGradient id="pa-fill-up" x2="0" y2="1">
                        <stop offset="0" stopColor={C.up}/>
                        <stop offset="1" stopColor={C.up} stopOpacity="0.5"/>
                    </linearGradient>
                    <linearGradient id="pa-fill-dn" x2="0" y2="1">
                        <stop offset="0" stopColor={C.dn} stopOpacity="0.5"/>
                        <stop offset="1" stopColor={C.dn}/>
                    </linearGradient>
                    {ticks.map(t => (
                        <g key={t}>
                            <line x1={PAD.l} x2={w - PAD.r} y1={Math.round(y(t)) + 0.5} y2={Math.round(y(t)) + 0.5}
                                  stroke={t === 0 ? C.zero : C.grid}/>
                            <text x={PAD.l - 10} y={Math.round(y(t))} dy="0.35em" textAnchor="end" className="pa-ax">{axisFormat(t)}</text>
                        </g>
                    ))}
                    {data.map((d, i) => {
                        const cx = PAD.l + step * (i + 0.5);
                        const y0 = Math.round(y(0));
                        const bh = d.value === 0 ? 0 : Math.max(1, Math.abs(Math.round(y(d.value)) - y0));
                        return (
                            <g key={d.label} className={`pa-bar${hover?.i === i ? ' on' : ''}`}>
                                <rect className="pa-hit" x={PAD.l + step * i} y={PAD.t} width={step} height={ih}
                                      onMouseMove={e => {
                                          const r = ref.current!.getBoundingClientRect();
                                          setHover({i, x: e.clientX - r.left, y: e.clientY - r.top});
                                      }}/>
                                {/* 위 · 아래 막대를 늘 함께 두어, 부호가 바뀌면 한쪽이 0으로 줄고 다른 쪽이 0에서 자람 */}
                                <rect className="pa-v" x={cx - bw / 2} y={d.value > 0 ? y0 - bh : y0} width={bw}
                                      height={d.value > 0 ? bh : 0} rx={Math.min(2, bw / 4)} fill="url(#pa-fill-up)"/>
                                <rect className="pa-v" x={cx - bw / 2} y={y0} width={bw}
                                      height={d.value < 0 ? bh : 0} rx={Math.min(2, bw / 4)} fill="url(#pa-fill-dn)"/>
                                {i % every === 0 && (
                                    <text x={cx} y={h - 8} textAnchor="middle" className="pa-ax">{d.label}</text>
                                )}
                            </g>
                        );
                    })}
                </svg>
            )}
            {hover && data[hover.i] && (
                <ChartTip x={hover.x} y={hover.y} area={{l: 0, t: 0, r: w, b: h}}
                          title={data[hover.i].label} rows={data[hover.i].rows}/>
            )}
        </div>
    );
}
