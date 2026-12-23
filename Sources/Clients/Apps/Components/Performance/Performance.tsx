import React, {useEffect, useState} from 'react';
import './Performance.css';
import '@/Components/Overview/Overview.css';
// 전략 에디터와 같은 전환 버튼 (모양은 StrategyEditor.css 의 .se-seg)
import '@/Components/StrategyEditor/StrategyEditor.css';
import {Segmented} from '@/Components/StrategyEditor/EditorUI';
import {
    AVG_TIPS,
    BALANCE_TIPS,
    DIST_TIPS,
    DRAWDOWN_TIPS,
    EDGE_TIPS,
    EFFICIENCY_TIPS,
    FEE_TIPS,
    FUNDING_TIPS,
    GROWTH_TIPS,
    HOLD_TIPS,
    LEVERAGE_TIPS,
    MAX_TIPS,
    MONTHLY_TIPS,
    PARTICIPATION_TIPS,
    PNL_TIPS,
    SIDE_TIPS,
    STREAK_TIPS,
    SYMBOL_TIPS,
    TRADE_TIPS,
} from './PerformanceTips';
import LoadingSpinner from '@/Components/Common/LoadingSpinner';
import {NoTradesMessage, useTradeData} from '@/Components/TradeFilter';
import {calculatePerformanceMetrics, PerformanceMetrics} from './Report';
import {type MaxRateResult} from './MaxProfitLossRateMetrics';
import {calculateStreaks} from './Streaks';
import {formatDuration, parseDate} from './Utils';
import {FitValue, fmtDate, fmtPct as fmtPctBase, pct, SplitBar, tone} from '@/Components/Overview/OverviewParts';
import {
    Card,
    Cell,
    computeDistribution,
    computeMonthly,
    computeSide,
    DistData,
    DrawdownChart,
    DrawdownPoint,
    Histogram,
    isLong,
    KvList,
    money,
    moneyShort,
    MonthlyData,
    MonthlyHeatmap,
    pctDigits,
    percent,
    percentShort,
    ratio,
    SideData,
    SideRow,
    SIDES,
    SideTable,
    StreakTable,
    Strip,
    times,
    toneOf,
    when,
} from './PerformanceParts';

/**
 * 성과 지표
 * - 방향별 요약 다음은 예전 '전략 성과' 표의 순서 · 묶음 · 이름 그대로:
 *   자금 → 펀딩 → 수수료 → 레버리지 → 손익 합계 → 평균 → 최대 → 거래 우위 지표(승률 · 손익비 · 기대값 …) → 성장률
 *   → 수익 효율성 지수 → 거래 횟수 → 드로우다운(MDD · 최대 낙폭 금액 포함) → 시장 참여 → 보유 시간 → 보유 심볼 수 → 연속 거래 표
 * - 카드 이름은 항목을 나열하지 않고 묶음 이름 하나만
 * - 드로우다운은 '고점에서 줄어든 정도'라 값 자체가 크기 → 앱 전체에서 부호 없이 표시
 * - 새로 더한 지표는 같은 묶음 안에서 예전 지표 뒤에 둠
 * - 지표 값은 기존 계산 함수 결과를 그대로 씀 (롱 · 숏은 같은 함수를 방향별 거래에 돌린 값)
 */

interface PerformanceProps {
    config: any;
}

// 고점 자금 → 저점 자금 (시각은 청산 시각, 첫 거래 전 고점이면 빈 문자열)
interface Trough {
    peak: number;
    peakTime: string;
    low: number;
    lowTime: string;
    lowNo: number;      // 저점을 만든 거래 번호
}

interface ViewData {
    m: PerformanceMetrics;
    sides: SideData[];
    monthly: MonthlyData | null;
    dist: Record<'개별' | '전체', DistData | null>;
    streaks: ReturnType<typeof calculateStreaks>;
    mdd: Trough | null;    // MDD 가 난 고점 · 저점
    fall: Trough | null;   // 최대 낙폭 금액이 난 고점 · 저점 (MDD 와 다른 구간일 수 있음)
    ddCount: number;       // 드로우다운 횟수 (고점에서 내려간 구간 수, 미회복 포함)
    ulcer: number;         // 얼서 지수 (낙폭 제곱의 시간 평균의 제곱근)
    ddPoints: DrawdownPoint[];  // 드로우다운 흐름 (거래 기간을 같은 간격으로 나눈 구간별 최댓값)
}

const Pair = ({k, v, t}: { k: string; v: React.ReactNode; t?: string }) => (
    <span className="ov-pair"><i>{k}</i><b className={`num${t ? ` ${t}` : ''}`}>{v}</b></span>
);

