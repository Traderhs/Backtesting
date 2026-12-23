import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
    BarDatum,
    Bars,
    C,
    Deal,
    fmtMoney,
    fmtMoneyShort,
    fmtPct,
    LineDef,
    LwLines,
    niceTicks,
    PaCard,
    PaSelect,
    PaStack,
    PaToggle,
    LegendItem,
    tone,
    useSize,
    withDow,
} from './PlotParts';
import {ChartTip, CtipRow} from '@/Components/Common/ChartTip';
import {openTradeMenu} from '@/Components/Common/TradeLink';
import {Acc, accAdd, emptyAcc, METRICS, metricAxisFormat, metricFormat, ROLL_METRICS} from './PlotMetrics';
import {TIPS} from './PlotTips';
import {formatDuration} from '@/Components/Performance/Utils';

const dur = (sec: number) => formatDuration(new Date(0), new Date(Math.round(sec) * 1000));

/* =================================================================
   성과 분석 구역들
   - 방향별 누적 손익 (신규) · 시점별 순손익 · 롤링 성과 (신규) · 보유 시간 분포
   - 모든 값은 거래 번호 단위 (분할 청산은 합쳐 1건), 시각은 UTC 기준
   ================================================================= */

/* ---------- 방향별 누적 손익 ---------- */

// 서식 함수는 고정 (매번 새 함수를 넘기면 차트가 다시 만들어져 탭을 오갈 때 깜빡임)
const fmtSideValue = (v: number) => fmtMoney(v, true);
const fmtSideAxis = (v: number) => fmtMoneyShort(v);

export function SideCurveCard({deals}: { deals: Deal[] }) {
    const lines = useMemo<LineDef[]>(() => {
        const start = Math.min(...deals.map(d => d.entry).filter(isFinite));
        const mk = (f: (d: Deal) => boolean) => {
            let acc = 0;
            const out = isFinite(start) ? [{time: start, value: 0}] : [];
            for (const d of deals) {
                if (f(d)) {
                    acc += d.pnl;
                    out.push({time: d.exit, value: acc});
                }
            }
            return out;
        };
        return [
            {key: 'all', label: '전체', color: C.gold, data: mk(() => true)},
            {key: 'long', label: '롱', color: C.long, data: mk(d => d.long), width: 2},
            {key: 'short', label: '숏', color: C.short, data: mk(d => !d.long), width: 2},
        ];
    }, [deals]);

    return (
        <PaCard
            id="side-pnl"
            title="방향별 누적 손익"
            tip={TIPS.side}
        >
            {({expanded}) => (
                <LwLines lines={lines} expanded={expanded} zero
                         format={fmtSideValue} axisFormat={fmtSideAxis}/>
            )}
        </PaCard>
    );
}

/* ---------- 시점별 순손익 ---------- */

type TimeRef = '진입 시각' | '청산 시각';
type Period = '연도별' | '월별' | '일별' | '요일별' | '시간별' | '분별' | '초별';
const PERIODS: Period[] = ['연도별', '월별', '일별', '요일별', '시간별', '분별', '초별'];
const DOW = ['월', '화', '수', '목', '금', '토', '일'];

// 시각 문자열에서 바로 꺼냄 (UTC 기준 그대로)
const parts = (s: string) => {
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
    if (!m) {
        return null;
    }
    const [y, mo, d, h, mi, se] = m.slice(1).map(Number);
    const dow = (new Date(Date.UTC(y, mo - 1, d)).getUTCDay() + 6) % 7;   // 월 = 0
    return {y, mo, d, h, mi, se, dow};
};

// 막대 툴팁 줄 (값 · 표시 형식은 롤링 · 심볼별과 같은 지표 정의)
const bucketRows = (b: Acc): CtipRow[] => ['순손익 합계', '평균 전체 순손익률', '진입 횟수', '승률', '손익비'].map(m => {
    const v = METRICS[m].value(b);
    return {
        label: m,
        value: v === null || !isFinite(v) ? '-' : metricFormat(m)(v),
        tone: METRICS[m].signed && v !== null ? tone(v) : undefined,
    };
});

