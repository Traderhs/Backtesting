import {SymbolName} from '@/Components/Common/SymbolName';
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {ChevronRight} from 'lucide-react';
import {NoTradesMessage, useTradeData} from '@/Components/TradeFilter';
import {smoothWheel} from '@/Components/Common/SmoothScroll';
import EquityCurve from '@/Components/Plot/EquityCurve';
import {calculatePerformanceMetrics} from '@/Components/Performance/Report';
import LoadingSpinner from '@/Components/Common/LoadingSpinner';
import {tip, type TipData} from '@/Components/Common/Tooltip';
import {DRAWDOWN_TIPS, EDGE_TIPS, EFFICIENCY_TIPS, GROWTH_TIPS, HOLD_TIPS, PNL_TIPS, TRADE_TIPS} from '@/Components/Performance/PerformanceTips';
import {type SymbolConfig, symbolChartConfig} from '@/Components/Shell/ScreenTabs';
import {
    CompareBars,
    computeExtras,
    DrawdownSpark,
    EquitySpark,
    FitValue,
    fmtCompact,
    fmtDate,
    fmtDateTime,
    fmtMoney,
    fmtNum,
    fmtPct,
    MonthBars,
    pct,
    SharpeGauge,
    SplitBar,
    SymbolLogo,
    tone,
    YearCells
} from './OverviewParts';
import {parseDate, safeNumber} from '@/Components/Performance/Utils';
import {parseHoldingTime} from '@/Components/TradeFilter/ParseHoldingTime';
import {tradeLink} from '@/Components/Common/TradeLink';
import './Overview.css';

/**
 * 오버뷰
 * - 핵심 지표(순손익 + 6개 카드) → 자산 곡선 → 심볼별 순손익 · 최근 거래
 * - 지표 계산 · 로딩 판단 로직은 기존 그대로, 화면 구성만 새로 함
 */

type MetricsData = NonNullable<ReturnType<typeof calculatePerformanceMetrics>>;

// 다른 화면으로 이동 (앱 공통 탭 전환 이벤트)
const openTab = (tab: string, config?: any) => {
    window.dispatchEvent(new CustomEvent('backboard.selectTab', {detail: {tab, config}}));
};

// 누르면 다른 화면으로 가는 줄 (키보드 Enter · 스페이스 포함). 글자를 끌어 고른 직후의 클릭은 무시
const goRow = (go: () => void) => ({
    role: 'button',
    tabIndex: 0,
    onClick: () => {
        if (!window.getSelection()?.toString()) {
            go();
        }
    },
    onKeyDown: (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            go();
        }
    },
});

/* ---------- 핵심 지표 ---------- */

// 이름 설명 툴팁 (성과 지표와 같은 문구)
const nameTip = (name: string, data?: TipData) => (data ? {
    className: 'has-tip',
    'data-tip': tip({t: name, ...data}),
    'data-tip-align': 'start',
} : {});

function Kpi({title, tips, sub, value, compact, valueTone, children, foot}: {
    title: string;
    tips?: TipData;
    sub?: React.ReactNode;
    value: string;
    compact?: string;
    valueTone?: string;
    children?: React.ReactNode;
    foot?: React.ReactNode;
}) {
    return (
        <section className="ov-card ov-kpi">
            <header className="ov-kpi-h">
                <h3 {...nameTip(title, tips)}>{title}</h3>
                {sub && <span>{sub}</span>}
            </header>
            <FitValue roll className={`ov-kpi-v num${valueTone ? ` ${valueTone}` : ''}`} full={value} compact={compact}/>
            {children && <div className="ov-kpi-viz">{children}</div>}
            {foot && <footer className="ov-kpi-f">{foot}</footer>}
        </section>
    );
}

// 아래쪽 '이름 값' 한 쌍
// full: 줄여 보인 값의 전체 값 (다르면 툴팁)
// no: 거래 하나를 뜻하는 값이면 그 번호 (누르면 거래 메뉴)
const Pair = ({k, v, t, full, tips, no}: { k: string; v: React.ReactNode; t?: string; full?: string; tips?: TipData; no?: number }) => (
    <span className="ov-pair"><i {...nameTip(k, tips)}>{k}</i><b data-full={full} data-tip={full !== undefined && full !== v ? full : undefined}
                                                                  {...tradeLink(no, `num${t ? ` ${t}` : ''}`)}>{v}</b></span>
);