const Stat = ({k, v, t, w}: { k: string; v: React.ReactNode; t?: string; w?: React.ReactNode }) => (
    <div className="ov-stat">
        <i><span>{k}</span></i>
        <b className={`num${t ? ` ${t}` : ''}`}><span>{v}</span></b>
        {w !== undefined && <em className="num"><span>{w}</span></em>}
    </div>
);

const NONE: Cell = {v: '-'};

// 방향별 칸: 그 방향 거래가 없으면 '-'
const row = (k: string, sides: SideData[], f: (s: SideData, i: number) => Cell, opt: Partial<SideRow> = {}): SideRow => ({
    k,
    ...opt,
    cells: sides.map((s, i) => (s.count === 0 ? NONE : f(s, i))),
});

// 묶음 이름만 있는 줄: 아래 하위 줄들이 서로 동등할 때 (어느 하나를 대표로 올리지 않음)
const group = (k: string): SideRow => ({k, cells: []});

// 퍼센트: 자릿수를 주지 않으면 크기에 맞춤 (1,000% 이상 정수)
const fmtPct = (v: number, sign = false, digits?: number) => fmtPctBase(v, sign, digits ?? pctDigits(v));

// sign: 부호가 의미인 줄(순손익 · 기대값 · 펀딩비 합계 등)은 양수에도 +
const moneyCell = (v: number | string | undefined, t?: string, sign = false): Cell => ({
    v: money(v, sign),
    c: moneyShort(v, sign),
    t: t ?? toneOf(v),
});
const signedMoney = (v: number | string | undefined) => moneyCell(v, undefined, true);

const pctCell = (v: number | string | undefined, t?: string, sign = false): Cell => ({
    v: percent(v, sign),
    c: percentShort(v, sign),
    t: t ?? toneOf(v),
});
const signedPct = (v: number | string | undefined) => pctCell(v, undefined, true);

const textCell = (v: string | undefined | null, t = ''): Cell => ({v: v && v !== '' ? v : '-', t});

const lev = (v: string | number) => {
    const n = Number(v);
    return isNaN(n) || v === '-' ? '-' : `${n.toLocaleString('en-US')}x`;
};

const unit = (v: string | number, u: string) => {
    const n = Number(v);
    return isNaN(n) || v === '-' ? '-' : `${n.toLocaleString('en-US')}${u}`;
};

/* ---------- 방향별 요약 ---------- */

function SideSummary({sides}: { sides: SideData[] }) {
    const all = sides[0];

    return (
        <Card title="방향별 성과" tips={SIDE_TIPS}>
            <div className="pf-sides">
                {sides.map((s, i) => {
                    const share = all.count > 0 ? (s.count / all.count) * 100 : 0;
                    const empty = s.count === 0;
                    return (
                        <div key={SIDES[i]} className={`pf-side${empty ? ' empty' : ''}`}>
                            <div className="pf-side-h">
                                <b><span>{SIDES[i]}</span></b>
                                <i className="num">
                                    <span>{i === 0 ? `진입 ${times(s.count)}` : `${times(s.count)} · ${fmtPct(share, false, 1)}`}</span>
                                </i>
                            </div>
                            <FitValue
                                roll
                                className={`pf-side-v num ${empty ? '' : tone(s.net)}`}
                                full={empty ? '-' : money(s.net, true)}
                                compact={empty ? undefined : moneyShort(s.net, true)}
                            />
                            <div className="pf-side-p num">
                                <span>
                                    {empty ? '거래 없음' : <><em
                                        className={tone(s.netPct)}>{fmtPct(s.netPct, true)}</em><i> 초기 자금 대비</i></>}
                                </span>
                            </div>
                            <div className="pf-side-bar"
                                 data-tip={empty ? undefined : `수익 ${times(s.wins)} · 손실 ${times(s.losses)}`}>
                                {empty ? <div className="pf-side-bar-none"/> : <SplitBar a={s.wins} b={s.losses}/>}
                            </div>
                            <div className="pf-side-f">
                                <Pair k="승률" v={empty ? '-' : fmtPct(s.winRate)}/>
                                <Pair k="손익비" v={empty ? '-' : ratio(s.payoff)}/>
                            </div>
                        </div>
                    );
                })}
            </div>
        </Card>
    );
}

/* ---------- 계좌 단위 ---------- */

const balanceWhen = (rate: string, time: string, t: string) => {
    const w = when(time);
    return <><em className={t}>{fmtPct(pct(rate), true)}</em> · {w ? w.v : '시작 시점'}</>;
};

