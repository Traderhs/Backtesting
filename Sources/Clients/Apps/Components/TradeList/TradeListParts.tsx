import {formatDateTimeWithWeekday} from '@/Components/Performance/Utils';

/* =================================================================
   거래 내역 부품
   - 카드 구역 정의: 데이터 항목 순서 그대로 (거래 정보 → 진입 → 청산 → 강제 청산 → 펀딩 → 손익 → 자금 → 누적)
   - 값 서식 · 색은 예전 표와 같은 규칙 (심볼별 가격 · 수량 자릿수, 달러 · % 소수 2자리, 레버리지 x, 횟수 회)
   ================================================================= */

export interface TradeItem {
    "거래 번호": number;
    __isBankruptRow?: boolean;  // 파산 행 표시용

    [key: string]: string | number | boolean | undefined;
}

// ---------- 값 서식 (예전 표와 같은 규칙) ----------

const isDash = (v: unknown) => v === undefined || v === null || String(v) === '-' || String(v) === '';

const toNum = (v: unknown): number => (typeof v === 'number' ? v : parseFloat(String(v)));

// 천단위 쉼표 (precision 자리 고정)
export const commas = (value: number, precision = 0): string => {
    const fixed = precision > 0 ? value.toFixed(precision) : Math.round(value).toString();
    const [int, dec] = fixed.split('.');
    const out = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return dec ? `${out}.${dec}` : out;
};

// 심볼별 가격 · 수량 자릿수 (설정 기준, 설정마다 따로 기억)
const precisionCache = new WeakMap<object, Map<string, { price: number; qty: number }>>();
export const symbolPrecision = (config: any, symbol: string): { price: number; qty: number } => {
    const key = config && typeof config === 'object' ? config : precisionCache;
    let map = precisionCache.get(key);
    if (!map) {
        map = new Map();
        precisionCache.set(key, map);
    }

    const hit = map.get(symbol);
    if (hit) {
        return hit;
    }

    const info = config?.["심볼"]?.find((s: any) => s["심볼 이름"] === symbol)?.["거래소 정보"];
    const out = info
        ? {price: info["가격 소수점 정밀도"] || 2, qty: info["수량 소수점 정밀도"] || 0}
        : {price: 2, qty: 3};
    map.set(symbol, out);
    return out;
};

// 부호 있는 값 (+ 표시)
const SIGNED = new Set(["손익", "순손익", "개별 순손익률", "전체 순손익률", "누적 손익", "누적 손익률", "펀딩비", "펀딩비 수령", "펀딩비 지불"]);
const DOLLAR = new Set(["진입 수수료", "청산 수수료", "강제 청산 수수료", "펀딩비 수령", "펀딩비 지불", "펀딩비", "손익", "순손익", "현재 자금", "최고 자금", "누적 손익"]);
const PERCENT = new Set(["개별 순손익률", "전체 순손익률", "드로우다운", "최고 드로우다운", "누적 손익률"]);
const PRICE = new Set(["진입 가격", "청산 가격", "강제 청산 가격"]);
const QTY = new Set(["진입 수량", "청산 수량"]);
const COUNT = new Set(["펀딩 수령 횟수", "펀딩 지불 횟수", "펀딩 횟수"]);

export const fmt = (row: TradeItem, key: string, config: any): string => {
    const value = row[key];
    if (isDash(value) || typeof value === 'boolean') {
        return '-';
    }

    if (key === "거래 번호") {
        return `#${commas(toNum(value))}`;
    }
    if (key === "진입 시각" || key === "청산 시각") {
        return formatDateTimeWithWeekday(new Date(String(value)));
    }
    if (key === "보유 심볼 수") {
        return `${value}개`;
    }

    const num = toNum(value);
    if (isNaN(num)) {
        return String(value);
    }

    if (COUNT.has(key)) {
        return `${commas(num)}회`;
    }
    if (PRICE.has(key) || QTY.has(key)) {
        const p = symbolPrecision(config, String(row["심볼 이름"] || ''));
        return commas(num, PRICE.has(key) ? p.price : p.qty);
    }
    if (key === "레버리지") {
        return `${Math.round(num)}x`;
    }

    const sign = SIGNED.has(key) && num > 0 && Number(num.toFixed(2)) !== 0 ? '+' : '';
    if (DOLLAR.has(key)) {
        const abs = commas(Math.abs(Number(num.toFixed(2))), 2);
        return num < 0 && Number(num.toFixed(2)) !== 0 ? `-$${abs}` : `${sign}$${abs}`;
    }
    if (PERCENT.has(key)) {
        return `${sign}${commas(num, 2)}%`;
    }

    return String(value);
};

// 반올림 전 전체 값 (달러 · % · 레버리지). 화면 값과 같으면 null
const plain = (n: number): string => {
    const t = Math.abs(n).toFixed(10).replace(/0+$/, '').replace(/\.$/, '');
    const [int, dec] = t.split('.');
    const out = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return dec ? `${out}.${dec}` : out;
};

export const fullValue = (row: TradeItem, key: string, config: any): string | null => {
    const value = row[key];
    if (isDash(value) || typeof value === 'boolean') {
        return null;
    }
    const num = toNum(value);
    if (isNaN(num)) {
        return null;
    }
    // 화면 자릿수(달러 · % 소수 2자리, 레버리지 정수)로 반올림해도 그대로인 값은 툴팁 없음
    const exact = Number(num.toFixed(10));
    if (key === "레버리지" ? Math.round(exact) === exact : Number(exact.toFixed(2)) === exact) {
        return null;
    }
    let full: string;
    const sign = num < 0 ? '-' : SIGNED.has(key) && num > 0 ? '+' : '';
    if (DOLLAR.has(key)) {
        full = `${sign}$${plain(num)}`;
    } else if (PERCENT.has(key)) {
        full = `${sign}${plain(num)}%`;
    } else if (key === "레버리지") {
        full = `${plain(num)}x`;
    } else {
        return null;
    }
    return full === fmt(row, key, config) ? null : full;
};