function KpiGrid({m, x}: { m: MetricsData; x: ReturnType<typeof computeExtras> }) {
    const pl = m.totalProfitLossMetrics;
    const net = Number(pl.totalProfitLoss);
    const netPct = pct(pl.totalProfitLossPercent);
    const profit = typeof pl.totalProfit === 'number' ? pl.totalProfit : 0;
    const loss = typeof pl.totalLoss === 'number' ? pl.totalLoss : 0;
    const {avgProfit: ap, avgLoss: al} = m.avgProfitLossMetrics;
    const avgProfit = typeof ap === 'number' ? ap : 0;
    const avgLoss = typeof al === 'number' ? al : 0;

    const cagr = pct(m.agrMetrics.cagr);
    const mdd = pct(m.riskRewardMetrics.mdd);
    const win = pct(m.riskRewardMetrics.winRate);
    const pfRaw = m.riskRewardMetrics.profitFactor;
    const pf = pfRaw === '∞' ? Infinity : pct(pfRaw);
    const sharpe = pct(m.riskAdjustedReturnMetrics.sharpeRatio);
    const count = parseInt(String(m.tradeCountMetrics.totalTradeCount).replace(/,/g, ''));
    const wins = parseInt(String(m.tradeCountMetrics.profitTradeCount).replace(/,/g, '')) || pl.profitTradeCount;
    const losses = parseInt(String(m.tradeCountMetrics.lossTradeCount).replace(/,/g, '')) || pl.lossTradeCount;
    const ht = m.holdingTimeMetrics;

    const years = (x?.years ?? []).slice(-8);
    // 수익 · 손실 거래 최장 보유 시간 중 긴 쪽
    const holdSec = (s: string) => parseHoldingTime(String(s || '')) ?? -1;
    const longest = holdSec(ht.maxProfitHoldingTime) >= holdSec(ht.maxLossHoldingTime)
        ? {v: ht.maxProfitHoldingTime, no: ht.maxProfitHoldingNo}
        : {v: ht.maxLossHoldingTime, no: ht.maxLossHoldingNo};
    const perCount = (v: string) => (/^[\d.,]+$/.test(String(v)) ? `${v}회` : String(v));
    const num = (v: number, d = 2) => (isFinite(v) ? v.toLocaleString('en-US', {
        minimumFractionDigits: d,
        maximumFractionDigits: d
    }) : '-');
    const signed = (v: number, d = 2) => (isFinite(v) ? `${v < 0 ? '−' : ''}${num(Math.abs(v), d)}` : '-');

    // 막대에 올렸을 때 툴팁
    const countTip = (title: string, n: number, t: string) => ({
        title,
        rows: [
            {label: '거래 수', value: `${n.toLocaleString('en-US')}회`},
            {label: '비율', value: fmtPct(wins + losses > 0 ? n / (wins + losses) * 100 : 0), tone: t},
        ],
    });
    const avgTip = (title: string, avg: number, sum: number, n: number, t: string) => ({
        title,
        rows: [
            {label: '평균', value: fmtMoney(avg, true), tone: t},
            {label: '합계', value: fmtMoney(sum, true), tone: t},
            {label: '거래 수', value: `${n.toLocaleString('en-US')}회`},
        ],
    });
    const holdTip = (avg: string, max: string) => [
        {label: '평균 보유', value: avg || '-'},
        {label: '최장 보유', value: max || '-'},
    ];

    // 배치 (넓을 때 4칸 × 2줄)
    //   순손익   CAGR       승률     진입 횟수
    //   MDD     샤프 지수   손익비    보유 시간
    return (
        <div className="ov-kpis">
            {/* 순손익 */}
            <Kpi
                title="순손익" tips={PNL_TIPS['순손익 합계']}
                sub={isFinite(netPct) ? <span className={`num ${tone(net)}`}>{fmtPct(netPct, true)}</span> : undefined}
                value={fmtMoney(net, true)} compact={fmtMoney(Math.round(net), true, 0)}
                valueTone={tone(net)}
                foot={<>
                    <Pair k="초기" v={fmtCompact(pl.initialBalance)} full={fmtMoney(pl.initialBalance)}/>
                    <Pair k="최종" v={fmtCompact(pl.finalBalance)} full={fmtMoney(pl.finalBalance)}/>
                </>}
            >
                <EquitySpark values={x?.equity ?? []} base={pl.initialBalance}/>
            </Kpi>

            {/* CAGR · 연도별 수익률 */}
            <Kpi
                title="CAGR" sub="연평균 성장률" tips={GROWTH_TIPS['연간 · CAGR']}
                value={fmtPct(cagr)}
                compact={isFinite(cagr) ? `${Math.round(cagr).toLocaleString('en-US')}%` : undefined}
                valueTone={tone(cagr)}
                foot={<><Pair k="CMGR" v={fmtPct(pct(m.agrMetrics.cmgr))} tips={GROWTH_TIPS['월간 · CMGR']}/>{years.some(y => y.partial) &&
                    <span className="ov-note">* 일부 연도</span>}</>}
            >
                <YearCells years={years}/>
            </Kpi>

            {/* 승률 */}
            <Kpi
                title="승률" tips={EDGE_TIPS['승률']} sub={`진입 ${isFinite(count) ? count.toLocaleString('en-US') : '-'}회`}
                value={fmtPct(win)} compact={isFinite(win) ? `${Math.round(win)}%` : undefined}
                foot={<><Pair k="수익" v={wins.toLocaleString('en-US')} t="up"/><Pair k="손실"
                                                                                    v={losses.toLocaleString('en-US')}
                                                                                    t="dn"/></>}
            >
                <SplitBar a={wins} b={losses} tips={[
                    countTip('수익 거래', wins, 'up'),
                    countTip('손실 거래', losses, 'dn'),
                ]}/>
            </Kpi>

            {/* 진입 횟수 */}
            <Kpi
                title="진입 횟수" sub="월별 분포" tips={TRADE_TIPS['진입 횟수']}
                value={isFinite(count) ? `${count.toLocaleString('en-US')}회` : '-'}
                foot={<>
                    <Pair k="월 평균" v={perCount(m.tradeCountMetrics.monthlyTradeCount)}/>
                    <Pair k="일 평균" v={perCount(m.tradeCountMetrics.dailyTradeCount)}/>
                </>}
            >
                <MonthBars values={x?.months ?? []}/>
            </Kpi>

            {/* MDD */}
            <Kpi
                title="MDD" sub="최대 낙폭" tips={DRAWDOWN_TIPS['MDD']}
                value={isFinite(mdd) ? fmtPct(mdd) : '-'}
                compact={isFinite(mdd) ? `${Math.round(mdd)}%` : undefined}
                valueTone={!isFinite(mdd) ? '' : mdd > 0 ? 'dn' : 'up'}
                foot={<>
                    <Pair k="저점" v={fmtDate(x?.mddTrough ?? null)} no={x?.mddNo}/>
                    <Pair k="회복" v={x?.mddTrough ? (x.mddRecovery ? fmtDate(x.mddRecovery) : '미회복') : '-'}/>
                </>}
            >
                <DrawdownSpark values={x?.drawdown ?? []}/>
            </Kpi>

            {/* 샤프 지수 */}
            <Kpi
                title="샤프 지수" tips={EFFICIENCY_TIPS['샤프 지수']} sub={`무위험 이자율 ${m.riskAdjustedReturnMetrics.riskFreeRate}`}
                value={signed(sharpe)}
                compact={isFinite(sharpe) ? Math.round(sharpe).toLocaleString('en-US') : undefined}
                foot={<>
                    <Pair k="소르티노" v={signed(pct(m.riskAdjustedReturnMetrics.sortinoRatio))} tips={EFFICIENCY_TIPS['소르티노 지수']}/>
                    <Pair k="칼마" v={signed(pct(m.riskAdjustedReturnMetrics.calmarRatio))} tips={EFFICIENCY_TIPS['칼마 지수']}/>
                </>}
            >
                <SharpeGauge value={sharpe}/>
            </Kpi>

            {/* 손익비 */}
            <Kpi
                title="손익비" sub="평균 순수익 ÷ 평균 순손실" tips={EDGE_TIPS['손익비']}
                value={pf === Infinity ? '∞' : num(pf)}
                compact={isFinite(pf) ? Math.round(pf).toLocaleString('en-US') : undefined}
                foot={<>
                    <Pair k="평균 순수익" v={fmtCompact(avgProfit)} full={fmtMoney(avgProfit)} t="up"/>
                    <Pair k="평균 순손실" v={fmtCompact(avgLoss)} full={fmtMoney(avgLoss)} t="dn"/>
                </>}
            >
                <SplitBar a={avgProfit} b={Math.abs(avgLoss)} tips={[
                    avgTip('순수익', avgProfit, profit, wins, 'up'),
                    avgTip('순손실', avgLoss, loss, losses, 'dn'),
                ]}/>
            </Kpi>

            {/* 보유 시간 */}
            <Kpi
                title="보유 시간" sub="거래당 평균" tips={HOLD_TIPS['평균 보유 시간']}
                value={ht.avgHoldingTime || '-'}
                foot={<Pair k="최장 보유" v={longest.v || '-'} no={longest.no}/>}
            >
                <CompareBars rows={[
                    {k: '수익 거래', v: ht.profitAvgHoldingTime || '-', n: x?.holdWin ?? 0, t: 'up', tip: holdTip(ht.profitAvgHoldingTime, ht.maxProfitHoldingTime)},
                    {k: '손실 거래', v: ht.lossAvgHoldingTime || '-', n: x?.holdLoss ?? 0, t: 'dn', tip: holdTip(ht.lossAvgHoldingTime, ht.maxLossHoldingTime)}
                ]}/>
            </Kpi>
        </div>
    );
}

