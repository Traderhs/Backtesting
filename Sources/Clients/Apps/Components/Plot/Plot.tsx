import {SymbolName} from '@/Components/Common/SymbolName';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import EquityCurve from './EquityCurve';
import SymbolPerformance, {SYMBOL_METRICS, symbolColor} from './SymbolPerformance';
import {NoTradesMessage, useTradeData} from '@/Components/TradeFilter';
import LoadingSpinner from '@/Components/Common/LoadingSpinner';
import {
    C,
    Deal,
    fmtMoney,
    fmtPct,
    LegendItem,
    num,
    PaCard,
    PaSelect,
    PaStack,
    toDeals,
    usePassWheel,
    utcSec
} from './PlotParts';
import {accAdd, emptyAcc, metricFormat, METRICS} from './PlotMetrics';
import {HoldScatterCard, PnlByTimeCard, RollingCard, SideCurveCard} from './PlotCharts';
import '@/Components/Overview/Overview.css';
import './Plot.css';
import {TIPS} from './PlotTips';

/**
 * 성과 분석
 * - 한 페이지에 모든 차트 (두 칸 격자, 좁으면 한 칸)
 * - 카드마다 크게 보기 (Esc 로 닫힘)
 * - 차트는 화면 가까이 왔을 때 처음 그림 (탭 전환이 무겁지 않게)
 * - 휠은 페이지 스크롤, Ctrl + 휠은 차트 확대 · 축소 (크게 보기에서는 휠 그대로)
 */

interface PlotProps {
    plotType?: string;      // 다른 화면 바로가기로 이동할 구역
    config?: any;
}

// 필터가 바뀔 때만 차트를 새로 그리도록 키 (자금 재계산도 반영)
const useTradesKey = (trades: any[] | undefined) => useMemo(() => {
    const sum = trades?.reduce((a, t) => a + (Number(t['현재 자금']) || 0), 0) || 0;
    return `${trades?.length || 0}-${sum}`;
}, [trades]);

// 자산 곡선 범례: 최종 자금 · 최고 자금 · 최대 드로우다운 (차트와 같은 청산 시각 순)
const equityLegend = (trades: any[]): LegendItem[] => {
    const start = trades.find(t => num(t['거래 번호']) === 0);
    const rows = trades.filter(t => num(t['거래 번호']) !== 0)
        .sort((a, b) => String(a['청산 시각']).localeCompare(String(b['청산 시각'])));
    const bals = [...(start ? [num(start['현재 자금'])] : []), ...rows.map(t => num(t['현재 자금']))];
    let peak = -Infinity, mdd = 0;
    for (const b of bals) {
        peak = Math.max(peak, b);
        if (peak > 0) {
            mdd = Math.max(mdd, ((peak - b) / peak) * 100);
        }
    }
    return [
        {label: '자금', value: fmtMoney(bals[bals.length - 1] ?? 0), color: C.gold},
        {label: '최고 자금', value: fmtMoney(Math.max(...bals)), color: C.gold2, mark: 'dashed'},
        {label: '최대 드로우다운', value: fmtPct(mdd), color: C.dn},
    ];
};

function EquityCard({tradesKey, legend}: { tradesKey: string; legend: LegendItem[] }) {
    const [log, setLog] = useState(false);
    return (
        <PaCard
            id="equity-drawdown"
            title="자산 · 드로우다운"
            tip={TIPS.equity}
            controls={
                <button type="button" className={`ov-chip ov-log${log ? ' on' : ''}`} aria-pressed={log}
                        aria-label="로그 눈금" data-tip="로그 눈금" onClick={() => setLog(v => !v)}>
                    <span>L</span>
                </button>
            }
        >
            {({expanded}) => (
                <PaStack legend={legend}>
                    <EquityBody tradesKey={tradesKey} log={log} expanded={expanded}/>
                </PaStack>
            )}
        </PaCard>
    );
}