function BalanceCard({m}: { m: PerformanceMetrics }) {
    const b = m.balanceMetrics;
    const netPct = pct(m.totalProfitLossMetrics.totalProfitLossPercent);
    const lowT = b.lowestBalanceValue === b.initialBalance ? 'up' : 'dn';

    return (
        <Card title="자금" tips={BALANCE_TIPS}>
            <KvList tips={BALANCE_TIPS} rows={[
                {
                    k: '거래 기간',
                    tip: {...BALANCE_TIPS['거래 기간'], n: m.tradingPeriod},
                    v: formatDuration(m.startDate, m.endDate),
                    w: `${fmtDate(m.startDate)} ~ ${fmtDate(m.endDate)}`,
                },
                {k: '초기 자금', v: money(b.initialBalance), c: moneyShort(b.initialBalance)},
                {
                    k: '종료 자금', v: money(b.endingBalance), c: moneyShort(b.endingBalance),
                    t: tone(b.endingBalance - b.initialBalance),
                    w: <><em className={tone(netPct)}>{fmtPct(netPct, true)}</em> · 초기 자금 대비</>,
                },
                {
                    k: '최고 자금', v: money(b.highestBalanceValue), c: moneyShort(b.highestBalanceValue),
                    w: balanceWhen(b.highestBalancePercentage, b.highestBalanceTime, 'up'),
                    no: b.highestBalanceNo,
                },
                {
                    k: '최저 자금', v: money(b.lowestBalanceValue), c: moneyShort(b.lowestBalanceValue),
                    w: balanceWhen(b.lowestBalancePercentage, b.lowestBalanceTime, lowT),
                    no: b.lowestBalanceNo,
                },
            ]}/>
        </Card>
    );
}

// 고점 · 저점 자금과 시각 (툴팁 참고 줄)
const troughNote = (x: Trough) =>
    `고점: ${money(x.peak)} · ${x.peakTime ? x.peakTime.slice(0, 16) : '시작 시점'}\n저점: ${money(x.low)} · ${x.lowTime.slice(0, 16)}`;

// 위: 가장 깊었던 하락(MDD · 금액, 저점 시각) / 아래: 구간 전체 요약 → 흐름 차트 → 기간 표
function DrawdownCard({data}: { data: ViewData }) {
    const d = data.m.drawdownMetrics;
    const depth = pct(d.avgDepth);
    const end = data.m.endDate?.getTime() ?? NaN;
    const mdd = pct(data.m.riskRewardMetrics.mdd);
    const {mdd: at, fall} = data;
    const amount = fall ? fall.peak - fall.low : 0;

    return (
        <Card title="드로우다운" tips={DRAWDOWN_TIPS} className="pf-ddc">
            <Strip tips={DRAWDOWN_TIPS} items={[
                {
                    k: 'MDD',
                    v: isFinite(mdd) ? fmtPct(mdd) : '-',
                    t: !isFinite(mdd) ? '' : mdd > 0 ? 'dn' : 'up',
                    w: when(at?.lowTime)?.v ?? '-',
                    no: at?.lowNo,
                    tip: at ? {...DRAWDOWN_TIPS['MDD'], n: troughNote(at)} : undefined,
                },
                {
                    k: '최대 낙폭 금액',
                    v: money(amount),
                    c: moneyShort(amount),
                    t: amount > 0 ? 'dn' : 'up',
                    w: when(fall?.lowTime)?.v ?? '-',
                    no: fall?.lowNo,
                    tip: fall ? {...DRAWDOWN_TIPS['최대 낙폭 금액'], n: troughNote(fall)} : undefined,
                },
            ]}/>
            <Strip tips={DRAWDOWN_TIPS} items={[
                {
                    k: '평균 깊이',
                    v: isFinite(depth) ? fmtPct(depth) : '-',
                    t: !isFinite(depth) ? '' : depth > 0 ? 'dn' : 'up'
                },
                {k: '횟수', v: times(data.ddCount)},
                {k: '얼서 지수', v: isFinite(data.ulcer) ? fmtPct(data.ulcer, false, 2) : '-'},
            ]}/>
            {data.ddPoints.length > 1 && <DrawdownChart points={data.ddPoints} end={end}/>}
            <SideTable
                tips={DRAWDOWN_TIPS}
                headK="기간"
                heads={['하락', '회복']}
                rows={[
                    {k: '합계', cells: [textCell(d.totalDownsideDuration), textCell(d.totalRecoveryDuration)]},
                    {k: '평균', cells: [textCell(d.avgDownsideDuration), textCell(d.avgRecoveryDuration)]},
                    {k: '최대', cells: [textCell(d.maxDownsideDuration), textCell(d.maxRecoveryDuration)]},
                    {k: '비율', cells: [textCell(d.downsideDurationRatio), textCell(d.recoveryDurationRatio)]},
                ]}
            />
        </Card>
    );
}

