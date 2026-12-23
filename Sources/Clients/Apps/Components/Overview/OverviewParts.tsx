import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {textProbe} from '@/Components/Common/TextProbe';
import {useLogo} from '@/Contexts/LogoContext';
import {firstEntryDate, groupByTradeNumber, holdSecondsOf, parseDate, safeNumber} from '@/Components/Performance/Utils';

/**
 * 오버뷰 화면 조각 · 계산 도우미
 * - 숫자 표시 형식, 거래 목록에서 뽑는 보조 통계(연도별 수익률 · 드로우다운 흐름 · 월별 진입 · 심볼별 손익)
 * - 화면 모양만 담당하고 성과 지표 계산은 Performance 모듈 결과를 그대로 씀
 */

export const MINUS = '−';

// 숫자 → '1,234.56'
export const fmtNum = (v: number, digits = 2) =>
    Math.abs(v).toLocaleString('en-US', {minimumFractionDigits: digits, maximumFractionDigits: digits});

// 금액 (부호 선택) → '+$1,234.56' · '−$1,234.56'
export const fmtMoney = (v: number, sign = false, digits = 2) => {
    if (!isFinite(v)) {
        return '-';
    }

    const s = v < 0 ? MINUS : (sign && v > 0 ? '+' : '');
    return `${s}$${fmtNum(v, digits)}`;
};

// 큰 금액 줄임 → '$216.0M' · '$6.44K'
export const fmtCompact = (v: number, sign = false) => {
    if (!isFinite(v)) {
        return '-';
    }

    const a = Math.abs(v);
    const s = v < 0 ? MINUS : (sign && v > 0 ? '+' : '');
    const units: [number, string][] = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']];

    for (const [u, n] of units) {
        if (a >= u) {
            const x = a / u;
            return `${s}$${x.toFixed(x < 10 ? 2 : 1)}${n}`;
        }
    }

    return `${s}$${a.toFixed(2)}`;
};

// '12.34%' 같은 문자열 → 숫자 (실패 시 NaN)
export const pct = (v: string | number | undefined | null) =>
    typeof v === 'number' ? v : parseFloat(String(v ?? '').replace('%', '').replace(/,/g, ''));

// 퍼센트 → '+12.34%' (sign: 양수에 + 붙임)
export const fmtPct = (v: number, sign = false, digits = 2) => {
    if (!isFinite(v)) {
        return '-';
    }

    const s = v < 0 ? MINUS : (sign && v > 0 ? '+' : '');
    return `${s}${fmtNum(v, digits)}%`;
};

// 연도별 수익률처럼 폭이 큰 퍼센트 → 자릿수를 줄여서
export const fmtPctShort = (v: number) => {
    const a = Math.abs(v);
    if (a >= 999.5) {
        return `${v < 0 ? MINUS : '+'}${a >= 10000 ? Math.round(a / 1000).toLocaleString('en-US') : (a / 1000).toFixed(1)}K%`;
    }
    return fmtPct(v, true, a >= 100 ? 0 : 1);
};

export const tone = (v: number) => (v > 0 ? 'up' : v < 0 ? 'dn' : '');

const pad = (n: number) => String(n).padStart(2, '0');
export const fmtDate = (d: Date | null) => (d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : '-');
export const fmtDateTime = (d: Date | null) => (d ? `${fmtDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}` : '-');

/* ------------------------------------------------------------------ */
/* 거래 목록에서 뽑는 보조 통계                                         */
/* ------------------------------------------------------------------ */

export interface OverviewExtras {
    strategy: string;
    years: { year: number; ret: number; partial: boolean }[];
    drawdown: number[];          // 거래 순서대로 드로우다운(%) · 표시용으로 줄인 것
    equity: number[];            // 거래 순서대로 자금 · 표시용으로 줄인 것
    longestDown: { start: Date; end: Date } | null; // 최장 하락 구간 (하락 시작 ~ 저점, 성과 지표와 같은 정의)
    downCount: number;           // 하락 구간 수
    holdWin: number;             // 수익 거래 평균 보유 시간 (초)
    holdLoss: number;            // 손실 거래 평균 보유 시간 (초)
    mddTrough: Date | null;      // 최대 낙폭 저점
    mddRecovery: Date | null;    // 저점 이후 회복 시점 (없으면 null)
    months: number[];            // 월별 진입 횟수
    symbols: { name: string; count: number; wins: number; net: number }[];
    recent: any[];               // 최근 거래 (최신 먼저)
}