function EquityBody({tradesKey, log, expanded}: { tradesKey: string; log: boolean; expanded: boolean }) {
    const passWheel = usePassWheel(!expanded);
    return (
        <div ref={passWheel} className="ov-equity-chart">
            <EquityCurve key={tradesKey} showMaxBalance showDrawdown logScale={log} hideScaleButton/>
        </div>
    );
}

// 포지션을 들고 있던 시간 합 (겹친 시간은 한 번만, 차트의 보유 시간 합계와 같은 셈)
const mergedHold = (ranges: [number, number][]) => {
    let sum = 0, end = -Infinity;
    for (const [a, b] of [...ranges].sort((x, y) => x[0] - y[0])) {
        if (b > end) {
            sum += b - Math.max(a, end);
            end = b;
        }
    }
    return sum;
};

// 심볼별 성과 범례: 전체 · 가장 높은 심볼 · 가장 낮은 심볼 (마지막 시점 값)
const symbolLegend = (metric: string, deals: Deal[], trades: any[], symbols: string[]): LegendItem[] => {
    const value = (ds: Deal[], sym: string | null): number | null => {
        if (metric === '보유 시간 합계') {
            return mergedHold(trades.filter(t => num(t['거래 번호']) !== 0 && (sym === null || t['심볼 이름'] === sym))
                .map(t => [utcSec(t['진입 시각']), utcSec(t['청산 시각'])] as [number, number])
                .filter(([a, b]) => isFinite(a) && isFinite(b) && b > a));
        }
        const acc = emptyAcc();
        ds.forEach(d => accAdd(acc, d));
        return METRICS[metric]?.value(acc) ?? null;
    };
    const fmt = metric === '보유 시간 합계' ? metricFormat('평균 보유 시간') : metricFormat(metric);
    const per = symbols.map((sym, i) => ({sym, i, v: value(deals.filter(d => d.symbol === sym), sym)}))
        .filter(x => x.v !== null && isFinite(x.v)) as { sym: string; i: number; v: number }[];
    const total = value(deals, null);
    const item = (x: { sym: string; i: number; v: number }, tag: string): LegendItem => {
        return {
            label: <>{tag} <SymbolName symbol={x.sym}/></>,
            value: fmt(x.v),
            color: symbolColor(x.i, symbols.length)
        };
    };
    const hi = per.reduce<typeof per[0] | null>((a, x) => (!a || x.v > a.v ? x : a), null);
    const lo = per.reduce<typeof per[0] | null>((a, x) => (!a || x.v < a.v ? x : a), null);
    return [
        {label: '전체', value: total === null || !isFinite(total) ? '-' : fmt(total), color: C.gold},
        ...(hi ? [item(hi, '최고')] : []),
        ...(lo && lo !== hi ? [item(lo, '최저')] : []),
    ];
};

function SymbolCard({config, tradesKey, deals, trades}: {
    config: any;
    tradesKey: string;
    deals: Deal[];
    trades: any[]
}) {
    const [metric, setMetric] = useState('순손익 합계');
    const symbols: string[] = useMemo(() => (Array.isArray(config?.['심볼']) ? config['심볼'].map((s: any) => s['심볼 이름']) : []), [config]);
    const legend = useMemo(() => symbolLegend(metric, deals, trades, symbols), [metric, deals, trades, symbols]);
    return (
        <PaCard
            id="symbol-performance"
            title="심볼별 성과"
            tip={TIPS.symbol}
            controls={<PaSelect label="지표" value={metric} onChange={setMetric}
                                options={SYMBOL_METRICS.map(m => ({value: m, label: m}))}/>}
        >
            {({expanded}) => (
                <PaStack legend={legend}>
                    <SymbolBody config={config} metric={metric} expanded={expanded} tradesKey={tradesKey}/>
                </PaStack>
            )}
        </PaCard>
    );
}

function SymbolBody({config, metric, expanded, tradesKey}: {
    config: any;
    metric: string;
    expanded: boolean;
    tradesKey: string
}) {
    const passWheel = usePassWheel(!expanded);
    return (
        <div ref={passWheel} className="pa-sym">
            <SymbolPerformance key={tradesKey} config={config} metric={metric}/>
        </div>
    );
}