export function PnlByTimeCard({deals}: { deals: Deal[] }) {
    const [ref, setRef] = useState<TimeRef>('진입 시각');
    const [period, setPeriod] = useState<Period>('일별');

    const data = useMemo<BarDatum[]>(() => {
        const map = new Map<number, Acc>();
        let years: number[] = [];
        for (const d of deals) {
            const p = parts(ref === '진입 시각' ? d.entryStr : d.exitStr);
            if (!p) {
                continue;
            }
            const k = {연도별: p.y, 월별: p.mo, 일별: p.d, 요일별: p.dow, 시간별: p.h, 분별: p.mi, 초별: p.se}[period];
            const b = map.get(k) ?? emptyAcc();
            accAdd(b, d);
            map.set(k, b);
            years.push(p.y);
        }
        years = [...new Set(years)];
        const keys = {
            연도별: years.length ? Array.from({length: Math.max(...years) - Math.min(...years) + 1}, (_, i) => Math.min(...years) + i) : [],
            월별: Array.from({length: 12}, (_, i) => i + 1),
            일별: Array.from({length: 31}, (_, i) => i + 1),
            요일별: Array.from({length: 7}, (_, i) => i),
            시간별: Array.from({length: 24}, (_, i) => i),
            분별: Array.from({length: 60}, (_, i) => i),
            초별: Array.from({length: 60}, (_, i) => i),
        }[period];
        const label = (k: number) => ({
            연도별: `${k}년`, 월별: `${k}월`, 일별: `${k}일`, 요일별: `${DOW[k]}요일`, 시간별: `${k}시`, 분별: `${k}분`, 초별: `${k}초`,
        }[period]);
        return keys.map(k => {
            const b = map.get(k) ?? emptyAcc();
            return {label: label(k), value: b.sumPnl, rows: bucketRows(b)};
        });
    }, [deals, ref, period]);

    return (
        <PaCard
            id="profit-loss-comparison"
            title="시점별 순손익"
            tip={TIPS.byTime}
            controls={<>
                <PaToggle label="기준 시각" value={ref} onChange={setRef}
                          options={[{value: '진입 시각', label: '진입'}, {value: '청산 시각', label: '청산'}]}/>
                <PaSelect label="단위" value={period} onChange={setPeriod}
                          options={PERIODS.map(p => ({value: p, label: p}))}/>
            </>}
        >
            {() => (
                <PaStack legend={(() => {
                    // 합계 · 가장 높은 칸 · 가장 낮은 칸
                    const sum = data.reduce((a, d) => a + d.value, 0);
                    const hi = data.reduce<BarDatum | null>((a, d) => (!a || d.value > a.value ? d : a), null);
                    const lo = data.reduce<BarDatum | null>((a, d) => (!a || d.value < a.value ? d : a), null);
                    return [
                        {label: '합계', value: fmtMoney(sum, true)},
                        ...(hi ? [{label: `최고 ${hi.label}`, value: fmtMoney(hi.value, true), color: hi.value >= 0 ? C.up : C.dn, mark: 'bar' as const}] : []),
                        ...(lo ? [{label: `최저 ${lo.label}`, value: fmtMoney(lo.value, true), color: lo.value >= 0 ? C.up : C.dn, mark: 'bar' as const}] : []),
                    ];
                })()}>
                    <Bars data={data} axisFormat={v => fmtMoneyShort(v)}/>
                </PaStack>
            )}
        </PaCard>
    );
}

/* ---------- 보유 시간 분포 (산점도) ---------- */

type YMetric = '순손익' | '개별 순손익률' | '전체 순손익률';
const yOf = (d: Deal, k: YMetric) => (k === '순손익' ? d.pnl : k === '개별 순손익률' ? d.rate : d.totRate);

const TIME_TICKS: [number, string][] = [
    ...[1, 5, 15, 30].map(s => [s, `${s}초`] as [number, string]),
    ...[1, 5, 15, 30].map(m => [m * 60, `${m}분`] as [number, string]),
    ...[1, 2, 4, 8, 12].map(h => [h * 3600, `${h}시간`] as [number, string]),
    ...[1, 2, 4].map(d => [d * 86400, `${d}일`] as [number, string]),
    ...[1, 2].map(w => [w * 604800, `${w}주`] as [number, string]),
    ...[1, 2, 3, 6].map(mo => [mo * 2592000, `${mo}개월`] as [number, string]),
    ...[1, 2, 5].map(y => [y * 31536000, `${y}년`] as [number, string]),
];

