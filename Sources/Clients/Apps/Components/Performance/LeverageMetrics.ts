import {TradeItem} from "@/Components/TradeFilter/TradeFilterContext";
import {safeNumber} from './Utils.ts';

export interface LeverageMetricsResult {
    average: string;
    max: string;
    min: string;
    maxTime: string;    // 최대 · 최소 레버리지로 처음 진입한 시각 (없으면 '-')
    minTime: string;
    maxNo?: number;     // 그 거래 번호
    minNo?: number;
}

export const calculateLeverageMetrics = (
    actualTrades: TradeItem[]
): LeverageMetricsResult => {
    // 거래 번호별로 첫 번째 레버리지 값만 사용 (같은 거래 번호는 한 거래로 취급)
    const uniqueTradeLeverages = new Map<number, number>();
    const entryTimes = new Map<number, string>();   // 거래 번호 → 첫 진입 시각

    actualTrades.forEach(trade => {
        const tradeNumber = safeNumber(trade["거래 번호"]);
        const leverage = safeNumber(trade["레버리지"]);

        // 0번 거래 번호 제외 및 레버리지가 유효한 값인지 확인
        if (tradeNumber !== 0 && leverage > 0) {
            // 해당 거래 번호가 아직 Map에 없을 때만 추가 (첫 번째 값만 사용)
            if (!uniqueTradeLeverages.has(tradeNumber)) {
                uniqueTradeLeverages.set(tradeNumber, leverage);
            }

            const entry = String(trade["진입 시각"] ?? '-');
            const prev = entryTimes.get(tradeNumber);
            if (entry !== '-' && (prev === undefined || entry < prev)) {
                entryTimes.set(tradeNumber, entry);
            }
        }
    });

    // Map의 values()를 배열로 변환
    const leverages = Array.from(uniqueTradeLeverages.values());

    if (leverages.length === 0) {
        return {average: '-', max: '-', min: '-', maxTime: '-', minTime: '-'};
    }

    const sum = leverages.reduce((acc, val) => acc + val, 0);
    // 평균은 소수 둘째 자리까지 (정수 반올림하면 7.6배가 8배로 보임)
    const average = sum / leverages.length;
    const max = Math.max(...leverages);
    const min = Math.min(...leverages);

    // 같은 레버리지가 여러 번이면 가장 이른 진입 (시각은 'YYYY-MM-DD HH:MM:SS' 라 글자 순 = 시간 순)
    const firstOf = (target: number) => {
        let first = '-';
        let firstNo: number | undefined;
        uniqueTradeLeverages.forEach((leverage, no) => {
            const time = entryTimes.get(no);
            if (leverage === target && time && (first === '-' || time < first)) {
                first = time;
                firstNo = no;
            }
        });
        return {time: first, no: firstNo};
    };
    const atMax = firstOf(max);
    const atMin = firstOf(min);

    return {
        average: (Math.round(average * 100) / 100).toString(),
        max: Math.round(max).toString(),
        min: Math.round(min).toString(),
        maxTime: atMax.time,
        minTime: atMin.time,
        maxNo: atMax.no,
        minNo: atMin.no
    };
};
