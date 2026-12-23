import {TradeItem} from "@/Components/TradeFilter/TradeFilterContext";
import {formatDateTimeWithWeekday, groupByTradeNumber, GroupedTrade} from './Utils.ts';

export interface MaxRateResult {
    value: string;
    pnl: string;
    time: string;
    no?: number;    // 그 거래 번호
}

export interface MaxProfitLossRateMetricsResult {
    maxIndividualProfitRate: MaxRateResult;
    maxTotalProfitRate: MaxRateResult;
    maxIndividualLossRate: MaxRateResult;
    maxTotalLossRate: MaxRateResult;
}

const NONE: MaxRateResult = {value: '-', pnl: '-', time: '-'};

/**
 * 최대 개별 · 전체 순수익률 / 순손실률
 * - 거래 번호 단위: 분할 청산 줄의 수익률은 같은 기준(진입 증거금 · 진입 시점 자금)이라 합이 거래 전체 수익률
 * - 같은 값이면 더 최근 거래
 */
export const calculateMaxProfitLossRateMetrics = (
    actualTrades: TradeItem[]
): MaxProfitLossRateMetricsResult => {
    const groups = groupByTradeNumber(actualTrades || []);
    const later = (a: Date | null, b: Date | null) => !!a && (!b || a > b);

    const pick = (key: 'individualRate' | 'totalRate', profit: boolean): MaxRateResult => {
        let found: GroupedTrade | null = null;

        for (const g of groups) {
            const v = g[key];
            if (profit ? v < 0 : v >= 0) {
                continue;
            }

            const cur = found ? found[key] : NaN;
            if (!found || (profit ? v > cur : v < cur) || (v === cur && later(g.lastExitTime, found.lastExitTime))) {
                found = g;
            }
        }

        return found
            ? {
                value: `${found[key].toFixed(2)}%`,
                pnl: found.pnl.toLocaleString(),
                time: formatDateTimeWithWeekday(found.lastExitTime),
                no: found.no,
            }
            : {...NONE};
    };

    return {
        maxIndividualProfitRate: pick('individualRate', true),
        maxTotalProfitRate: pick('totalRate', true),
        maxIndividualLossRate: pick('individualRate', false),
        maxTotalLossRate: pick('totalRate', false),
    };
};