const SP = {l: 68, r: 12, t: 12, b: 30};

function Scatter({deals, y: yKey}: { deals: Deal[]; y: YMetric }) {
    const {ref, w, h} = useSize<HTMLDivElement>();
    const canvas = useRef<HTMLCanvasElement | null>(null);
    const drawnRef = useRef<{ box: string; at: Map<number, [number, number]> } | null>(null);   // 지금 그려진 점 자리 (거래 번호별)
    const [hover, setHover] = useState<{ d: Deal; x: number; y: number; mx: number; my: number } | null>(null);

    const model = useMemo(() => {
        const nz = deals.map(d => d.holdSec).filter(s => s > 0);
        const minNz = nz.length ? Math.min(...nz) : 1;
        const zeroX = minNz / 2;    // 같은 봉 거래(0초)는 가장 짧은 보유 시간의 절반 자리에
        const pts = deals.map(d => ({
            d,
            lx: Math.log10(d.holdSec > 0 ? d.holdSec : zeroX),
            v: yOf(d, yKey),
        }));
        const lxs = pts.map(p => p.lx), vs = pts.map(p => p.v);
        let x0 = Math.min(...lxs), x1 = Math.max(...lxs);
        const pad = (x1 - x0 || 1) * 0.04;
        x0 -= pad;
        x1 += pad;
        const yt = niceTicks(Math.min(0, ...vs), Math.max(0, ...vs), 5);
        // 추세선: y = a + b·log₁₀(보유 시간) 최소제곱
        const n = pts.length;
        const mx = lxs.reduce((a, b) => a + b, 0) / n, my = vs.reduce((a, b) => a + b, 0) / n;
        let sxy = 0, sxx = 0;
        for (const p of pts) {
            sxy += (p.lx - mx) * (p.v - my);
            sxx += (p.lx - mx) ** 2;
        }
        const slope = sxx > 0 ? sxy / sxx : 0;
        return {pts, x0, x1, yt, slope, icpt: my - slope * mx, hasZero: nz.length < deals.length, zeroX};
    }, [deals, yKey]);

    const iw = Math.max(0, w - SP.l - SP.r), ih = Math.max(0, h - SP.t - SP.b);
    const y0 = model.yt[0], y1 = model.yt[model.yt.length - 1];
    const sx = (lx: number) => SP.l + ((lx - model.x0) / (model.x1 - model.x0 || 1)) * iw;
    const sy = (v: number) => SP.t + ((y1 - v) / (y1 - y0 || 1)) * ih;

    useEffect(() => {
        const cv = canvas.current;
        if (!cv || !w || !h) {
            return;
        }
        const dpr = window.devicePixelRatio || 1;
        cv.width = w * dpr;
        cv.height = h * dpr;
        const g = cv.getContext('2d')!;
        g.setTransform(dpr, 0, 0, dpr, 0, 0);

        // 값 · 필터를 바꾸면 점이 앞 자리에서 새 자리로 옮겨 가고 새 점은 나타남 (크기가 바뀐 경우는 바로 그 자리)
        const box = `${w}x${h}`;
        const from = drawnRef.current?.box === box ? drawnRef.current.at : null;
        const draw = (k: number) => {
            const at = new Map<number, [number, number]>();
            g.clearRect(0, 0, w, h);
            // 점: 겹친 곳이 진해지도록 반투명
            for (const p of model.pts) {
                const old = from?.get(p.d.no);
                const x = sx(p.lx), y = sy(p.v);
                const px = old ? old[0] + (x - old[0]) * k : x, py = old ? old[1] + (y - old[1]) * k : y;
                at.set(p.d.no, [px, py]);
                g.globalAlpha = old ? 1 : k;
                g.fillStyle = p.v >= 0 ? 'rgba(47, 203, 140, 0.55)' : 'rgba(245, 80, 106, 0.55)';
                g.beginPath();
                g.arc(px, py, 3, 0, Math.PI * 2);
                g.fill();
            }
            // 추세선
            g.globalAlpha = k;
            g.strokeStyle = 'rgba(244, 244, 245, 0.7)';
            g.setLineDash([4, 4]);
            g.lineWidth = 1.5;
            g.beginPath();
            g.moveTo(sx(model.x0), sy(model.icpt + model.slope * model.x0));
            g.lineTo(sx(model.x1), sy(model.icpt + model.slope * model.x1));
            g.stroke();
            g.setLineDash([]);
            drawnRef.current = {box, at};
        };

        if (!from || !cv.checkVisibility({visibilityProperty: true}) || matchMedia('(prefers-reduced-motion: reduce)').matches) {
            draw(1);
            return;
        }

        const t0 = performance.now();
        let raf = 0;
        const step = (now: number) => {
            const left = 1 - Math.min(1, Math.max(0, now - t0) / 420);
            draw(1 - left ** 3);
            if (left > 0) {
                raf = requestAnimationFrame(step);
            }
        };
        step(t0);

        return () => cancelAnimationFrame(raf);
    }, [model, w, h]);   // eslint-disable-line react-hooks/exhaustive-deps

    const xticks = [
        ...(model.hasZero ? [[model.zeroX, '0'] as [number, string]] : []),
        ...TIME_TICKS,
    ].filter(([s]) => Math.log10(s) >= model.x0 && Math.log10(s) <= model.x1);
    // 글자가 겹치지 않게 건너뛰기 (최소 64px)
    const shown: [number, string][] = [];
    for (const t of xticks) {
        const x = sx(Math.log10(t[0]));
        if (!shown.length || x - sx(Math.log10(shown[shown.length - 1][0])) >= 64) {
            shown.push(t);
        }
    }

    const onMove = (e: React.MouseEvent) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        const mx = e.clientX - r.left, my = e.clientY - r.top;
        let best: typeof model.pts[0] | null = null, bd = 64;   // 8px 안
        for (const p of model.pts) {
            const dd = (sx(p.lx) - mx) ** 2 + (sy(p.v) - my) ** 2;
            if (dd < bd) {
                bd = dd;
                best = p;
            }
        }
        setHover(best ? {d: best.d, x: sx(best.lx), y: sy(best.v), mx, my} : null);
    };

    const fmtY = (v: number) => (yKey === '순손익' ? fmtMoneyShort(v) : fmtPct(v, false, 0));
    const wins = deals.filter(d => yOf(d, yKey) >= 0).length;
    const legend: LegendItem[] = [
        {label: '수익 거래', value: `${wins.toLocaleString('en-US')}건`, color: C.up, mark: 'dot'},
        {label: '손실 거래', value: `${(deals.length - wins).toLocaleString('en-US')}건`, color: C.dn, mark: 'dot'},
    ];
    // 추세선이 그림 안에서 0을 지나면 그 보유 시간 (그보다 길게 들고 있으면 추세상 이익 · 손실이 바뀌는 지점)
    if (model.slope !== 0) {
        const lx = -model.icpt / model.slope;
        if (lx > model.x0 && lx < model.x1) {
            legend.push({label: '추세 0 교차', value: dur(Math.pow(10, lx)), color: C.t1, mark: 'dashed'});
        }
    }

    return (
        <PaStack legend={legend}>
        <div ref={ref} className={`pa-svg pa-scatter${hover ? ' hit' : ''}`} onMouseMove={onMove} onMouseLeave={() => setHover(null)}
             onClick={e => hover && openTradeMenu(hover.d.no, e.clientX, e.clientY)}>
            {w > 0 && h > 0 && (
                <>
                    <svg width={w} height={h} className="pa-scatter-ax">
                        {model.yt.map(t => (
                            <g key={t}>
                                <line x1={SP.l} x2={w - SP.r} y1={Math.round(sy(t)) + 0.5} y2={Math.round(sy(t)) + 0.5}
                                      stroke={t === 0 ? C.zero : C.grid}/>
                                <text x={SP.l - 10} y={Math.round(sy(t))} dy="0.35em" textAnchor="end" className="pa-ax">{fmtY(t)}</text>
                            </g>
                        ))}
                        {shown.map(([s, lb]) => (
                            <text key={lb} x={sx(Math.log10(s))} y={h - 9} textAnchor="middle" className="pa-ax">{lb}</text>
                        ))}
                    </svg>
                    <canvas ref={canvas} style={{width: w, height: h}}/>
                    {hover && (
                        <>
                            <span className="pa-dot" style={{left: hover.x, top: hover.y}}/>
                            <ChartTip key={hover.d.no} x={hover.mx} y={hover.my} area={{l: 0, t: 0, r: w, b: h}}
                                      title={`거래 #${hover.d.no.toLocaleString('en-US')}`} sub={hover.d.symbol} foot="클릭해서 이동"
                                      rows={(() => {
                                          // 세로 값 → 나머지 손익 값(순손익 · 개별 · 전체 순서) → 가로 값(보유 시간) → 나머지
                                          const vals = (['순손익', '개별 순손익률', '전체 순손익률'] as YMetric[]).map(k => {
                                              const v = yOf(hover.d, k);
                                              return {k, label: k, value: k === '순손익' ? fmtMoney(v, true) : fmtPct(v, true), tone: tone(v)};
                                          });
                                          return [
                                              ...vals.filter(x => x.k === yKey), ...vals.filter(x => x.k !== yKey),
                                              {label: '보유 시간', value: hover.d.holdSec > 0 ? hover.d.holdStr : '같은 봉'},
                                              {label: '방향', value: hover.d.long ? '롱' : '숏'},
                                              {label: '진입 시각', value: withDow(hover.d.entryStr)},
                                              {label: '청산 시각', value: withDow(hover.d.exitStr)},
                                          ];
                                      })()}/>
                        </>
                    )}
                </>
            )}
        </div>
        </PaStack>
    );
}

