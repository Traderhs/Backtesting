import {symbolHtml} from '@/Components/Common/SymbolName';
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {ColorType, createChart, CrosshairMode, LineSeries, LineStyle, LineWidth, PriceScaleMode} from 'lightweight-charts';
import {attachPriceAxisShrink, axisLabelTop} from '@/Components/Common/ChartAxis';
import {swapChart} from '@/Components/Common/ChartSwap';
import {useTradeData} from '@/Components/TradeFilter';
import {parseHoldingTime} from '@/Components/TradeFilter/ParseHoldingTime';
import {formatDuration} from '@/Components/Performance/Utils';
import {placeTip} from '@/Components/Common/Tooltip';
import {Acc, accAdd, emptyAcc, metricAxisFormat, metricFormat, METRICS} from './PlotMetrics';
import {axisMinWidth, toDeals} from './PlotParts';

// 시간 상수 정의 (초 단위)
const Minute = 60;
const Hour = 60 * Minute;
const Day = 24 * Hour;
const Week = 7 * Day;
const Month = 30 * Day; // 대략적인 한 달
const TOTAL_SYMBOL = '전체';
const TOTAL_LINE_COLOR = '#e9b84e';   // 전체 = 금색 (자산 곡선과 같은 강조색)

/**
 * 심볼 선 색 (모두 실선, 색으로만 구분)
 * - 5개까지: 어두운 바탕에서 밝기 · 채도 · 색약 구분 검사를 통과한 고정 순서 5색
 * - 6개부터: 무지개처럼 색상환을 고르게 나누되 노랑(전체 금색) · 초록 · 빨강(손익 색) 구간은 건너뜀
 *   이웃한 심볼이 비슷한 색이 되지 않게 순서를 섞고, 색상환에서 이웃한 색은 밝기를 번갈아 줌
 * - 색은 설정의 심볼 순서 · 개수로만 정해짐 (필터로 심볼이 빠져도 다른 심볼 색이 바뀌지 않음)
 */
export const SYMBOL_PALETTE = ['#338ced', '#e76624', '#1d9fbb', '#e24d8b', '#9887ef'];
// 쓸 수 있는 색상 구간 (HSL 색상각): 주황 · 연두 · 청록 ~ 분홍 (금색 40° 안팎 · 손익 초록 155° 안팎 · 빨강은 뺌)
const HUE_ARCS: [number, number][] = [[12, 30], [78, 108], [180, 335]];
export const symbolColor = (i: number, count: number) => {
    if (count <= SYMBOL_PALETTE.length) {
        return SYMBOL_PALETTE[i];
    }
    const total = HUE_ARCS.reduce((a, [lo, hi]) => a + hi - lo, 0);
    // 이웃 심볼끼리 떨어진 색이 되도록 count 와 서로소인 간격으로 건너뜀
    let step = Math.max(1, Math.round(count / 2.6));
    const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
    while (gcd(step, count) !== 1) {
        step++;
    }
    const k = (i * step) % count;           // 색상환 위 자리
    let pos = (k + 0.5) / count * total;
    // 색상환에서 이웃한 색끼리는 밝기를 번갈아 (색상 간격이 좁아도 구분되게)
    const light = k % 2 ? 72 : 58;
    for (const [lo, hi] of HUE_ARCS) {
        if (pos <= hi - lo) {
            return `hsl(${Math.round(lo + pos)}, 75%, ${light}%)`;
        }
        pos -= hi - lo;
    }
    return SYMBOL_PALETTE[0];
};
const CHART_FONT = "Geist, Pretendard, 'Noto Sans KR', system-ui, sans-serif";
const C_TEXT = '#9d9da7';
const C_LINE = 'rgba(255, 255, 255, 0.07)';
const C_T1 = '#f4f4f5';
const C_UP = '#2fcb8c';
const C_DN = '#f5506a';
type ChartDataPoint = { time: number; value: number };
type SymbolChartData = { symbol: string; data: ChartDataPoint[] };

// timeframe 파싱 함수 - 초 단위로 반환
function parseTimeframe(timeframe: string): number {
    // ms는 두 글자 단위
    let unit: string;
    let valueStr: string;

    if (timeframe.endsWith('ms')) {
        unit = 'ms';
        valueStr = timeframe.slice(0, -2);
    } else {
        unit = timeframe.slice(-1);
        valueStr = timeframe.slice(0, -1);
    }

    const value = parseInt(valueStr);
    if (isNaN(value)) return Minute;

    switch (unit) {
        case 'ms':
            return value / 1000; // ms -> seconds
        case 's':
            return value; // seconds
        case 'm':
            return value * Minute;  // 분 단위를 초로 변환
        case 'h':
            return value * Hour;    // 시간 단위를 초로 변환
        case 'd':
            return value * Day;     // 일 단위를 초로 변환
        case 'w':
            return value * Week;    // 주 단위를 초로 변환
        case 'M':
            return value * Month;   // 월 단위를 초로 변환
        default:
            return Minute;          // 기본: 1분 = 60초
    }
}

// timeframe 단위 → 한글 단위 변환 함수
const timeframeUnitToKorean = (timeframe: string): string => {
    if (!timeframe) {
        return '초';
    }

    if (timeframe.endsWith('ms')) {
        return '밀리초';
    }

    const unit = timeframe.slice(-1);
    switch (unit) {
        case 's':
            return '초';
        case 'm':
            return '분';
        case 'h':
            return '시간';
        case 'd':
            return '일';
        case 'w':
            return '주';
        case 'M':
            return '개월';
        default:
            return '초';
    }
};

// 메트릭별 포맷 함수 매핑
// 축 눈금 금액: 짧게 ($240M · $12.5K · −$950)
const axisMoney = (v: number) => {
    const a = Math.abs(v);
    const sg = v < 0 ? '−' : '';
    for (const [u, k] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']] as [number, string][]) {
        if (a >= u) {
            const x = a / u;
            return `${sg}$${x.toFixed(x < 10 ? 2 : x < 100 ? 1 : 0)}${k}`;
        }
    }
    return `${sg}$${a.toLocaleString('en-US', {maximumFractionDigits: a < 10 ? 2 : 0})}`;
};

const getFormatFunction = (metric: string, timeframeStr?: string) => {
    if (ACC_METRICS.has(metric)) {
        return metricAxisFormat(metric);
    }
    switch (metric) {
        case '순손익 합계':
            return axisMoney;
        case '진입 횟수':
            return (price: number) => {
                if (price < 0) return '';

                return `${Math.round(price).toLocaleString()}회`;
            };
        case '강제 청산 횟수':
            return (price: number) => {
                if (price < 0) return '';

                return `${Math.round(price).toLocaleString()}회`;
            };
        case '펀딩 횟수':
            return (price: number) => {
                if (price < 0) return '';

                return `${Math.round(price).toLocaleString()}회`;
            };
        case '펀딩비 합계':
            return axisMoney;
        case '승률':
            return (price: number) => {
                if (price < 0 || price > 100) return '';

                return `${Number(price.toFixed(2)).toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2
                })}%`;
            };
        case '손익비':
            return (price: number) => {
                if (price < 0) return '';

                if (price === Infinity || !isFinite(price)) return "∞";
                return Number(price.toFixed(2)).toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2
                });
            };
        case '기대값':
            return axisMoney;
        case '보유 시간 합계':
            return (seconds: number) => {
                if (seconds < 0) return '';

                if (seconds === 0) {
                    return `0${timeframeUnitToKorean(timeframeStr || '')}`;
                }

                return formatDuration(new Date(0), new Date(seconds * 1000));
            };
        default:
            return (price: number) => {
                const absPrice = Math.abs(price);
                const sign = price >= 0 ? '$' : '-$';
                return `${sign}${Math.round(absPrice).toLocaleString()}`;
            };
    }
};

// 메인 툴팁 전용 포맷 함수 (개별 함수 없이 인라인)
const getTooltipFormatFunction = (metric: string, timeframeStr?: string) => {
    if (ACC_METRICS.has(metric)) {
        return metricFormat(metric);
    }
    switch (metric) {
        case '순손익 합계':
            return (price: number) => {
                const absPrice = Math.abs(price);
                const sign = price >= 0 ? '$' : '-$';
                return `${sign}${Number(absPrice.toFixed(2)).toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2
                })}`;
            };
        case '진입 횟수':
            return (price: number) => {
                return `${Math.round(price).toLocaleString()}회`;
            };
        case '강제 청산 횟수':
            return (price: number) => {
                return `${Math.round(price).toLocaleString()}회`;
            };
        case '펀딩 횟수':
            return (price: number) => {
                return `${Math.round(price).toLocaleString()}회`;
            };
        case '펀딩비 합계':
            return (price: number) => {
                const absPrice = Math.abs(price);
                const sign = price >= 0 ? '$' : '-$';
                return `${sign}${Number(absPrice.toFixed(2)).toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2
                })}`;
            };
        case '승률':
            return (price: number) => {
                return `${Number(price.toFixed(2)).toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2
                })}%`;
            };
        case '손익비':
            return (price: number) => {
                if (price === Infinity || !isFinite(price)) return "∞";
                return Number(price.toFixed(2)).toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2
                });
            };
        case '기대값':
            return (price: number) => {
                const absPrice = Math.abs(price);
                const sign = price >= 0 ? '$' : '-$';
                return `${sign}${Number(absPrice.toFixed(2)).toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2
                })}`;
            };
        case '보유 시간 합계':
            return (seconds: number) => {
                if (seconds === 0) {
                    return `0${timeframeUnitToKorean(timeframeStr || '')}`;
                }
                return formatDuration(new Date(0), new Date(seconds * 1000));
            };
        default:
            return (price: number) => {
                const absPrice = Math.abs(price);
                const sign = price >= 0 ? '$' : '-$';
                return `${sign}${Math.round(absPrice).toLocaleString()}`;
            };
    }
};

export interface SymbolPerformanceProps {
    config: any;
    metric: string;     // 성과 지표 (카드 머리에서 고름)
}

// 고를 수 있는 성과 지표
// 성과 지표 화면 순서 (비용 → 손익 → 승률 · 손익비 → 거래 → 시장 참여)
// (롤링 성과와 같은 지표 정의 · 이름. 진입 횟수 · 보유 시간 합계는 누적에서만 의미가 있어 여기만)
export const SYMBOL_METRICS = ['펀딩 횟수', '펀딩비 합계', '수수료 합계', '순손익 합계', '평균 순손익', '평균 개별 순손익률',
    '평균 전체 순손익률', '승률', '손익비', '수익 팩터', '진입 횟수', '강제 청산 횟수', '보유 시간 합계', '평균 보유 시간'];

// 공용 지표 정의(PlotMetrics)로 계산하는 지표 (거래 번호 단위 합계에서 바로 나옴)
const ACC_METRICS = new Set(['수수료 합계', '평균 순손익', '평균 개별 순손익률', '평균 전체 순손익률', '수익 팩터', '평균 보유 시간']);