// 배열을 n개 이하로 고르게 골라 줄임 (자금 흐름용)
const pickEven = (arr: number[], n: number) => {
    if (arr.length <= n) {
        return arr;
    }

    const out: number[] = [];
    for (let i = 0; i < n; i++) {
        out.push(arr[Math.round(i * (arr.length - 1) / (n - 1))]);
    }

    return out;
};

// 최장 하락 구간: 성과 지표(DrawdownMetrics)와 같은 정의 — 드로우다운이 생긴 시점 ~ 그 구간의 가장 깊은 시점
const longestDownside = (actual: any[]) => {
    // 성과 지표의 드로우다운 하락 기간과 같은 정의: 직전 고점 시각 ~ 저점 시각 (분할 청산 줄 포함, 청산 시각 순)
    const sorted = actual
        .filter(t => safeNumber(t["거래 번호"]) !== 0)
        .map((t, i) => ({t, i, time: new Date(String(t["청산 시각"]))}))
        .sort((a, b) => a.time.getTime() - b.time.getTime() || a.i - b.i);

    let best: { start: Date; end: Date } | null = null;
    let count = 0;
    let peak: Date | null = firstEntryDate(actual);
    let start: Date | null = null;
    let end: Date | null = null;
    let depth = 0;

    sorted.forEach(({t, time}) => {
        const dd = safeNumber(t["드로우다운"]);
        if (dd > 0) {
            if (!start) {
                start = peak ?? time;
            }
            if (dd > depth) {
                depth = dd;
                end = time;
            }
            return;
        }

        if (start && end && depth > 0) {
            count += 1;
            if (!best || end.getTime() - start.getTime() > best.end.getTime() - best.start.getTime()) {
                best = {start, end};
            }
        }
        start = null;
        end = null;
        depth = 0;
        peak = time;
    });

    // 끝까지 회복하지 못한 구간
    if (start && end && depth > 0) {
        const s0: Date = start;
        const e0: Date = end;
        count += 1;
        if (!best || e0.getTime() - s0.getTime() > (best as { start: Date; end: Date }).end.getTime() - (best as { start: Date; end: Date }).start.getTime()) {
            best = {start: s0, end: e0};
        }
    }

    return {best: best as { start: Date; end: Date } | null, count};
};

// 배열을 n개 이하로 줄임 (구간마다 최댓값을 남겨 봉우리 보존)
const downsample = (arr: number[], n: number) => {
    if (arr.length <= n) {
        return arr;
    }

    const out: number[] = [];
    const step = arr.length / n;
    for (let i = 0; i < n; i++) {
        let m = 0;
        for (let j = Math.floor(i * step); j < Math.floor((i + 1) * step); j++) {
            m = Math.max(m, arr[j]);
        }
        out.push(m);
    }

    return out;
};