/* ---------- 자산 곡선 ---------- */

// 'YYYY-MM-DD HH:MM:SS (요일)' → 'YYYY-MM-DD HH:MM'
const shortTime = (s: string) => (s && s !== '-' ? s.slice(0, 16) : '시작 시점');

// 아래쪽 통계 칸: 이름 / 값 / 시점
const Stat = ({k, v, t, when, no}: { k: string; v: React.ReactNode; t?: string; when?: React.ReactNode; no?: number }) => (
    <div {...tradeLink(no, 'ov-stat')}>
        <i><span>{k}</span></i>
        <b className={`num${t ? ` ${t}` : ''}`}><span>{v}</span></b>
        {when !== undefined && <em className="num"><span>{when}</span></em>}
    </div>
);

function EquityCard({m, x}: { m: MetricsData; x: ReturnType<typeof computeExtras> }) {
    const [log, setLog] = useState(false);
    const b = m.balanceMetrics;
    const avgDd = pct(m.drawdownMetrics.avgDepth);

    return (
        <section className="ov-card ov-equity">
            <header className="ov-card-h">
                <div className="ov-card-t">
                    <h3 data-tip="Ctrl + 휠: 확대 · 축소, 드래그: 이동">자산 곡선</h3>
                    <span className="num">{fmtDate(m.startDate)} ~ {fmtDate(m.endDate)}</span>
                </div>
                <button
                    type="button"
                    className={`ov-chip ov-log${log ? ' on' : ''}`}
                    aria-pressed={log}
                    aria-label="로그 스케일"
                    data-tip="로그 스케일"
                    onClick={() => setLog(v => !v)}
                >
                    <span>L</span>
                </button>
            </header>
            <div className="ov-equity-body">
                <FilteredEquityCurveWrapper showMaxBalance showDrawdown logScale={log}/>
            </div>
            <footer className="ov-equity-f">
                <Stat k="종료 자금" v={fmtMoney(b.endingBalance)} when={fmtDateTime(m.endDate)}/>
                <Stat k="최고 자금" v={fmtMoney(b.highestBalanceValue)} when={shortTime(b.highestBalanceTime)} no={b.highestBalanceNo}/>
                <Stat k="최저 자금" v={fmtMoney(b.lowestBalanceValue)} when={shortTime(b.lowestBalanceTime)} no={b.lowestBalanceNo}/>
                <Stat
                    k="최장 하락 기간" v={m.drawdownMetrics.maxDownsideDuration || '-'}
                    when={x?.longestDown ? `${fmtDate(x.longestDown.start)} ~ ${fmtDate(x.longestDown.end)}` : '-'}
                />
                <Stat
                    k="평균 드로우다운" v={isFinite(avgDd) ? fmtPct(avgDd) : '-'} t={avgDd > 0 ? 'dn' : ''}
                    when={x ? `하락 구간 ${x.downCount.toLocaleString('en-US')}회` : '-'}
                />
            </footer>
        </section>
    );
}

