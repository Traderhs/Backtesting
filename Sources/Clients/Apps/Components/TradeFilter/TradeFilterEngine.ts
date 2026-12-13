// 거래 필터 계산 (메인 스레드, 동기)
// - 예전 다중 워커(TradeFilterManager · TradeFilterWorker)와 결과가 같음: 조건 판정 · 날짜 파싱 · 자금 재계산 규칙을 그대로 옮김
// - 달라진 점은 속도뿐: 거래 목록이 바뀔 때 한 번만 열(숫자 · 문자 · 시각)을 읽어 두고, 필터는 그 열만 훑어 통과한 줄 번호를 냄
//   (워커로 거래 전체를 복사해 보내고 받는 비용 · 워커 여러 개 띄우는 비용이 없어짐)
import type {TradeFilter, TradeItem} from "./TradeFilterContext";

// 숫자로 바꾼 필터 (문자로 들어온 수치 입력 → 숫자)
export type NormFilter = { [key: string]: any };

// 날짜 파싱 (예전 필터 워커와 같음: 'YYYY-MM-DD HH:MM:SS' 는 로컬 시각으로)
const getValidDate = (dateString: string | undefined): Date | undefined => {
    if (!dateString) return undefined;

    const str = dateString.trim();
    if (!str) return undefined;

    // 빠른 ISO 날짜 파싱
    if (str.length >= 19 && str[4] === '-' && str[7] === '-') {
        // "2024-01-01T12:00:00" 또는 "2024-01-01 12:00:00" 형태
        const year = parseInt(str.substr(0, 4), 10);
        const month = parseInt(str.substr(5, 2), 10) - 1; // 0-based
        const day = parseInt(str.substr(8, 2), 10);
        const hour = parseInt(str.substr(11, 2), 10);
        const minute = parseInt(str.substr(14, 2), 10);
        const second = parseInt(str.substr(17, 2), 10);

        // 기본적인 유효성만 검증 (성능 최우선)
        if (year >= 1900 && year <= 2100 && month >= 0 && month <= 11 &&
            day >= 1 && day <= 31 && hour >= 0 && hour <= 23 &&
            minute >= 0 && minute <= 59 && second >= 0 && second <= 59) {
            return new Date(year, month, day, hour, minute, second);
        }
    }

    // 백업: 네이티브 파싱 (성능 저하 최소화)
    const date = new Date(str);
    return isNaN(date.getTime()) ? undefined : date;
};

// ---------- 열 (거래 목록이 바뀔 때 한 번, 처음 쓰는 열만 읽음) ----------

export interface TradeIndex {
    trades: TradeItem[];
    n: number;
    num: (field: string) => Float64Array;
    str: (field: string) => string[];
    times: () => { ok: Uint8Array; entry: Float64Array; exit: Float64Array };
    parts: (side: 'entry' | 'exit') => Int32Array[];
}

export function buildTradeIndex(trades: TradeItem[]): TradeIndex {
    const n = trades.length;
    const nums = new Map<string, Float64Array>();
    const strs = new Map<string, string[]>();
    let t: { ok: Uint8Array; entry: Float64Array; exit: Float64Array } | null = null;
    const partCache: { entry?: Int32Array[]; exit?: Int32Array[] } = {};

    const num = (field: string) => {
        let a = nums.get(field);
        if (!a) {
            a = new Float64Array(n);
            for (let i = 0; i < n; i++) {
                a[i] = Number(trades[i][field]);
            }
            nums.set(field, a);
        }
        return a;
    };

    const str = (field: string) => {
        let a = strs.get(field);
        if (!a) {
            a = new Array<string>(n);
            for (let i = 0; i < n; i++) {
                a[i] = String(trades[i][field]);
            }
            strs.set(field, a);
        }
        return a;
    };

    // 진입 · 청산 시각: 둘 다 '-' 가 아니고 둘 다 읽히는 줄만 ok (예전: 시간 필터가 켜져 있으면 나머지 줄은 빠짐)
    const times = () => {
        if (!t) {
            const ok = new Uint8Array(n), entry = new Float64Array(n), exit = new Float64Array(n);
            for (let i = 1; i < n; i++) {
                const es = String(trades[i]["진입 시각"]);
                const xs = String(trades[i]["청산 시각"]);
                if (es === '-' || xs === '-') {
                    continue;
                }
                const e = getValidDate(es);
                const x = getValidDate(xs);
                if (!e || !x) {
                    continue;
                }
                ok[i] = 1;
                entry[i] = e.getTime();
                exit[i] = x.getTime();
            }
            t = {ok, entry, exit};
        }
        return t;
    };

    // 고급 시간 필터용 로컬 시각 성분: 연 · 월(1~12) · 일 · 요일 · 시 · 분 · 초
    const parts = (side: 'entry' | 'exit') => {
        let p = partCache[side];
        if (!p) {
            const {ok, entry, exit} = times();
            const ms = side === 'entry' ? entry : exit;
            p = Array.from({length: 7}, () => new Int32Array(n));
            for (let i = 1; i < n; i++) {
                if (!ok[i]) {
                    continue;
                }
                const d = new Date(ms[i]);
                p[0][i] = d.getFullYear();
                p[1][i] = d.getMonth() + 1;
                p[2][i] = d.getDate();
                p[3][i] = d.getDay();
                p[4][i] = d.getHours();
                p[5][i] = d.getMinutes();
                p[6][i] = d.getSeconds();
            }
            partCache[side] = p;
        }
        return p;
    };

    return {trades, n, num, str, times, parts};
}

const allRows = (n: number) => {
    const out = new Int32Array(Math.max(0, n - 1));
    for (let i = 1; i < n; i++) {
        out[i - 1] = i;
    }
    return out;
};

// ---------- 조건 판정: 통과한 줄 번호 (머리 0행 제외, 오름차순) ----------