export const computeExtras = (trades: any[]): OverviewExtras | null => {
    if (!trades || trades.length <= 1) {
        return null;
    }

    const initial = safeNumber(trades[0]["현재 자금"]);
    const actual = trades.slice(1);

    // 연도별 수익률: 해당 연도 마지막 청산 시점 자금 ÷ 직전 연도 말 자금
    const years: OverviewExtras['years'] = [];
    let prevBal = initial;
    let curYear: number | null = null;
    let curBal = initial;
    const first = firstEntryDate(actual);
    const last = parseDate(String(actual[actual.length - 1]?.["청산 시각"]));

    const pushYear = (y: number) => {
        const partial = (first && y === first.getFullYear() && (first.getMonth() > 0 || first.getDate() > 1))
            || (last && y === last.getFullYear() && (last.getMonth() < 11 || last.getDate() < 31));
        years.push({year: y, ret: prevBal > 0 ? (curBal / prevBal - 1) * 100 : 0, partial: !!partial});
        prevBal = curBal;
    };

    // 드로우다운 흐름 · 최대 낙폭 저점 · 회복
    const dd: number[] = [];
    const eq: number[] = [initial];
    let maxDd = 0;
    let troughIdx = -1;

    // 월별 진입 횟수 (거래 번호 기준 한 번)
    const monthMap = new Map<number, number>();
    const seenEntry = new Set<number>();

    // 심볼별
    const symMap = new Map<string, { name: string; count: number; wins: number; net: number }>();
    const seenSym = new Set<string>();

    actual.forEach((t, i) => {
        const exit = parseDate(String(t["청산 시각"]));
        const bal = safeNumber(t["현재 자금"]);

        if (exit) {
            const y = exit.getFullYear();
            if (curYear !== null && y !== curYear) {
                pushYear(curYear);
                // 거래가 없던 연도는 0%로 채움
                for (let k = curYear + 1; k < y; k++) {
                    curBal = prevBal;
                    pushYear(k);
                }
            }
            curYear = y;
            curBal = bal;
        }

        const d = safeNumber(t["드로우다운"]);
        dd.push(d);
        eq.push(bal);
        if (d > maxDd) {
            maxDd = d;
            troughIdx = i;
        }

        const no = safeNumber(t["거래 번호"]);
        const entry = parseDate(String(t["진입 시각"]));
        if (entry && !seenEntry.has(no)) {
            seenEntry.add(no);
            const key = entry.getFullYear() * 12 + entry.getMonth();
            monthMap.set(key, (monthMap.get(key) || 0) + 1);
        }

        const name = String(t["심볼 이름"] ?? '-');
        const s = symMap.get(name) || {name, count: 0, wins: 0, net: 0};
        const net = safeNumber(t["순손익"]);
        s.net += net;
        // 분할 청산으로 같은 거래 번호가 여러 줄이면 한 번만 셈
        const key = `${name}#${no}`;
        if (!seenSym.has(key)) {
            seenSym.add(key);
            s.count += 1;
        }
        symMap.set(name, s);
    });

    if (curYear !== null) {
        pushYear(curYear);
    }

    // 심볼 승률: 거래 번호별 순손익 합으로 판단
    const tradeNet = new Map<string, number>();
    actual.forEach(t => {
        const key = `${t["심볼 이름"]}#${t["거래 번호"]}`;
        tradeNet.set(key, (tradeNet.get(key) || 0) + safeNumber(t["순손익"]));
    });
    tradeNet.forEach((v, key) => {
        const s = symMap.get(key.slice(0, key.lastIndexOf('#')));
        // 승패 기준은 앱 전체와 같게 순손익 0 이상 = 수익 거래
        if (s && v >= 0) {
            s.wins += 1;
        }
    });

    let mddTrough: Date | null = null;
    let mddRecovery: Date | null = null;
    if (troughIdx >= 0) {
        mddTrough = parseDate(String(actual[troughIdx]["청산 시각"]));
        for (let i = troughIdx + 1; i < actual.length; i++) {
            if (safeNumber(actual[i]["드로우다운"]) === 0) {
                mddRecovery = parseDate(String(actual[i]["청산 시각"]));
                break;
            }
        }
    }

    // 월별: 처음 ~ 마지막 달까지 빈 달 포함
    const keys = [...monthMap.keys()];
    const months: number[] = [];
    if (keys.length) {
        const lo = Math.min(...keys);
        const hi = Math.max(...keys);
        for (let k = lo; k <= hi; k++) {
            months.push(monthMap.get(k) || 0);
        }
    }

    const down = longestDownside(actual);

    // 수익 · 손실 거래 평균 보유 시간 (초): 성과 지표와 같은 기준 (거래 번호 단위, 순손익 합 0 이상 = 수익, 가장 오래 보유한 줄)
    const hold = {win: [0, 0], loss: [0, 0]};
    groupByTradeNumber(actual).forEach(g => {
        const sec = Math.max(...g.rows.map(t => holdSecondsOf(t) ?? -1));
        if (sec < 0) {
            return;
        }
        const k = g.pnl >= 0 ? hold.win : hold.loss;
        k[0] += sec;
        k[1] += 1;
    });

    return {
        strategy: String(actual[0]?.["전략 이름"] ?? ''),
        years,
        drawdown: downsample(dd, 160),
        equity: pickEven(eq, 160),
        longestDown: down.best,
        downCount: down.count,
        holdWin: hold.win[1] ? hold.win[0] / hold.win[1] : 0,
        holdLoss: hold.loss[1] ? hold.loss[0] / hold.loss[1] : 0,
        mddTrough,
        mddRecovery,
        months,
        symbols: [...symMap.values()].sort((a, b) => b.net - a.net),
        recent: actual.slice(-8).reverse()
    };
};