export function HoldScatterCard({deals}: { deals: Deal[] }) {
    const [y, setY] = useState<YMetric>('순손익');
    return (
        <PaCard
            id="holding-time-pnl-distribution"
            title="보유 시간 분포"
            tip={TIPS.hold}
            controls={<PaToggle label="세로 값" value={y} onChange={setY}
                                options={[{value: '순손익', label: '순손익'}, {value: '개별 순손익률', label: '개별 손익률'}, {value: '전체 순손익률', label: '전체 손익률'}]}/>}
        >
            {() => <Scatter deals={deals} y={y}/>}
        </PaCard>
    );
}

/* ---------- 롤링 성과 ---------- */

type Win = '20' | '50' | '100';

export function RollingCard({deals}: { deals: Deal[] }) {
    const [metric, setMetric] = useState('승률');
    const [win, setWin] = useState<Win>('50');
    const n = Number(win);
    const def = METRICS[metric];

    // 직전 N건 합계를 한 칸씩 밀며 갱신 (거래가 많아도 O(전체 거래 수))
    const {lines, base} = useMemo(() => {
        const data: { time: number; value: number }[] = [];
        const acc = emptyAcc();
        deals.forEach((d, i) => {
            accAdd(acc, d);
            if (i >= n) {
                accAdd(acc, deals[i - n], -1);
            }
            const v = i >= n - 1 ? def.value(acc) : null;
            if (v !== null && isFinite(v)) {
                data.push({time: d.exit, value: v});
            }
        });
        const all = emptyAcc();
        deals.forEach(d => accAdd(all, d));
        return {
            lines: [{key: 'roll', label: `최근 ${n}건`, color: C.gold, data}] as LineDef[],
            // 합계 · 횟수는 전체를 N건당으로 환산해야 직전 N건과 비교됨
            base: def.additive
                ? {value: deals.length ? (def.value(all) ?? NaN) * n / deals.length : NaN, label: `전체 ${n}건당`}
                : {value: def.value(all) ?? NaN, label: '전체'},
        };
    }, [deals, def, n]);

    const fmt = useMemo(() => metricFormat(metric), [metric]);
    const axis = useMemo(() => metricAxisFormat(metric), [metric]);

    return (
        <PaCard
            id="rolling"
            title="롤링 성과"
            tip={TIPS.rolling}
            sub={deals.length < n ? `거래가 ${n}건보다 적어 표시할 수 없음` : undefined}
            controls={<>
                <PaToggle label="구간" value={win} onChange={setWin}
                          options={[{value: '20', label: '20건'}, {value: '50', label: '50건'}, {value: '100', label: '100건'}]}/>
                <PaSelect label="지표" value={metric} onChange={setMetric}
                          options={ROLL_METRICS.map(m => ({value: m, label: m}))}/>
            </>}
        >
            {({expanded}) => (
                <LwLines lines={lines} expanded={expanded} baseline={base} zero={!!def.signed}
                         format={fmt} axisFormat={axis}/>
            )}
        </PaCard>
    );
}