function GrowthCard({m}: { m: PerformanceMetrics }) {
    const a = m.agrMetrics;
    const g = (k: string, v: string) => ({k, v: percent(v), c: percentShort(v), t: toneOf(v)});

    return (
        <Card title="성장률" tips={GROWTH_TIPS}>
            <KvList tips={GROWTH_TIPS} rows={[
                g('일간 · CDGR', a.cdgr),
                g('주간 · CWGR', a.cwgr),
                g('월간 · CMGR', a.cmgr),
                g('분기 · CQGR', a.cqgr),
                g('연간 · CAGR', a.cagr),
            ]}/>
        </Card>
    );
}

function EfficiencyCard({m}: { m: PerformanceMetrics }) {
    const r = m.riskAdjustedReturnMetrics;
    const loading = r.isLoading;
    const val = (v: string) => (loading ? '계산 중' : ratio(v));
    const t = (v: string) => (loading || v === '∞' ? '' : toneOf(v));
    // 계산에 쓴 무위험 이자율은 지표가 아니므로 줄 대신 툴팁에
    const withRate = (k: string) => ({
        ...EFFICIENCY_TIPS[k],
        n: `${r.riskFreeRate ? `무위험 이자율(연): ${r.riskFreeRate}\n` : ''}${EFFICIENCY_TIPS[k].n}`,
    });

    return (
        <Card title="수익 효율성 지수" tips={EFFICIENCY_TIPS}>
            <KvList tips={EFFICIENCY_TIPS} rows={[
                {k: '칼마 지수', v: val(r.calmarRatio), t: t(r.calmarRatio)},
                {k: '샤프 지수', tip: withRate('샤프 지수'), v: val(r.sharpeRatio), t: t(r.sharpeRatio)},
                {k: '소르티노 지수', tip: withRate('소르티노 지수'), v: val(r.sortinoRatio), t: t(r.sortinoRatio)},
            ]}/>
        </Card>
    );
}

/* ---------- 월별 수익률 ---------- */

function MonthlyCard({data}: { data: MonthlyData }) {
    return (
        <Card title="월별 수익률" tips={MONTHLY_TIPS}>
            <div className="pf-hm-wrap">
                <MonthlyHeatmap data={data}/>
            </div>
            <footer className="ov-equity-f">
                <Stat k="기간" v={`${data.count.toLocaleString('en-US')}개월`}
                      w={`수익 ${data.positive.toLocaleString('en-US')} · 손실 ${data.negative.toLocaleString('en-US')} · 보합 ${(data.count - data.positive - data.negative).toLocaleString('en-US')}`}/>
                <Stat k="최고 월" v={data.best ? fmtPct(data.best.ret, true) : '-'}
                      t={data.best ? tone(data.best.ret) : ''}
                      w={data.best?.label ?? '-'}/>
                <Stat k="최저 월" v={data.worst ? fmtPct(data.worst.ret, true) : '-'}
                      t={data.worst ? tone(data.worst.ret) : ''}
                      w={data.worst?.label ?? '-'}/>
                <Stat k="월 평균" v={fmtPct(data.mean, true)} t={tone(data.mean)} w={`표준편차 ${fmtPct(data.std)}`}/>
            </footer>
        </Card>
    );
}

/* ---------- 전체 · 롱 · 숏 비교 표 ---------- */

function PnlCard({m, sides}: { m: PerformanceMetrics; sides: SideData[] }) {
    const pl = m.totalProfitLossMetrics;

    return (
        <Card title="손익 합계" tips={PNL_TIPS}>
            <SideTable tips={PNL_TIPS} rows={[
                row('순손익 합계', sides, (s, i) => (i === 0 ? signedMoney(pl.totalProfitLoss) : signedMoney(s.net))),
                row('순손익률', sides, (s, i) => (i === 0 ? signedPct(pl.totalProfitLossPercent) : signedPct(s.netPct)), {sub: true}),
                row('순수익 합계', sides, s => moneyCell(s.totalProfit, 'up')),
                row('순수익률', sides, s => pctCell(s.totalProfitPercent, 'up'), {sub: true}),
                row('순손실 합계', sides, s => moneyCell(s.totalLoss, 'dn')),
                row('순손실률', sides, s => pctCell(s.totalLossPercent, 'dn'), {sub: true}),
            ]}/>
        </Card>
    );
}

// 승패 결과에서 나오는 거래 우위 (드로우다운 지표는 드로우다운 카드에)
function EdgeCard({sides}: { sides: SideData[] }) {
    return (
        <Card title="거래 우위 지표" tips={EDGE_TIPS}>
            <SideTable tips={EDGE_TIPS} rows={[
                row('승률', sides, s => ({v: fmtPct(s.winRate)})),
                row('손익비', sides, s => ({v: ratio(s.payoff)})),
                row('기대값', sides, s => signedMoney(s.expectancy)),
                row('수익 팩터', sides, s => ({v: ratio(s.profitFactor)})),
                row('손익분기 승률', sides, s => ({v: fmtPct(s.breakEvenWin)})),
                row('켈리 비율', sides, s => ({v: fmtPct(s.kelly, true), t: tone(s.kelly)})),
                row('SQN', sides, s => ({v: ratio(s.sqn), t: tone(s.sqn)})),
            ]}/>
        </Card>
    );
}