export function filterRows(ix: TradeIndex, filter: NormFilter): Int32Array {
    const n = ix.n;

    // 빠른 경로: 진짜 활성 필터가 있는지 확인 (빈 배열도 활성 필터)
    const hasAnyFilter = (
        // 거래 번호 필터
        filter.tradeNumberMin !== undefined || filter.tradeNumberMax !== undefined ||

        // 문자열 필터들 (배열이 존재하면 활성 - 빈 배열도 포함)
        filter.strategies !== undefined ||
        filter.symbols !== undefined ||
        filter.entryNames !== undefined ||
        filter.exitNames !== undefined ||
        filter.entryDirections !== undefined ||

        // 시간 필터들 (배열이 존재하면 활성 - 빈 배열도 포함)
        filter.entryTimeMin !== undefined || filter.entryTimeMax !== undefined ||
        filter.exitTimeMin !== undefined || filter.exitTimeMax !== undefined ||
        filter.entryYears !== undefined || filter.entryMonths !== undefined ||
        filter.entryDays !== undefined || filter.entryDayOfWeeks !== undefined ||
        filter.entryHours !== undefined || filter.entryMinutes !== undefined ||
        filter.entrySeconds !== undefined ||
        filter.exitYears !== undefined || filter.exitMonths !== undefined ||
        filter.exitDays !== undefined || filter.exitDayOfWeeks !== undefined ||
        filter.exitHours !== undefined || filter.exitMinutes !== undefined ||
        filter.exitSeconds !== undefined ||

        // 보유 시간 필터
        filter.holdingTimeMin !== undefined || filter.holdingTimeMax !== undefined ||

        // 숫자 범위 필터들
        filter.leverageMin !== undefined || filter.leverageMax !== undefined ||
        filter.entryPriceMin !== undefined || filter.entryPriceMax !== undefined ||
        filter.entryQuantityMin !== undefined || filter.entryQuantityMax !== undefined ||
        filter.exitPriceMin !== undefined || filter.exitPriceMax !== undefined ||
        filter.exitQuantityMin !== undefined || filter.exitQuantityMax !== undefined ||
        filter.forcedLiquidationPriceMin !== undefined || filter.forcedLiquidationPriceMax !== undefined ||
        filter.fundingReceiveCountMin !== undefined || filter.fundingReceiveCountMax !== undefined ||
        filter.fundingReceiveFeeMin !== undefined || filter.fundingReceiveFeeMax !== undefined ||
        filter.fundingPayCountMin !== undefined || filter.fundingPayCountMax !== undefined ||
        filter.fundingPayFeeMin !== undefined || filter.fundingPayFeeMax !== undefined ||
        filter.fundingCountMin !== undefined || filter.fundingCountMax !== undefined ||
        filter.fundingFeeMin !== undefined || filter.fundingFeeMax !== undefined ||
        filter.entryFeeMin !== undefined || filter.entryFeeMax !== undefined ||
        filter.exitFeeMin !== undefined || filter.exitFeeMax !== undefined ||
        filter.forcedLiquidationFeeMin !== undefined || filter.forcedLiquidationFeeMax !== undefined ||
        filter.profitLossMin !== undefined || filter.profitLossMax !== undefined ||
        filter.netProfitLossMin !== undefined || filter.netProfitLossMax !== undefined ||
        filter.individualProfitRateMin !== undefined || filter.individualProfitRateMax !== undefined ||
        filter.overallProfitRateMin !== undefined || filter.overallProfitRateMax !== undefined ||
        filter.currentCapitalMin !== undefined || filter.currentCapitalMax !== undefined ||
        filter.highestCapitalMin !== undefined || filter.highestCapitalMax !== undefined ||
        filter.drawdownMin !== undefined || filter.drawdownMax !== undefined ||
        filter.maxDrawdownMin !== undefined || filter.maxDrawdownMax !== undefined ||
        filter.accumulatedProfitLossMin !== undefined || filter.accumulatedProfitLossMax !== undefined ||
        filter.accumulatedProfitRateMin !== undefined || filter.accumulatedProfitRateMax !== undefined ||
        filter.heldSymbolsCountMin !== undefined || filter.heldSymbolsCountMax !== undefined
    );

    // 필터가 하나도 없으면 원본 데이터 그대로 반환
    if (!hasAnyFilter) {
        return allRows(n);
    }

    // 필터링에 사용할 Set들을 미리 생성 (빈 배열도 올바르게 처리)
    const strategySet = (filter.strategies && filter.strategies.length > 0) ? new Set(filter.strategies) :
        (filter.strategies && filter.strategies.length === 0) ? new Set() : null;
    const symbolSet = (filter.symbols && filter.symbols.length > 0) ? new Set(filter.symbols) :
        (filter.symbols && filter.symbols.length === 0) ? new Set() : null;
    const entryNameSet = (filter.entryNames && filter.entryNames.length > 0) ? new Set(filter.entryNames) :
        (filter.entryNames && filter.entryNames.length === 0) ? new Set() : null;
    const exitNameSet = (filter.exitNames && filter.exitNames.length > 0) ? new Set(filter.exitNames) :
        (filter.exitNames && filter.exitNames.length === 0) ? new Set() : null;
    const entryDirectionSet = (filter.entryDirections && filter.entryDirections.length > 0) ? new Set(filter.entryDirections) :
        (filter.entryDirections && filter.entryDirections.length === 0) ? new Set() : null;

    // 시간 필터용 Set들 (빈 배열도 올바르게 처리)
    const entryYearSet = (filter.entryYears && filter.entryYears.length > 0) ? new Set(filter.entryYears) :
        (filter.entryYears && filter.entryYears.length === 0) ? new Set() : null;
    const entryMonthSet = (filter.entryMonths && filter.entryMonths.length > 0) ? new Set(filter.entryMonths) :
        (filter.entryMonths && filter.entryMonths.length === 0) ? new Set() : null;
    const entryDaySet = (filter.entryDays && filter.entryDays.length > 0) ? new Set(filter.entryDays) :
        (filter.entryDays && filter.entryDays.length === 0) ? new Set() : null;
    const entryDayOfWeekSet = (filter.entryDayOfWeeks && filter.entryDayOfWeeks.length > 0) ? new Set(filter.entryDayOfWeeks) :
        (filter.entryDayOfWeeks && filter.entryDayOfWeeks.length === 0) ? new Set() : null;
    const entryHourSet = (filter.entryHours && filter.entryHours.length > 0) ? new Set(filter.entryHours) :
        (filter.entryHours && filter.entryHours.length === 0) ? new Set() : null;
    const entryMinuteSet = (filter.entryMinutes && filter.entryMinutes.length > 0) ? new Set(filter.entryMinutes) :
        (filter.entryMinutes && filter.entryMinutes.length === 0) ? new Set() : null;
    const entrySecondSet = (filter.entrySeconds && filter.entrySeconds.length > 0) ? new Set(filter.entrySeconds) :
        (filter.entrySeconds && filter.entrySeconds.length === 0) ? new Set() : null;

    const exitYearSet = (filter.exitYears && filter.exitYears.length > 0) ? new Set(filter.exitYears) :
        (filter.exitYears && filter.exitYears.length === 0) ? new Set() : null;
    const exitMonthSet = (filter.exitMonths && filter.exitMonths.length > 0) ? new Set(filter.exitMonths) :
        (filter.exitMonths && filter.exitMonths.length === 0) ? new Set() : null;
    const exitDaySet = (filter.exitDays && filter.exitDays.length > 0) ? new Set(filter.exitDays) :
        (filter.exitDays && filter.exitDays.length === 0) ? new Set() : null;
    const exitDayOfWeekSet = (filter.exitDayOfWeeks && filter.exitDayOfWeeks.length > 0) ? new Set(filter.exitDayOfWeeks) :
        (filter.exitDayOfWeeks && filter.exitDayOfWeeks.length === 0) ? new Set() : null;
    const exitHourSet = (filter.exitHours && filter.exitHours.length > 0) ? new Set(filter.exitHours) :
        (filter.exitHours && filter.exitHours.length === 0) ? new Set() : null;
    const exitMinuteSet = (filter.exitMinutes && filter.exitMinutes.length > 0) ? new Set(filter.exitMinutes) :
        (filter.exitMinutes && filter.exitMinutes.length === 0) ? new Set() : null;
    const exitSecondSet = (filter.exitSeconds && filter.exitSeconds.length > 0) ? new Set(filter.exitSeconds) :
        (filter.exitSeconds && filter.exitSeconds.length === 0) ? new Set() : null;



    // 기본 시간 범위 필터를 위한 날짜 사전 파싱 (필요한 경우에만)
    const entryTimeMinDate = filter.entryTimeMin ? getValidDate(filter.entryTimeMin) : undefined;
    const entryTimeMaxDate = filter.entryTimeMax ? getValidDate(filter.entryTimeMax) : undefined;
    const exitTimeMinDate = filter.exitTimeMin ? getValidDate(filter.exitTimeMin) : undefined;
    const exitTimeMaxDate = filter.exitTimeMax ? getValidDate(filter.exitTimeMax) : undefined;

    // 플래그를 사용하여 각 필터 그룹이 활성화되었는지 확인
    const hasTradeNumberFilter = filter.tradeNumberMin !== undefined || filter.tradeNumberMax !== undefined;
    const hasHoldingTimeFilter = filter.holdingTimeMin !== undefined || filter.holdingTimeMax !== undefined;
    const hasEntryTimeFilter = entryTimeMinDate !== undefined || entryTimeMaxDate !== undefined ||
        entryYearSet !== null || entryMonthSet !== null || entryDaySet !== null ||
        entryDayOfWeekSet !== null || entryHourSet !== null || entryMinuteSet !== null ||
        entrySecondSet !== null;
    const hasExitTimeFilter = exitTimeMinDate !== undefined || exitTimeMaxDate !== undefined ||
        exitYearSet !== null || exitMonthSet !== null || exitDaySet !== null ||
        exitDayOfWeekSet !== null || exitHourSet !== null || exitMinuteSet !== null ||
        exitSecondSet !== null;

    // 고급 시간 필터 활성화 여부
    const hasAdvancedEntryFilter = entryYearSet !== null || entryMonthSet !== null || entryDaySet !== null ||
        entryDayOfWeekSet !== null || entryHourSet !== null || entryMinuteSet !== null ||
        entrySecondSet !== null;
    const hasAdvancedExitFilter = exitYearSet !== null || exitMonthSet !== null || exitDaySet !== null ||
        exitDayOfWeekSet !== null || exitHourSet !== null || exitMinuteSet !== null ||
        exitSecondSet !== null;

    // 숫자 필터들을 배열로 미리 정의하여 반복문 최적화
    const numericFilters: { field: string; min?: number; max?: number }[] = [];
    if (filter.leverageMin !== undefined || filter.leverageMax !== undefined)
        numericFilters.push({field: "레버리지", min: filter.leverageMin, max: filter.leverageMax});
    if (filter.entryPriceMin !== undefined || filter.entryPriceMax !== undefined)
        numericFilters.push({field: "진입 가격", min: filter.entryPriceMin, max: filter.entryPriceMax});
    if (filter.entryQuantityMin !== undefined || filter.entryQuantityMax !== undefined)
        numericFilters.push({field: "진입 수량", min: filter.entryQuantityMin, max: filter.entryQuantityMax});
    if (filter.exitPriceMin !== undefined || filter.exitPriceMax !== undefined)
        numericFilters.push({field: "청산 가격", min: filter.exitPriceMin, max: filter.exitPriceMax});
    if (filter.exitQuantityMin !== undefined || filter.exitQuantityMax !== undefined)
        numericFilters.push({field: "청산 수량", min: filter.exitQuantityMin, max: filter.exitQuantityMax});
    if (filter.forcedLiquidationPriceMin !== undefined || filter.forcedLiquidationPriceMax !== undefined)
        numericFilters.push({
            field: "강제 청산 가격",
            min: filter.forcedLiquidationPriceMin,
            max: filter.forcedLiquidationPriceMax
        });
    if (filter.fundingReceiveCountMin !== undefined || filter.fundingReceiveCountMax !== undefined)
        numericFilters.push({
            field: "펀딩 수령 횟수",
            min: filter.fundingReceiveCountMin,
            max: filter.fundingReceiveCountMax
        });
    if (filter.fundingReceiveFeeMin !== undefined || filter.fundingReceiveFeeMax !== undefined)
        numericFilters.push({field: "펀딩비 수령", min: filter.fundingReceiveFeeMin, max: filter.fundingReceiveFeeMax});
    if (filter.fundingPayCountMin !== undefined || filter.fundingPayCountMax !== undefined)
        numericFilters.push({field: "펀딩 지불 횟수", min: filter.fundingPayCountMin, max: filter.fundingPayCountMax});
    if (filter.fundingPayFeeMin !== undefined || filter.fundingPayFeeMax !== undefined)
        numericFilters.push({field: "펀딩비 지불", min: filter.fundingPayFeeMin, max: filter.fundingPayFeeMax});
    if (filter.fundingCountMin !== undefined || filter.fundingCountMax !== undefined)
        numericFilters.push({field: "펀딩 횟수", min: filter.fundingCountMin, max: filter.fundingCountMax});
    if (filter.fundingFeeMin !== undefined || filter.fundingFeeMax !== undefined)
        numericFilters.push({field: "펀딩비", min: filter.fundingFeeMin, max: filter.fundingFeeMax});
    if (filter.entryFeeMin !== undefined || filter.entryFeeMax !== undefined)
        numericFilters.push({field: "진입 수수료", min: filter.entryFeeMin, max: filter.entryFeeMax});
    if (filter.exitFeeMin !== undefined || filter.exitFeeMax !== undefined)
        numericFilters.push({field: "청산 수수료", min: filter.exitFeeMin, max: filter.exitFeeMax});
    if (filter.forcedLiquidationFeeMin !== undefined || filter.forcedLiquidationFeeMax !== undefined)
        numericFilters.push({
            field: "강제 청산 수수료",
            min: filter.forcedLiquidationFeeMin,
            max: filter.forcedLiquidationFeeMax
        });
    if (filter.profitLossMin !== undefined || filter.profitLossMax !== undefined)
        numericFilters.push({field: "손익", min: filter.profitLossMin, max: filter.profitLossMax});
    if (filter.netProfitLossMin !== undefined || filter.netProfitLossMax !== undefined)
        numericFilters.push({field: "순손익", min: filter.netProfitLossMin, max: filter.netProfitLossMax});
    if (filter.individualProfitRateMin !== undefined || filter.individualProfitRateMax !== undefined)
        numericFilters.push({
            field: "개별 순손익률",
            min: filter.individualProfitRateMin,
            max: filter.individualProfitRateMax
        });
    if (filter.overallProfitRateMin !== undefined || filter.overallProfitRateMax !== undefined)
        numericFilters.push({field: "전체 순손익률", min: filter.overallProfitRateMin, max: filter.overallProfitRateMax});
    if (filter.currentCapitalMin !== undefined || filter.currentCapitalMax !== undefined)
        numericFilters.push({field: "현재 자금", min: filter.currentCapitalMin, max: filter.currentCapitalMax});
    if (filter.highestCapitalMin !== undefined || filter.highestCapitalMax !== undefined)
        numericFilters.push({field: "최고 자금", min: filter.highestCapitalMin, max: filter.highestCapitalMax});
    if (filter.drawdownMin !== undefined || filter.drawdownMax !== undefined)
        numericFilters.push({field: "드로우다운", min: filter.drawdownMin, max: filter.drawdownMax});
    if (filter.maxDrawdownMin !== undefined || filter.maxDrawdownMax !== undefined)
        numericFilters.push({field: "최고 드로우다운", min: filter.maxDrawdownMin, max: filter.maxDrawdownMax});
    if (filter.accumulatedProfitLossMin !== undefined || filter.accumulatedProfitLossMax !== undefined)
        numericFilters.push({
            field: "누적 손익",
            min: filter.accumulatedProfitLossMin,
            max: filter.accumulatedProfitLossMax
        });
    if (filter.accumulatedProfitRateMin !== undefined || filter.accumulatedProfitRateMax !== undefined)
        numericFilters.push({
            field: "누적 손익률",
            min: filter.accumulatedProfitRateMin,
            max: filter.accumulatedProfitRateMax
        });
    if (filter.heldSymbolsCountMin !== undefined || filter.heldSymbolsCountMax !== undefined)
        numericFilters.push({field: "보유 심볼 수", min: filter.heldSymbolsCountMin, max: filter.heldSymbolsCountMax});

    // 쓰는 열만 꺼냄
    const T = (hasEntryTimeFilter || hasExitTimeFilter || hasHoldingTimeFilter) ? ix.times() : null;
    const eP = hasEntryTimeFilter && hasAdvancedEntryFilter ? ix.parts('entry') : null;
    const xP = hasExitTimeFilter && hasAdvancedExitFilter ? ix.parts('exit') : null;
    const tradeNo = hasTradeNumberFilter ? ix.num("거래 번호") : null;
    const strategyCol = strategySet ? ix.str("전략 이름") : null;
    const symbolCol = symbolSet ? ix.str("심볼 이름") : null;
    const entryNameCol = entryNameSet ? ix.str("진입 이름") : null;
    const exitNameCol = exitNameSet ? ix.str("청산 이름") : null;
    const directionCol = entryDirectionSet ? ix.str("진입 방향") : null;
    const numCols = numericFilters.map(({field, min, max}) => ({col: ix.num(field), min, max}));
    const entryLo = entryTimeMinDate?.getTime(), entryHi = entryTimeMaxDate?.getTime();
    const exitLo = exitTimeMinDate?.getTime(), exitHi = exitTimeMaxDate?.getTime();

    const out = new Int32Array(Math.max(0, n - 1));
    let k = 0;

    for (let i = 1; i < n; i++) {
        // 1. 거래 번호
        if (tradeNo) {
            const v = tradeNo[i];
            if ((filter.tradeNumberMin !== undefined && v < filter.tradeNumberMin) ||
                (filter.tradeNumberMax !== undefined && v > filter.tradeNumberMax)) {
                continue;
            }
        }

        // 2. 이름들
        if (strategySet && !strategySet.has(strategyCol![i])) {
            continue;
        }
        if (symbolSet && !symbolSet.has(symbolCol![i])) {
            continue;
        }
        if (entryNameSet && !entryNameSet.has(entryNameCol![i])) {
            continue;
        }
        if (exitNameSet && !exitNameSet.has(exitNameCol![i])) {
            continue;
        }
        if (entryDirectionSet && !entryDirectionSet.has(directionCol![i])) {
            continue;
        }

        // 3. 시각 (시간 필터가 하나라도 켜져 있으면 시각을 못 읽는 줄은 빠짐)
        if (T && !T.ok[i]) {
            continue;
        }

        if (hasEntryTimeFilter) {
            const e = T!.entry[i];
            if ((entryLo !== undefined && e < entryLo) || (entryHi !== undefined && e > entryHi)) {
                continue;
            }
            if (eP && ((entryYearSet && !entryYearSet.has(eP[0][i])) ||
                (entryMonthSet && !entryMonthSet.has(eP[1][i])) ||
                (entryDaySet && !entryDaySet.has(eP[2][i])) ||
                (entryDayOfWeekSet && !entryDayOfWeekSet.has(eP[3][i])) ||
                (entryHourSet && !entryHourSet.has(eP[4][i])) ||
                (entryMinuteSet && !entryMinuteSet.has(eP[5][i])) ||
                (entrySecondSet && !entrySecondSet.has(eP[6][i])))) {
                continue;
            }
        }

        if (hasExitTimeFilter) {
            const x = T!.exit[i];
            if ((exitLo !== undefined && x < exitLo) || (exitHi !== undefined && x > exitHi)) {
                continue;
            }
            if (xP && ((exitYearSet && !exitYearSet.has(xP[0][i])) ||
                (exitMonthSet && !exitMonthSet.has(xP[1][i])) ||
                (exitDaySet && !exitDaySet.has(xP[2][i])) ||
                (exitDayOfWeekSet && !exitDayOfWeekSet.has(xP[3][i])) ||
                (exitHourSet && !exitHourSet.has(xP[4][i])) ||
                (exitMinuteSet && !exitMinuteSet.has(xP[5][i])) ||
                (exitSecondSet && !exitSecondSet.has(xP[6][i])))) {
                continue;
            }
        }

        // 보유 시간 (초)
        if (hasHoldingTimeFilter) {
            const holdingTimeSec = Math.floor((T!.exit[i] - T!.entry[i]) / 1000);
            if ((filter.holdingTimeMin !== undefined && holdingTimeSec < filter.holdingTimeMin) ||
                (filter.holdingTimeMax !== undefined && holdingTimeSec > filter.holdingTimeMax)) {
                continue;
            }
        }

        // 4. 수치 범위
        let passed = true;
        for (let f = 0; f < numCols.length; f++) {
            const {col, min, max} = numCols[f];
            const value = col[i];
            if ((min !== undefined && value < min) || (max !== undefined && value > max)) {
                passed = false;
                break;
            }
        }
        if (!passed) {
            continue;
        }

        out[k++] = i;
    }

    return out.slice(0, k);
}