/* ---------- 심볼별 순손익 · 최근 거래 ---------- */

function LinkBtn({children, onClick}: { children: string; onClick: () => void }) {
    return (
        <button type="button" className="ov-link" onClick={onClick}>
            <span>{children}</span>
            <ChevronRight size={14} strokeWidth={2} aria-hidden="true"/>
        </button>
    );
}

function SymbolCard({x, symbols}: { x: NonNullable<ReturnType<typeof computeExtras>>; symbols: SymbolConfig[] }) {
    const max = Math.max(...x.symbols.map(s => Math.abs(s.net)), 1);

    return (
        <section className="ov-card ov-list-card">
            <header className="ov-card-h">
                <div className="ov-card-t">
                    <h3>심볼별 순손익</h3>
                    <span className="num">{x.symbols.length}개</span>
                </div>
                <LinkBtn onClick={() => openTab('Plot', {plotType: 'symbol-performance'})}>성과 분석</LinkBtn>
            </header>
            <ul className="ov-list">
                {x.symbols.map(s => (
                    <li key={s.name} className="ov-sym ov-go" data-tip="거래 차트에서 보기" {...goRow(() => {
                        const sym = symbols.find(v => v["심볼 이름"] === s.name);
                        if (sym) {
                            openTab('Chart', symbolChartConfig(sym));
                        }
                    })}>
                        <SymbolLogo symbol={s.name}/>
                        <div className="ov-sym-n">
                            <b><span><SymbolName symbol={s.name}/></span></b>
                            <i className="num"><span>{s.count.toLocaleString('en-US')}건 · 승률 {s.count ? fmtNum(s.wins / s.count * 100, 1) : '0.0'}%</span></i>
                        </div>
                        <div className="ov-sym-bar" aria-hidden="true">
                            <i className={tone(s.net)} style={{width: `${Math.abs(s.net) / max * 100}%`}}/>
                        </div>
                        <b className={`ov-sym-v num ${tone(s.net)}`} data-tip={fmtMoney(s.net, true)}
                           data-full={fmtMoney(s.net, true)}>{fmtCompact(s.net, true)}</b>
                    </li>
                ))}
            </ul>
        </section>
    );
}