function AvgCard({sides}: { sides: SideData[] }) {
    return (
        <Card title="평균 손익" tips={AVG_TIPS}>
            <SideTable tips={AVG_TIPS} rows={[
                row('평균 순손익', sides, s => signedMoney(s.avg.avgPnL)),
                row('개별 순손익률', sides, s => signedPct(s.avg.avgIndividualPnLRate), {sub: true}),
                row('전체 순손익률', sides, s => signedPct(s.avg.avgTotalPnLRate), {sub: true}),
                row('평균 순수익', sides, s => moneyCell(s.avg.avgProfit, 'up')),
                row('개별 순수익률', sides, s => pctCell(s.avg.avgProfitIndividualRate, 'up'), {sub: true}),
                row('전체 순수익률', sides, s => pctCell(s.avg.avgProfitTotalRate, 'up'), {sub: true}),
                row('평균 순손실', sides, s => moneyCell(s.avg.avgLoss, 'dn')),
                row('개별 순손실률', sides, s => pctCell(s.avg.avgLossIndividualRate, 'dn'), {sub: true}),
                row('전체 순손실률', sides, s => pctCell(s.avg.avgLossTotalRate, 'dn'), {sub: true}),
            ]}/>
        </Card>
    );
}

function TradeCard({sides}: { sides: SideData[] }) {
    const avgCount = (v: string): Cell => ({v: v === '-' ? '-' : times(v, '회', 2)});

    return (
        <Card title="거래 횟수" tips={TRADE_TIPS}>
            <SideTable tips={TRADE_TIPS} rows={[
                row('진입 횟수', sides, s => ({v: times(s.count)})),
                row('수익 거래', sides, s => ({v: times(s.wins), t: s.wins > 0 ? 'up' : ''}), {sub: true}),
                row('손실 거래', sides, s => ({v: times(s.losses), t: s.losses > 0 ? 'dn' : ''}), {sub: true}),
                group('평균 진입 횟수'),
                row('일간', sides, s => avgCount(s.trade.dailyTradeCount), {sub: true}),
                row('주간', sides, s => avgCount(s.trade.weeklyTradeCount), {sub: true}),
                row('월간', sides, s => avgCount(s.trade.monthlyTradeCount), {sub: true}),
                row('연간', sides, s => avgCount(s.trade.yearlyTradeCount), {sub: true}),
                row('강제 청산 횟수', sides, s => ({v: times(s.liquidations), t: s.liquidations > 0 ? 'dn' : ''})),
                group('최대 연속 거래'),
                row('연승', sides, s => ({
                    v: times(s.maxWinStreak, '연승'),
                    t: s.maxWinStreak > 0 ? 'up' : ''
                }), {sub: true}),
                row('연패', sides, s => ({
                    v: times(s.maxLoseStreak, '연패'),
                    t: s.maxLoseStreak > 0 ? 'dn' : ''
                }), {sub: true}),
            ]}/>
        </Card>
    );
}

function ParticipationCard({sides}: { sides: SideData[] }) {
    return (
        <Card title="시장 참여" tips={PARTICIPATION_TIPS}>
            <SideTable tips={PARTICIPATION_TIPS} rows={[
                row('시장 참여 비율', sides, s => textCell(s.hold.marketParticipationRate)),
                row('수익 거래', sides, s => textCell(s.hold.profitMarketParticipationRate), {sub: true}),
                row('손실 거래', sides, s => textCell(s.hold.lossMarketParticipationRate), {sub: true}),
                row('평균 진입 간격', sides, s => textCell(s.avgEntryGap)),
                row('최장 공백 기간', sides, s => textCell(s.maxIdle)),
            ]}/>
        </Card>
    );
}

function HoldCard({sides}: { sides: SideData[] }) {
    return (
        <Card title="보유 시간" tips={HOLD_TIPS}>
            <SideTable tips={HOLD_TIPS} rows={[
                row('보유 시간 합계', sides, s => textCell(s.hold.totalHoldingTime)),
                row('수익 거래', sides, s => textCell(s.hold.profitTotalHoldingTime), {sub: true}),
                row('손실 거래', sides, s => textCell(s.hold.lossTotalHoldingTime), {sub: true}),
                row('평균 보유 시간', sides, s => textCell(s.hold.avgHoldingTime)),
                row('수익 거래', sides, s => textCell(s.hold.profitAvgHoldingTime), {sub: true}),
                row('손실 거래', sides, s => textCell(s.hold.lossAvgHoldingTime), {sub: true}),
                row('최대 보유 시간', sides, s => ({...textCell(s.maxHold), no: s.maxHoldNo})),
                row('수익 거래', sides, s => ({...textCell(s.hold.maxProfitHoldingTime), no: s.hold.maxProfitHoldingNo}), {sub: true}),
                row('손실 거래', sides, s => ({...textCell(s.hold.maxLossHoldingTime), no: s.hold.maxLossHoldingNo}), {sub: true}),
            ]}/>
        </Card>
    );
}