// ---------- 자금 재계산 ----------
// 걸러진 거래만으로 자금 흐름을 처음부터 다시 계산. 거래마다 '진입 시점 자금 대비 손익 비율'을 유지함
//   (손익 금액을 그대로 이어 더하면 큰 자금일 때의 손익이 작은 자금에 그대로 들어가 파산으로 잘못 나옴)
//   → 손익 · 수수료 · 펀딩비 · 수량 = 원래 값 × (새 진입 시점 자금 ÷ 원래 진입 시점 자금)
//   엔진 재실행과 비교(심볼 빼기 · 하나만 · 시작 늦추기 16가지)에서 금액 방식보다 오차가 작고 거짓 파산이 없었음

// 진입 시점 자금 = 진입 시각 이전(같음 포함)에 청산된, 거래 번호가 더 작은 줄 중
//   가장 늦은 청산 시각 → 같은 시각이면 가장 큰 거래 번호 → 그것도 같으면 먼저 처리한 줄의 청산 뒤 자금 (없으면 초기 자금)
class EntryCapitalFinder {
    private exits: number[] = [];
    private nos: number[] = [];
    private bals: number[] = [];
    private sorted = true;
    private cache = new Map<string, number>();

    constructor(private initial: number) {
    }

    // 처리한 줄 추가 (유효한 청산 시각만 후보)
    push(exitStr: string, no: number, balance: number) {
        const ms = exitStr === '-' ? NaN : new Date(exitStr).getTime();
        if (!(ms >= 0)) {
            return;
        }
        if (this.exits.length && ms < this.exits[this.exits.length - 1]) {
            this.sorted = false;
        }
        this.exits.push(ms);
        this.nos.push(no);
        this.bals.push(balance);
    }