/* ------------------------------------------------------------------ */
/* 화면 조각                                                            */
/* ------------------------------------------------------------------ */

// 표시된 값 글자 → 숫자와 모양 ('+$1,234.56' · '12.34%' · '1,082회'). 기간 같은 다른 글자는 null
const readValue = (text: string) => {
    const m = text.match(/^([+−]?)(\$?)([\d,]+(?:\.(\d+))?)(%|회)?$/);
    return m && {
        v: (m[1] === MINUS ? -1 : 1) * parseFloat(m[3].replace(/,/g, '')),
        plus: m[1] === '+', cur: m[2], digits: m[4]?.length ?? 0, unit: m[5] ?? '',
    };
};

const ROLL_MS = 360;

/**
 * 칸에 맞춰 줄이는 값 글자 (기존 지표 카드 동작 그대로)
 * 원래 값이 넘치면 → 소수점을 뗀 값 → 그래도 넘치면 글자 크기를 1px씩 줄임 (최소 12px)
 * roll: 보고 있는 동안 값이 바뀌면(필터) 앞 값에서 새 값으로 짧게 굴러감. 처음 나타날 때는 바로 그 값
 */
export function FitValue({full, compact, className, roll}: { full: string; compact?: string; className?: string; roll?: boolean }) {
    const boxRef = useRef<HTMLDivElement | null>(null);
    const textRef = useRef<HTMLSpanElement | null>(null);
    const lastText = useRef('');
    const [fit, setFit] = useState<{ text: string; size: number | null }>({text: full, size: null});

    useLayoutEffect(() => {
        const el = textRef.current;
        const from = readValue(lastText.current);
        const to = readValue(fit.text);
        lastText.current = fit.text;
        if (!roll || !el || !from || !to || from.v === to.v || from.unit !== to.unit || from.cur !== to.cur
            || matchMedia('(prefers-reduced-motion: reduce)').matches) {
            return;
        }

        let raf = 0;
        const t0 = performance.now();
        const step = (now: number) => {
            const left = Math.pow(1 - Math.min(1, Math.max(0, now - t0) / ROLL_MS), 3);
            const v = to.v + (from.v - to.v) * left;
            el.textContent = left > 0
                ? `${v < 0 ? MINUS : to.plus && v > 0 ? '+' : ''}${to.cur}${fmtNum(v, to.digits)}${to.unit}`
                : fit.text;
            if (left > 0) {
                raf = requestAnimationFrame(step);
            }
        };
        step(t0);

        return () => cancelAnimationFrame(raf);
    }, [fit.text, roll]);

    useLayoutEffect(() => {
        const box = boxRef.current;
        if (!box) {
            return;
        }

        let lastW = -1;
        const measure = () => {
            const w = box.getBoundingClientRect().width; // 소수점 폭 (반올림하면 1px 안쪽 넘침을 놓침)
            if (w <= 0) {
                return; // 숨은 탭: 보일 때 다시 잼
            }
            lastW = w;

            const cs = getComputedStyle(box);
            const base = parseFloat(cs.fontSize);
            // 격리된 공용 span 에서 잼 (잴 때마다 문서 전체를 다시 배치하지 않게)
            // font 줄임 속성은 숫자 모양(tabular-nums)이 있으면 빈 문자열이 되므로 하나씩 옮김
            const probe = textProbe();
            probe.style.fontFamily = cs.fontFamily;
            probe.style.fontWeight = cs.fontWeight;
            probe.style.fontStyle = cs.fontStyle;
            probe.style.fontStretch = cs.fontStretch;
            probe.style.letterSpacing = cs.letterSpacing;

            const width = (text: string, size: number) => {
                probe.style.fontSize = `${size}px`;
                probe.textContent = text;
                return probe.getBoundingClientRect().width;
            };

            let text = full;
            let size = base;
            if (width(full, base) > w && compact) {
                text = compact;
            }
            while (width(text, size) > w && size > 12) {
                size -= 1;
            }

            setFit(prev => (prev.text === text && prev.size === (size === base ? null : size))
                ? prev
                : {text, size: size === base ? null : size});
        };

        measure();
        // 폭이 그대로인 크기 알림(관찰 시작 직후 한 번 오는 것 포함)은 다시 재지 않음
        const ro = new ResizeObserver(() => {
            if (box.getBoundingClientRect().width !== lastW) {
                measure();
            }
        });
        ro.observe(box);

        return () => ro.disconnect();
    }, [full, compact]);

    return (
        <div ref={boxRef} className={className} data-full={full} data-tip={fit.text !== full ? full : undefined}>
            <span ref={textRef} style={fit.size ? {fontSize: fit.size} : undefined}>{fit.text}</span>
        </div>
    );
}

