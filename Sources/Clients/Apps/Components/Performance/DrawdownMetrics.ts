import {TradeItem} from "@/Components/TradeFilter/TradeFilterContext";
import {formatDuration, formatPercent} from './Utils.ts';

export interface DrawdownMetricsResult {
    avgDepth: string;                 // 드로우다운 평균 깊이
    totalDownsideDuration: string;    // 드로우다운 합계 하락 기간
    avgDownsideDuration: string;      // 드로우다운 평균 하락 기간
    maxDownsideDuration: string;      // 드로우다운 최대 하락 기간
    downsideDurationRatio: string;    // 드로우다운 하락 기간 비율
    totalRecoveryDuration: string;    // 드로우다운 합계 회복 기간
    avgRecoveryDuration: string;      // 드로우다운 평균 회복 기간
    maxRecoveryDuration: string;      // 드로우다운 최대 회복 기간
    recoveryDurationRatio: string;    // 드로우다운 회복 기간 비율
}

/**
 * 드로우다운 관련 통계를 계산하는 함수
 * @param actualTrades 실제 거래 내역 (0번 거래 제외)
 * @param startDate 거래 시작 날짜
 * @param endDate 거래 종료 날짜
 */
export const calculateDrawdownMetrics = (
    actualTrades: TradeItem[],
    startDate: Date | null,
    endDate: Date | null
): DrawdownMetricsResult => {
    // 드로우다운 계산을 위한 변수들
    const depthList: number[] = [];
    const downsideList: number[] = [];
    const recoveryList: number[] = [];

    // 고점(드로우다운 0) 시각 → 저점 시각 → 회복(다시 0) 시각
    //   하락 기간 = 고점 ~ 저점, 회복 기간 = 저점 ~ 회복
    let peakTime: Date | null = startDate;
    let ddStartTime: Date | null = null;
    let troughTime: Date | null = null;
    let currentDepth = 0;

    // 청산 시각 순으로 정렬된 거래 생성
    // 드로우다운은 계좌 단위 값이라 분할 청산 줄까지 모두 청산 시각 순으로 봄
    const sortedTrades = actualTrades
        .filter(trade => Number(trade["거래 번호"]) !== 0)
        .map((trade, i) => ({trade, i, t: new Date(String(trade["청산 시각"])).getTime()}))
        .sort((a, b) => a.t - b.t || a.i - b.i)
        .map(item => item.trade);

    // 정렬된 거래가 없으면 빈 결과 반환
    if (sortedTrades.length === 0) {
        return {
            avgDepth: '-',
            totalDownsideDuration: '-',
            avgDownsideDuration: '-',
            maxDownsideDuration: '-',
            downsideDurationRatio: '-',
            totalRecoveryDuration: '-',
            avgRecoveryDuration: '-',
            maxRecoveryDuration: '-',
            recoveryDurationRatio: '-'
        };
    }

    // 드로우다운 통계 계산
    for (const trade of sortedTrades) {
        const dd = Number(trade["드로우다운"] || 0);
        const time = new Date(String(trade["청산 시각"]));

        if (dd > 0) {
            // 드로우다운 시작: 직전 고점 시각부터 (고점이 없으면 이번 청산 시각)
            if (ddStartTime === null) {
                ddStartTime = peakTime ?? time;
            }

            // 더 깊어지면 저점 갱신
            if (dd > currentDepth) {
                currentDepth = dd;
                troughTime = time;
            }
        } else {
            // 회복 (또는 계속 고점)
            if (ddStartTime !== null && troughTime !== null && currentDepth > 0) {
                depthList.push(currentDepth);
                downsideList.push((troughTime.getTime() - ddStartTime.getTime()) / 1000);
                recoveryList.push((time.getTime() - troughTime.getTime()) / 1000);
            }

            ddStartTime = null;
            troughTime = null;
            currentDepth = 0;
            peakTime = time;
        }
    }

    // 마지막 거래가 드로우다운 상태인 경우: 하락은 기록, 아직 회복 전이므로 회복 기간은 없음
    if (ddStartTime !== null && troughTime !== null && currentDepth > 0) {
        depthList.push(currentDepth);
        downsideList.push((troughTime.getTime() - ddStartTime.getTime()) / 1000);
    }

    // 통계 계산
    const avgDepth = depthList.length > 0
        ? depthList.reduce((sum, val) => sum + val, 0) / depthList.length
        : '-';

    const avgDownsideDuration = downsideList.length > 0
        ? downsideList.reduce((sum, val) => sum + val, 0) / downsideList.length
        : '-';

    const maxDownsideDuration = downsideList.length > 0
        ? Math.max(...downsideList)
        : '-';

    const totalDownsideDuration = downsideList.reduce((sum, val) => sum + val, 0);

    const avgRecoveryDuration = recoveryList.length > 0
        ? recoveryList.reduce((sum, val) => sum + val, 0) / recoveryList.length
        : '-';

    const maxRecoveryDuration = recoveryList.length > 0
        ? Math.max(...recoveryList)
        : '-';

    const totalRecoveryDuration = recoveryList.reduce((sum, val) => sum + val, 0);

    // 전체 거래 기간 계산 (초 단위)
    let totalTradingDuration = 0;
    if (startDate && endDate) {
        totalTradingDuration = (endDate.getTime() - startDate.getTime()) / 1000;
    }

    // 비율 계산
    const downsideDurationRaw = totalTradingDuration > 0 ? (totalDownsideDuration / totalTradingDuration) * 100 : 0;
    const recoveryDurationRaw = totalTradingDuration > 0 ? (totalRecoveryDuration / totalTradingDuration) * 100 : 0;

    const downsideDurationRatio = totalTradingDuration > 0 && downsideDurationRaw > 0
        ? formatPercent(downsideDurationRaw)
        : '-';

    const recoveryDurationRatio = totalTradingDuration > 0 && recoveryDurationRaw > 0
        ? formatPercent(recoveryDurationRaw)
        : '-';

    return {
        avgDepth: formatPercent(avgDepth),
        totalDownsideDuration: totalDownsideDuration !== 0 ? formatDuration(new Date(0), new Date(totalDownsideDuration * 1000)) : '-',
        avgDownsideDuration: avgDownsideDuration !== '-' ? formatDuration(new Date(0), new Date(avgDownsideDuration * 1000)) : '-',
        maxDownsideDuration: maxDownsideDuration !== '-' ? formatDuration(new Date(0), new Date(maxDownsideDuration * 1000)) : '-',
        downsideDurationRatio: downsideDurationRatio,
        totalRecoveryDuration: totalRecoveryDuration !== 0 ? formatDuration(new Date(0), new Date(totalRecoveryDuration * 1000)) : '-',
        avgRecoveryDuration: avgRecoveryDuration !== '-' ? formatDuration(new Date(0), new Date(avgRecoveryDuration * 1000)) : '-',
        maxRecoveryDuration: maxRecoveryDuration !== '-' ? formatDuration(new Date(0), new Date(maxRecoveryDuration * 1000)) : '-',
        recoveryDurationRatio: recoveryDurationRatio
    };
};