function RecentCard({x}: { x: NonNullable<ReturnType<typeof computeExtras>> }) {
    return (
        <section className="ov-card ov-list-card">
            <header className="ov-card-h">
                <div className="ov-card-t">
                    <h3>최근 거래</h3>
                </div>
                <LinkBtn onClick={() => openTab('TradeList')}>전체 보기</LinkBtn>
            </header>
            <ul className="ov-list">
                {x.recent.slice(0, Math.min(Math.max(x.symbols.length, 5), 8)).map((t, i) => {
                    const net = safeNumber(t["순손익"]);
                    const rate = safeNumber(t["개별 순손익률"]);
                    const totRate = safeNumber(t["전체 순손익률"]);
                    const long = String(t["진입 방향"]) === '매수';

                    return (
                        <li key={`${t["거래 번호"]}-${i}`} {...tradeLink(safeNumber(t["거래 번호"]), 'ov-trade ov-go line')}>
                            <SymbolLogo symbol={String(t["심볼 이름"])}/>
                            <div className="ov-trade-n">
                                <div className="ov-trade-t">
                                    <em className={`ov-dir ${long ? 'up' : 'dn'}`}><span>{String(t["진입 방향"])}</span></em>
                                    <b><span><SymbolName symbol={String(t["심볼 이름"])}/></span></b>
                                    <span className="ex"><span>{String(t["청산 이름"])}</span></span>
                                </div>
                                <i className="num"><span>#{safeNumber(t["거래 번호"]).toLocaleString('en-US')} · {fmtDateTime(parseDate(String(t["청산 시각"])))}</span></i>
                            </div>
                            <div className="ov-trade-v">
                                <b className={`num ${tone(net)}`}><span>{fmtMoney(net, true)}</span></b>
                                <div className="ov-trade-r">
                                    <i className="num"><small>개별</small><span
                                        className={tone(rate)}>{fmtPct(rate, true)}</span></i>
                                    <i className="num"><small>전체</small><span
                                        className={tone(totRate)}>{fmtPct(totRate, true)}</span></i>
                                </div>
                            </div>
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}

/* ---------- 자산 곡선 래퍼 (기존 로딩 로직 그대로) ---------- */

// 필터링된 EquityCurve 래퍼 컴포넌트
const FilteredEquityCurveWrapper = React.memo(({showMaxBalance, showDrawdown, logScale}: {
    showMaxBalance: boolean;
    showDrawdown: boolean;
    logScale: boolean;
}) => {
    const [isReady, setIsReady] = useState(false);
    const [isLoading, setIsLoading] = useState(true);

    // 필터링된 거래 목록 사용
    const {filteredTrades} = useTradeData();

    // 필터링된 거래 ref - 렌더링 최적화
    const filteredTradesRef = useRef(filteredTrades);

    // 자금 재계산 시 변경되는 필드를 포함한 키 생성 (Hook은 최상위에서 호출)
    const equityCurveKey = useMemo(() => {
        const currentCapitalSum = filteredTrades?.reduce((sum, t) => sum + (Number(t["현재 자금"]) || 0), 0) || 0;
        return `equity-curve-${filteredTrades?.length || 0}-${currentCapitalSum}`;
    }, [filteredTrades]);

    // 컴포넌트 마운트/언마운트 관리
    useEffect(() => {

        return () => {
        };
    }, []);

    // filteredTrades가 변경될 때마다 ref 업데이트
    useEffect(() => {

        filteredTradesRef.current = filteredTrades;
    }, [filteredTrades]);

    // 데이터 로딩 상태 관리 함수 - useCallback으로 최적화
    const updateLoadingState = useCallback(() => {
        setIsLoading(true);

        if (Array.isArray(filteredTradesRef.current) && filteredTradesRef.current.length > 0) {
            setIsReady(true);
            setIsLoading(false);
        } else {
            setIsReady(false);
            setIsLoading(false);
        }
    }, []);

    // 데이터 로딩 상태 관리
    useEffect(() => {
        const timer = setTimeout(updateLoadingState, 300);
        return () => {
            clearTimeout(timer);
        };
    }, [filteredTrades, updateLoadingState]);

    // 마운트 타이밍으로 인해 'tabActive'를 놓친 경우가 있어서
    // 1. 마운트 시 현재 탭이 Overview로 보이면 즉시 상태 갱신
    // 2. 'tabActive' 이벤트를 수신하면 상태 갱신
    useEffect(() => {
        // 마운트 직후 DOM이 준비된 경우 filteredTrades가 이미 존재하면 바로 반영
        try {
            updateLoadingState();
        } catch {
            // 무시
        }

        const handler = () => {
            try {
                updateLoadingState();
            } catch {
                // 무시
            }
        };

        // 탭 활성 이벤트 수신기 등록
        const backboardHandler = (ev: Event) => {
            try {
                const d = (ev as CustomEvent).detail as any;
                if (d && d.tab === 'Overview') {
                    handler();
                }
            } catch {
                // 무시
            }
        };

        window.addEventListener('tabActive', handler as EventListener);
        window.addEventListener('backboard.selectTab', backboardHandler as EventListener);

        return () => {
            window.removeEventListener('tabActive', handler as EventListener);
            window.removeEventListener('backboard.selectTab', backboardHandler as EventListener);
        };
    }, [updateLoadingState]);

    // 페이지를 휠로 내리다 차트 위에서 멈추지 않게: 휠은 페이지 스크롤로 넘기고 Ctrl + 휠만 차트 확대 · 축소
    //   (차트보다 먼저 받는 캡처 단계에서 전파를 끊으면 차트는 휠을 못 받고, 기본 동작인 페이지 스크롤은 그대로)
    const wheelCleanup = useRef<(() => void) | null>(null);
    const passWheelToPage = useCallback((el: HTMLDivElement | null) => {
        wheelCleanup.current?.();
        wheelCleanup.current = null;
        if (!el) {
            return;
        }
        const onWheel = (e: WheelEvent) => {
            if (!e.ctrlKey) {
                e.stopPropagation();
                smoothWheel(e);   // 전파를 끊어 앱 전역 처리까지 안 가므로 여기서 부드러운 스크롤
            }
        };
        el.addEventListener('wheel', onWheel, {capture: true});
        wheelCleanup.current = () => el.removeEventListener('wheel', onWheel, {capture: true});
    }, []);

    // 첫 그림: 차트가 실제로 그려질 때까지 스피너를 이어서 덮어 둠
    //   (안 그러면 화면이 먼저 보이고 빈 자산 곡선 칸에 선이 한 박자 늦게 그려져 두 번 깜빡여 보임)
    //   차트 그리기는 라이브러리가 다음 프레임에 하므로, 그림판이 생긴 뒤 두 프레임 지나 걷음 (안전장치 1.5초)
    const [drawn, setDrawn] = useState(false);
    const wrapRef = useRef<HTMLDivElement | null>(null);
    const setWrap = useCallback((el: HTMLDivElement | null) => {
        wrapRef.current = el;
        passWheelToPage(el);
    }, [passWheelToPage]);
    useEffect(() => {
        if (!isReady || drawn) {
            return;
        }
        let raf = 0;
        let frames = 0;
        const t0 = performance.now();
        const check = () => {
            if (wrapRef.current?.querySelector('canvas')) {
                frames++;
            }
            if (frames >= 2 || performance.now() - t0 > 1500) {
                setDrawn(true);
                return;
            }
            raf = requestAnimationFrame(check);
        };
        raf = requestAnimationFrame(check);
        return () => cancelAnimationFrame(raf);
    }, [isReady, drawn]);

    // 막이 걷히는 순간 화면의 대기 표시를 뗌 → 그래프 · 막대가 그려지기 시작 (Overview.css '첫 그림')
    useLayoutEffect(() => {
        if (!isLoading && (drawn || !isReady)) {
            wrapRef.current?.closest('.ov-root')?.removeAttribute('data-wait');
        }
    }, [isLoading, isReady, drawn]);

    // 로딩 중이면 스피너 표시
    if (isLoading) {
        return <LoadingSpinner/>;
    }

    // 준비되면 EquityCurve 렌더링
    // 덮개는 차트 칸 밖(위 로딩 스피너와 같은 자리)에 둬야 화면 전체를 이어서 덮음
    return (
        <>
            {isReady && !drawn && <LoadingSpinner/>}
            <div ref={setWrap} className="ov-equity-chart">
                {isReady && (
                    <EquityCurve
                        key={equityCurveKey}
                        showMaxBalance={showMaxBalance}
                        showDrawdown={showDrawdown}
                        logScale={logScale}
                        hideScaleButton
                    />
                )}
            </div>
        </>
    );
});

/* ---------- 오버뷰 ---------- */

interface OverviewProps {
    symbols: SymbolConfig[];     // 백테스팅 설정의 심볼 목록 (심볼 줄을 누르면 그 심볼 거래 차트로)
}

const Overview = React.memo(({symbols}: OverviewProps) => {
    const {filteredTrades, loading} = useTradeData();

    const [metricsData, setMetricsData] = useState<ReturnType<typeof calculatePerformanceMetrics> | null>(null);
    const [dataLoading, setDataLoading] = useState(true);
    const [isMounted, setIsMounted] = useState(false);
    const [sharpeLoading, setSharpeLoading] = useState(false);
    const [hasEverHadData, setHasEverHadData] = useState(false); // 한번이라도 데이터가 있었는지

    // 거래 목록의 고유 해시값을 생성 (실제 내용이 바뀔 때만 변경됨)
    const tradesHash = useMemo(() => {
        if (!filteredTrades || filteredTrades.length === 0) {
            return 'empty';
        }

        try {
            // 핵심 속성들로만 해시 생성 (자금 재계산 시 변경되는 필드도 포함)
            const essentialData = filteredTrades.map(trade => ({
                tradeNumber: trade["거래 번호"],
                entryTime: trade["진입 시각"],
                exitTime: trade["청산 시각"],
                profitLoss: trade["손익"],
                netProfitLoss: trade["순손익"],
                currentCapital: trade["현재 자금"],  // 자금 재계산 시 변경
                accumulatedProfitLoss: trade["누적 손익"],  // 자금 재계산 시 변경
                maxDrawdown: trade["최고 드로우다운"]  // 자금 재계산 시 변경
            }));
            return JSON.stringify(essentialData);
        } catch {
            return `fallback-${filteredTrades.length}-${Date.now()}`;
        }
    }, [filteredTrades]);

    // 이전 해시값을 저장
    const prevTradesHashRef = useRef<string>('');
    const initialLoadRef = useRef(true);

    // 마운트 상태 추적
    useEffect(() => {
        setIsMounted(true);
        return () => setIsMounted(false);
    }, []);

    // 샤프 지수가 로딩 중인지 확인하는 함수
    const isSharpeLoading = useCallback((data: any) => {
        return data?.riskAdjustedReturnMetrics?.isLoading === true;
    }, []);

    // 데이터 로딩 상태 및 계산 관련 Effect - useCallback으로 최적화
    const calculateMetricsData = useCallback(() => {
        try {
            setDataLoading(true);
            if (filteredTrades && filteredTrades.length > 0) {
                const calculated = calculatePerformanceMetrics(filteredTrades);

                // 샤프 지수 로딩 상태 확인
                const isSharpeStillLoading = isSharpeLoading(calculated);
                setSharpeLoading(isSharpeStillLoading);

                setMetricsData(calculated);

                // 샤프 지수가 로딩 중이면 dataLoading 상태 유지
                if (!isSharpeStillLoading) {
                    setDataLoading(false);
                } else {
                    // 샤프 지수 로딩이 끝났는지 주기적으로 확인
                    const checkSharpeInterval = setInterval(() => {
                        const newCalculated = calculatePerformanceMetrics(filteredTrades);
                        const stillLoading = isSharpeLoading(newCalculated);

                        if (!stillLoading) {
                            clearInterval(checkSharpeInterval);
                            setMetricsData(newCalculated);
                            setSharpeLoading(false);
                            setDataLoading(false);
                        }
                    }, 500); // 0.5초마다 확인

                    // 최대 10초 후에는 무조건 로딩 종료 (안전장치)
                    setTimeout(() => {
                        clearInterval(checkSharpeInterval);
                        setSharpeLoading(false);
                        setDataLoading(false);
                    }, 10000);

                    return () => clearInterval(checkSharpeInterval);
                }
            } else {
                setMetricsData(null);
                setDataLoading(false);
            }
        } catch (error) {
            console.error('Overview 성능 계산 오류:', error);
            setMetricsData(null);
            setDataLoading(false);
        }
    }, [filteredTrades, isSharpeLoading]);

    // tradesHash가 실제로 변경되었을 때만 계산 수행
    useEffect(() => {
        // 초기 로드이거나 loading 상태면 로딩 표시
        if (loading) {
            setDataLoading(true);
            return;
        }

        // 해시값이 이전과 같다면 (거래 목록이 실제로 바뀌지 않았다면) 아무것도 하지 않음
        if (!initialLoadRef.current && tradesHash === prevTradesHashRef.current) {
            return;
        }

        // 해시값이 바뀌었으므로 이전 값 업데이트
        prevTradesHashRef.current = tradesHash;

        // 0.3초 지연으로 불필요한 계산 방지
        const timer = setTimeout(calculateMetricsData, 300);

        // 초기 로드 완료 표시
        if (initialLoadRef.current) {
            initialLoadRef.current = false;
        }

        return () => clearTimeout(timer);
    }, [tradesHash, loading, calculateMetricsData]);

    // metricsData가 있지만 샤프 지수가 로딩 중인 경우에도 로딩 스피너 표시
    useEffect(() => {
        if (sharpeLoading) {
            setDataLoading(true);
        }
    }, [sharpeLoading]);

    // 데이터가 있을 때 추적
    useEffect(() => {
        if (metricsData && !hasEverHadData) {
            setHasEverHadData(true);
        }
    }, [metricsData, hasEverHadData]);

    // 보조 통계 (지표가 다시 계산될 때만)
    const extras = useMemo(() => computeExtras(filteredTrades), [metricsData]); // eslint-disable-line react-hooks/exhaustive-deps

    // 거래 데이터가 없는 경우
    if (!filteredTrades || filteredTrades.length === 1) {
        return <NoTradesMessage/>;
    }

    // 초기 로딩 중이거나 실제 데이터 로딩 중이면 로딩 스피너 표시
    // hasEverHadData가 false면 아직 초기 로딩 중, true면 필터링으로 인한 상태
    if (dataLoading || sharpeLoading || loading || (!hasEverHadData && !metricsData && !loading && isMounted)) {
        return <LoadingSpinner/>;
    }

    // 데이터가 없거나 에러가 발생한 경우
    if (!metricsData) {
        return <NoTradesMessage/>;
    }

    return (
        <div className="ov-root" data-wait="">
            <div className="ov-page">
                <KpiGrid m={metricsData} x={extras}/>

                <EquityCard m={metricsData} x={extras}/>

                {extras && (
                    <div className="ov-lists">
                        <SymbolCard x={extras} symbols={symbols}/>
                        <RecentCard x={extras}/>
                    </div>
                )}
            </div>
        </div>
    );
});

export default Overview;