    find(entryStr: string, no: number): number {
        const key = `${no}_${entryStr}`;
        const hit = this.cache.get(key);
        if (hit !== undefined) {
            return hit;
        }

        const e = new Date(entryStr).getTime();
        let cap = this.initial;
        let at = NaN;
        let bestNo = -1;
        if (this.sorted) {
            // 청산 시각 순이면 이분 탐색 + 뒤에서 같은 시각 몇 줄만 (O(log n))
            let lo = 0;
            let hi = this.exits.length;
            while (lo < hi) {
                const mid = (lo + hi) >> 1;
                if (this.exits[mid] <= e) {
                    lo = mid + 1;
                } else {
                    hi = mid;
                }
            }
            for (let k = lo - 1; k >= 0; k--) {
                if (!isNaN(at) && this.exits[k] < at) {
                    break;
                }
                if (this.nos[k] < no && (isNaN(at) || this.nos[k] >= bestNo)) {
                    at = this.exits[k];
                    bestNo = this.nos[k];
                    cap = this.bals[k];
                }
            }
        } else {
            // 순서가 어긋난 데이터: 전체 탐색 (결과 같음)
            for (let k = 0; k < this.exits.length; k++) {
                const x = this.exits[k];
                if (x <= e && this.nos[k] < no && (isNaN(at) || x > at || (x === at && this.nos[k] > bestNo))) {
                    at = x;
                    bestNo = this.nos[k];
                    cap = this.bals[k];
                }
            }
        }

        this.cache.set(key, cap);
        return cap;
    }
}