// 값 색 (예전 표 규칙: 손익 계열은 부호, 펀딩비는 0이면 무색, 자금은 초기 자금 대비, 드로우다운은 0이면 초록)
export type Tone = 'up' | 'dn' | '';
export const tone = (row: TradeItem, key: string, initialBalance: number): Tone => {
    const v = row[key];
    if (isDash(v) || row["거래 번호"] === 0) {
        return '';
    }

    const n = toNum(v);
    if (isNaN(n)) {
        return '';
    }

    switch (key) {
        case "펀딩비 수령":
        case "펀딩비 지불":
        case "펀딩비":
            return n === 0 ? '' : n > 0 ? 'up' : 'dn';
        case "손익":
        case "순손익":
        case "개별 순손익률":
        case "전체 순손익률":
        case "누적 손익":
        case "누적 손익률":
            return n >= 0 ? 'up' : 'dn';
        case "현재 자금":
            return n >= initialBalance ? 'up' : 'dn';
        case "최고 자금":
            return 'up';
        case "드로우다운":
        case "최고 드로우다운":
            return n === 0 ? 'up' : 'dn';
        default:
            return '';
    }
};

// ---------- 카드 구역 ----------
// 순서는 데이터 항목 순서 (거래 번호 → … → 보유 심볼 수). 구역 안 줄 순서도 같음.
// 거래 정보(번호 · 전략 · 심볼 · 방향 · 레버리지 · 보유 시간)는 카드 왼쪽 고정 칸, 나머지는 이름표 + 값 줄.

// 한 줄 값: 항목 하나, 또는 [횟수, 금액] 짝 (펀딩: 두 칸으로 나눠 세로셈처럼 맞춤)
export type LineDef = string | string[];

export interface Item {
    label: string;
    key: LineDef;
    strong?: boolean;           // 순손익 · 전체 순손익률 (가장 중요한 결과)
    sep?: boolean;              // 이 줄 위에 구분선 (금액 → 비율, 자금 → 드로우다운, 누적 → 보유 수, 펀딩 합계)
}

export interface Section {
    id: string;
    title: string;
    items: Item[];
    start?: boolean;            // 시작 자금(0번) 카드에도 보이는 구역
}

export const SECTIONS: Section[] = [
    {
        id: 'entry', title: '진입', items: [
            {label: '이름', key: "진입 이름"}, {label: '시각', key: "진입 시각"}, {label: '가격', key: "진입 가격"},
            {label: '수량', key: "진입 수량"}, {label: '수수료', key: "진입 수수료"},
        ]
    },
    {
        id: 'exit', title: '청산', items: [
            {label: '이름', key: "청산 이름"}, {label: '시각', key: "청산 시각"}, {label: '가격', key: "청산 가격"},
            {label: '수량', key: "청산 수량"}, {label: '수수료', key: "청산 수수료"},
        ]
    },
    {id: 'liq', title: '강제 청산', items: [{label: '가격', key: "강제 청산 가격"}, {label: '수수료', key: "강제 청산 수수료"}]},
    {
        id: 'fund', title: '펀딩', items: [
            {label: '수령', key: ["펀딩 수령 횟수", "펀딩비 수령"]},
            {label: '지불', key: ["펀딩 지불 횟수", "펀딩비 지불"]},
            {label: '합계', key: ["펀딩 횟수", "펀딩비"], sep: true},
        ]
    },
    {
        id: 'pnl', title: '손익', items: [
            {label: '손익', key: "손익"}, {label: '순손익', key: "순손익", strong: true},
            {label: '개별 순손익률', key: "개별 순손익률", sep: true}, {label: '전체 순손익률', key: "전체 순손익률", strong: true},
        ]
    },
    {
        id: 'bal', title: '자금', start: true, items: [
            {label: '현재 자금', key: "현재 자금"}, {label: '최고 자금', key: "최고 자금"},
            {label: '드로우다운', key: "드로우다운", sep: true}, {label: '최고 드로우다운', key: "최고 드로우다운"},
        ]
    },
    {
        id: 'cum', title: '누적 · 보유', start: true, items: [
            {label: '누적 손익', key: "누적 손익"}, {label: '누적 손익률', key: "누적 손익률"}, {label: '보유 심볼 수', key: "보유 심볼 수", sep: true},
        ]
    },
];

// 한 줄 글자
export const lineText = (row: TradeItem, line: LineDef, config: any): string => {
    if (Array.isArray(line)) {
        const parts = line.map(k => lineText(row, k, config));
        return parts.every(t => t === '-') ? '-' : parts.join(' · ');
    }
    return fmt(row, line, config);
};

// 한 줄 색 (이은 줄은 색이 있는 첫 항목 색: 횟수 · 금액 → 금액)
export const lineTone = (row: TradeItem, line: LineDef, initialBalance: number): Tone => {
    if (Array.isArray(line)) {
        for (const k of line) {
            const t = lineTone(row, k, initialBalance);
            if (t) {
                return t;
            }
        }
        return '';
    }
    if (row["거래 번호"] === 0) {
        return '';
    }
    if (line === "진입 방향") {
        return row["진입 방향"] === "매수" ? 'up' : row["진입 방향"] === "매도" ? 'dn' : '';
    }
    if (line === "청산 이름") {
        return String(row["청산 이름"] || '').startsWith('강제 청산') ? 'dn' : '';
    }
    return tone(row, line, initialBalance);
};