function SymbolCountCard({sides}: { sides: SideData[] }) {
    return (
        <Card title="보유 심볼 수" tips={SYMBOL_TIPS} className="pf-last">
            <SideTable tips={SYMBOL_TIPS} rows={[
                row('평균', sides, s => ({v: unit(s.symbols.avgSymbolCount, '개')})),
                row('최대', sides, s => ({v: unit(s.symbols.maxSymbolCount, '개')})),
                row('최소', sides, s => ({v: unit(s.symbols.minSymbolCount, '개')})),
            ]}/>
        </Card>
    );
}

function MaxCard({sides}: { sides: SideData[] }) {
    const r = (x: MaxRateResult, t: string): Cell => ({...pctCell(x.value === '-' ? undefined : x.value, t), w: when(x.time), no: x.no});

    return (
        <Card title="최대 손익" tips={MAX_TIPS}>
            <SideTable tips={MAX_TIPS} rows={[
                row('최대 순수익', sides, s => ({...moneyCell(s.max.maxProfit, 'up'), w: when(s.max.maxProfitTime), no: s.max.maxProfitNo})),
                row('최대 순손실', sides, s => ({...moneyCell(s.max.maxLoss, 'dn'), w: when(s.max.maxLossTime), no: s.max.maxLossNo})),
                row('최대 개별 순수익률', sides, s => r(s.maxRate.maxIndividualProfitRate, 'up')),
                row('최대 전체 순수익률', sides, s => r(s.maxRate.maxTotalProfitRate, 'up')),
                row('최대 개별 순손실률', sides, s => r(s.maxRate.maxIndividualLossRate, 'dn')),
                row('최대 전체 순손실률', sides, s => r(s.maxRate.maxTotalLossRate, 'dn')),
            ]}/>
        </Card>
    );
}

function FeeCard({sides}: { sides: SideData[] }) {
    return (
        <Card title="수수료" tips={FEE_TIPS}>
            <SideTable tips={FEE_TIPS} rows={[
                row('수수료 합계', sides, s => moneyCell(s.fee.totalFee, '')),
                row('진입', sides, s => moneyCell(s.fee.totalEntryFee, ''), {sub: true}),
                row('청산', sides, s => moneyCell(s.fee.totalExitFee, ''), {sub: true}),
                row('강제 청산', sides, s => moneyCell(s.fee.totalLiquidationFee, ''), {sub: true}),
            ]}/>
        </Card>
    );
}

function LeverageCard({sides}: { sides: SideData[] }) {
    return (
        <Card title="레버리지" tips={LEVERAGE_TIPS}>
            <SideTable tips={LEVERAGE_TIPS} rows={[
                row('평균', sides, s => ({v: lev(s.leverage.average)})),
                row('최대', sides, s => ({v: lev(s.leverage.max), w: when(s.leverage.maxTime), no: s.leverage.maxNo})),
                row('최소', sides, s => ({v: lev(s.leverage.min), w: when(s.leverage.minTime), no: s.leverage.minNo})),
            ]}/>
        </Card>
    );
}

function FundingCard({sides}: { sides: SideData[] }) {
    return (
        <Card title="펀딩" tips={FUNDING_TIPS}>
            <SideTable tips={FUNDING_TIPS} rows={[
                row('펀딩 횟수', sides, s => ({v: times(s.funding.totalFundingCount)})),
                row('수령', sides, s => ({
                    v: times(s.funding.receivedFundingCount),
                    t: s.funding.receivedFundingCount > 0 ? 'up' : ''
                }), {sub: true}),
                row('지불', sides, s => ({
                    v: times(s.funding.paidFundingCount),
                    t: s.funding.paidFundingCount > 0 ? 'dn' : ''
                }), {sub: true}),
                row('펀딩비 합계', sides, s => signedMoney(s.funding.totalFundingFeeSum || 0)),
                row('수령', sides, s => moneyCell(s.funding.receivedFundingFeeSum || 0), {sub: true}),
                row('지불', sides, s => moneyCell(s.funding.paidFundingFeeSum || 0), {sub: true}),
                row('평균 펀딩비', sides, s => signedMoney(s.funding.avgTotalFundingFee || 0)),
                row('수령', sides, s => moneyCell(s.funding.avgReceivedFundingFee || 0), {sub: true}),
                row('지불', sides, s => moneyCell(s.funding.avgPaidFundingFee || 0), {sub: true}),
            ]}/>
        </Card>
    );
}

