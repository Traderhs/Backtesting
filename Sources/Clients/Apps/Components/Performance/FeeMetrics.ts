import {TradeItem} from "@/Components/TradeFilter/TradeFilterContext";
import {safeNumber} from './Utils.ts';

export interface FeeMetricsResult {
    totalEntryFee: number;
    totalExitFee: number;
    totalLiquidationFee: number;
    totalFee: number;
}

export const calculateFeeMetrics = (
    actualTrades: TradeItem[]
): FeeMetricsResult => {
    // 진입 수수료는 엔진이 분할 청산 줄마다 청산 수량 비율만큼 나눠 기록 → 모든 줄 합산이 거래 전체 진입 수수료
    let totalEntryFee = 0;
    let totalExitFee = 0;
    let totalLiquidationFee = 0;

    actualTrades.forEach((trade: TradeItem) => {
        // 0번 거래 번호 제외
        if (safeNumber(trade["거래 번호"]) === 0) return;

        totalEntryFee += safeNumber(trade["진입 수수료"]);
        totalExitFee += safeNumber(trade["청산 수수료"]);
        totalLiquidationFee += safeNumber(trade["강제 청산 수수료"]);
    });

    const totalFee = totalEntryFee + totalExitFee + totalLiquidationFee;

    return {
        totalEntryFee,
        totalExitFee,
        totalLiquidationFee,
        totalFee
    };
};
