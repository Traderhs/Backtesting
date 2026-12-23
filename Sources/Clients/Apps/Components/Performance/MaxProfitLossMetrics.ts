import {TradeItem} from "@/Components/TradeFilter/TradeFilterContext";
import {formatDateTimeWithWeekday, groupByTradeNumber} from './Utils.ts';

export interface MaxProfitLossMetricsResult {
    maxProfit: number | string;
    maxProfitIndividualRate: string;
    maxProfitTotalRate: string;
    maxProfitTime: string;
    maxProfitNo?: number;       // 그 거래 번호
    maxLoss: number | string;
    maxLossIndividualRate: string;
    maxLossTotalRate: string;
    maxLossTime: string;
    maxLossNo?: number;
}

/**
 * 최대 순수익 · 최대 순손실
 * - 거래 번호 단위 (분할 청산 줄은 합산, 시각은 마지막 청산)
 * - 같은 값이면 더 최근 거래
 */
export const calculateMaxProfitLossMetrics = (
    actualTrades: TradeItem[]
): MaxProfitLossMetricsResult => {
    const groups = groupByTradeNumber(actualTrades || []);

    const later = (a: Date | null, b: Date | null) => !!a && (!b || a > b);
    let best: ReturnType<typeof groupByTradeNumber>[number] | null = null;
    let worst: ReturnType<typeof groupByTradeNumber>[number] | null = null;

    for (const g of groups) {
        // 수익 거래 (0 포함)
        if (g.pnl >= 0 && (!best || g.pnl > best.pnl || (g.pnl === best.pnl && later(g.lastExitTime, best.lastExitTime)))) {
            best = g;
        }

        // 손실 거래 (음수만)
        if (g.pnl < 0 && (!worst || g.pnl < worst.pnl || (g.pnl === worst.pnl && later(g.lastExitTime, worst.lastExitTime)))) {
            worst = g;
        }
    }

    const rate = (v: number) => `${v.toFixed(2)}%`;

    return {
        maxProfit: best ? best.pnl : '-',
        maxProfitIndividualRate: best ? rate(best.individualRate) : '-',
        maxProfitTotalRate: best ? rate(best.totalRate) : '-',
        maxProfitTime: best ? formatDateTimeWithWeekday(best.lastExitTime) : '-',
        maxProfitNo: best?.no,
        maxLoss: worst ? worst.pnl : '-',
        maxLossIndividualRate: worst ? rate(worst.individualRate) : '-',
        maxLossTotalRate: worst ? rate(worst.totalRate) : '-',
        maxLossTime: worst ? formatDateTimeWithWeekday(worst.lastExitTime) : '-',
        maxLossNo: worst?.no,
    };
};