const DIST_KEYS = [
    {k: '개별', field: '개별 순손익률'},
    {k: '전체', field: '전체 순손익률'},
] as const;

function DistCard({dist}: { dist: Record<'개별' | '전체', DistData | null> }) {
    const [key, setKey] = useState<'개별' | '전체'>('개별');
    const data = dist[key];

    return (
        <Card
            title="거래별 손익률" tips={DIST_TIPS} className="pf-dist"
            aside={
                <Segmented
                    label="손익률 기준"
                    value={key}
                    options={DIST_KEYS.map(d => ({value: d.k, label: d.k}))}
                    onChange={setKey}
                />
            }
        >
            {data ? (
                <>
                    <div className="pf-dist-body">
                        <Histogram data={data}/>
                    </div>
                    <footer className="pf-dist-f">
                        <Stat k="평균" v={fmtPct(data.mean, true)} t={tone(data.mean)}/>
                        <Stat k="중앙값" v={fmtPct(data.median, true)} t={tone(data.median)}/>
                        <Stat k="표준편차" v={fmtPct(data.std)}/>
                        <Stat k="거래 수" v={`${data.count.toLocaleString('en-US')}회`}/>
                    </footer>
                </>
            ) : <div className="pf-empty"><span>표시할 거래가 없습니다</span></div>}
        </Card>
    );
}

function StreakCard({streaks}: { streaks: ViewData['streaks'] }) {
    return (
        <Card title="연속 거래" tips={STREAK_TIPS}>
            <div className="pf-stks">
                <StreakTable kind="win" map={streaks.winStreaks}/>
                <StreakTable kind="lose" map={streaks.loseStreaks}/>
            </div>
        </Card>
    );
}

/* ---------- 화면 ---------- */

const DD_BUCKETS = 240;     // 드로우다운 흐름 칸 수 (카드 폭보다 촘촘해도 보이지 않음)

// 드로우다운 횟수 · 얼서 지수 · 흐름 (엔진이 청산마다 기록한 드로우다운 %, 청산 시각 순)
//   다음 청산까지 낙폭이 그대로라 보고 거래 기간 전체의 시간 가중 제곱 평균 → 제곱근 = 얼서 지수
const drawdownExtra = (actual: any[], start: Date | null, end: Date | null) => {
    const rows = actual
        .map(t => ({t: parseDate(t['청산 시각'])?.getTime() ?? NaN, dd: Number(t['드로우다운'])}))
        .filter(r => isFinite(r.t) && isFinite(r.dd))
        .sort((a, b) => a.t - b.t);

    let ddCount = 0;
    let prev = 0;
    for (const r of rows) {
        if (r.dd > 0 && prev === 0) {
            ddCount++;
        }
        prev = r.dd;
    }

    const s = start?.getTime() ?? NaN;
    const e = end?.getTime() ?? NaN;
    let ulcer = NaN;
    const ddPoints: DrawdownPoint[] = [];
    if (rows.length && isFinite(s) && isFinite(e) && e > s) {
        const step = (e - s) / DD_BUCKETS;
        for (let i = 0; i < DD_BUCKETS; i++) {
            ddPoints.push({t: s + i * step, dd: 0});
        }

        let area = 0;
        let level = 0;      // 첫 청산 전 낙폭 0
        let at = s;
        // 구간 [at, to] 동안 낙폭이 level 로 유지됨
        const hold = (to: number) => {
            area += level * level * (to - at);
            const first = Math.min(DD_BUCKETS - 1, Math.floor((at - s) / step));
            const last = Math.min(DD_BUCKETS - 1, Math.floor((to - s) / step));
            for (let i = first; i <= last; i++) {
                ddPoints[i].dd = Math.max(ddPoints[i].dd, level);
            }
            at = to;
        };
        for (const r of rows) {
            hold(Math.min(Math.max(r.t, s), e));
            level = r.dd;
        }
        hold(e);
        ulcer = Math.sqrt(area / (e - s));
    }

    return {ddCount, ulcer, ddPoints};
};

// 자금이 고점에서 가장 크게 줄어든 때 (비율 기준 = MDD, 금액 기준 = 최대 낙폭 금액)
const worstFalls = (actual: any[], initial: number): { mdd: Trough | null; fall: Trough | null } => {
    let peak = initial, peakTime = '';
    let mdd: Trough | null = null, fall: Trough | null = null;
    let rate = 0, amount = 0;

    for (const t of actual) {
        const bal = Number(t['현재 자금']);
        if (!isFinite(bal)) {
            continue;
        }
        const time = String(t['청산 시각'] ?? '');
        if (bal > peak) {
            peak = bal;
            peakTime = time;
            continue;
        }
        const at = {peak, peakTime, low: bal, lowTime: time, lowNo: Number(t['거래 번호'])};
        if (peak > 0 && 1 - bal / peak > rate) {
            rate = 1 - bal / peak;
            mdd = at;
        }
        if (peak - bal > amount) {
            amount = peak - bal;
            fall = at;
        }
    }
    return {mdd, fall};
};

