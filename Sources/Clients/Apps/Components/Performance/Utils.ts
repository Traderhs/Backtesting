export const safeNumber = (value: any): number => {
    const num = Number(value);

    return isNaN(num) ? 0 : num;
};

export const parseDate = (dateString: string | undefined): Date | null => {
    if (!dateString || dateString === '-') {
        return null;
    }

    const date = new Date(dateString);

    return isNaN(date.getTime()) ? null : date;
};

export const formatDateTime = (date: Date | null): string => {
    if (!date) {
        return '-';
    }

    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');

    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');
    return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
};

export const formatDateTimeWithWeekday = (date: Date | null): string => {
    if (!date) {
        return '-';
    }

    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');

    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');
    const weekdays = ['일', '월', '화', '수', '목', '금', '토'];
    const weekday = weekdays[date.getDay()];
    return `${year}-${month}-${day} ${hours}:${minutes}:${seconds} (${weekday})`;
};

export const formatDuration = (start: Date | null, end: Date | null): string => {
    if (!start || !end || start.getTime() > end.getTime()) {
        return "-";
    }

    const diff = Math.floor((end.getTime() - start.getTime()) / 1000);
    if (diff < 0) {
        return "-";
    } else if (diff === 0) {
        return "0초";
    }

    const units = [
        {value: 31536000, name: '년'},      // kYear
        {value: 2592000, name: '개월'},     // kMonth
        {value: 604800, name: '주'},        // kWeek
        {value: 86400, name: '일'},         // kDay
        {value: 3600, name: '시간'},        // kHour
        {value: 60, name: '분'},            // kMinute
        {value: 1, name: '초'}              // kSecond
    ];

    const resultUnits: string[] = [];
    let remainder = diff;

    // 1년 = 365일, 1개월 = 30일이라 360 ~ 364일이 '12개월'이 됨 ('3년 12개월') → 개월은 11까지, 나머지는 주 · 일로
    const countOf = (unit: { value: number; name: string }) =>
        Math.min(Math.floor(remainder / unit.value), unit.name === '개월' ? 11 : Infinity);

    // 첫 번째 단위 찾기
    for (const unit of units) {
        if (remainder >= unit.value) {
            const count = countOf(unit);
            resultUnits.push(`${count}${unit.name}`);
            remainder -= count * unit.value;
            break;
        }
    }

    // 2번째 단위 찾기 (0이 아닌 경우만, 최대한 높은 단위)
    for (const unit of units) {
        if (remainder >= unit.value) {
            const count = countOf(unit);
            if (count > 0) {
                resultUnits.push(`${count}${unit.name}`);
                break;
            }
        }
    }

    // 결과가 없으면 초 단위로 표시
    if (resultUnits.length === 0) {
        return `${diff}초`;
    }

    return resultUnits.join(' ');
};

export const calculatePercentage = (value: number, initial: number): string => {
    if (initial === 0) return "-";
    const percentage = ((value - initial) / initial) * 100;
    return `${percentage.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}%`;
};

export const formatDollar = (value: number | string): string => {
    if (value === '-' || value === undefined || value === null) {
        return '-';
    }

    const numValue = typeof value === 'string' ? parseFloat(value) : value;

    if (isNaN(numValue)) {
        return '-';
    }

    if (numValue > 0) {
        return `$${numValue.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
    } else if (numValue < 0) {
        return `-$${Math.abs(numValue).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
    } else {
        return '$0.00';
    }
};

export const formatPercent = (value: string | number): string => {
    if (value === undefined || value === null || value === '-') return '-';

    // 문자열인 경우 숫자 부분 추출 (예: "12.34%" -> "12.34")
    // 숫자인 경우 그대로 사용
    const percentValue = typeof value === 'string'
        ? parseFloat(value.replace('%', '').replace(/,/g, ''))
        : value;

    if (isNaN(percentValue)) {
        return typeof value === 'string' ? value : '-';
    }

    // 숫자를 3자리 쉼표가 있는 형식으로 변환하고 % 추가
    return `${percentValue.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}%`;
};

// 한 줄의 보유 시간 (초) = 청산 시각 − 진입 시각
//   엔진의 '보유 시간' 문자열은 큰 단위 두 개만 남겨('1개월 2주') 아래 단위를 버림 → 평균 · 최대는 시각으로 계산
export const holdSecondsOf = (trade: any): number | null => {
    const entry = parseDate(String(trade?.["진입 시각"]));
    const exit = parseDate(String(trade?.["청산 시각"]));
    if (!entry || !exit) {
        return null;
    }

    return Math.max(0, (exit.getTime() - entry.getTime()) / 1000);
};

// 첫 진입 시각 (줄은 청산 순이라 첫 줄의 진입이 가장 이르다는 보장이 없음)
export const firstEntryDate = (actualTrades: any[]): Date | null => {
    let first: Date | null = null;
    for (const t of actualTrades) {
        const d = parseDate(String(t?.["진입 시각"]));
        if (d && (!first || d < first)) {
            first = d;
        }
    }

    return first;
};

// 거래 번호 하나 = 진입 한 번. 분할 청산 줄을 합친 거래 단위 요약
export interface GroupedTrade {
    no: number;
    rows: any[];
    pnl: number;                 // 순손익 합
    individualRate: number;      // 개별 순손익률 합 (줄마다 같은 진입 증거금 기준이라 합이 거래 전체 수익률)
    totalRate: number;           // 전체 순손익률 합 (줄마다 같은 진입 시점 자금 기준)
    lastExit: any;               // 마지막 청산 줄
    lastExitTime: Date | null;
}

export const groupByTradeNumber = (actualTrades: any[]): GroupedTrade[] => {
    const map = new Map<number, GroupedTrade>();

    for (const trade of actualTrades) {
        const no = safeNumber(trade["거래 번호"]);
        if (no === 0) {
            continue;
        }

        let g = map.get(no);
        if (!g) {
            g = {no, rows: [], pnl: 0, individualRate: 0, totalRate: 0, lastExit: trade, lastExitTime: null};
            map.set(no, g);
        }

        g.rows.push(trade);
        g.pnl += safeNumber(trade["순손익"]);
        g.individualRate += safeNumber(trade["개별 순손익률"]);
        g.totalRate += safeNumber(trade["전체 순손익률"]);

        const exit = parseDate(String(trade["청산 시각"]));
        if (exit && (!g.lastExitTime || exit >= g.lastExitTime)) {
            g.lastExitTime = exit;
            g.lastExit = trade;
        }
    }

    return [...map.values()];
};
