import React, {useEffect, useMemo, useRef, useState} from "react";
import {
    TradeDataContext,
    TradeFilter,
    TradeFilterContext,
    TradeFilterPanelContext,
    TradeItem
} from "./TradeFilterContext";
import {
    getDayOfWeekOptions,
    getDayOptions,
    getHourOptions,
    getMinuteSecondOptions,
    getMonthOptions,
    getYearOptions,
} from "./TimeFilterOptions.js";

import ServerAlert from "../Server/ServerAlert.tsx";
import {applyTradeFilter, buildTradeIndex, FilterOutput} from "./TradeFilterEngine";
import {useResults} from '@/Contexts/ResultsContext';

// 필터링 로직을 청크 단위로 처리하는 함수
export const TradeFilterProvider = ({children}: { children: React.ReactNode }) => {
    const [filter, setFilter] = useState<TradeFilter>({
        recalculateBalance: false,

        tradeNumberMin: undefined,
        tradeNumberMax: undefined,
        strategies: [],
        symbols: [],
        entryNames: [],
        exitNames: [],
        entryDirections: ["매수", "매도"],
        entryTimeMin: undefined,
        entryTimeMax: undefined,
        exitTimeMin: undefined,
        exitTimeMax: undefined,
        // 초기에는 빈 배열로 설정하여 불필요한 계산 방지
        entryYears: [],
        entryMonths: [],
        entryDays: [],
        entryDayOfWeeks: [],
        entryHours: [],
        entryMinutes: [],
        entrySeconds: [],
        exitYears: [],
        exitMonths: [],
        exitDays: [],
        exitDayOfWeeks: [],
        exitHours: [],
        exitMinutes: [],
        exitSeconds: [],
        holdingTimeMin: undefined,
        holdingTimeMax: undefined,
        leverageMin: undefined,
        leverageMax: undefined,
        entryPriceMin: undefined,
        entryPriceMax: undefined,
        entryQuantityMin: undefined,
        entryQuantityMax: undefined,
        exitPriceMin: undefined,
        exitPriceMax: undefined,
        exitQuantityMin: undefined,
        exitQuantityMax: undefined,
        forcedLiquidationPriceMin: undefined,
        forcedLiquidationPriceMax: undefined,
        fundingReceiveCountMin: undefined,
        fundingReceiveCountMax: undefined,
        fundingReceiveFeeMin: undefined,
        fundingReceiveFeeMax: undefined,
        fundingPayCountMin: undefined,
        fundingPayCountMax: undefined,
        fundingPayFeeMin: undefined,
        fundingPayFeeMax: undefined,
        fundingCountMin: undefined,
        fundingCountMax: undefined,
        fundingFeeMin: undefined,
        fundingFeeMax: undefined,
        entryFeeMin: undefined,
        entryFeeMax: undefined,
        exitFeeMin: undefined,
        exitFeeMax: undefined,
        forcedLiquidationFeeMin: undefined,
        forcedLiquidationFeeMax: undefined,
        profitLossMin: undefined,
        profitLossMax: undefined,
        netProfitLossMin: undefined,
        netProfitLossMax: undefined,
        individualProfitRateMin: undefined,
        individualProfitRateMax: undefined,
        overallProfitRateMin: undefined,
        overallProfitRateMax: undefined,
        currentCapitalMin: undefined,
        currentCapitalMax: undefined,
        highestCapitalMin: undefined,
        highestCapitalMax: undefined,
        drawdownMin: undefined,
        drawdownMax: undefined,
        maxDrawdownMin: undefined,
        maxDrawdownMax: undefined,
        accumulatedProfitLossMin: undefined,
        accumulatedProfitLossMax: undefined,
        accumulatedProfitRateMin: undefined,
        accumulatedProfitRateMax: undefined,
        heldSymbolsCountMin: undefined,
        heldSymbolsCountMax: undefined,
    });

    // 필터 패널 확장 상태 추가
    const [filterExpanded, setFilterExpanded] = useState<boolean>(false);

    // 달력 상태 관리 추가
    const [openCalendar, setOpenCalendar] = useState<string | null>(null);

    useEffect(() => {
        const handleCloseFilterCalendar = () => {
            setOpenCalendar(null);
        };

        window.addEventListener('closeFilterCalendar', handleCloseFilterCalendar);
        return () => {
            window.removeEventListener('closeFilterCalendar', handleCloseFilterCalendar);
        };
    }, []);

    const [tradeListError, setTradeListError] = useState(false)
    const [allTrades, setAllTrades] = useState<TradeItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [symbolOptions, setSymbolOptions] = useState<{ name: string }[]>([]);
    const [strategyOptions, setStrategyOptions] = useState<{ name: string }[]>([]);
    const [entryOptions, setEntryOptions] = useState<{ name: string }[]>([]);
    const [exitOptions, setExitOptions] = useState<{ name: string }[]>([]);

    // 고급 시각 필터 옵션 계산 완료 상태
    const [timeOptionsCalculated, setTimeOptionsCalculated] = useState(false);

    // 현재 선택된 Results 폴더
    const {selectedResult} = useResults();
    const configRequestSeqRef = useRef(0);
    const tradesRequestSeqRef = useRef(0);

    // 앱 시작 시 config.json 불러오기 (전략, 심볼)
    useEffect(() => {
        const requestId = ++configRequestSeqRef.current;

        async function loadConfig() {
            try {
                if (!selectedResult) {
                    if (requestId !== configRequestSeqRef.current) {
                        return;
                    }

                    setSymbolOptions([]);
                    setStrategyOptions([]);
                    setLoading(false);
                    return;
                }

                const url = `/api/config?result=${encodeURIComponent(selectedResult)}`;
                const config = await (window.__resultsFetchParsed
                    ? window.__resultsFetchParsed(url)
                    : (await (await fetch(url)).json()));
                const symbols = (config["심볼"] ?? []).map(
                    (s: Record<string, unknown>) => ({name: String(s["심볼 이름"])})
                );

                // 전략은 이제 객체로 존재
                const strategy = config["전략"] as Record<string, unknown>;
                const strategies = [{name: String(strategy["전략 이름"])}];

                if (requestId !== configRequestSeqRef.current) {
                    return;
                }

                setSymbolOptions(symbols);
                setStrategyOptions(strategies);
                setFilter((prev) => ({
                    ...prev,
                    symbols: symbols.map((s: { name: string }) => s.name),
                    strategies: strategies.map((s: { name: string }) => s.name),
                }));
            } catch (error) {
                if (requestId !== configRequestSeqRef.current) {
                    return;
                }

                console.error("config.json 로딩 실패:", error);
            }
        }

        void loadConfig();
    }, [selectedResult]);

    // trade_list.json 로드 및 "진입 이름", "청산 이름" 고유값 추출
    useEffect(() => {
        const requestId = ++tradesRequestSeqRef.current;

        setLoading(true);
        setTradeListError(false);
        setAllTrades([]);
        setEntryOptions([]);
        setExitOptions([]);
        setTimeOptionsCalculated(false);

        async function fetchTrades() {
            try {
                if (!selectedResult) {
                    if (requestId !== tradesRequestSeqRef.current) {
                        return;
                    }

                    // Results가 없으면 에러 UI를 띄우지 말고 빈 상태로 처리
                    setTradeListError(false);
                    setAllTrades([]);
                    setLoading(false);

                    return;
                }

                const tlUrl = `/api/trade-list?result=${encodeURIComponent(selectedResult)}`;
                const data: TradeItem[] = await (window.__resultsFetchParsed
                    ? window.__resultsFetchParsed(tlUrl)
                    : (await (await fetch(tlUrl)).json()));

                if (requestId !== tradesRequestSeqRef.current) {
                    return;
                }

                // 0행 오류 확인
                if (data.length > 0) {
                    if (Number(data[0]["거래 번호"]) !== 0) {
                        setTradeListError(true);
                        setAllTrades([]);
                        return;
                    }

                    // 0행 수정: 지정된 필드("거래 번호", "진입 방향", "현재 자금", "최고 자금", "드로우다운", "최고 드로우다운", "누적 손익", "누적 손익률", "보유 심볼 수")를 제외한 나머지 필드는 '-'로 변경
                    const keepFields = [
                        "거래 번호",
                        "진입 방향",
                        "현재 자금",
                        "최고 자금",
                        "드로우다운",
                        "최고 드로우다운",
                        "누적 손익",
                        "누적 손익률",
                        "보유 심볼 수",
                    ];
                    const modifiedRow0: TradeItem = {...data[0]};
                    Object.keys(modifiedRow0).forEach((key) => {
                        if (!keepFields.includes(key)) {
                            modifiedRow0[key] = "-";
                        }
                    });
                    data[0] = modifiedRow0;
                }

                setAllTrades(data);

                // 성공적으로 불러왔으므로 이전에 설정된 에러 상태가 있으면 해제
                setTradeListError(false);

                const uniqueEntryNames = Array.from(
                    new Set(
                        data
                            .map((trade) => trade["진입 이름"])
                            .filter((name) => String(name).trim() !== "-")
                    )
                ).map((name) => ({name: String(name)}));

                const uniqueExitNames = Array.from(
                    new Set(
                        data
                            .map((trade) => trade["청산 이름"])
                            .filter((name) => String(name).trim() !== "-")
                    )
                ).map((name) => ({name: String(name)}));

                // 이름 기준으로 정렬
                uniqueEntryNames.sort((a, b) => a.name.localeCompare(b.name));
                uniqueExitNames.sort((a, b) => a.name.localeCompare(b.name));

                setEntryOptions(uniqueEntryNames);
                setExitOptions(uniqueExitNames);

                // 시간 범위 계산 (GMT 기준)
                const validTrades = data.filter(trade => {
                    const tradeNumber = Number(trade["거래 번호"]);
                    return tradeNumber !== 0;
                });

                let minEntryTime = undefined;
                let maxEntryTime = undefined;
                let minExitTime = undefined;
                let maxExitTime = undefined;

                if (validTrades.length > 0) {
                    // 진입 시각 범위 - 전체 데이터에서 실제 최소/최대값 찾기
                    const entryTimes = validTrades.map(trade => String(trade["진입 시각"])).filter(time => time && time !== "-");
                    if (entryTimes.length > 0) {
                        // 전체 데이터를 순회하면서 실제 최소/최대값 찾기
                        let minEntryTimeStr = entryTimes[0];
                        let maxEntryTimeStr = entryTimes[0];
                        for (const time of entryTimes) {
                            if (time < minEntryTimeStr) minEntryTimeStr = time;
                            if (time > maxEntryTimeStr) maxEntryTimeStr = time;
                        }

                        // GMT 기준으로 파싱
                        const startTime = minEntryTimeStr.includes('T')
                            ? minEntryTimeStr
                            : new Date(minEntryTimeStr + 'Z').toISOString();
                        const endTime = maxEntryTimeStr.includes('T')
                            ? maxEntryTimeStr
                            : new Date(maxEntryTimeStr + 'Z').toISOString();

                        minEntryTime = startTime;
                        maxEntryTime = endTime;
                    }

                    // 청산 시각 범위 - 전체 데이터에서 실제 최소/최대값 찾기
                    const exitTimes = validTrades.map(trade => String(trade["청산 시각"])).filter(time => time && time !== "-");
                    if (exitTimes.length > 0) {
                        // 전체 데이터를 순회하면서 실제 최소/최대값 찾기
                        let minExitTimeStr = exitTimes[0];
                        let maxExitTimeStr = exitTimes[0];
                        for (const time of exitTimes) {
                            if (time < minExitTimeStr) minExitTimeStr = time;
                            if (time > maxExitTimeStr) maxExitTimeStr = time;
                        }

                        // GMT 기준으로 파싱
                        const startTime = minExitTimeStr.includes('T')
                            ? minExitTimeStr
                            : new Date(minExitTimeStr + 'Z').toISOString();
                        const endTime = maxExitTimeStr.includes('T')
                            ? maxExitTimeStr
                            : new Date(maxExitTimeStr + 'Z').toISOString();

                        minExitTime = startTime;
                        maxExitTime = endTime;
                    }
                }

                // 고급 필터 초기값도 즉시 계산
                const computedEntryYears = getYearOptions(data, ["진입 시각", "청산 시각"]);
                const computedEntryMonths = getMonthOptions();
                const computedEntryDays = getDayOptions();
                const computedEntryDayOfWeeks = getDayOfWeekOptions();
                const computedEntryHours = getHourOptions();
                const computedEntryMinutes = getMinuteSecondOptions();
                const computedEntrySeconds = getMinuteSecondOptions();

                setFilter((prev) => ({
                    ...prev,
                    entryNames: uniqueEntryNames.map((option) => option.name),
                    exitNames: uniqueExitNames.map((option) => option.name),
                    // 시간 범위 초기값 (GMT)
                    entryTimeMin: minEntryTime,
                    entryTimeMax: maxEntryTime,
                    exitTimeMin: minExitTime,
                    exitTimeMax: maxExitTime,
                    // 고급 필터 초기값도 즉시 설정
                    entryYears: computedEntryYears,
                    entryMonths: computedEntryMonths,
                    entryDays: computedEntryDays,
                    entryDayOfWeeks: computedEntryDayOfWeeks,
                    entryHours: computedEntryHours,
                    entryMinutes: computedEntryMinutes,
                    entrySeconds: computedEntrySeconds,
                    exitYears: computedEntryYears,
                    exitMonths: computedEntryMonths,
                    exitDays: computedEntryDays,
                    exitDayOfWeeks: computedEntryDayOfWeeks,
                    exitHours: computedEntryHours,
                    exitMinutes: computedEntryMinutes,
                    exitSeconds: computedEntrySeconds,
                }));

                // 초기값 계산 완료로 설정
                setTimeOptionsCalculated(true);
            } catch (error) {
                if (requestId !== tradesRequestSeqRef.current) {
                    return;
                }

                console.error("trade_list API 로딩 실패:", error);
                setAllTrades([]);
            } finally {
                if (requestId === tradesRequestSeqRef.current) {
                    setLoading(false);
                }
            }
        }

        void fetchTrades();
    }, [selectedResult]);

    // 고급 필터가 처음 열릴 때만 시각 옵션 계산
    useEffect(() => {
        if (filterExpanded && !timeOptionsCalculated && allTrades.length > 0) {
            // 비동기로 처리하여 UI 블로킹 방지
            setTimeout(() => {
                const computedEntryYears = getYearOptions(allTrades, ["진입 시각", "청산 시각"]);
                const computedEntryMonths = getMonthOptions();
                const computedEntryDays = getDayOptions();
                const computedEntryDayOfWeeks = getDayOfWeekOptions();
                const computedEntryHours = getHourOptions();
                const computedEntryMinutes = getMinuteSecondOptions();
                const computedEntrySeconds = getMinuteSecondOptions();

                // 청산시각도 동일한 옵션 사용
                setFilter((prev) => ({
                    ...prev,
                    entryYears: computedEntryYears,
                    entryMonths: computedEntryMonths,
                    entryDays: computedEntryDays,
                    entryDayOfWeeks: computedEntryDayOfWeeks,
                    entryHours: computedEntryHours,
                    entryMinutes: computedEntryMinutes,
                    entrySeconds: computedEntrySeconds,
                    exitYears: computedEntryYears,
                    exitMonths: computedEntryMonths,
                    exitDays: computedEntryDays,
                    exitDayOfWeeks: computedEntryDayOfWeeks,
                    exitHours: computedEntryHours,
                    exitMinutes: computedEntryMinutes,
                    exitSeconds: computedEntrySeconds,
                }));

                setTimeOptionsCalculated(true);
            }, 0);
        }
    }, [filterExpanded, timeOptionsCalculated, allTrades]);

    // 필터 적용 (메인 스레드에서 바로 계산 → 클릭한 그 프레임에 결과까지 한 번에 그림)
    //   거래 목록이 바뀔 때 한 번 열을 읽어 두고, 필터가 바뀌면 그 열만 훑음 (결과는 예전 다중 워커와 같음: TradeFilterEngine)
    //   통과한 줄이 직전과 같으면 같은 배열을 그대로 써서 화면들이 다시 그리지 않음
    const tradeIndex = useMemo(() => buildTradeIndex(allTrades), [allTrades]);
    const lastOutputRef = useRef<FilterOutput | null>(null);
    const filterOutput = useMemo(() => {
        let out: FilterOutput;
        try {
            out = applyTradeFilter(tradeIndex, filter, lastOutputRef.current);
        } catch (error) {
            // 오류가 나면 원본 그대로 (예전과 같음)
            console.error('거래 필터 적용 실패:', error);
            out = {trades: allTrades, hasBankruptcy: false, source: allTrades, rows: null, recalc: false};
        }
        lastOutputRef.current = out;
        return out;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tradeIndex, filter]);
    const filteredTrades = filterOutput.trades;
    const hasBankruptcy = filterOutput.hasBankruptcy;

    // contextValue도 useMemo로 최적화하여 불필요한 재생성 방지
    const contextValue = useMemo(() => ({
        filter,
        setFilter,
        allTrades,
        filteredTrades,
        loading,
        hasBankruptcy, // 자금 재계산 시 파산 발생 여부 추가
        options: {
            symbols: symbolOptions,
            strategies: strategyOptions,
            entryNames: entryOptions,
            exitNames: exitOptions,
        },
        // 필터 패널 확장 상태 관련 값 추가
        filterExpanded,
        setFilterExpanded,
        // 달력 상태 관리 추가
        openCalendar,
        setOpenCalendar
    }), [
        filter,
        allTrades,
        filteredTrades,
        loading,
        hasBankruptcy,
        symbolOptions,
        strategyOptions,
        entryOptions,
        exitOptions,
        filterExpanded,
        openCalendar
    ]);

    // 결과만 쓰는 화면용 (필터 입력 · 달력 · 패널 상태가 바뀌어도 결과가 같으면 다시 그리지 않음)
    //   거르는 것이 없으면 자금 재계산을 켜고 꺼도 결과가 그대로라 알리지 않음
    const recalculateBalance = filterOutput.rows !== null && filterOutput.recalc;
    const dataValue = useMemo(() => ({
        allTrades,
        filteredTrades,
        loading,
        hasBankruptcy,
        recalculateBalance,
    }), [allTrades, filteredTrades, loading, hasBankruptcy, recalculateBalance]);

    // 필터 패널 열림 상태만 쓰는 곳용 (앱 틀)
    const panelValue = useMemo(() => ({filterExpanded, setFilterExpanded}), [filterExpanded]);

    // 에러 경고 컴포넌트를 변수로 분리
    const tradeListAlert = (tradeListError && selectedResult) ? (
        <ServerAlert
            serverError={true}
            message="거래 내역 데이터 오류: 0번 거래(초기 자금 정보)가 올바르게 구성되지 않았습니다"
        />
    ) : null;

    // Provider 렌더링
    return (
        <>
            {tradeListAlert}
            <TradeFilterPanelContext.Provider value={panelValue}>
                <TradeDataContext.Provider value={dataValue}>
                    <TradeFilterContext.Provider value={contextValue}>
                        {children}
                    </TradeFilterContext.Provider>
                </TradeDataContext.Provider>
            </TradeFilterPanelContext.Provider>
        </>
    );
};