// 원래 거래 목록의 줄별 진입 시점 자금 (거래 목록마다 한 번)
//   재계산과 같은 기준(초기 자금 + 순손익 누적)으로 구함: 엔진의 '현재 자금' 칸은 펀딩 정산 시점 등으로
//   줄 순서 누적과 어긋날 때가 있어, 그 값을 쓰면 아무것도 안 뺀 구간에서도 배율이 1이 아니게 됨
const originalCaps = new WeakMap<TradeItem[], Map<TradeItem, number>>();

function originalEntryCapitals(allTrades: TradeItem[]): Map<TradeItem, number> {
    let caps = originalCaps.get(allTrades);
    if (caps) {
        return caps;
    }

    caps = new Map();
    let balance = Number(allTrades[0]?.["현재 자금"]) || 0;
    const finder = new EntryCapitalFinder(balance);
    for (let i = 1; i < allTrades.length; i++) {
        const t = allTrades[i];
        const no = Number(t["거래 번호"]);
        caps.set(t, finder.find(String(t["진입 시각"]), no));
        balance += Number(t["순손익"]) || 0;
        finder.push(String(t["청산 시각"]), no, balance);
    }
    originalCaps.set(allTrades, caps);

    return caps;
}

// 자금 규모에 따라 함께 커지고 작아지는 값
const SCALED_FIELDS = [
    "진입 수량", "청산 수량",
    "펀딩비 수령", "펀딩비 지불", "펀딩비",
    "진입 수수료", "청산 수수료", "강제 청산 수수료",
    "손익", "순손익",
];