// 심볼 로고 (불러오기 전엔 빈 원)
export function SymbolLogo({symbol}: { symbol: string }) {
    const {getLogoUrl} = useLogo();
    const [url, setUrl] = useState<string | null>(null);

    useEffect(() => {
        setUrl(getLogoUrl(symbol));
    }, [getLogoUrl, symbol]);

    return url
        ? <img className="ov-logo" src={url} alt="" aria-hidden="true"/>
        : <span className="ov-logo ph" aria-hidden="true"/>;
}

// 드로우다운 흐름 (위 0% → 아래 최대 낙폭)
export function DrawdownSpark({values}: { values: number[] }) {
    const path = useMemo(() => {
        if (values.length < 2) {
            return null;
        }

        const max = Math.max(...values, 0.0001);
        const n = values.length - 1;
        const pts = values.map((v, i) => `${(i / n) * 100},${(v / max) * 100}`);
        return {line: `M${pts.join(' L')}`, area: `M0,0 L${pts.join(' L')} L100,0 Z`, low: values.indexOf(max) / n * 100};
    }, [values]);

    if (!path) {
        return null;
    }

    return (
        <div className="ov-spark" aria-hidden="true">
            <svg viewBox="0 0 100 100" preserveAspectRatio="none">
                <linearGradient id="ov-fill-dn" x2="0" y2="1">
                    <stop offset="0" stopColor="#f5506a" stopOpacity="0.04"/>
                    <stop offset="1" stopColor="#f5506a" stopOpacity="0.26"/>
                </linearGradient>
                <path d={path.area} fill="url(#ov-fill-dn)"/>
                <path d={path.line} className="ov-spark-line dn" vectorEffect="non-scaling-stroke"/>
            </svg>
            {/* 최대 낙폭 저점 */}
            {path.low >= 0 && <i className="ov-spark-dot dn" style={{left: `${path.low}%`, top: '100%'}}/>}
        </div>
    );
}

