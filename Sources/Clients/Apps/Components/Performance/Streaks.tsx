
interface StreakData {
    count: number;   // 해당 연승/연패의 등장 건수
    totalPnl: number; // 해당 연승/연패의 누적 PnL 합계
}

type StreaksMap = Record<number, StreakData>; // 연승/연패 길이별 데이터

// 외부에서도 사용할 수 있도록 calculateStreaks 함수 export
export const calculateStreaks = (actualTrades: any[]) => {
    // Trade Number 별 Net PnL 집계 (분할 청산 합산)
    const netPnlByTradeNumber: Record<number, number> = {};
    const tradeOrder: number[] = [];

    // 거래 번호별 순손익 합산
    for (const trade of actualTrades) {
        const tradeNumber = Number(trade["거래 번호"]);
        if (tradeNumber === 0) continue; // 0번 거래 번호 제외

        const pnlNet = Number(trade["순손익"] || 0);

        if (!netPnlByTradeNumber[tradeNumber]) {
            tradeOrder.push(tradeNumber);
            netPnlByTradeNumber[tradeNumber] = pnlNet;
        } else {
            netPnlByTradeNumber[tradeNumber] += pnlNet;
        }
    }

    // 연승/연패 계산
    const winStreaks: StreaksMap = {};
    const loseStreaks: StreaksMap = {};

    let currentWinning = false; // 현재 연승(true)인지 연패(false)인지
    let streakLength = 0;       // 현재 몇 연승/연패 중인지
    let pnlSum = 0;             // 현재 연승/연패의 누적 PnL
    let first = true;           // 첫 거래 여부

    // 거래 번호 순서대로 순회하면서 연승 연패 계산
    for (const tradeNum of tradeOrder) {
        const pnl = netPnlByTradeNumber[tradeNum];
        const isWin = pnl >= 0;

        // 새 연승/연패 시작: 첫 반복이거나 승패가 바뀌었을 때
        if (first || isWin !== currentWinning) {
            if (!first) {
                // 연승/연패 종료 → 저장
                const streaks = currentWinning ? winStreaks : loseStreaks;
                if (!streaks[streakLength]) {
                    streaks[streakLength] = {count: 1, totalPnl: pnlSum};
                } else {
                    streaks[streakLength].count += 1;
                    streaks[streakLength].totalPnl += pnlSum;
                }
            }

            // 연승/연패 리셋
            currentWinning = isWin;
            streakLength = 1;
            pnlSum = pnl;
            first = false;
        } else {
            // 같은 승/패 연속 → 연승/연패 연장
            streakLength++;
            pnlSum += pnl;
        }
    }

    // 마지막 연승/연패가 남아있으면 저장
    if (!first) {
        const streaks = currentWinning ? winStreaks : loseStreaks;
        if (!streaks[streakLength]) {
            streaks[streakLength] = {count: 1, totalPnl: pnlSum};
        } else {
            streaks[streakLength].count += 1;
            streaks[streakLength].totalPnl += pnlSum;
        }
    }

    // 최대 연승/연패 길이 계산
    const maxWinStreak = Object.keys(winStreaks).length > 0
        ? Math.max(...Object.keys(winStreaks).map(k => parseInt(k)))
        : 0;

    const maxLoseStreak = Object.keys(loseStreaks).length > 0
        ? Math.max(...Object.keys(loseStreaks).map(k => parseInt(k)))
        : 0;

    return {
        winStreaks,
        loseStreaks,
        maxWinStreak,
        maxLoseStreak,
    };
};