export function recalculateBalance(filtered: TradeItem[], allTrades: TradeItem[]): {
    result: TradeItem[],
    hasBankruptcy: boolean
} {
    if (filtered.length <= 1) return {result: filtered, hasBankruptcy: false}; // 헤더만 있는 경우

    // 필터된 거래가 원본 거래와 동일하면 원본 그대로
    if (filtered.length === allTrades.length) {
        let isIdentical = true;
        for (let i = 0; i < filtered.length; i++) {
            if (filtered[i]["거래 번호"] !== allTrades[i]["거래 번호"]) {
                isIdentical = false;
                break;
            }
        }
        if (isIdentical) {
            return {result: allTrades, hasBankruptcy: false};
        }
    }

    const initialBalance = allTrades.length > 0 ? Number(allTrades[0]["현재 자금"]) : 0;
    const origCaps = originalEntryCapitals(allTrades);
    const finder = new EntryCapitalFinder(initialBalance);

    let currentBalance = initialBalance;
    let maxBalance = initialBalance;
    let maxDrawdown = 0;
    let hasBankruptcy = false;

    // 거래 번호 다시 매기기 (처음 나온 순서대로 1, 2, …; 분할 청산 줄은 같은 번호)
    const tradeNumberMap = new Map<number, number>();
    let newTradeNumber = 1;

    const result: TradeItem[] = [filtered[0]]; // 헤더(0번 줄)

    for (let i = 1; i < filtered.length; i++) {
        const src = filtered[i];
        const originalTradeNumber = Number(src["거래 번호"]);
        let mappedNumber = tradeNumberMap.get(originalTradeNumber);
        if (mappedNumber === undefined) {
            mappedNumber = newTradeNumber++;
            tradeNumberMap.set(originalTradeNumber, mappedNumber);
        }

        // 새 진입 시점 자금 ÷ 원래 진입 시점 자금
        const entryCapital = finder.find(String(src["진입 시각"]), mappedNumber);
        const origCapital = origCaps.get(src);
        const scale = origCapital && origCapital > 0 ? entryCapital / origCapital : 1;

        const trade = {...src}; // 얕은 복사
        if (scale !== 1) {
            for (const k of SCALED_FIELDS) {
                const v = Number(trade[k]);
                if (trade[k] !== undefined && trade[k] !== '-' && isFinite(v)) {
                    trade[k] = v * scale;
                }
            }
        }

        const profit = Number(trade["순손익"]) || 0;
        // 자금이 0 아래로 떨어지면 그 거래부터 뺌 (파산)
        if (currentBalance + profit < 0) {
            hasBankruptcy = true;
            break;
        }

        currentBalance += profit;
        maxBalance = Math.max(maxBalance, currentBalance);
        const drawdown = maxBalance > 0 ? (1 - currentBalance / maxBalance) * 100 : 0;
        maxDrawdown = Math.max(maxDrawdown, drawdown);

        trade["전체 순손익률"] = entryCapital !== 0 ? (profit / entryCapital) * 100 : 0;
        trade["거래 번호"] = mappedNumber;
        trade["현재 자금"] = currentBalance;
        trade["최고 자금"] = maxBalance;
        trade["드로우다운"] = drawdown;
        trade["최고 드로우다운"] = maxDrawdown;
        trade["누적 손익"] = currentBalance - initialBalance;
        trade["누적 손익률"] = (currentBalance - initialBalance) / initialBalance * 100;
        trade["보유 심볼 수"] = "-";

        result.push(trade);
        finder.push(String(trade["청산 시각"]), mappedNumber, currentBalance);
    }

    return {result, hasBankruptcy};
}

// ---------- 필터가 실제로 걸려 있는가 (예전 TradeFilterManager 와 같음: 아니면 원본 그대로) ----------