// 자금 흐름 (시작 대비 100배 넘게 변하면 로그 눈금으로 모양을 살림)
export function EquitySpark({values, base}: { values: number[]; base: number }) {
    const path = useMemo(() => {
        const v = values.filter(x => x > 0);
        if (v.length < 2) {
            return null;
        }

        const lo0 = Math.min(...v);
        const hi0 = Math.max(...v);
        const log = hi0 / lo0 > 100;
        const f = (x: number) => (log ? Math.log10(x) : x);
        const lo = f(lo0);
        const hi = f(hi0);
        const span = hi - lo || 1;
        const n = v.length - 1;
        const y = (x: number) => 96 - ((f(x) - lo) / span) * 92;
        const pts = v.map((x, i) => `${(i / n) * 100},${y(x)}`);
        const baseY = base > 0 ? Math.min(Math.max(y(base), 0), 100) : 100;

        return {line: `M${pts.join(' L')}`, area: `M0,100 L${pts.join(' L')} L100,100 Z`, baseY, lastY: y(v[n])};
    }, [values, base]);

    if (!path) {
        return null;
    }

    return (
        <div className="ov-spark" aria-hidden="true">
            <svg viewBox="0 0 100 100" preserveAspectRatio="none">
                <linearGradient id="ov-fill-eq" x2="0" y2="1">
                    <stop offset="0" stopColor="#e9b84e" stopOpacity="0.28"/>
                    <stop offset="1" stopColor="#e9b84e" stopOpacity="0.02"/>
                </linearGradient>
                <path d={path.area} fill="url(#ov-fill-eq)"/>
                <line x1="0" x2="100" y1={path.baseY} y2={path.baseY} className="ov-spark-base" vectorEffect="non-scaling-stroke"/>
                <path d={path.line} className="ov-spark-line eq" vectorEffect="non-scaling-stroke"/>
            </svg>
            {/* 지금 자금 */}
            <i className="ov-spark-dot eq" style={{left: '100%', top: `${path.lastY}%`}}/>
        </div>
    );
}

// 두 값 비교 막대 (긴 쪽 기준 길이, 이름 · 값 한 줄 + 막대)
export function CompareBars({rows}: { rows: { k: string; v: string; n: number; t: string }[] }) {
    const max = Math.max(...rows.map(r => r.n), 0.0001);

    return (
        <div className="ov-cmp">
            {rows.map(r => (
                <div key={r.k} className="ov-cmp-row">
                    <span className="ov-cmp-k">{r.k}</span>
                    <div className="ov-meter" aria-hidden="true">
                        <i className={r.t} style={{width: `${Math.max(r.n / max * 100, 2)}%`}}/>
                    </div>
                    <span className="ov-cmp-v num">{r.v}</span>
                </div>
            ))}
        </div>
    );
}

// 월별 진입 횟수 막대
export function MonthBars({values}: { values: number[] }) {
    if (!values.length) {
        return null;
    }

    const max = Math.max(...values, 1);
    const w = 100 / values.length;

    return (
        <div className="ov-spark" aria-hidden="true">
            <svg viewBox="0 0 100 100" preserveAspectRatio="none">
                {/* 높은 막대일수록 끝이 밝음 */}
                <linearGradient id="ov-fill-bar" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" y2="100">
                    <stop offset="0" stopColor="#e9b84e" stopOpacity="0.95"/>
                    <stop offset="1" stopColor="#e9b84e" stopOpacity="0.38"/>
                </linearGradient>
                {values.map((v, i) => {
                    const h = Math.max((v / max) * 100, v > 0 ? 4 : 0);
                    return <rect key={i} x={i * w + w * 0.15} y={100 - h} width={w * 0.7} height={h} fill="url(#ov-fill-bar)"/>;
                })}
            </svg>
        </div>
    );
}

// 두 값 비율 막대 (승/패, 수익/손실)
export function SplitBar({a, b}: { a: number; b: number }) {
    const total = a + b;
    const pa = total > 0 ? (a / total) * 100 : 50;

    return (
        <div className="ov-split" aria-hidden="true">
            <i className="up" style={{flexBasis: `${pa}%`}}/>
            <i className="dn" style={{flexBasis: `${100 - pa}%`}}/>
        </div>
    );
}

// 샤프 지수 눈금 (0 ~ 3+)
export function SharpeGauge({value}: { value: number }) {
    const x = isFinite(value) ? Math.min(Math.max(value, 0), 3) / 3 * 100 : 0;

    return (
        <div className="ov-gauge" aria-hidden="true">
            <div className="ov-gauge-track">
                <i className="z1"/>
                <i className="z2"/>
                <i className="z3"/>
                <b style={{left: `${x}%`}}/>
            </div>
            <div className="ov-gauge-ticks">
                <span>0</span><span>1</span><span>2</span><span>3+</span>
            </div>
        </div>
    );
}