const SymbolPerformance: React.FC<SymbolPerformanceProps> = ({config, metric}) => {
    const chartContainerRef = useRef<HTMLDivElement>(null);
    const chartRef = useRef<any>(null);
    const {filteredTrades, loading} = useTradeData();
    const selectedMetric = metric;

    // config에서 심볼 순서 추출 - useMemo로 메모이제이션
    const configSymbols: string[] = useMemo(() =>
            Array.isArray(config?.["심볼"]) ? config["심볼"].map((s: any) => s["심볼 이름"]) : [],
        [config]
    );

    // config에서 timeframe 가져오기 - config["심볼"][0]["트레이딩 바 데이터"]["타임프레임"]
    const timeframePeriod = useMemo(() => {
        try {
            const firstSymbol = config?.["심볼"]?.[0];
            const timeframe = firstSymbol?.["트레이딩 바 데이터"]?.["타임프레임"];

            if (timeframe) {
                return parseTimeframe(timeframe);
            }

            // 기본값: 1분
            return parseTimeframe("1m");
        } catch (error) {
            console.error('❌ Error parsing timeframe:', error);
            return parseTimeframe("1m");
        }
    }, [config]);

    const timeframeStr = useMemo(() => {
        try {
            const firstSymbol = config?.["심볼"]?.[0];
            return firstSymbol?.["트레이딩 바 데이터"]?.["타임프레임"] || '1m';
        } catch {
            return '1m';
        }
    }, [config]);

    // 실제 거래 데이터만 필터링 - 한 번만 계산
    const actualTrades = useMemo(() =>
            filteredTrades ? filteredTrades.filter((trade: any) => trade["거래 번호"] !== 0) : [],
        [filteredTrades]
    );

    // 거래 번호 단위 (공용 지표 정의용, 청산 시각 순)
    // 이 차트의 다른 지표와 같은 시각 기준(new Date(문자열))으로 찍음
    const deals = useMemo(() => toDeals(actualTrades), [actualTrades]);

    // 거래별 전처리된 데이터 - 한 번만 계산해서 모든 메트릭에서 재사용
    const preprocessedData = useMemo(() => {
        if (!actualTrades || actualTrades.length === 0) {
            return {
                tradesBySymbol: new Map(),
                allExitTimes: [],
                allEntryTimes: [],
                tradeResults: [],
                symbolGroups: new Map()
            };
        }

        // 심볼별 거래 그룹화
        const tradesBySymbol = new Map<string, any[]>();
        configSymbols.forEach(symbol => {
            tradesBySymbol.set(symbol, []);
        });

        // 시각 데이터 수집
        const exitTimeSet = new Set<number>();
        const entryTimeSet = new Set<number>();

        // 거래번호별 그룹화
        const symbolGroups = new Map<number, any[]>();

        actualTrades.forEach((trade: any) => {
            const symbol = trade["심볼 이름"] as string;
            const tradeNumber = trade["거래 번호"] as number;

            // 심볼별 그룹화
            if (tradesBySymbol.has(symbol)) {
                tradesBySymbol.get(symbol)!.push(trade);
            }

            // 거래번호별 그룹화
            if (!symbolGroups.has(tradeNumber)) {
                symbolGroups.set(tradeNumber, []);
            }
            symbolGroups.get(tradeNumber)!.push(trade);

            // 시각 수집
            const exitTime = new Date(trade["청산 시각"] as string).getTime() / 1000;
            const entryTime = new Date(trade["진입 시각"] as string).getTime() / 1000;
            exitTimeSet.add(exitTime);
            entryTimeSet.add(entryTime);
        });

        // 시각 배열로 변환 및 정렬
        const allExitTimes = Array.from(exitTimeSet).sort((a, b) => a - b);
        const allEntryTimes = Array.from(entryTimeSet).sort((a, b) => a - b);

        // 거래 결과 계산 (승률, 손익비, 기대값용)
        const tradeResults: { symbol: string; exitTime: string; totalPnl: number; isWin: boolean }[] = [];

        symbolGroups.forEach((trades: any[]) => {
            if (trades.length === 0) return;

            const totalPnl = trades.reduce((sum: number, trade: any) => sum + (trade["순손익"] as number), 0);
            const isWin = totalPnl >= 0;
            const lastExitTime = trades.reduce((latest: string, trade: any) => {
                const currentTime = trade["청산 시각"] as string;
                return currentTime > latest ? currentTime : latest;
            }, trades[0]["청산 시각"] as string);
            const symbol = trades[0]["심볼 이름"] as string;

            tradeResults.push({symbol, exitTime: lastExitTime, totalPnl, isWin});
        });

        return {
            tradesBySymbol,
            allExitTimes,
            allEntryTimes,
            tradeResults,
            symbolGroups
        };
    }, [actualTrades, configSymbols]);

    // timeframe에 따른 0 포인트 추가 시각 계산
    const getTimesWithZeroPoint = useCallback((baseTimes: number[]) => {
        if (!timeframePeriod || baseTimes.length === 0) return baseTimes;

        const timesWithZero = [...baseTimes];
        const firstTimeWithOffset = baseTimes[0] - timeframePeriod;
        timesWithZero.unshift(firstTimeWithOffset);
        return timesWithZero;
    }, [timeframePeriod]);

    // 드롭다운 핸들러
    const interpolateData = (data: ChartDataPoint[], allTimes: number[]) => {
        if (data.length === 0) return allTimes.map(time => ({time, value: 0}));

        const interpolatedData: ChartDataPoint[] = [];
        let currentIndex = 0;
        let currentValue = 0;

        for (const time of allTimes) {
            while (currentIndex < data.length && data[currentIndex].time <= time) {
                currentValue = data[currentIndex].value;
                currentIndex++;
            }

            interpolatedData.push({time, value: currentValue});
        }

        return interpolatedData;
    };

    const getInitialTotalData = (allTimes: number[]) => allTimes.length > 0 ? [{time: allTimes[0], value: 0}] : [];

    const addTotalSeries = (metric: string, allTimes: number[], symbolDataArray: SymbolChartData[]) => {
        const totalData = (() => {
            // 비율 · 평균 지표는 심볼 값을 더하지 않고 전체 거래로 다시 계산
            if (ACC_METRICS.has(metric)) {
                const def = METRICS[metric];
                const acc = emptyAcc();
                const data: { time: number; value: number }[] = [];
                for (const d of deals) {
                    accAdd(acc, d);
                    const v = def.value(acc);
                    if (v !== null && isFinite(v)) {
                        data.push({time: new Date(d.exitStr).getTime() / 1000, value: v});
                    }
                }
                return data;
            }

            if (metric === '승률') {
                const data = getInitialTotalData(allTimes);
                let wins = 0;
                let total = 0;

                [...preprocessedData.tradeResults]
                    .sort((a, b) => new Date(a.exitTime).getTime() - new Date(b.exitTime).getTime())
                    .forEach((result) => {
                        total += 1;
                        if (result.isWin) wins += 1;

                        data.push({
                            time: new Date(result.exitTime).getTime() / 1000,
                            value: total > 0 ? (wins / total) * 100 : 0
                        });
                    });

                return data;
            }

            if (metric === '손익비') {
                const data = getInitialTotalData(allTimes);
                const wins: number[] = [];
                const losses: number[] = [];

                [...preprocessedData.tradeResults]
                    .sort((a, b) => new Date(a.exitTime).getTime() - new Date(b.exitTime).getTime())
                    .forEach((result) => {
                        if (result.isWin) {
                            wins.push(result.totalPnl);
                        } else {
                            losses.push(Math.abs(result.totalPnl));
                        }

                        const avgWin = wins.length > 0 ? wins.reduce((a, b) => a + b, 0) / wins.length : 0;
                        const avgLoss = losses.length > 0 ? losses.reduce((a, b) => a + b, 0) / losses.length : 0;
                        const ratio = avgLoss > 0 ? (avgWin > 0 ? avgWin / avgLoss : 0) : (avgWin > 0 ? null : 0);

                        if (ratio !== null) {
                            data.push({
                                time: new Date(result.exitTime).getTime() / 1000,
                                value: ratio
                            });
                        }
                    });

                return data;
            }

            if (metric === '기대값') {
                const data = getInitialTotalData(allTimes);
                const wins: number[] = [];
                const losses: number[] = [];
                let totalTrades = 0;

                [...preprocessedData.tradeResults]
                    .sort((a, b) => new Date(a.exitTime).getTime() - new Date(b.exitTime).getTime())
                    .forEach((result) => {
                        totalTrades += 1;

                        if (result.isWin) {
                            wins.push(result.totalPnl);
                        } else {
                            losses.push(Math.abs(result.totalPnl));
                        }

                        const winRate = totalTrades > 0 ? wins.length / totalTrades : 0;
                        const lossRate = 1 - winRate;
                        const avgWin = wins.length > 0 ? wins.reduce((a, b) => a + b, 0) / wins.length : 0;
                        const avgLoss = losses.length > 0 ? losses.reduce((a, b) => a + b, 0) / losses.length : 0;

                        data.push({
                            time: new Date(result.exitTime).getTime() / 1000,
                            value: (winRate * avgWin) - (lossRate * Math.abs(avgLoss))
                        });
                    });

                return data;
            }

            if (metric === '보유 시간 합계') {
                const data = getInitialTotalData(allTimes);
                const timeRanges: { start: number; end: number }[] = [];
                let totalHoldingTime = 0;

                [...actualTrades]
                    .filter((trade: any) => {
                        const holdingTimeStr = String(trade["보유 시간"]);
                        const holdingTimeSeconds = parseHoldingTime(holdingTimeStr);
                        return holdingTimeSeconds !== null && holdingTimeSeconds > 0;
                    })
                    .sort((a: any, b: any) => {
                        const timeA = new Date(a["청산 시각"] as string).getTime();
                        const timeB = new Date(b["청산 시각"] as string).getTime();
                        return timeA - timeB;
                    })
                    .forEach((trade: any) => {
                        const entryTime = new Date(trade["진입 시각"] as string).getTime() / 1000;
                        const exitTime = new Date(trade["청산 시각"] as string).getTime() / 1000;
                        const newRange = {start: entryTime, end: exitTime};
                        const overlappingRanges: number[] = [];
                        const mergedRange = {...newRange};

                        for (let i = 0; i < timeRanges.length; i++) {
                            const existing = timeRanges[i];

                            if (newRange.start <= existing.end && newRange.end >= existing.start) {
                                overlappingRanges.push(i);
                                mergedRange.start = Math.min(mergedRange.start, existing.start);
                                mergedRange.end = Math.max(mergedRange.end, existing.end);
                            }
                        }

                        if (overlappingRanges.length > 0) {
                            let removedTime = 0;
                            for (let i = overlappingRanges.length - 1; i >= 0; i--) {
                                const idx = overlappingRanges[i];
                                const removedRange = timeRanges.splice(idx, 1)[0];
                                removedTime += removedRange.end - removedRange.start;
                            }

                            timeRanges.push(mergedRange);
                            totalHoldingTime += (mergedRange.end - mergedRange.start) - removedTime;
                        } else {
                            timeRanges.push(newRange);
                            totalHoldingTime += newRange.end - newRange.start;
                        }

                        data.push({
                            time: exitTime,
                            value: totalHoldingTime
                        });
                    });

                return data;
            }

            const interpolatedDataBySymbol = symbolDataArray.map(({data}) => interpolateData(data, allTimes));

            return allTimes.map((time, timeIndex) => ({
                time,
                value: interpolatedDataBySymbol.reduce((sum, data) => sum + (data[timeIndex]?.value || 0), 0)
            }));
        })();

        return {
            allTimes,
            symbolDataArray: [{symbol: TOTAL_SYMBOL, data: totalData}, ...symbolDataArray]
        };
    };

    // 데이터 생성 함수들 - 전처리된 데이터 활용
    const generateDataForMetric = useCallback((metric: string) => {
        if (!preprocessedData || preprocessedData.allExitTimes.length === 0) {
            return {allTimes: [], symbolDataArray: []};
        }

        let result;
        switch (metric) {
            case '순손익 합계':
                result = generateCumPnlData();
                break;
            case '진입 횟수':
                result = generateEntryCountData();
                break;
            case '강제 청산 횟수':
                result = generateLiquidationCountData();
                break;
            case '펀딩 횟수':
                result = generateFundingCountData();
                break;
            case '펀딩비 합계':
                result = generateFundingFeeData();
                break;
            case '승률':
                result = generateWinRateData();
                break;
            case '손익비':
                result = generateProfitLossRatioData();
                break;
            case '기대값':
                result = generateExpectedValueData();
                break;
            case '보유 시간 합계':
                result = generateHoldingTimeTotalData();
                break;
            default:
                result = ACC_METRICS.has(metric) ? generateAccData(metric) : generateCumPnlData();
                break;
        }

        return addTotalSeries(metric, result.allTimes, result.symbolDataArray);
    }, [preprocessedData, timeframePeriod, configSymbols]);

    // 공용 지표 정의로 계산 (거래 번호 단위, 청산 시각마다 그 심볼의 처음부터 지금까지)
    const generateAccData = (metric: string) => {
        const def = METRICS[metric];
        const allExitTimes = getTimesWithZeroPoint(preprocessedData.allExitTimes);
        const symbolDataArray = configSymbols.map((symbol: string) => ({
            symbol,
            data: [] as { time: number; value: number }[]
        }));
        const accs = new Map<string, Acc>(configSymbols.map((s: string) => [s, emptyAcc()]));
        for (const d of deals) {
            const acc = accs.get(d.symbol);
            const row = symbolDataArray.find(x => x.symbol === d.symbol);
            if (!acc || !row) {
                continue;
            }
            accAdd(acc, d);
            const v = def.value(acc);
            if (v !== null && isFinite(v)) {
                row.data.push({time: new Date(d.exitStr).getTime() / 1000, value: v});
            }
        }
        return {allTimes: allExitTimes, symbolDataArray};
    };

    // 누적 순손익 데이터 생성 - 최적화된 버전
    const generateCumPnlData = () => {
        const allExitTimes = getTimesWithZeroPoint(preprocessedData.allExitTimes);

        const symbolDataArray: { symbol: string; data: { time: number; value: number }[] }[] = [];

        // config의 모든 심볼을 미리 초기화하고 0 포인트 명시적 추가
        configSymbols.forEach((symbol: string) => {
            const data: { time: number; value: number }[] = [];

            // timeframe이 있으면 0 포인트 추가
            if (timeframePeriod && allExitTimes.length > 0) {
                data.push({
                    time: allExitTimes[0], // 첫 시각 - timeframe
                    value: 0              // 명시적으로 0
                });
            }

            symbolDataArray.push({symbol, data});
        });

        // 심볼별 누적 순손익 계산
        configSymbols.forEach((symbol: string) => {
            const symbolTrades = preprocessedData.tradesBySymbol.get(symbol) || [];
            const symbolData = symbolDataArray.find(item => item.symbol === symbol);

            if (symbolData) {
                let cumPnl = 0; // 항상 0부터 시작

                symbolTrades.forEach((trade: any) => {
                    cumPnl += trade["순손익"] as number;
                    const timestamp = new Date(trade["청산 시각"] as string).getTime() / 1000;

                    symbolData.data.push({
                        time: timestamp,
                        value: cumPnl
                    });
                });
            }
        });

        return {allTimes: allExitTimes, symbolDataArray};
    };

    // 진입 횟수 데이터 생성 - 최적화된 버전
    const generateEntryCountData = () => {
        const allEntryTimes = getTimesWithZeroPoint(preprocessedData.allEntryTimes);
        const symbolDataArray: { symbol: string; data: { time: number; value: number }[] }[] = [];

        // config의 모든 심볼을 미리 초기화하고 0 포인트 명시적 추가
        configSymbols.forEach((symbol: string) => {
            const data: { time: number; value: number }[] = [];
            if (timeframePeriod && allEntryTimes.length > 0) {
                data.push({time: allEntryTimes[0], value: 0});
            }
            symbolDataArray.push({symbol, data});
        });

        // 각 거래를 심볼별로 카운트 계산 (같은 거래 번호는 한 번만)
        const processedTradeNumbers = new Set<number>();

        actualTrades.forEach((trade: any) => {
            const symbol = trade["심볼 이름"] as string;
            const entryTime = trade["진입 시각"] as string;
            const tradeNumber = trade["거래 번호"] as number;

            // 이미 처리된 거래 번호는 건너뛰기
            if (processedTradeNumbers.has(tradeNumber)) return;
            processedTradeNumbers.add(tradeNumber);

            // 시각을 timestamp로 변환
            const dateObject = new Date(entryTime);
            const timestamp = dateObject.getTime() / 1000;

            // symbolDataArray에서 해당 심볼 찾기
            const symbolData = symbolDataArray.find((item: any) => item.symbol === symbol);
            if (symbolData) {
                const lastValue = symbolData.data.length > 0 ? symbolData.data[symbolData.data.length - 1].value : 0;
                symbolData.data.push({
                    time: timestamp,
                    value: lastValue + 1 // 1씩 증가
                });
            }
        });

        return {allTimes: allEntryTimes, symbolDataArray};
    };

    // 승률 데이터 생성 - 최적화된 버전
    const generateWinRateData = () => {
        const tradeResults = preprocessedData.tradeResults;

        // tradeResults에서 실제 시각들만 수집
        const tradeResultTimes = tradeResults.map((result) => {
            const dateObject = new Date(result.exitTime);
            return dateObject.getTime() / 1000;
        }).sort((a, b) => a - b);

        const allTradeResultTimes = getTimesWithZeroPoint(tradeResultTimes);
        const symbolDataArray: { symbol: string; data: { time: number; value: number }[] }[] = [];

        // config의 모든 심볼을 미리 초기화하고 0 포인트 명시적 추가
        configSymbols.forEach((symbol: string) => {
            const data: { time: number; value: number }[] = [];
            if (timeframePeriod && allTradeResultTimes.length > 0) {
                data.push({time: allTradeResultTimes[0], value: 0});
            }
            symbolDataArray.push({symbol, data});
        });

        // 각 거래 결과를 심볼별로 승률 계산
        const symbolStats = new Map<string, { wins: number; total: number }>();

        // config의 모든 심볼을 미리 초기화
        configSymbols.forEach((symbol: string) => {
            symbolStats.set(symbol, {wins: 0, total: 0});
        });

        tradeResults.forEach((result) => {
            const symbol = result.symbol;
            const exitTime = result.exitTime;
            const isWin = result.isWin;

            // 시각을 timestamp로 변환
            const dateObject = new Date(exitTime);
            const timestamp = dateObject.getTime() / 1000;

            // 심볼별 통계 업데이트
            const stats = symbolStats.get(symbol);
            if (stats) {
                stats.total += 1;
                if (isWin) stats.wins += 1;

                const winRate = stats.total > 0 ? (stats.wins / stats.total) * 100 : 0;

                // symbolDataArray에서 해당 심볼 찾기
                const symbolData = symbolDataArray.find((item: any) => item.symbol === symbol);
                if (symbolData) {
                    symbolData.data.push({
                        time: timestamp,
                        value: winRate
                    });
                }
            }
        });

        return {allTimes: allTradeResultTimes, symbolDataArray};
    };

    // 손익비 데이터 생성 - 최적화된 버전
    const generateProfitLossRatioData = () => {
        const tradeResults = preprocessedData.tradeResults;

        // tradeResults에서 실제 시각들만 수집
        const tradeResultTimes = tradeResults.map((result) => {
            const dateObject = new Date(result.exitTime);
            return dateObject.getTime() / 1000;
        }).sort((a, b) => a - b);

        const allTradeResultTimes = getTimesWithZeroPoint(tradeResultTimes);
        const symbolDataArray: { symbol: string; data: { time: number; value: number }[] }[] = [];

        // config의 모든 심볼을 미리 초기화하고 0 포인트 명시적 추가
        configSymbols.forEach((symbol: string) => {
            const data: { time: number; value: number }[] = [];
            if (timeframePeriod && allTradeResultTimes.length > 0) {
                data.push({time: allTradeResultTimes[0], value: 0});
            }
            symbolDataArray.push({symbol, data});
        });

        // 각 거래 결과를 심볼별로 손익비 계산
        const symbolStats = new Map<string, { wins: number[]; losses: number[] }>();

        // config의 모든 심볼을 미리 초기화
        configSymbols.forEach((symbol: string) => {
            symbolStats.set(symbol, {wins: [], losses: []});
        });

        tradeResults.forEach((result) => {
            const symbol = result.symbol;
            const exitTime = result.exitTime;
            const totalPnl = result.totalPnl;
            const isWin = result.isWin;

            // 시각을 timestamp로 변환
            const dateObject = new Date(exitTime);
            const timestamp = dateObject.getTime() / 1000;

            // 심볼별 통계 업데이트
            const stats = symbolStats.get(symbol);
            if (stats) {
                if (isWin) {
                    stats.wins.push(totalPnl);
                } else {
                    stats.losses.push(Math.abs(totalPnl)); // 손실은 절댓값으로 저장
                }

                // 손익비 계산 - RiskRewardMetrics.ts와 동일한 로직
                const avgWin = stats.wins.length > 0 ? stats.wins.reduce((a, b) => a + b, 0) / stats.wins.length : 0;
                const avgLoss = stats.losses.length > 0 ? stats.losses.reduce((a, b) => a + b, 0) / stats.losses.length : 0;

                // 손익비 계산을 위한 숫자 타입 변수 초기화
                let avgProfitNumber: number;
                let avgLossNumber: number;

                // avgWin 타입 체크 후 숫자 변환
                avgProfitNumber = avgWin;

                // avgLoss 타입 체크 후 숫자 변환 (절대값 사용)
                avgLossNumber = Math.abs(avgLoss);

                // 손익비 계산
                let profitLossRatio: number | null;
                if (avgLossNumber > 0) {
                    // avgProfit도 숫자인 경우에만 계산
                    profitLossRatio = avgProfitNumber > 0
                        ? avgProfitNumber / avgLossNumber
                        : 0; // 평균 수익이 0 이하면 0으로 처리
                } else {
                    // 손실이 없으면 평균 수익이 0 초과일 경우 null (차트에서는 빈 공간), 아니면 0
                    profitLossRatio = avgProfitNumber > 0 ? null : 0;
                }

                // symbolDataArray에서 해당 심볼 찾기
                const symbolData = symbolDataArray.find((item: any) => item.symbol === symbol);
                if (symbolData && profitLossRatio !== null) {
                    symbolData.data.push({
                        time: timestamp,
                        value: profitLossRatio
                    });
                }
            }
        });

        return {allTimes: allTradeResultTimes, symbolDataArray};
    };

    // 기대값 데이터 생성 - 최적화된 버전
    const generateExpectedValueData = () => {
        const tradeResults = preprocessedData.tradeResults;

        // tradeResults에서 실제 시각들만 수집
        const tradeResultTimes = tradeResults.map((result) => {
            const dateObject = new Date(result.exitTime);
            return dateObject.getTime() / 1000;
        }).sort((a, b) => a - b);

        const allTradeResultTimes = getTimesWithZeroPoint(tradeResultTimes);
        const symbolDataArray: { symbol: string; data: { time: number; value: number }[] }[] = [];

        // config의 모든 심볼을 미리 초기화하고 0 포인트 명시적 추가
        configSymbols.forEach((symbol: string) => {
            const data: { time: number; value: number }[] = [];
            if (timeframePeriod && allTradeResultTimes.length > 0) {
                data.push({time: allTradeResultTimes[0], value: 0});
            }
            symbolDataArray.push({symbol, data});
        });

        // 각 거래 결과를 심볼별로 기대값 계산
        const symbolStats = new Map<string, { wins: number[]; losses: number[]; totalTrades: number }>();

        // config의 모든 심볼을 미리 초기화
        configSymbols.forEach((symbol: string) => {
            symbolStats.set(symbol, {wins: [], losses: [], totalTrades: 0});
        });

        tradeResults.forEach((result) => {
            const symbol = result.symbol;
            const exitTime = result.exitTime;
            const totalPnl = result.totalPnl;
            const isWin = result.isWin;

            // 시각을 timestamp로 변환
            const dateObject = new Date(exitTime);
            const timestamp = dateObject.getTime() / 1000;

            // 심볼별 통계 업데이트
            const stats = symbolStats.get(symbol);
            if (stats) {
                stats.totalTrades += 1;

                if (isWin) {
                    stats.wins.push(totalPnl);
                } else {
                    stats.losses.push(Math.abs(totalPnl)); // 손실은 절댓값으로 저장
                }

                // 기대값 계산 - Report.tsx와 동일한 로직
                const winRate = stats.totalTrades > 0 ? stats.wins.length / stats.totalTrades : 0;
                const lossRate = 1 - winRate;
                const avgWin = stats.wins.length > 0 ? stats.wins.reduce((a, b) => a + b, 0) / stats.wins.length : 0;
                const avgLoss = stats.losses.length > 0 ? stats.losses.reduce((a, b) => a + b, 0) / stats.losses.length : 0;

                let winPart = 0;
                let lossPart = 0;

                if (!isNaN(avgWin)) {
                    winPart = winRate * avgWin;
                }

                if (!isNaN(avgLoss)) {
                    lossPart = lossRate * Math.abs(avgLoss);
                }

                const expectedValue = winPart - lossPart;

                // symbolDataArray에서 해당 심볼 찾기
                const symbolData = symbolDataArray.find((item: any) => item.symbol === symbol);
                if (symbolData) {
                    symbolData.data.push({
                        time: timestamp,
                        value: expectedValue
                    });
                }
            }
        });

        return {allTimes: allTradeResultTimes, symbolDataArray};
    };

    // 보유 시간 합계 데이터 생성 - 최적화된 버전 (중복 시간 범위 제거)
    const generateHoldingTimeTotalData = () => {
        const symbolDataArray: { symbol: string; data: { time: number; value: number }[] }[] = [];

        // 보유 시간 관련 시각들을 수집할 Set
        const holdingTimeSet = new Set<number>();

        // 먼저 모든 심볼에서 보유 시간 관련 시각들을 수집
        configSymbols.forEach((symbol: string) => {
            const symbolTrades = preprocessedData.tradesBySymbol.get(symbol) || [];

            symbolTrades.forEach((trade: any) => {
                const holdingTimeStr = String(trade["보유 시간"]);
                const holdingTimeSeconds = parseHoldingTime(holdingTimeStr);
                if (holdingTimeSeconds !== null && holdingTimeSeconds > 0) {
                    const timestamp = new Date(trade["청산 시각"] as string).getTime() / 1000;
                    holdingTimeSet.add(timestamp);
                }
            });
        });

        // 시각 배열로 변환 및 정렬
        const holdingTimes = Array.from(holdingTimeSet).sort((a, b) => a - b);
        const allHoldingTimes = getTimesWithZeroPoint(holdingTimes);

        // config의 모든 심볼을 미리 초기화하고 0 포인트 명시적 추가
        configSymbols.forEach((symbol: string) => {
            const data: { time: number; value: number }[] = [];
            if (timeframePeriod && allHoldingTimes.length > 0) {
                data.push({time: allHoldingTimes[0], value: 0});
            }
            symbolDataArray.push({symbol, data});
        });

        // 심볼별 보유 시간 합계 계산 (모든 거래 청산 시각 사용, 시간 범위 겹침 제거)
        configSymbols.forEach((symbol: string) => {
            const symbolTrades = preprocessedData.tradesBySymbol.get(symbol) || [];
            const symbolData = symbolDataArray.find(item => item.symbol === symbol);

            if (symbolData) {
                // 모든 거래를 청산 시각 순으로 정렬
                const sortedTrades = [...symbolTrades]
                    .filter(trade => {
                        const holdingTimeStr = String(trade["보유 시간"]);
                        const holdingTimeSeconds = parseHoldingTime(holdingTimeStr);
                        return holdingTimeSeconds !== null && holdingTimeSeconds > 0;
                    })
                    .sort((a, b) => {
                        const timeA = new Date(a["청산 시각"] as string).getTime();
                        const timeB = new Date(b["청산 시각"] as string).getTime();
                        return timeA - timeB;
                    });

                // 누적 시간 범위 관리 (겹침 제거용)
                const timeRanges: { start: number; end: number }[] = [];
                let totalHoldingTime = 0;

                sortedTrades.forEach((trade: any) => {
                    const entryTime = new Date(trade["진입 시각"] as string).getTime() / 1000;
                    const exitTime = new Date(trade["청산 시각"] as string).getTime() / 1000;

                    // 새로운 시간 범위
                    const newRange = {start: entryTime, end: exitTime};

                    // 기존 범위들과 겹치는지 확인하고 병합
                    const overlappingRanges: number[] = [];
                    const mergedRange = {...newRange};

                    for (let i = 0; i < timeRanges.length; i++) {
                        const existing = timeRanges[i];

                        // 겹치는 경우
                        if (newRange.start <= existing.end && newRange.end >= existing.start) {
                            overlappingRanges.push(i);
                            mergedRange.start = Math.min(mergedRange.start, existing.start);
                            mergedRange.end = Math.max(mergedRange.end, existing.end);
                        }
                    }

                    // 겹치는 범위들을 제거하고 새로운 병합된 범위 추가
                    if (overlappingRanges.length > 0) {
                        // 겹치는 기존 범위들의 총 시간 계산
                        let removedTime = 0;
                        for (let i = overlappingRanges.length - 1; i >= 0; i--) {
                            const idx = overlappingRanges[i];
                            const removedRange = timeRanges.splice(idx, 1)[0];
                            removedTime += (removedRange.end - removedRange.start);
                        }

                        // 병합된 범위 추가
                        timeRanges.push(mergedRange);

                        // 실제 추가된 시간 = 병합된 범위 시간 - 제거된 시간
                        const addedTime = (mergedRange.end - mergedRange.start) - removedTime;
                        totalHoldingTime += addedTime;
                    } else {
                        // 겹치지 않는 경우: 새로운 범위 추가
                        timeRanges.push(newRange);
                        totalHoldingTime += (newRange.end - newRange.start);
                    }

                    // 각 거래 청산 시점에 누적 보유 시간 추가
                    symbolData.data.push({
                        time: exitTime,
                        value: totalHoldingTime
                    });
                });
            }
        });

        return {allTimes: allHoldingTimes, symbolDataArray};
    };

    // 강제 청산 횟수 데이터 생성
    const generateLiquidationCountData = () => {
        const symbolDataArray: { symbol: string; data: { time: number; value: number }[] }[] = [];

        // 강제 청산 관련 시각들을 수집할 Set
        const liquidationTimeSet = new Set<number>();

        // 먼저 모든 심볼에서 강제 청산 관련 시각들을 수집
        configSymbols.forEach((symbol: string) => {
            const symbolTrades = preprocessedData.tradesBySymbol.get(symbol) || [];

            symbolTrades.forEach((trade: any) => {
                const exitName = String(trade["청산 이름"] || "");
                if (exitName.includes("강제 청산")) {
                    const timestamp = new Date(trade["청산 시각"] as string).getTime() / 1000;
                    liquidationTimeSet.add(timestamp);
                }
            });
        });

        // 시각 배열로 변환 및 정렬
        const liquidationTimes = Array.from(liquidationTimeSet).sort((a, b) => a - b);

        // 강제 청산 데이터가 없으면 일반 청산 시각 사용
        const allLiquidationTimes = liquidationTimes.length > 0 ?
            getTimesWithZeroPoint(liquidationTimes) :
            getTimesWithZeroPoint(preprocessedData.allExitTimes);

        // config의 모든 심볼을 미리 초기화하고 0 포인트 명시적 추가
        configSymbols.forEach((symbol: string) => {
            const data: { time: number; value: number }[] = [];
            if (timeframePeriod && allLiquidationTimes.length > 0) {
                data.push({time: allLiquidationTimes[0], value: 0});
            }
            symbolDataArray.push({symbol, data});
        });

        // 심볼별 강제 청산 횟수 계산
        configSymbols.forEach((symbol: string) => {
            const symbolTrades = preprocessedData.tradesBySymbol.get(symbol) || [];
            const symbolData = symbolDataArray.find(item => item.symbol === symbol);

            if (symbolData) {
                let liquidationCount = 0;
                let hasLiquidation = false;

                symbolTrades.forEach((trade: any) => {
                    const exitName = String(trade["청산 이름"] || "");
                    if (exitName.includes("강제 청산")) {
                        hasLiquidation = true;
                        liquidationCount += 1;
                        const timestamp = new Date(trade["청산 시각"] as string).getTime() / 1000;

                        symbolData.data.push({
                            time: timestamp,
                            value: liquidationCount
                        });
                    }
                });

                // 강제 청산이 없는 심볼은 0값으로 채우기
                if (!hasLiquidation) {
                    symbolTrades.forEach((trade: any) => {
                        const timestamp = new Date(trade["청산 시각"] as string).getTime() / 1000;
                        symbolData.data.push({
                            time: timestamp,
                            value: 0
                        });
                    });
                }
            }
        });

        return {allTimes: allLiquidationTimes, symbolDataArray};
    };

    // 펀딩 횟수 데이터 생성
    const generateFundingCountData = () => {
        const symbolDataArray: { symbol: string; data: { time: number; value: number }[] }[] = [];

        // 펀딩 횟수 관련 시각들을 수집할 Set
        const fundingTimeSet = new Set<number>();

        // 먼저 모든 심볼에서 펀딩 관련 시각들을 수집
        configSymbols.forEach((symbol: string) => {
            const symbolTrades = preprocessedData.tradesBySymbol.get(symbol) || [];

            // 거래 번호별로 그룹화
            const tradesByNumber = new Map<number, any[]>();
            symbolTrades.forEach((trade: any) => {
                const tradeNumber = trade["거래 번호"] as number;
                if (!tradesByNumber.has(tradeNumber)) {
                    tradesByNumber.set(tradeNumber, []);
                }
                tradesByNumber.get(tradeNumber)!.push(trade);
            });

            // 각 거래 번호별로 최대 펀딩 횟수를 가진 거래의 시각 수집
            tradesByNumber.forEach((trades: any[]) => {
                if (trades.length === 0) return;

                let maxFundingCount = 0;
                let maxFundingTrade = null;
                let latestExitTime = 0;

                trades.forEach((trade: any) => {
                    const fundingCount = Number(trade["펀딩 횟수"] || 0);
                    const exitTime = new Date(trade["청산 시각"] as string).getTime();

                    // 펀딩 횟수가 더 크거나, 같으면서 청산 시각이 더 늦을 때 업데이트
                    if (fundingCount > maxFundingCount ||
                        (fundingCount === maxFundingCount && exitTime > latestExitTime)) {
                        maxFundingCount = fundingCount;
                        maxFundingTrade = trade;
                        latestExitTime = exitTime;
                    }
                });

                if (maxFundingCount > 0 && maxFundingTrade) {
                    const timestamp = new Date(maxFundingTrade["청산 시각"] as string).getTime() / 1000;
                    fundingTimeSet.add(timestamp);
                }
            });
        });

        // 시각 배열로 변환 및 정렬
        const fundingTimes = Array.from(fundingTimeSet).sort((a, b) => a - b);
        const allFundingTimes = getTimesWithZeroPoint(fundingTimes);

        // config의 모든 심볼을 미리 초기화하고 0 포인트 명시적 추가
        configSymbols.forEach((symbol: string) => {
            const data: { time: number; value: number }[] = [];
            if (timeframePeriod && allFundingTimes.length > 0) {
                data.push({time: allFundingTimes[0], value: 0});
            }
            symbolDataArray.push({symbol, data});
        });

        // 거래 번호별로 그룹화하여 펀딩 횟수 계산
        configSymbols.forEach((symbol: string) => {
            const symbolTrades = preprocessedData.tradesBySymbol.get(symbol) || [];
            const symbolData = symbolDataArray.find(item => item.symbol === symbol);

            if (symbolData) {
                let totalFundingCount = 0;

                // 거래 번호별로 그룹화
                const tradesByNumber = new Map<number, any[]>();
                symbolTrades.forEach((trade: any) => {
                    const tradeNumber = trade["거래 번호"] as number;
                    if (!tradesByNumber.has(tradeNumber)) {
                        tradesByNumber.set(tradeNumber, []);
                    }
                    tradesByNumber.get(tradeNumber)!.push(trade);
                });

                // 각 거래 번호별로 최대 펀딩 횟수를 찾아 누적
                tradesByNumber.forEach((trades: any[]) => {
                    if (trades.length === 0) return;

                    // 해당 거래 번호 내에서 펀딩 횟수의 최대값과 해당 거래 찾기
                    let maxFundingCount = 0;
                    let maxFundingTrade = null;
                    let latestExitTime = 0;

                    trades.forEach((trade: any) => {
                        const fundingCount = Number(trade["펀딩 횟수"] || 0);
                        const exitTime = new Date(trade["청산 시각"] as string).getTime();

                        // 펀딩 횟수가 더 크거나, 같으면서 청산 시각이 더 늦을 때 업데이트
                        if (fundingCount > maxFundingCount ||
                            (fundingCount === maxFundingCount && exitTime > latestExitTime)) {
                            maxFundingCount = fundingCount;
                            maxFundingTrade = trade;
                            latestExitTime = exitTime;
                        }
                    });

                    if (maxFundingCount > 0 && maxFundingTrade) {
                        totalFundingCount += maxFundingCount;

                        // 가장 큰 펀딩 횟수를 가진 거래들 중 가장 늦은 청산 시각 사용
                        const timestamp = new Date(maxFundingTrade["청산 시각"] as string).getTime() / 1000;

                        symbolData.data.push({
                            time: timestamp,
                            value: totalFundingCount
                        });
                    }
                });
            }
        });

        return {allTimes: allFundingTimes, symbolDataArray};
    };

    // 펀딩비 데이터 생성
    const generateFundingFeeData = () => {
        const allExitTimes = getTimesWithZeroPoint(preprocessedData.allExitTimes);
        const symbolDataArray: { symbol: string; data: { time: number; value: number }[] }[] = [];

        // config의 모든 심볼을 미리 초기화하고 0 포인트 명시적 추가
        configSymbols.forEach((symbol: string) => {
            const data: { time: number; value: number }[] = [];
            if (timeframePeriod && allExitTimes.length > 0) {
                data.push({time: allExitTimes[0], value: 0});
            }
            symbolDataArray.push({symbol, data});
        });

        // 심볼별 펀딩비 누적 계산
        configSymbols.forEach((symbol: string) => {
            const symbolTrades = preprocessedData.tradesBySymbol.get(symbol) || [];
            const symbolData = symbolDataArray.find(item => item.symbol === symbol);

            if (symbolData) {
                // 청산 시각 기준으로 정렬
                const sortedTrades = [...symbolTrades].sort((a, b) => {
                    const timeA = new Date(a["청산 시각"] as string).getTime();
                    const timeB = new Date(b["청산 시각"] as string).getTime();
                    return timeA - timeB;
                });

                let totalFundingFee = 0;

                sortedTrades.forEach((trade: any) => {
                    const fundingFee = Number(trade["펀딩비"] || 0);
                    totalFundingFee += fundingFee;
                    const timestamp = new Date(trade["청산 시각"] as string).getTime() / 1000;

                    symbolData.data.push({
                        time: timestamp,
                        value: totalFundingFee
                    });
                });
            }
        });

        return {allTimes: allExitTimes, symbolDataArray};
    };

    // 보간 데이터 생성 함수 - 최적화된 버전
    const generateInterpolatedData = useCallback((symbolData: {
        time: number;
        value: number
    }[], allTimes: number[]) => {
        if (symbolData.length === 0) return allTimes.map(time => ({time, value: 0}));

        const interpolatedData: { time: number; value: number }[] = [];
        let currentIndex = 0;
        let currentValue = 0; // 항상 0에서 시작

        for (const time of allTimes) {
            // 현재 시각보다 작거나 같은 데이터가 있으면 값 업데이트
            while (currentIndex < symbolData.length && symbolData[currentIndex].time <= time) {
                currentValue = symbolData[currentIndex].value;
                currentIndex++;
            }

            interpolatedData.push({time, value: currentValue});
        }

        return interpolatedData;
    }, []);

    // 툴팁 관련 refs 추가
    const timeAxisLabelRef = useRef<HTMLDivElement | null>(null);
    const priceAxisLabelRef = useRef<HTMLDivElement | null>(null);
    const tooltipRef = useRef<HTMLDivElement | null>(null);
    const mainSeriesRef = useRef<any | null>(null); // 메인 시리즈 ref 추가 (EquityCurve와 동일)
    const seriesRefs = useRef<Map<string, any>>(new Map()); // 모든 시리즈 ref 저장
    const symbolsRef = useRef<string[]>(configSymbols); // 심볼 목록 ref 추가
    const colorsRef = useRef<string[]>([]); // 색상 목록 ref 추가
    const yearGridContainerRef = useRef<HTMLDivElement | null>(null); // 년도 그리드 컨테이너 ref 추가
    const isComponentMounted = useRef(true);

    // 심볼 아이콘 URL 캐시
    const [logoMap, setLogoMap] = useState<Map<string, string>>(new Map());

    // 최신 logoMap을 참조할 ref
    const logoMapRef = useRef<Map<string, string>>(logoMap);

    // 마지막으로 들어온 크로스헤어 파라미터를 저장하여, 로고가 로드된 후 툴팁을 갱신할 때 사용
    const lastCrosshairParamRef = useRef<any | null>(null);

    useEffect(() => {
        logoMapRef.current = logoMap;

        // 툴팁이 이미 열려 있는 상태에서 logoMap이 업데이트되면 툴팁을 갱신해서 로고가 반영되게 함
        if (tooltipRef.current && lastCrosshairParamRef.current) {
            try {
                handleCrosshairMove(lastCrosshairParamRef.current);
            } catch {
                // 무시
            }
        }
    }, [logoMap]);

    // configSymbols가 바뀔 때 서버에서 로고 URL을 가져와 캐시
    useEffect(() => {
        let mounted = true;
        (async () => {
            const map = new Map<string, string>();

            await Promise.all(configSymbols.map(async (sym) => {
                try {
                    const resp = await fetch(`/api/get-logo?symbol=${encodeURIComponent(sym)}`);

                    if (resp.ok) {
                        const data = await resp.json();

                        if (data && data.logoUrl) {
                            map.set(sym, data.logoUrl);

                            return;
                        }
                    }

                    // 폴백: 로컬 아이콘 파일 경로를 기본으로 설정
                    map.set(sym, `/Logos/${sym.replace(/[^a-zA-Z0-9]/g, '_')}.png`);
                } catch {
                    // 실패 시 USDT 폴백 사용
                    map.set(sym, '/Logos/USDT.png');
                }
            }));

            if (mounted) {
                setLogoMap(map);
            }
        })();

        return () => {
            mounted = false;
        };
    }, [configSymbols]);

    // 툴팁 숨김 함수 추가
    const hideTooltips = useCallback(() => {
        if (!timeAxisLabelRef.current || !priceAxisLabelRef.current || !tooltipRef.current) return;

        const timeAxisLabel = timeAxisLabelRef.current;
        const priceAxisLabel = priceAxisLabelRef.current;
        const tooltip = tooltipRef.current;

        timeAxisLabel.style.display = 'none';
        priceAxisLabel.style.display = 'none';
        // 차트 값 툴팁은 바로 숨김 (모든 차트 같은 규칙)
        tooltip.style.display = 'none';
    }, []);

    // 년도 세로 그리드를 그리는 함수
    const drawYearGridLines = useCallback(() => {
        if (!chartRef.current || !chartContainerRef.current) return;

        // 기존 그리드 컨테이너 제거
        if (yearGridContainerRef.current) {
            yearGridContainerRef.current.remove();
            yearGridContainerRef.current = null;
        }

        const chart = chartRef.current;
        const container = chartContainerRef.current;

        // 현재 차트에 표시된 시리즈의 데이터에서 년도 변경 지점 찾기
        const allDataPoints: { time: number }[] = [];

        // 모든 시리즈에서 데이터 수집
        seriesRefs.current.forEach((series) => {
            try {
                const data = series.data();
                if (data && Array.isArray(data)) {
                    allDataPoints.push(...data);
                }
            } catch {
                // 데이터 가져오기 실패 시 무시
            }
        });

        if (allDataPoints.length === 0) return;

        // 시간순 정렬 및 중복 제거
        const uniqueTimes = Array.from(new Set(allDataPoints.map(p => p.time))).sort((a, b) => a - b);

        // 년도가 바뀌는 지점 찾기
        const yearChangePoints: { year: number; time: number }[] = [];
        let lastYear: number | null = null;

        for (const time of uniqueTimes) {
            const date = new Date(Number(time) * 1000);
            const year = date.getFullYear();

            if (lastYear !== null && year !== lastYear) {
                yearChangePoints.push({year, time});
            }
            lastYear = year;
        }

        // 년도 변경 지점이 없으면 종료
        if (yearChangePoints.length === 0) return;

        // 그리드 라인을 담을 컨테이너 생성
        const gridContainer = document.createElement('div');
        gridContainer.style.position = 'absolute';
        gridContainer.style.top = '0';
        gridContainer.style.left = '0';
        gridContainer.style.width = '100%';
        gridContainer.style.height = '100%';
        gridContainer.style.pointerEvents = 'none';
        gridContainer.style.zIndex = '1';
        container.appendChild(gridContainer);
        yearGridContainerRef.current = gridContainer;

        // y축 너비와 x축 높이 가져오기
        const leftPriceScaleWidth = chart.priceScale('left').width() || 0;
        const timeScaleHeight = chart.timeScale().height() || 0;
        const containerWidth = container.clientWidth;

        // 각 년도 변경 지점에 세로선 그리기
        for (const point of yearChangePoints) {
            const coordinate = chart.timeScale().timeToCoordinate(point.time as any);
            if (coordinate === null) continue;

            // x축 포함한 실제 좌표
            const actualX = coordinate + leftPriceScaleWidth;

            // y축 영역을 침범하거나 차트 오른쪽을 벗어나면 건너뛰기
            if (actualX < leftPriceScaleWidth || actualX > containerWidth) continue;

            const line = document.createElement('div');
            line.style.position = 'absolute';
            line.style.left = `${actualX}px`;
            line.style.top = '0';
            line.style.width = '1px';
            line.style.height = `calc(100% - ${timeScaleHeight}px)`; // x축 높이만큼 빼기
            line.style.backgroundColor = 'rgba(255, 255, 255, 0.05)';
            line.style.pointerEvents = 'none';
            gridContainer.appendChild(line);
        }
    }, []);

    // 크로스헤어 이동 핸들러
    const handleCrosshairMove = useCallback((param: any) => {
        // 마지막 파라미터 저장 (로고 로딩 후 툴팁 갱신에 사용)
        lastCrosshairParamRef.current = param;

        if (!isComponentMounted.current || !chartRef.current || !timeAxisLabelRef.current || !priceAxisLabelRef.current || !tooltipRef.current) {
            return;
        }

        const timeAxisLabel = timeAxisLabelRef.current;
        const priceAxisLabel = priceAxisLabelRef.current;
        const tooltip = tooltipRef.current;

        // param.point (마우스 좌표)가 없으면 숨김
        if (param.point === undefined) {
            hideTooltips();
            return;
        }

        // 커스텀 축 레이블 업데이트
        if (timeAxisLabel && param.time) {
            const date = new Date(Number(param.time) * 1000);
            const pad = (num: number) => String(num).padStart(2, '0');
            const yy = String(date.getFullYear());
            const mm = pad(date.getMonth() + 1);
            const dd = pad(date.getDate());
            const hh = pad(date.getHours());
            const mi = pad(date.getMinutes());
            const ss = pad(date.getSeconds());

            // 요일 계산 추가
            const days = ['일', '월', '화', '수', '목', '금', '토'];
            const dayOfWeek = days[date.getDay()];

            // 시각 포맷에 요일 추가
            timeAxisLabel.innerHTML = `${yy}-${mm}-${dd} ${hh}:${mi}:${ss} (${dayOfWeek})`;
            timeAxisLabel.style.display = 'block';
            timeAxisLabel.style.bottom = 'auto';

            const container = chartContainerRef.current;
            const timeScaleHeight = chartRef.current?.timeScale().height();

            if (container && timeScaleHeight !== undefined) {
                // 시간 축 칸 가운데, 아래가 차트 밖으로 잘리지 않게 (모든 차트 같은 자리)
                const h = timeAxisLabel.offsetHeight;
                const H = container.clientHeight;
                timeAxisLabel.style.top = `${Math.round(Math.min(H - h, H - timeScaleHeight + Math.max(0, (timeScaleHeight - h) / 2)))}px`;
            } else {
                timeAxisLabel.style.bottom = '8px';
            }

            // 툴팁 위치 계산
            const labelWidth = timeAxisLabel.offsetWidth;
            const leftPriceScaleWidth = chartRef.current?.priceScale('left').width() || 0;

            // param.point.x는 차트 영역 내 좌표이므로 y축 너비를 더하고 레이블 중앙 정렬을 위해 labelWidth / 2를 뺌
            const containerForLabel = chartContainerRef.current;
            let labelX = (param.point.x as number) + leftPriceScaleWidth - labelWidth / 2;

            if (containerForLabel) {
                const containerWidth = containerForLabel.clientWidth;
                // 오른쪽 경계에서 label이 넘지 않게 고정
                labelX = Math.min(labelX, containerWidth - labelWidth);
                // 왼쪽 경계도 체크 - 왼쪽 price scale 너비 고려
                labelX = Math.max(labelX, leftPriceScaleWidth);
            }

            timeAxisLabel.style.left = `${Math.round(labelX)}px`;   // 정수 픽셀 (반 픽셀이면 글자가 흐려짐)
        }

        if (priceAxisLabel && param.point) {
            // EquityCurve와 동일한 방식으로 가격 찾기
            let price = null;

            if (mainSeriesRef.current && param.point) {
                price = mainSeriesRef.current.coordinateToPrice(param.point.y);
            }

            if (price !== null && price !== undefined) {
                // 먼저 innerHTML 업데이트 (offsetWidth를 읽기 전에)
                // 축 눈금과 같은 줄임 형식 (정확한 값은 툴팁에)
                priceAxisLabel.innerHTML = getFormatFunction(selectedMetric, timeframeStr)(price);
                priceAxisLabel.style.color = C_T1;

                // y축 툴팁 숨김 조건
                if (
                    ((selectedMetric === '진입 횟수' || selectedMetric === '강제 청산 횟수' || selectedMetric === '펀딩 횟수' || selectedMetric === '승률' || selectedMetric === '손익비' || selectedMetric === '보유 시간 합계'
                        || (ACC_METRICS.has(selectedMetric) && !METRICS[selectedMetric].signed)) && price < 0) ||
                    (selectedMetric === '승률' && price > 100)
                ) {
                    priceAxisLabel.style.display = 'none';
                } else {
                    priceAxisLabel.style.display = 'block';
                    priceAxisLabel.style.top = `${axisLabelTop(param.point.y, priceAxisLabel.offsetHeight, 0, (chartRef.current?.panes()[0]?.getHeight() ?? Infinity))}px`;
                    priceAxisLabel.style.right = 'auto';

                    const priceScaleWidth = chartRef.current?.priceScale('left').width();
                    if (priceScaleWidth !== undefined) {
                        // innerHTML을 업데이트한 후 offsetWidth를 읽어서 위치 계산
                        priceAxisLabel.style.left = `${Math.round(Math.max(0, priceScaleWidth - priceAxisLabel.offsetWidth - 2))}px`;
                    } else {
                        priceAxisLabel.style.left = '3px';
                    }
                }
            } else {
                priceAxisLabel.style.display = 'none';
            }
        }

        if (tooltip && param.time) {
            // 전체 시리즈에서 모든 심볼의 y값 가져오기
            const allSeriesValues: { symbol: string; value: number; color: string }[] = [];

            // 차트의 모든 시리즈 가져오기 (Lightweight Charts 방식)
            if (chartRef.current && param.time) {
                // 저장된 모든 시리즈 ref에서 해당 시각의 실제 데이터 값 가져오기 (순서 보장)
                symbolsRef.current.forEach((symbol, index) => {
                    try {
                        const seriesRef = seriesRefs.current.get(symbol);
                        if (seriesRef) {
                            // 해당 시각의 실제 데이터 포인트 찾기
                            const data = seriesRef.data();
                            if (data && data.length > 0) {
                                // 가장 가까운 시각의 데이터 포인트 찾기
                                let closestPoint = null;
                                let minTimeDiff = Infinity;

                                for (const point of data) {
                                    const timeDiff = Math.abs(point.time - param.time);
                                    if (timeDiff < minTimeDiff) {
                                        minTimeDiff = timeDiff;
                                        closestPoint = point;
                                    }
                                }

                                if (closestPoint && closestPoint.value !== undefined) {
                                    const color = colorsRef.current[index] || '#ffffff';
                                    allSeriesValues.push({symbol, value: closestPoint.value, color});
                                }
                            } else {
                                // 데이터가 없으면 0으로 표시
                                const color = colorsRef.current[index] || '#ffffff';
                                allSeriesValues.push({symbol, value: 0, color});
                            }
                        }
                    } catch (e) {
                        console.error(`시리즈 ${symbol}에서 데이터 가져오기 오류:`, e);
                        // 에러가 나도 0으로 표시
                        const color = colorsRef.current[index] || '#ffffff';
                        allSeriesValues.push({symbol, value: 0, color});
                    }
                });
            }

            if (allSeriesValues.length > 0) {
                // 심볼 개수에 따라 열 수 결정
                const symbolCount = allSeriesValues.length;
                let columnCount = 1;
                if (symbolCount > 30) columnCount = 4;
                else if (symbolCount > 20) columnCount = 3;
                else if (symbolCount > 10) columnCount = 2;

                // 각 열별로 심볼 분할
                const symbolsPerColumn = Math.ceil(symbolCount / columnCount);
                const columns = [];
                for (let i = 0; i < columnCount; i++) {
                    const start = i * symbolsPerColumn;
                    const end = Math.min(start + symbolsPerColumn, symbolCount);
                    columns.push(allSeriesValues.slice(start, end));
                }

                // 각 열의 HTML 생성
                const columnHtmls = columns.map(column =>
                    column.map(({symbol, value, color}) => {
                        let valueColor;
                        let displayValue = value;

                        // 손익비일 때 무한대 값 처리를 위한 특별 계산
                        if (selectedMetric === '손익비') {
                            // 해당 시점까지의 실제 거래 데이터로 손익비 계산
                            const currentTime = param.time;
                            const symbolTrades = preprocessedData.tradesBySymbol.get(symbol) || [];

                            // 현재 시점까지의 거래만 필터링
                            const tradesUpToNow = symbolTrades.filter((trade: any) => {
                                const exitTime = new Date(trade["청산 시각"] as string).getTime() / 1000;
                                return exitTime <= currentTime;
                            });

                            if (tradesUpToNow.length > 0) {
                                // 거래 번호별로 그룹화하여 순손익 계산
                                const tradesByNumber = new Map<number, any[]>();
                                tradesUpToNow.forEach((trade: any) => {
                                    const tradeNumber = trade["거래 번호"] as number;
                                    if (!tradesByNumber.has(tradeNumber)) {
                                        tradesByNumber.set(tradeNumber, []);
                                    }
                                    tradesByNumber.get(tradeNumber)!.push(trade);
                                });

                                const wins: number[] = [];
                                const losses: number[] = [];

                                tradesByNumber.forEach((trades: any[]) => {
                                    const totalPnl = trades.reduce((sum: number, trade: any) => sum + (trade["순손익"] as number), 0);
                                    if (totalPnl >= 0) {
                                        wins.push(totalPnl);
                                    } else {
                                        losses.push(Math.abs(totalPnl));
                                    }
                                });

                                const avgWin = wins.length > 0 ? wins.reduce((a, b) => a + b, 0) / wins.length : 0;
                                const avgLoss = losses.length > 0 ? losses.reduce((a, b) => a + b, 0) / losses.length : 0;

                                // 무한대 여부 판단
                                if (avgLoss === 0 && avgWin > 0) {
                                    displayValue = Infinity; // 툴팁에서는 무한대로 표시
                                } else if (avgLoss > 0) {
                                    displayValue = avgWin / avgLoss;
                                } else {
                                    displayValue = 0;
                                }
                            }
                        }

                        // 기존 지표와 같은 규칙: 횟수 · 누적(수수료 · 보유 시간 합계)은 바뀌면 강조, 비율 · 평균(승률 · 손익비 · 수익 팩터 · 평균 보유 시간)은 오르면 초록 · 내리면 빨강
                        //   부호에 뜻이 있는 값(순손익 · 평균 순손익 · 평균 순손익률 · 펀딩비)은 아래 기본 규칙(+ 초록 · − 빨강)
                        if (selectedMetric === '진입 횟수' || selectedMetric === '강제 청산 횟수' || selectedMetric === '펀딩 횟수' || selectedMetric === '승률' || selectedMetric === '손익비' || selectedMetric === '보유 시간 합계'
                            || selectedMetric === '수수료 합계' || selectedMetric === '수익 팩터' || selectedMetric === '평균 보유 시간') {
                            // 진입 횟수, 승률, 강제 청산 횟수, 펀딩 횟수, 손익비일 때 이전 값과 비교
                            let previousValue = 0;
                            let currentValue = value;

                            // 손익비일 때는 실제 계산된 displayValue 사용
                            if (selectedMetric === '손익비') {
                                currentValue = displayValue;

                                // 이전 시점의 손익비도 실제 계산
                                const currentTime = param.time;
                                const symbolTrades = preprocessedData.tradesBySymbol.get(symbol) || [];

                                // 현재 시점보다 이전의 가장 가까운 거래 시점 찾기
                                const exitTimes = symbolTrades
                                    .map((trade: any) => new Date(trade["청산 시각"] as string).getTime() / 1000)
                                    .filter((time: number) => time < currentTime)
                                    .sort((a: number, b: number) => b - a); // 내림차순 정렬

                                if (exitTimes.length > 0) {
                                    const previousTime = exitTimes[0];

                                    // 이전 시점까지의 거래만 필터링
                                    const tradesUpToPrevious = symbolTrades.filter((trade: any) => {
                                        const exitTime = new Date(trade["청산 시각"] as string).getTime() / 1000;
                                        return exitTime <= previousTime;
                                    });

                                    if (tradesUpToPrevious.length > 0) {
                                        // 거래 번호별로 그룹화하여 순손익 계산
                                        const tradesByNumber = new Map<number, any[]>();
                                        tradesUpToPrevious.forEach((trade: any) => {
                                            const tradeNumber = trade["거래 번호"] as number;
                                            if (!tradesByNumber.has(tradeNumber)) {
                                                tradesByNumber.set(tradeNumber, []);
                                            }
                                            tradesByNumber.get(tradeNumber)!.push(trade);
                                        });

                                        const wins: number[] = [];
                                        const losses: number[] = [];

                                        tradesByNumber.forEach((trades: any[]) => {
                                            const totalPnl = trades.reduce((sum: number, trade: any) => sum + (trade["순손익"] as number), 0);
                                            if (totalPnl >= 0) {
                                                wins.push(totalPnl);
                                            } else {
                                                losses.push(Math.abs(totalPnl));
                                            }
                                        });

                                        const avgWin = wins.length > 0 ? wins.reduce((a, b) => a + b, 0) / wins.length : 0;
                                        const avgLoss = losses.length > 0 ? losses.reduce((a, b) => a + b, 0) / losses.length : 0;

                                        // 이전 손익비 계산
                                        if (avgLoss === 0 && avgWin > 0) {
                                            previousValue = Infinity;
                                        } else if (avgLoss > 0) {
                                            previousValue = avgWin / avgLoss;
                                        } else {
                                            previousValue = 0;
                                        }
                                    }
                                }
                            } else {
                                // 다른 메트릭들은 기존 방식 사용
                                const seriesRef = seriesRefs.current.get(symbol);
                                if (seriesRef) {
                                    const data = seriesRef.data();
                                    if (data && data.length > 1) {
                                        // 현재 시각보다 작은 가장 가까운 이전 데이터 포인트 찾기
                                        const currentTime = param.time;
                                        let closestPrevious = null;

                                        for (let i = data.length - 1; i >= 0; i--) {
                                            if (data[i].time < currentTime) {
                                                closestPrevious = data[i];
                                                break;
                                            }
                                        }

                                        if (closestPrevious) {
                                            previousValue = closestPrevious.value;
                                        }
                                    }
                                }
                            }

                            // 승률과 손익비는 증가/감소에 따라 색상 결정 (수익 팩터 · 평균 보유 시간도 같은 규칙)
                            if (selectedMetric === '승률' || selectedMetric === '손익비' || selectedMetric === '수익 팩터' || selectedMetric === '평균 보유 시간') {
                                // 무한대 처리를 포함한 비교
                                let isIncreased = false;
                                let isDecreased = false;

                                if (previousValue === Infinity && currentValue === Infinity) {
                                    // 둘 다 무한대면 변화 없음
                                    isIncreased = false;
                                    isDecreased = false;
                                } else if (previousValue === Infinity && currentValue !== Infinity) {
                                    // 무한대에서 일반 값으로: 감소
                                    isDecreased = true;
                                } else if (previousValue !== Infinity && currentValue === Infinity) {
                                    // 일반 값에서 무한대로: 증가
                                    isIncreased = true;
                                } else {
                                    // 둘 다 일반 값
                                    isIncreased = currentValue > previousValue;
                                    isDecreased = currentValue < previousValue;
                                }

                                if (isIncreased) {
                                    valueColor = C_UP; // 녹색 (증가)
                                } else if (isDecreased) {
                                    valueColor = C_DN; // 빨간색 (감소)
                                } else {
                                    valueColor = C_T1; // 흰색 (변화 없음)
                                }
                            } else {
                                // 진입 횟수, 강제 청산 횟수, 펀딩 횟수, 보유 시간 합계, 수수료 합계는 변화만 감지
                                const hasChanged = currentValue !== previousValue;
                                valueColor = hasChanged ? C_UP : C_T1;
                            }
                        } else {
                            // 다른 메트릭은 기존 색상 사용
                            valueColor = value > 0 ? C_UP : value == 0 ? C_T1 : C_DN;
                        }

                        const logoUrl = symbol === TOTAL_SYMBOL ? '' : (logoMapRef.current && logoMapRef.current.get && logoMapRef.current.get(symbol)) || `/Logos/${symbol.replace(/[^a-zA-Z0-9]/g, '_')}.png`;
                        // 선 색 표시 + 로고. 이름 글자는 글자색 (색은 선 표시가 맡음)
                        const lineMark = `<span style="width:12px;height:2px;border-radius:1px;background:${symbol === TOTAL_SYMBOL ? TOTAL_LINE_COLOR : color};margin-right:6px;display:inline-block;flex:0 0 auto;"></span>`;
                        const symbolMarkerHtml = symbol === TOTAL_SYMBOL
                            ? `${lineMark}<span style="width:16px;margin-right:6px;flex:0 0 auto;"></span>`
                            : `${lineMark}<img src="${logoUrl}" style="width:16px;height:16px;border-radius:50%;margin-right:6px;object-fit:cover;flex:0 0 auto;" alt=""/>`;

                        return `
            <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 6px; gap: 6px;">
              <div style="display:flex; align-items:center; min-width:100px; max-width:200px; overflow:hidden; white-space:nowrap; text-overflow:ellipsis;">
                ${symbolMarkerHtml}
                <span style="color: ${symbol === TOTAL_SYMBOL ? C_T1 : '#c6c6cd'}; font-size: 12.5px; overflow:hidden; text-overflow:ellipsis;">${symbol === TOTAL_SYMBOL ? symbol : symbolHtml(symbol)}</span>
              </div>
              
              <div style="text-align: right; min-width:76px; padding-left:8px; flex:0 0 auto;">
                <strong style="color: ${valueColor}; font-weight: 500; font-size: 12.5px;">${getTooltipFormatFunction(selectedMetric, timeframeStr)(displayValue)}</strong>
              </div>
            </div> 
          `;
                    }).join('')
                );

                // 구분선과 열 HTML 조합
                const columnElements = [];
                for (let i = 0; i < columnCount; i++) {
                    columnElements.push(`<div style="flex: 1;">${columnHtmls[i]}</div>`);
                    if (i < columnCount - 1) {
                        columnElements.push(`<div style="border-right: 1px solid ${C_LINE}; margin: 8px 14px 0;"></div>`);
                    }
                }

                // 머리: 지표 이름 + 시각 (자산 곡선 툴팁과 같은 구성)
                const tipDate = new Date(Number(param.time) * 1000);
                const tp = (n: number) => String(n).padStart(2, '0');
                const tipTime = `${tipDate.getFullYear()}-${tp(tipDate.getMonth() + 1)}-${tp(tipDate.getDate())} ${tp(tipDate.getHours())}:${tp(tipDate.getMinutes())}:${tp(tipDate.getSeconds())} (${'일월화수목금토'[tipDate.getDay()]})`;   // 축 표시와 같은 형식
                tooltip.innerHTML = `<div class="bb-ctip-h"><b>${selectedMetric}</b><span>${tipTime}</span></div>`
                    + `<div class="bb-ctip-b" style="display: flex; align-items: stretch;">${columnElements.join('')}</div>`;

                // 자리: 모든 툴팁 같은 규칙 (마우스 오른쪽 아래, 넘치면 왼쪽 · 위로)
                const leftPriceScaleWidth = chartRef.current?.priceScale('left').width() || 0;
                const timeScaleHeight = chartRef.current?.timeScale().height() ?? 0;
                const container = chartContainerRef.current;
                tooltip.style.display = 'block';
                if (container) {
                    placeTip(tooltip, leftPriceScaleWidth + param.point.x, param.point.y, {
                        l: leftPriceScaleWidth,
                        t: 0,
                        r: container.clientWidth,
                        b: container.clientHeight - timeScaleHeight,
                    });
                }
            } else {
                tooltip.style.display = 'none';
            }
        }
    }, [hideTooltips, selectedMetric, timeframeStr]);

    useEffect(() => {
        if (!chartContainerRef.current || loading || !filteredTrades || filteredTrades.length === 0) return;

        // Clean up previous chart and tooltips
        if (chartRef.current) {
            // 이벤트 구독 해제를 먼저
            try {
                chartRef.current.unsubscribeCrosshairMove(handleCrosshairMove);
            } catch (error) {
                console.error("이벤트 해제 오류:", error);
            }

            // 기존 툴팁들 정리
            if (timeAxisLabelRef.current) {
                timeAxisLabelRef.current.remove();
                timeAxisLabelRef.current = null;
            }
            if (priceAxisLabelRef.current) {
                priceAxisLabelRef.current.remove();
                priceAxisLabelRef.current = null;
            }
            if (tooltipRef.current) {
                tooltipRef.current.remove();
                tooltipRef.current = null;
            }

            chartRef.current.remove();
            chartRef.current = null;
        }


        const width = chartContainerRef.current.clientWidth || 400;
        const height = chartContainerRef.current.clientHeight || 300;

        // 진입 횟수일 때는 다른 priceScale 옵션 적용
        const formatFunction = getFormatFunction(selectedMetric);
        const priceScaleOptions = {
            borderColor: C_LINE,
            scaleMargins: {
                top: 0.1,
                bottom: 0.1,
            },
            mode: PriceScaleMode.Normal,
            borderVisible: true,
            visible: true,
            entireTextOnly: true,
            format: {
                type: 'custom',
                formatter: formatFunction,
            }
        };

        const chart = createChart(chartContainerRef.current, {
            width,
            height,
            layout: {
                background: {type: ColorType.Solid, color: 'transparent'},
                textColor: C_TEXT,
                fontSize: 12,
                attributionLogo: false,
                fontFamily: CHART_FONT,
            },
            grid: {
                vertLines: {visible: false},
                horzLines: {color: 'rgba(255, 255, 255, 0.04)'},
            },
            leftPriceScale: priceScaleOptions,
            rightPriceScale: {
                visible: false,
            },
            timeScale: {
                borderColor: C_LINE,
                timeVisible: true,
                secondsVisible: true,
                borderVisible: true,
                fixLeftEdge: true,
                fixRightEdge: true,
                lockVisibleTimeRangeOnResize: true,
                allowBoldLabels: false,
            },
            crosshair: {
                mode: CrosshairMode.Normal,
                vertLine: {
                    color: 'rgba(255, 255, 255, 0.28)',
                    width: 1,
                    style: LineStyle.Dashed,
                    labelVisible: false,
                    visible: true
                },
                horzLine: {
                    color: 'rgba(255, 255, 255, 0.28)',
                    width: 1,
                    style: LineStyle.Dashed,
                    labelVisible: false,
                    visible: true
                }
            }
        });
        chartRef.current = chart;
        attachPriceAxisShrink(chart); // 축 초기화 후 너비 복구 (요소와 함께 해제)

        // 휠은 페이지 스크롤로 (Ctrl + 휠만 확대 · 축소). 바깥 카드가 캡처 단계에서 막으므로 여기선 그대로 둠

        // 축 옵션 적용
        chart.priceScale('left').applyOptions({
            ticksVisible: true,
        });

        chart.timeScale().applyOptions({
            ticksVisible: true,
        });

        // 커스텀 축 레이블 추가
        const timeAxisLabel = document.createElement('div');
        timeAxisLabel.style.position = 'absolute';
        timeAxisLabel.style.display = 'none';
        timeAxisLabel.style.top = 'auto';
        timeAxisLabel.className = 'bb-axis-tip';   // 앱 공용 툴팁과 같은 모양 (Tooltip.css)
        timeAxisLabel.style.zIndex = '60';
        chartContainerRef.current.appendChild(timeAxisLabel);
        timeAxisLabelRef.current = timeAxisLabel;

        const priceAxisLabel = document.createElement('div');
        priceAxisLabel.style.position = 'absolute';
        priceAxisLabel.style.display = 'none';
        priceAxisLabel.style.right = 'auto';
        priceAxisLabel.className = 'bb-axis-tip';   // 앱 공용 툴팁과 같은 모양 (Tooltip.css)
        priceAxisLabel.style.zIndex = '51';
        chartContainerRef.current.appendChild(priceAxisLabel);
        priceAxisLabelRef.current = priceAxisLabel;

        // 마우스를 따라다니는 툴팁 추가
        const tooltip = document.createElement('div');
        tooltip.className = 'bb-ctip';  // 앱 공용 차트 값 툴팁 (Tooltip.css)
        tooltip.style.zIndex = '100';
        tooltip.style.display = 'none';
        chartContainerRef.current.appendChild(tooltip);
        tooltipRef.current = tooltip;

        // selectedMetric에 따라 데이터 생성
        const result = generateDataForMetric(selectedMetric);
        const {allTimes, symbolDataArray} = result;

        if (allTimes.length === 0) return;

        const startTime = allTimes[0];
        const endTime = allTimes[allTimes.length - 1];

        // 십자선 값 표시가 세로축을 넘지 않게 축 최소 너비를 값 범위에 맞춤
        chart.priceScale('left').applyOptions({
            minimumWidth: axisMinWidth(symbolDataArray.flatMap((x: SymbolChartData) => x.data.map(p => p.value)), getFormatFunction(selectedMetric, timeframeStr)),
        });


        // 심볼별 라인 시리즈 생성 (보간 적용) - 순서 보장
        const symbols = [TOTAL_SYMBOL, ...configSymbols]; // 전체를 심볼 목록 위에 표시
        const symbolColors = configSymbols.map((_: string, i: number) => symbolColor(i, configSymbols.length));
        const colors = [TOTAL_LINE_COLOR, ...symbolColors];

        // ref에 저장 (툴팁에서 사용)
        symbolsRef.current = symbols;
        colorsRef.current = colors;
        seriesRefs.current.clear();
        mainSeriesRef.current = null;

        symbols.forEach((symbol: string, index: number) => {
            const symbolDataItem = symbolDataArray.find((item: {
                symbol: string;
                data: { time: number; value: number }[]
            }) => item.symbol === symbol);
            const data = symbolDataItem?.data || [];

            // 모든 심볼 추가 (데이터가 없어도 0으로 초기화)
            let interpolatedData;
            if (data.length === 0) {
                // 데이터가 없으면 0으로 초기화된 데이터 생성
                interpolatedData = allTimes.map((time: number) => ({time, value: 0}));
            } else {
                // 실제 거래 시각에 대한 보간 데이터 생성
                interpolatedData = generateInterpolatedData(data, allTimes);
            }

            const series = chart.addSeries(LineSeries, {
                color: colors[index],
                lineWidth: symbol === TOTAL_SYMBOL ? 3 : 2,
                lastValueVisible: false,
                priceLineVisible: false,
                priceFormat: {
                    type: 'custom',
                    formatter: getFormatFunction(selectedMetric, timeframeStr),
                },
            });

            // 중복 시각 제거된 데이터 생성
            const timeValueMap = new Map<number, number>();
            const timeToTradeMap = new Map<number, any[]>();

            // 해당 심볼의 원본 거래 데이터로부터 거래번호 매핑 생성
            const symbolTrades = symbol === TOTAL_SYMBOL ? [] : preprocessedData.tradesBySymbol.get(symbol) || [];
            symbolTrades.forEach((trade: any) => {
                const timestamp = new Date(trade["청산 시각"] as string).getTime() / 1000;
                if (!timeToTradeMap.has(timestamp)) {
                    timeToTradeMap.set(timestamp, []);
                }
                timeToTradeMap.get(timestamp)!.push(trade);
            });

            // interpolatedData에서 중복 시각 처리
            interpolatedData.forEach((item: { time: number; value: number }) => {
                const currentTime = item.time;
                const tradesAtTime = timeToTradeMap.get(currentTime) || [];

                if (tradesAtTime.length <= 1) {
                    // 중복이 없으면 그대로 사용
                    timeValueMap.set(currentTime, item.value);
                } else {
                    // 중복이 있으면 거래번호가 가장 큰 것만 유지
                    const maxTradeNumber = Math.max(...tradesAtTime.map(t => t["거래 번호"]));
                    const maxTrade = tradesAtTime.find(t => t["거래 번호"] === maxTradeNumber);

                    if (maxTrade) {
                        timeValueMap.set(currentTime, item.value);
                    }
                }
            });

            // Map을 배열로 변환하고 시간순 정렬
            const finalData = Array.from(timeValueMap.entries())
                .map(([time, value]) => ({time: time as any, value}))
                .sort((a, b) => a.time - b.time);

            series.setData(finalData);

            // 전체 선 뒤의 옅은 빛 (맨 뒤에 그려지게 순서를 맨 앞으로)
            if (symbol === TOTAL_SYMBOL) {
                const halo = chart.addSeries(LineSeries, {
                    color: `${TOTAL_LINE_COLOR}20`,
                    lineWidth: 8 as LineWidth,  // 형식은 4까지지만 그리는 폭에는 제한이 없음
                    lastValueVisible: false,
                    priceLineVisible: false,
                    crosshairMarkerVisible: false,
                    priceFormat: series.options().priceFormat,  // 축 눈금 형식은 맨 앞 시리즈를 따름
                });
                halo.setData(finalData);
                halo.setSeriesOrder(0);
            }

            // 시리즈 ref 저장
            seriesRefs.current.set(symbol, series);

            // 첫 번째 시리즈를 메인 시리즈로 설정 (EquityCurve와 동일)
            if (index === 0) {
                mainSeriesRef.current = series;
            }
        });

        // 초기 라인 (0선) 추가 - 항상 제일 위에 그려지도록 마지막에 추가
        const initialLineData = [
            {time: startTime as any, value: 0},
            {time: endTime as any, value: 0},
        ];
        // 0선: 성과 분석 모든 차트와 같은 색 · 실선
        const initialLine = chart.addSeries(LineSeries, {
            color: 'rgba(255, 255, 255, 0.18)',
            lineWidth: 1,
            lineStyle: LineStyle.Solid,
            lastValueVisible: false,
            priceLineVisible: false,
            crosshairMarkerVisible: false,
            priceFormat: {
                type: 'custom',
                formatter: getFormatFunction(selectedMetric, timeframeStr),
            },
        });
        initialLine.setData(initialLineData);

        // Resize observer for responsiveness
        const resizeObserver = new window.ResizeObserver(entries => {
            for (const entry of entries) {
                const {width, height} = entry.contentRect;
                chart.applyOptions({width, height});

                // 리사이즈 시 년도 그리드 다시 그리기
                requestAnimationFrame(() => {
                    drawYearGridLines();
                });
            }
        });
        resizeObserver.observe(chartContainerRef.current);

        // 타임스케일 틱 스타일 설정 (EquityCurve와 동일)
        chart.timeScale().applyOptions({
            borderVisible: true,
            barSpacing: 8,
            timeVisible: true,
            secondsVisible: true,
            fixLeftEdge: true,
            fixRightEdge: true,
            rightOffset: 5,
        });

        // 초기 화면을 제일 축소한 상태로 설정 (마지막에 호출)
        chart.timeScale().fitContent();

        // 년도 그리드 그리기
        drawYearGridLines();

        // 이벤트 구독
        chart.subscribeCrosshairMove(handleCrosshairMove);

        // timeScale visible range 변경 감지 (줌/팬 시 그리드 업데이트)
        chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
            requestAnimationFrame(() => {
                drawYearGridLines();
            });
        });

        // 컴포넌트 마운트 상태 설정
        isComponentMounted.current = true;

        const swapHost = chartContainerRef.current.closest<HTMLElement>('.pa-sym');

        return () => {
            isComponentMounted.current = false;

            // 이벤트 핸들러 등록 해제를 가장 먼저
            if (chartRef.current) {
                try {
                    chartRef.current.unsubscribeCrosshairMove(handleCrosshairMove);
                } catch (error) {
                    console.error("이벤트 해제 오류:", error);
                }
            }

            // 차트와 툴팁 즉시 제거
            try {
                if (chartRef.current) {
                    swapChart(swapHost, chartRef.current); // 지표를 바꾼 경우 새 그림으로 이어지게
                    chartRef.current.remove();
                    chartRef.current = null;
                }

                // 툴팁들 정리
                if (timeAxisLabelRef.current) {
                    timeAxisLabelRef.current.remove();
                    timeAxisLabelRef.current = null;
                }
                if (priceAxisLabelRef.current) {
                    priceAxisLabelRef.current.remove();
                    priceAxisLabelRef.current = null;
                }
                if (tooltipRef.current) {
                    tooltipRef.current.remove();
                    tooltipRef.current = null;
                }

                // 년도 그리드 컨테이너 제거
                if (yearGridContainerRef.current) {
                    yearGridContainerRef.current.remove();
                    yearGridContainerRef.current = null;
                }

                resizeObserver.disconnect();
            } catch (error) {
                console.error("차트 제거 중 오류 발생:", error);
            }
        };
    }, [filteredTrades, loading, handleCrosshairMove, selectedMetric, timeframeStr, drawYearGridLines]);

    // 필터가 바뀌면 이 컴포넌트가 새로 만들어짐 → 빠지기 직전 그림을 남겨 새 그림으로 이어지게
    useLayoutEffect(() => {
        const host = chartContainerRef.current?.closest<HTMLElement>('.pa-sym');

        return () => swapChart(host, chartRef.current);
    }, []);

    // 마운트/업데이트 시 툴팁 심볼 ref 동기화
    useEffect(() => {
        symbolsRef.current = [TOTAL_SYMBOL, ...configSymbols];
    }, [configSymbols]);

    if (loading) {
        return (
            <div
                id="symbol-performance-container"
                style={{
                    width: '100%',
                    height: '100%',
                    position: 'relative',
                    overflow: 'visible',
                    margin: 'auto',
                    boxSizing: 'border-box',
                    minHeight: '400px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                }}
            >
                <div style={{color: '#9d9da7', fontSize: '13px'}}>불러오는 중…</div>
            </div>
        );
    }

    return (
        <div style={{
            width: '100%',
            height: '100%',
            position: 'relative',
            display: 'flex',
            flexDirection: 'column'
        }}>
            <div
                id="symbol-performance-container"
                ref={chartContainerRef}
                style={{
                    width: '100%',
                    height: '100%',
                    position: 'relative',
                    overflow: 'visible',
                    margin: 'auto',
                    boxSizing: 'border-box'
                }}
            />
        </div>
    );
};

export default SymbolPerformance;
