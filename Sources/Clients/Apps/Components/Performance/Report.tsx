import {calculateBalanceMetrics} from './BalanceMetrics.ts';
import {calculateFeeMetrics} from './FeeMetrics.ts';
import {calculateFundingMetrics} from './FundingMetrics.ts';
import {calculateLeverageMetrics} from './LeverageMetrics.ts';
import {calculateTotalProfitLossMetrics} from './TotalProfitLossMetrics.ts';
import {calculateAverageProfitLossMetrics} from './AverageProfitLossMetrics.ts';
import {calculateMaxProfitLossMetrics} from './MaxProfitLossMetrics.ts';
import {calculateMaxProfitLossRateMetrics} from './MaxProfitLossRateMetrics.ts';
import {calculateAGRMetrics} from './AGRMetrics';
import {calculateRiskRewardMetrics} from './RiskRewardMetrics.ts';
import {calculateRiskAdjustedReturnMetrics} from './RiskAdjustedReturnMetrics.ts';
import {calculateTradeCountMetrics} from './TradeCountMetrics.ts';
import {firstEntryDate, formatDateTime, formatDuration, parseDate} from './Utils.ts';
import {calculateStreaks} from './Streaks';
import {calculateDrawdownMetrics} from './DrawdownMetrics';
import {calculateHoldingTimeMetrics} from './HoldingTimeMetrics';
import {calculateSymbolCountMetrics} from './SymbolCountMetrics';

export type PerformanceMetrics = {
    tradingPeriod: string;
    startDate: Date | null;
    endDate: Date | null;
    balanceMetrics: ReturnType<typeof calculateBalanceMetrics>;
    feeMetrics: ReturnType<typeof calculateFeeMetrics>;
    fundingMetrics: ReturnType<typeof calculateFundingMetrics>;
    leverageMetrics: ReturnType<typeof calculateLeverageMetrics>;
    totalProfitLossMetrics: ReturnType<typeof calculateTotalProfitLossMetrics>;
    avgProfitLossMetrics: ReturnType<typeof calculateAverageProfitLossMetrics>;
    maxProfitLossMetrics: ReturnType<typeof calculateMaxProfitLossMetrics>;
    maxProfitLossRateMetrics: ReturnType<typeof calculateMaxProfitLossRateMetrics>;
    agrMetrics: ReturnType<typeof calculateAGRMetrics>;
    riskRewardMetrics: ReturnType<typeof calculateRiskRewardMetrics>;
    riskAdjustedReturnMetrics: ReturnType<typeof calculateRiskAdjustedReturnMetrics>;
    tradeCountMetrics: ReturnType<typeof calculateTradeCountMetrics>;
    streaks: {
        maxWinStreak: number;
        maxLoseStreak: number;
    };
    drawdownMetrics: ReturnType<typeof calculateDrawdownMetrics>;
    holdingTimeMetrics: ReturnType<typeof calculateHoldingTimeMetrics>;
    symbolCountMetrics: ReturnType<typeof calculateSymbolCountMetrics>;
};

export const calculatePerformanceMetrics = (trades: any[], config?: any): PerformanceMetrics | null => {
    if (!trades || trades.length <= 1) {
        return null;
    }

    // 거래 번호 0번을 제외한 실제 거래
    const actualTrades = trades.length > 1 ? trades.slice(1) : [];

    if (actualTrades.length === 0) {
        return null;
    }

    const firstTrade = actualTrades[0];
    const lastTrade = actualTrades[actualTrades.length - 1];
    // 시작 = 가장 이른 진입 (줄은 청산 순이라 첫 줄이 가장 이른 진입이 아닐 수 있음)
    const startDate = firstTrade ? firstEntryDate(actualTrades) : null;
    const endDate = lastTrade ? parseDate(String(lastTrade["청산 시각"])) : null;

    const startDateString = formatDateTime(startDate);
    const endDateString = formatDateTime(endDate);
    const durationString = formatDuration(startDate, endDate);
    const tradingPeriod = `${startDateString} - ${endDateString} (${durationString})`;

    // 분리된 메트릭 계산 함수 사용
    // BalanceMetrics는 초기 자금(trades[0]) 계산을 위해 trades 전체를 사용
    const balanceMetrics = calculateBalanceMetrics(trades);

    // 다른 메트릭 함수들은 실제 거래 내역(actualTrades)을 사용
    const feeMetrics = calculateFeeMetrics(actualTrades);
    const fundingMetrics = calculateFundingMetrics(actualTrades);
    const leverageMetrics = calculateLeverageMetrics(actualTrades);
    const totalProfitLossMetrics = calculateTotalProfitLossMetrics(actualTrades, balanceMetrics.initialBalance);
    const avgProfitLossMetrics = calculateAverageProfitLossMetrics(actualTrades);
    const maxProfitLossMetrics = calculateMaxProfitLossMetrics(actualTrades);
    const maxProfitLossRateMetrics = calculateMaxProfitLossRateMetrics(actualTrades);
    const agrMetrics = calculateAGRMetrics(balanceMetrics.initialBalance, balanceMetrics.endingBalance, startDate, endDate);
    const riskRewardMetrics = calculateRiskRewardMetrics(actualTrades, avgProfitLossMetrics);
    const riskAdjustedReturnMetrics = calculateRiskAdjustedReturnMetrics(
        actualTrades,
        agrMetrics.cagr,
        riskRewardMetrics,
        avgProfitLossMetrics,
        {
            initialBalance: balanceMetrics.initialBalance,
            periodStart: startDate,
            periodEnd: endDate
        }
    );
    const tradeCountMetrics = calculateTradeCountMetrics(
        actualTrades,
        startDate,
        endDate
    );
    const {maxWinStreak, maxLoseStreak} = calculateStreaks(actualTrades);
    const drawdownMetrics = calculateDrawdownMetrics(actualTrades, startDate, endDate);
    const holdingTimeMetrics = calculateHoldingTimeMetrics(actualTrades, config);
    const symbolCountMetrics = calculateSymbolCountMetrics(actualTrades);

    return {
        tradingPeriod,
        startDate,
        endDate,
        balanceMetrics,
        feeMetrics,
        fundingMetrics,
        leverageMetrics,
        totalProfitLossMetrics,
        avgProfitLossMetrics,
        maxProfitLossMetrics,
        maxProfitLossRateMetrics,
        agrMetrics,
        riskRewardMetrics,
        riskAdjustedReturnMetrics,
        tradeCountMetrics,
        streaks: {maxWinStreak, maxLoseStreak},
        drawdownMetrics,
        holdingTimeMetrics,
        symbolCountMetrics
    };
};