const Plot: React.FC<PlotProps> = ({plotType, config}) => {
    const {filteredTrades} = useTradeData();
    const deals = useMemo(() => toDeals(filteredTrades ?? []), [filteredTrades]);
    const tradesKey = useTradesKey(filteredTrades);
    const eqLegend = useMemo(() => equityLegend(filteredTrades ?? []), [filteredTrades]);
    const rootRef = useRef<HTMLDivElement | null>(null);

    // 첫 진입: 본문은 스피너 아래에서(보이지 않게) 그리고, 화면에 걸린 카드의 차트가 실제로 그려지면 스피너를 걷음
    //  - 카드 본문에 그림(canvas · svg)이 생기고 모든 canvas 크기가 잡힌 상태가 두 프레임 연속이면 완료
    //  - 그림이 끝내 안 생기는 경우를 대비해 최대 5초
    const [ready, setReady] = useState(false);
    useEffect(() => {
        if (ready) {
            return;
        }
        const t0 = performance.now();
        let stable = 0;
        let raf = 0;
        // 그림 = 크기가 잡힌 canvas 또는 폭 100px 이상인 svg (범례 · 아이콘 같은 작은 svg 는 제외)
        const drawn = (body: Element) => {
            const canvases = [...body.querySelectorAll('canvas')];
            const bigSvg = [...body.querySelectorAll('svg')].some(g => g.getBoundingClientRect().width >= 100);
            if (!canvases.length && !bigSvg) {
                return false;
            }
            return canvases.every(c => c.width > 0 && c.height > 0);
        };
        const tick = () => {
            const root = rootRef.current;
            if (root) {
                const view = root.getBoundingClientRect();
                const bodies = [...root.querySelectorAll('.pa-body')].filter(b => {
                    const r = b.getBoundingClientRect();
                    return r.height > 0 && r.bottom > view.top && r.top < view.bottom;
                });
                stable = bodies.length > 0 && bodies.every(drawn) ? stable + 1 : 0;
                if (stable >= 2 || performance.now() - t0 > 5000) {
                    setReady(true);
                    return;
                }
            }
            raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, [ready]);

    // 다른 화면 바로가기 (예: 오버뷰 심볼 → 심볼별 성과): 그 구역으로 이동한 뒤 값을 비워 다음 바로가기도 동작하게
    useEffect(() => {
        if (!plotType || !ready) {
            return;     // 첫 진입이면 본문을 그린 뒤 이동
        }
        // 첫 그리기 뒤에 이동 (카드 높이가 정해진 다음)
        const t = setTimeout(() => {
            const root = rootRef.current;
            const el = root?.querySelector<HTMLElement>(`[data-section="${plotType}"]`);
            if (root && el) {
                const top = el.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - 24;
                root.scrollTo({top: Math.max(0, top), behavior: 'auto'});
            }
            window.dispatchEvent(new CustomEvent('backboard.plotActive', {detail: ''}));
        }, 0);
        return () => clearTimeout(t);
    }, [plotType, ready]);

    if (!filteredTrades || filteredTrades.length <= 1 || deals.length === 0) {
        return <NoTradesMessage/>;
    }

    return (
        <>
            {!ready && <LoadingSpinner/>}
            <div ref={rootRef} className="ov-root pa-root" style={ready ? undefined : {visibility: 'hidden'}}
                 data-wait={ready ? undefined : ''}>
                <div className="ov-page">
                    {/* 두 칸 격자 (좁으면 한 칸). 순서는 성과 지표 화면 흐름: 자금 → 방향 → 손익 → 승률 · 비율 → 보유 → 심볼 */}
                    <div className="pa-grid">
                        <EquityCard tradesKey={tradesKey} legend={eqLegend}/>
                        <SideCurveCard deals={deals}/>
                        <PnlByTimeCard deals={deals}/>
                        <RollingCard deals={deals}/>
                        <HoldScatterCard deals={deals}/>
                        <SymbolCard config={config} tradesKey={tradesKey} deals={deals} trades={filteredTrades}/>
                    </div>
                </div>
            </div>
        </>
    );
};

export default Plot;