const build = (trades: any[], config: any): ViewData | null => {
    const m = calculatePerformanceMetrics(trades, config);
    if (!m) {
        return null;
    }

    const actual = trades.slice(1);
    const initial = m.balanceMetrics.initialBalance;
    const side = (list: any[]) => computeSide(list, initial, m.startDate, m.endDate, config);

    // 전체 순손익은 기존 지표(종료 자금 − 초기 자금) 그대로
    const all = side(actual);
    all.net = Number(m.totalProfitLossMetrics.totalProfitLoss);
    all.netPct = pct(m.totalProfitLossMetrics.totalProfitLossPercent);

    return {
        m,
        sides: [all, side(actual.filter(isLong)), side(actual.filter(t => !isLong(t)))],
        monthly: computeMonthly(trades),
        dist: {개별: computeDistribution(trades, '개별 순손익률'), 전체: computeDistribution(trades, '전체 순손익률')},
        streaks: calculateStreaks(actual),
        ...worstFalls(actual, initial),
        ...drawdownExtra(actual, m.startDate, m.endDate),
    };
};

const Performance: React.FC<PerformanceProps> = ({config}) => {
    const {filteredTrades} = useTradeData();
    const [data, setData] = useState<ViewData | null>(null);

    useEffect(() => {
        if (!filteredTrades || filteredTrades.length <= 1) {
            setData(null);
            return;
        }

        let poll: ReturnType<typeof setInterval> | undefined;
        let stop: ReturnType<typeof setTimeout> | undefined;

        // 계산은 다음 틱에 (탭 전환 직후 화면이 먼저 그려지도록)
        const timer = setTimeout(() => {
            try {
                const next = build(filteredTrades, config);
                setData(next);

                // 무위험 이자율을 불러오는 동안 샤프 · 소르티노 · 칼마는 '계산 중' → 0.5초마다 다시 확인
                if (next?.m.riskAdjustedReturnMetrics.isLoading) {
                    poll = setInterval(() => {
                        const m = calculatePerformanceMetrics(filteredTrades, config);
                        if (m && !m.riskAdjustedReturnMetrics.isLoading) {
                            clearInterval(poll);
                            setData(prev => (prev ? {...prev, m} : prev));
                        }
                    }, 500);
                    stop = setTimeout(() => clearInterval(poll), 10000);
                }
            } catch (error) {
                console.error('성과 지표 계산 중 오류 발생:', error);
                setData(null);
            }
        }, 0);

        return () => {
            clearTimeout(timer);
            clearInterval(poll);
            clearTimeout(stop);
        };
    }, [filteredTrades, config]);

    // 거래 데이터가 없는 경우
    if (!filteredTrades || filteredTrades.length === 1) {
        return <NoTradesMessage/>;
    }

    if (!data) {
        return (
            <div className="pf-loading">
                <LoadingSpinner/>
            </div>
        );
    }

    const {m, sides} = data;

    return (
        <div className="ov-root pf-root">
            <div className="ov-page">
                <SideSummary sides={sides}/>

                {/* 예전 '전략 성과' 표의 순서: 왼쪽 → 오른쪽, 위 → 아래 (한 칸에 두 카드면 그 안에서 위 → 아래) */}
                <div className="pf-grid">
                    <BalanceCard m={m}/>
                    <FundingCard sides={sides}/>
                    <FeeCard sides={sides}/>
                    <LeverageCard sides={sides}/>
                    <PnlCard m={m} sides={sides}/>
                    <AvgCard sides={sides}/>
                    <MaxCard sides={sides}/>
                    <EdgeCard sides={sides}/>
                    <div className="pf-col">
                        <GrowthCard m={m}/>
                        <EfficiencyCard m={m}/>
                    </div>
                    <DistCard dist={data.dist}/>
                </div>

                {data.monthly && <MonthlyCard data={data.monthly}/>}

                <div className="pf-grid">
                    <TradeCard sides={sides}/>
                    <DrawdownCard data={data}/>
                    {/* 한 줄로 놓이면 시장 참여 → 보유 시간 → 보유 심볼 수 (Performance.css 의 .pf-last) */}
                    <div className="pf-col pf-flat">
                        <ParticipationCard sides={sides}/>
                        <SymbolCountCard sides={sides}/>
                    </div>
                    <HoldCard sides={sides}/>
                </div>

                <StreakCard streaks={data.streaks}/>
            </div>
        </div>
    );
};

export default React.memo(Performance);