export function hasActiveFilters(filter: NormFilter): boolean {
    return Boolean(
        // 거래 번호 필터
        filter.tradeNumberMin !== undefined || filter.tradeNumberMax !== undefined ||

        // 문자열 필터들
        (filter.strategies && filter.strategies.length > 0) ||
        (filter.symbols && filter.symbols.length > 0) ||
        (filter.entryNames && filter.entryNames.length > 0) ||
        (filter.exitNames && filter.exitNames.length > 0) ||
        (filter.entryDirections && filter.entryDirections.length > 0 &&
            !(filter.entryDirections.length === 2 && filter.entryDirections.includes("매수") && filter.entryDirections.includes("매도"))) ||

        // 시간 필터들
        filter.entryTimeMin !== undefined || filter.entryTimeMax !== undefined ||
        filter.exitTimeMin !== undefined || filter.exitTimeMax !== undefined ||
        (filter.entryYears && filter.entryYears.length > 0) ||
        (filter.entryMonths && filter.entryMonths.length > 0) ||
        (filter.entryDays && filter.entryDays.length > 0) ||
        (filter.entryDayOfWeeks && filter.entryDayOfWeeks.length > 0) ||
        (filter.entryHours && filter.entryHours.length > 0) ||
        (filter.entryMinutes && filter.entryMinutes.length > 0) ||
        (filter.entrySeconds && filter.entrySeconds.length > 0) ||
        (filter.exitYears && filter.exitYears.length > 0) ||
        (filter.exitMonths && filter.exitMonths.length > 0) ||
        (filter.exitDays && filter.exitDays.length > 0) ||
        (filter.exitDayOfWeeks && filter.exitDayOfWeeks.length > 0) ||
        (filter.exitHours && filter.exitHours.length > 0) ||
        (filter.exitMinutes && filter.exitMinutes.length > 0) ||
        (filter.exitSeconds && filter.exitSeconds.length > 0) ||

        // 보유 시간 필터
        filter.holdingTimeMin !== undefined || filter.holdingTimeMax !== undefined ||

        // 숫자 범위 필터들
        filter.leverageMin !== undefined || filter.leverageMax !== undefined ||
        filter.entryPriceMin !== undefined || filter.entryPriceMax !== undefined ||
        filter.entryQuantityMin !== undefined || filter.entryQuantityMax !== undefined ||
        filter.exitPriceMin !== undefined || filter.exitPriceMax !== undefined ||
        filter.exitQuantityMin !== undefined || filter.exitQuantityMax !== undefined ||
        filter.forcedLiquidationPriceMin !== undefined || filter.forcedLiquidationPriceMax !== undefined ||
        filter.entryFeeMin !== undefined || filter.entryFeeMax !== undefined ||
        filter.exitFeeMin !== undefined || filter.exitFeeMax !== undefined ||
        filter.forcedLiquidationFeeMin !== undefined || filter.forcedLiquidationFeeMax !== undefined ||
        filter.fundingCountMin !== undefined || filter.fundingCountMax !== undefined ||
        filter.fundingFeeMin !== undefined || filter.fundingFeeMax !== undefined ||
        filter.profitLossMin !== undefined || filter.profitLossMax !== undefined ||
        filter.netProfitLossMin !== undefined || filter.netProfitLossMax !== undefined ||
        filter.individualProfitRateMin !== undefined || filter.individualProfitRateMax !== undefined ||
        filter.overallProfitRateMin !== undefined || filter.overallProfitRateMax !== undefined ||
        filter.currentCapitalMin !== undefined || filter.currentCapitalMax !== undefined ||
        filter.highestCapitalMin !== undefined || filter.highestCapitalMax !== undefined ||
        filter.drawdownMin !== undefined || filter.drawdownMax !== undefined ||
        filter.maxDrawdownMin !== undefined || filter.maxDrawdownMax !== undefined ||
        filter.accumulatedProfitLossMin !== undefined || filter.accumulatedProfitLossMax !== undefined ||
        filter.accumulatedProfitRateMin !== undefined || filter.accumulatedProfitRateMax !== undefined ||
        filter.heldSymbolsCountMin !== undefined || filter.heldSymbolsCountMax !== undefined
    );
}

// ---------- 수치 입력 숫자로 (예전 TradeFilterProvider 와 같음) ----------

export function normalizeFilter(currentFilter: TradeFilter): NormFilter {
    return {
        ...currentFilter,
        recalculateBalance: currentFilter.recalculateBalance ?? true,
        // string | number 타입들을 number로 변환
        tradeNumberMin: currentFilter.tradeNumberMin !== undefined ? Number(currentFilter.tradeNumberMin) : undefined,
        tradeNumberMax: currentFilter.tradeNumberMax !== undefined ? Number(currentFilter.tradeNumberMax) : undefined,
        leverageMin: currentFilter.leverageMin !== undefined ? Number(currentFilter.leverageMin) : undefined,
        leverageMax: currentFilter.leverageMax !== undefined ? Number(currentFilter.leverageMax) : undefined,
        entryPriceMin: currentFilter.entryPriceMin !== undefined ? Number(currentFilter.entryPriceMin) : undefined,
        entryPriceMax: currentFilter.entryPriceMax !== undefined ? Number(currentFilter.entryPriceMax) : undefined,
        entryQuantityMin: currentFilter.entryQuantityMin !== undefined ? Number(currentFilter.entryQuantityMin) : undefined,
        entryQuantityMax: currentFilter.entryQuantityMax !== undefined ? Number(currentFilter.entryQuantityMax) : undefined,
        exitPriceMin: currentFilter.exitPriceMin !== undefined ? Number(currentFilter.exitPriceMin) : undefined,
        exitPriceMax: currentFilter.exitPriceMax !== undefined ? Number(currentFilter.exitPriceMax) : undefined,
        exitQuantityMin: currentFilter.exitQuantityMin !== undefined ? Number(currentFilter.exitQuantityMin) : undefined,
        exitQuantityMax: currentFilter.exitQuantityMax !== undefined ? Number(currentFilter.exitQuantityMax) : undefined,
        forcedLiquidationPriceMin: currentFilter.forcedLiquidationPriceMin !== undefined ? Number(currentFilter.forcedLiquidationPriceMin) : undefined,
        forcedLiquidationPriceMax: currentFilter.forcedLiquidationPriceMax !== undefined ? Number(currentFilter.forcedLiquidationPriceMax) : undefined,
        fundingCountMin: currentFilter.fundingCountMin !== undefined ? Number(currentFilter.fundingCountMin) : undefined,
        fundingCountMax: currentFilter.fundingCountMax !== undefined ? Number(currentFilter.fundingCountMax) : undefined,
        fundingFeeMin: currentFilter.fundingFeeMin !== undefined ? Number(currentFilter.fundingFeeMin) : undefined,
        fundingFeeMax: currentFilter.fundingFeeMax !== undefined ? Number(currentFilter.fundingFeeMax) : undefined,
        entryFeeMin: currentFilter.entryFeeMin !== undefined ? Number(currentFilter.entryFeeMin) : undefined,
        entryFeeMax: currentFilter.entryFeeMax !== undefined ? Number(currentFilter.entryFeeMax) : undefined,
        exitFeeMin: currentFilter.exitFeeMin !== undefined ? Number(currentFilter.exitFeeMin) : undefined,
        exitFeeMax: currentFilter.exitFeeMax !== undefined ? Number(currentFilter.exitFeeMax) : undefined,
        forcedLiquidationFeeMin: currentFilter.forcedLiquidationFeeMin !== undefined ? Number(currentFilter.forcedLiquidationFeeMin) : undefined,
        forcedLiquidationFeeMax: currentFilter.forcedLiquidationFeeMax !== undefined ? Number(currentFilter.forcedLiquidationFeeMax) : undefined,
        fundingReceiveCountMin: currentFilter.fundingReceiveCountMin !== undefined ? Number(currentFilter.fundingReceiveCountMin) : undefined,
        fundingReceiveCountMax: currentFilter.fundingReceiveCountMax !== undefined ? Number(currentFilter.fundingReceiveCountMax) : undefined,
        fundingReceiveFeeMin: currentFilter.fundingReceiveFeeMin !== undefined ? Number(currentFilter.fundingReceiveFeeMin) : undefined,
        fundingReceiveFeeMax: currentFilter.fundingReceiveFeeMax !== undefined ? Number(currentFilter.fundingReceiveFeeMax) : undefined,
        fundingPayCountMin: currentFilter.fundingPayCountMin !== undefined ? Number(currentFilter.fundingPayCountMin) : undefined,
        fundingPayCountMax: currentFilter.fundingPayCountMax !== undefined ? Number(currentFilter.fundingPayCountMax) : undefined,
        fundingPayFeeMin: currentFilter.fundingPayFeeMin !== undefined ? Number(currentFilter.fundingPayFeeMin) : undefined,
        fundingPayFeeMax: currentFilter.fundingPayFeeMax !== undefined ? Number(currentFilter.fundingPayFeeMax) : undefined,
        profitLossMin: currentFilter.profitLossMin !== undefined ? Number(currentFilter.profitLossMin) : undefined,
        profitLossMax: currentFilter.profitLossMax !== undefined ? Number(currentFilter.profitLossMax) : undefined,
        netProfitLossMin: currentFilter.netProfitLossMin !== undefined ? Number(currentFilter.netProfitLossMin) : undefined,
        netProfitLossMax: currentFilter.netProfitLossMax !== undefined ? Number(currentFilter.netProfitLossMax) : undefined,
        individualProfitRateMin: currentFilter.individualProfitRateMin !== undefined ? Number(currentFilter.individualProfitRateMin) : undefined,
        individualProfitRateMax: currentFilter.individualProfitRateMax !== undefined ? Number(currentFilter.individualProfitRateMax) : undefined,
        overallProfitRateMin: currentFilter.overallProfitRateMin !== undefined ? Number(currentFilter.overallProfitRateMin) : undefined,
        overallProfitRateMax: currentFilter.overallProfitRateMax !== undefined ? Number(currentFilter.overallProfitRateMax) : undefined,
        currentCapitalMin: currentFilter.currentCapitalMin !== undefined ? Number(currentFilter.currentCapitalMin) : undefined,
        currentCapitalMax: currentFilter.currentCapitalMax !== undefined ? Number(currentFilter.currentCapitalMax) : undefined,
        highestCapitalMin: currentFilter.highestCapitalMin !== undefined ? Number(currentFilter.highestCapitalMin) : undefined,
        highestCapitalMax: currentFilter.highestCapitalMax !== undefined ? Number(currentFilter.highestCapitalMax) : undefined,
        drawdownMin: currentFilter.drawdownMin !== undefined ? Number(currentFilter.drawdownMin) : undefined,
        drawdownMax: currentFilter.drawdownMax !== undefined ? Number(currentFilter.drawdownMax) : undefined,
        maxDrawdownMin: currentFilter.maxDrawdownMin !== undefined ? Number(currentFilter.maxDrawdownMin) : undefined,
        maxDrawdownMax: currentFilter.maxDrawdownMax !== undefined ? Number(currentFilter.maxDrawdownMax) : undefined,
        accumulatedProfitLossMin: currentFilter.accumulatedProfitLossMin !== undefined ? Number(currentFilter.accumulatedProfitLossMin) : undefined,
        accumulatedProfitLossMax: currentFilter.accumulatedProfitLossMax !== undefined ? Number(currentFilter.accumulatedProfitLossMax) : undefined,
        accumulatedProfitRateMin: currentFilter.accumulatedProfitRateMin !== undefined ? Number(currentFilter.accumulatedProfitRateMin) : undefined,
        accumulatedProfitRateMax: currentFilter.accumulatedProfitRateMax !== undefined ? Number(currentFilter.accumulatedProfitRateMax) : undefined,
        heldSymbolsCountMin: currentFilter.heldSymbolsCountMin !== undefined ? Number(currentFilter.heldSymbolsCountMin) : undefined,
        heldSymbolsCountMax: currentFilter.heldSymbolsCountMax !== undefined ? Number(currentFilter.heldSymbolsCountMax) : undefined,
    };
}

// ---------- 필터 적용 ----------

export interface FilterOutput {
    trades: TradeItem[];
    hasBankruptcy: boolean;
    source: TradeItem[];          // 어떤 거래 목록에서 나온 결과인가
    rows: Int32Array | null;      // 통과한 줄 번호 (필터가 없으면 null)
    recalc: boolean;
}

const sameRows = (a: Int32Array, b: Int32Array) => {
    if (a.length !== b.length) {
        return false;
    }
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) {
            return false;
        }
    }
    return true;
};

// 통과한 줄이 직전과 같으면 직전 결과를 그대로 돌려줌 (화면들이 같은 배열을 받아 다시 그리지 않게)
export function applyTradeFilter(ix: TradeIndex, rawFilter: TradeFilter, prev: FilterOutput | null): FilterOutput {
    const trades = ix.trades;
    if (trades.length === 0) {
        return {trades: [], hasBankruptcy: false, source: trades, rows: null, recalc: false};
    }

    const filter = normalizeFilter(rawFilter);
    const recalc = Boolean(filter.recalculateBalance);

    // 아무 필터도 없으면 원본 그대로
    if (!hasActiveFilters(filter)) {
        if (prev && prev.source === trades && prev.rows === null) {
            return prev;
        }
        return {trades, hasBankruptcy: false, source: trades, rows: null, recalc};
    }

    const rows = filterRows(ix, filter);
    if (prev && prev.source === trades && prev.rows && prev.recalc === recalc && sameRows(prev.rows, rows)) {
        return prev;
    }

    const combined: TradeItem[] = new Array(rows.length + 1);
    combined[0] = trades[0];
    for (let j = 0; j < rows.length; j++) {
        combined[j + 1] = trades[rows[j]];
    }

    // 자금 재계산은 걸러진 줄만으로 (예전처럼 머리 말고 한 줄이라도 있을 때)
    if (recalc && combined.length > 1) {
        const r = recalculateBalance(combined, trades);
        return {trades: r.result, hasBankruptcy: r.hasBankruptcy, source: trades, rows, recalc};
    }

    return {trades: combined, hasBankruptcy: false, source: trades, rows, recalc};
}
