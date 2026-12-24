import React, {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {IChartApi, ISeriesApi, Logical, SeriesType, Time} from 'lightweight-charts';
import {CandleData} from './CandleStickRenderer';
import {useTradeData} from '@/Components/TradeFilter';
import {placeTip} from '@/Components/Common/Tooltip';
import {onStillClick, openTradeMenu} from '@/Components/Common/TradeLink';
import './TradeMarkers.css';

// 마커 · 연결선 색 (앱 공통 상승 · 하락 토큰)
const C_UP = "#2fcb8c";
const C_DN = "#f5506a";
const C_MARK = "#f8d987";     // 고르고 넘어온 거래

// 툴팁에서 구분선을 긋는 항목 (이 항목 뒤)
const TIP_DIVIDER_KEYS = new Set(["청산 이름", "보유 시간", "레버리지", "진입 수량", "청산 수량", "강제 청산 가격", "펀딩비 수령", "강제 청산 수수료", "순손익", "전체 순손익률", "최고 자금", "최고 드로우다운", "누적 손익률"]);
const TIP_SIGNED_KEYS = new Set(["손익", "순손익", "개별 순손익률", "전체 순손익률", "누적 손익", "누적 손익률", "펀딩비 수령", "펀딩비 지불", "펀딩비"]);
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];

// TradeList 에서 가져온 포맷팅 정보
const dollarFields = [
    "진입 수수료", "청산 수수료", "강제 청산 수수료", "손익",
    "순손익", "현재 자금", "최고 자금", "누적 손익",
    "펀딩비 수령", "펀딩비 지불", "펀딩비",
];
const percentFields = [
    "개별 순손익률", "전체 순손익률", "드로우다운", "최고 드로우다운", "누적 손익률",
];
const countFields = [
    "펀딩 수령 횟수", "펀딩 지불 횟수", "펀딩 횟수",
];

// 숫자 포맷팅 헬퍼 함수 수정
function formatValue(value: string | number, key: string, pricePrecision: number = 2, config?: any, symbol?: string): string {
    const num = typeof value === 'number' ? value : parseFloat(String(value).replace(/,/g, ''));

    // NaN인 경우 원본 문자열 반환
    if (isNaN(num)) return String(value);

    // 이름이나 날짜 필드는 원본 값 반환 (천 단위 쉼표 제외)
    const excludeFields = ["전략 이름", "진입 이름", "청산 이름", "진입 시각", "청산 시각", "보유 시간"];
    if (excludeFields.includes(key)) {
        return String(value);
    }

    // 가격 필드들에 precision 적용
    const priceFields = ["진입 가격", "청산 가격", "강제 청산 가격"];
    if (priceFields.includes(key)) {
        return num.toLocaleString('en-US', {
            minimumFractionDigits: pricePrecision,
            maximumFractionDigits: pricePrecision
        });
    }

    // 수량 필드들에 심볼별 precision 적용
    const quantityFields = ["진입 수량", "청산 수량"];
    if (quantityFields.includes(key)) {
        const qtyPrecision = getSymbolQtyPrecision(config, symbol || "");
        return num.toLocaleString('en-US', {
            minimumFractionDigits: qtyPrecision,
            maximumFractionDigits: qtyPrecision
        });
    }

    // 특정 필드에 대한 포맷팅
    if (dollarFields.includes(key)) {
        return num < 0 ? `-$${Math.abs(num).toLocaleString('en-US', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        })}` : `$${num.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
    } else if (percentFields.includes(key)) {
        return `${num.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}%`;
    } else if (countFields.includes(key)) {
        return `${Math.round(num).toLocaleString('en-US')}회`;
    } else if (key === "레버리지") {
        return `${Math.round(num).toLocaleString('en-US')}x`;
    } else if (key === "보유 심볼 수") {
        // '-'가 아닐 때만 '개'를 붙임
        return String(value) === '-' ? String(value) : `${Math.round(num).toLocaleString('en-US')}개`;
    }

    // 나머지 숫자 필드들에는 천 단위 쉼표 추가
    // 소수점이 있는 경우와 없는 경우 구분
    if (num % 1 === 0) {
        // 정수인 경우
        return Math.round(num).toLocaleString('en-US');
    } else {
        // 소수점이 있는 경우
        return num.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
    }
}

// 마우스 포인트와 선분 사이의 최단 거리 계산 함수
function distToSegmentSquared(p: { x: number; y: number }, v: { x: number; y: number }, w: {
    x: number;
    y: number
}): number {
    const l2 = (v.x - w.x) ** 2 + (v.y - w.y) ** 2;
    if (l2 === 0) return (p.x - v.x) ** 2 + (p.y - v.y) ** 2;
    let t = ((p.x - v.x) * (w.x - v.x) + (p.y - v.y) * (w.y - v.y)) / l2;
    t = Math.max(0, Math.min(1, t));
    const projection = {x: v.x + t * (w.x - v.x), y: v.y + t * (w.y - v.y)};
    return (p.x - projection.x) ** 2 + (p.y - projection.y) ** 2;
}

interface TradeMarkersProps {
    symbol: string; // 현재 보고 있는 심볼 추가
    chart: IChartApi | null;
    mainSeries: ISeriesApi<SeriesType> | undefined;
    candleDataRef: React.RefObject<CandleData[]>; // 현재 로드된 전체 캔들 데이터 (참조)
    candleVersion: number;
    containerRef: React.RefObject<HTMLDivElement | null>; // 차트 컨테이너 ref
    pricePrecision: number;
    config?: any;
    candleInterval: number;
    // 차트가 데이터를 바꾼 뒤 화면 위치 보정을 아직 그리지 않은 동안 (그 사이엔 위치가 잠깐 어긋나 있어 다시 그리지 않음)
    viewSettlingRef?: { current: { until: number } | null };
    // 시각 → 차트 봉 번호 (차트에 올린 창 밖이어도 창과 무관하게 같은 자리). 거래 선 끝점에 씀
    timeToLogical?: (time: number) => number | null;
    marked: number | null;      // 다른 화면에서 고르고 넘어온 거래 번호 (눈에 띄게 표시)
    onUnmark: () => void;       // 빈 곳을 눌러 표시 해제
}

// 심볼별 수량 precision 정보를 가져오는 함수
function getSymbolQtyPrecision(config: any, symbol: string): number {
    if (!config || !config["심볼"]) {
        return 3; // 기본값
    }

    const symbolInfo = config["심볼"].find((s: any) => s["심볼 이름"] === symbol);
    if (!symbolInfo || !symbolInfo["거래소 정보"]) {
        return 0; // 기본값
    }

    return symbolInfo["거래소 정보"]["수량 소수점 정밀도"] || 0;
}

// 거래 선 (미리 해석한 시각 · 가격 · 손익)
interface TradeLine {
    trade: any;
    entryTime: number;
    exitTime: number;
    entryPrice: number;
    exitPrice: number;
    netProfitLoss: number;
}

// 마커 아이템 인터페이스 추가
interface MarkerItem {
    trade: any;
    candle: CandleData;
}

// 시각 파싱 함수
function parseTimeStringToUTCSec(timeString: string): number | null {
    if (timeString === '-') return null;
    try {
        // 한국 시간(KST) 형식인 경우 UTC로 변환 (KST는 UTC+9)
        // "YYYY-MM-DD HH:MM:SS" 형식 가정
        const parts = timeString.split(/[\s-:]/);
        if (parts.length >= 6) {
            const year = parseInt(parts[0]);
            const month = parseInt(parts[1]) - 1; // 월은 0-11
            const day = parseInt(parts[2]);
            const hour = parseInt(parts[3]);
            const minute = parseInt(parts[4]);
            const second = parseInt(parts[5]);

            // Date 객체를 UTC 기준으로 생성
            const utcDate = Date.UTC(year, month, day, hour, minute, second);
            return utcDate / 1000; // 밀리초를 초로 변환
        }

        // 일반적인 파싱 (fallback)
        const date = new Date(timeString);
        return date.getTime() / 1000;
    } catch (e) {
        console.error("시각 문자열 파싱 오류:", timeString, e);
        return null;
    }
}

// 캔들 데이터 내에서 가장 가까운 시각 찾기 함수 개선
function findNearestCandleTime(candleData: CandleData[], targetTime: number): CandleData | null {
    if (!candleData || candleData.length === 0) return null;

    // 이진 탐색으로 타겟 시각보다 작거나 같은 가장 가까운 캔들 찾기
    let left = 0;
    let right = candleData.length - 1;
    let candidateIdx = -1; // 타겟 시각보다 큰 첫 번째 캔들 인덱스

    while (left <= right) {
        const mid = Math.floor((left + right) / 2);
        const candleTime = Number(candleData[mid].time);

        if (candleTime === targetTime) {
            // 정확히 일치하는 시각을 찾으면 바로 반환
            return candleData[mid];
        } else if (candleTime > targetTime) {
            // 타겟 시각보다 큰 캔들 찾음
            candidateIdx = mid;
            right = mid - 1;
        } else {
            left = mid + 1;
        }
    }

    // 타겟 시각보다 작거나 같은 캔들 중 가장 큰 시각을 가진 캔들 찾기
    if (candidateIdx > 0) {
        // 찾은 캔들의 바로 이전 캔들 반환 (타겟 시각보다 작거나 같은 캔들 중 가장 근접한 것)
        return candleData[candidateIdx - 1];
    } else if (candidateIdx === 0) {
        // 모든 캔들이 타겟 시각보다 크다면, 첫 번째 캔들 반환
        return candleData[0];
    } else {
        // 모든 캔들이 타겟 시각보다 작다면, 마지막 캔들 반환
        return candleData[candleData.length - 1];
    }
}

// 렌더링 최적화를 위한 스로틀링 유틸리티 함수 추가
function throttle<T extends (...args: any[]) => any>(
    func: T,
    limit: number
): (...args: Parameters<T>) => void {
    let inThrottle = false;
    let lastFunc: ReturnType<typeof setTimeout> | null = null;
    let lastRan = 0;

    return function (this: any, ...args: Parameters<T>) {
        const context = this;

        if (!inThrottle) {
            func.apply(context, args);
            lastRan = Date.now();
            inThrottle = true;

            setTimeout(() => {
                inThrottle = false;
            }, limit);
        } else {
            if (lastFunc) clearTimeout(lastFunc);
            lastFunc = setTimeout(() => {
                if ((Date.now() - lastRan) >= limit) {
                    func.apply(context, args);
                    lastRan = Date.now();
                }
            }, limit - (Date.now() - lastRan));
        }
    };
}

const TradeMarkers: React.FC<TradeMarkersProps> = ({
                                                       symbol,
                                                       chart,
                                                       mainSeries,
                                                       candleDataRef,
                                                       candleVersion,
                                                       containerRef,
                                                       pricePrecision,
                                                       config,
                                                       candleInterval,
                                                       viewSettlingRef,
                                                       timeToLogical,
                                                       marked,
                                                       onUnmark
                                                   }) => {
    const candleStickData = candleDataRef.current || [];
    const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
    const frameIdRef = useRef<number | null>(null);
    const renderedTradeNumbers = useRef<Set<number>>(new Set());
    const {filteredTrades, loading} = useTradeData();
    const tradeLinesRef = useRef<Array<{ trade: any; x1: number; y1: number; x2: number; y2: number }>>([]); // 그려진 라인 정보 저장

    // 마커 렌더링 최적화를 위한 추가 ref
    const renderingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const isRenderingScheduledRef = useRef<boolean>(false);
    const visibleRangeRef = useRef<{ from: number, to: number } | null>(null);
    const canvasNeedsUpdateRef = useRef<boolean>(true);

    // 호버 상태 추가
    const [hoveredTrade, setHoveredTrade] = useState<{ trade: any; x: number; y: number } | null>(null);

    // 툴팁 참조 추가
    const tooltipRef = useRef<HTMLDivElement>(null);

    // 고르고 넘어온 거래 번호 (그리기 함수가 최신 값을 읽음)
    const markedRef = useRef<number | null>(null);
    useEffect(() => {
        markedRef.current = marked;
        canvasNeedsUpdateRef.current = true;
    }, [marked]);

    // 미리 가공된 데이터를 캐싱하기 위한 ref 타입 정의 수정
    const processedDataRef = useRef<{
        candles: Map<number, CandleData>;
        candleArray: CandleData[];
        entryMarkers: Array<{ time: number, trade: any }>;
        exitMarkers: Array<{ time: number, trade: any }>;
        filteredTrades: any[]; // 필터링된 거래 목록 추가
        initialBalance: number | null; // 초기 자금 추가
        lines: TradeLine[]; // 거래 선 (시각 · 가격 · 손익을 미리 해석)
    }>({
        candles: new Map(),
        candleArray: [],
        entryMarkers: [],
        exitMarkers: [],
        filteredTrades: [], // 초기값 추가
        initialBalance: null, // 초기 자금 초기값 추가
        lines: [],
    });

    // 컨테이너 크기를 state로 관리해서 불필요한 리사이즈 방지
    const [canvasSize, setCanvasSize] = useState({width: 0, height: 0});

    // 데이터 전처리 useEffect 수정
    useEffect(() => {
        if (!chart || !mainSeries || loading || !symbol || filteredTrades.length === 0 || candleStickData.length === 0) {
            // 데이터가 준비되지 않았거나 로딩 중일 때 캐시 초기화
            processedDataRef.current = {
                candles: new Map(),
                candleArray: [],
                entryMarkers: [],
                exitMarkers: [],
                filteredTrades: [], // 초기화
                initialBalance: null, // 초기화
                lines: [],
            };
            return;
        }

        // 캔들 데이터 맵 구성
        const candleMap = new Map<number, CandleData>();
        for (const candle of candleStickData) {
            candleMap.set(Number(candle.time), candle);
        }

        // 진입/청산 마커 데이터 미리 구성
        const entryMarkers: Array<{ time: number, trade: any }> = [];
        const exitMarkers: Array<{ time: number, trade: any }> = [];

        // 현재 symbol과 일치하는 거래만 필터링 (여기서 한 번만!)
        const tradesForCurrentSymbol = filteredTrades.filter(
            (trade: any) => trade["심볼 이름"] === symbol
        );

        // 초기 자금 계산
        let initialBalance: number | null = null;
        const initialTrade = filteredTrades.find(trade => trade["거래 번호"] === 0);
        if (initialTrade && initialTrade["현재 자금"] !== undefined) {
            initialBalance = Number(String(initialTrade["현재 자금"]).replace(/,/g, ''));
        } else if (tradesForCurrentSymbol.length > 0 && tradesForCurrentSymbol[0]["현재 자금"] !== undefined) {
            // 거래 0번이 없으면 첫 번째 거래의 현재 자금을 초기 자금으로 사용 (안전장치)
            initialBalance = Number(String(tradesForCurrentSymbol[0]["현재 자금"]).replace(/,/g, ''));
        }

        // 필터링된 거래 목록에서 마커 정보 추출 (거래 선도 여기서 한 번만 해석)
        const lines: TradeLine[] = [];
        for (let i = 0; i < tradesForCurrentSymbol.length; i++) {
            const trade = tradesForCurrentSymbol[i];
            const entryTimeStr = String(trade["진입 시각"]);
            const exitTimeStr = String(trade["청산 시각"]);
            const entryTimestamp = parseTimeStringToUTCSec(entryTimeStr);
            const exitTimestamp = parseTimeStringToUTCSec(exitTimeStr);
            if (entryTimestamp) entryMarkers.push({time: entryTimestamp, trade});
            if (exitTimestamp) exitMarkers.push({time: exitTimestamp, trade});
            if (entryTimestamp && exitTimestamp) {
                lines.push({
                    trade,
                    entryTime: entryTimestamp,
                    exitTime: exitTimestamp,
                    entryPrice: parseFloat(String(trade["진입 가격"])),
                    exitPrice: parseFloat(String(trade["청산 가격"])),
                    netProfitLoss: parseFloat(String(trade["순손익"]).replace(/,/g, ''))
                });
            }
        }

        // 처리된 데이터 저장 (필터링된 거래 목록 포함)
        processedDataRef.current = {
            candles: candleMap,
            candleArray: [...candleStickData],
            entryMarkers,
            exitMarkers,
            filteredTrades: tradesForCurrentSymbol, // 저장!
            initialBalance,
            lines,
        };

    }, [chart, mainSeries, candleVersion, filteredTrades, symbol, loading]);

    // 컨테이너 크기 변경 감지 및 캔버스 크기 조정 최적화
    useEffect(() => {
        if (!containerRef.current || !overlayCanvasRef.current) return;

        const updateCanvasSize = () => {
            if (!containerRef.current) return;
            const rect = containerRef.current.getBoundingClientRect();

            // 실제로 크기가 변경된 경우에만 캔버스 크기 조정 및 리렌더링
            if (rect.width !== canvasSize.width || rect.height !== canvasSize.height) {
                setCanvasSize({width: rect.width, height: rect.height});

                if (overlayCanvasRef.current) {
                    overlayCanvasRef.current.width = rect.width;
                    overlayCanvasRef.current.height = rect.height;

                    // 호버 상태 초기화
                    setHoveredTrade(null);

                    // 캔버스 크기 변경 시 즉시 리렌더링 필요성 표시
                    canvasNeedsUpdateRef.current = true;
                }
            }
        };

        // 초기 실행
        updateCanvasSize();

        // ResizeObserver 사용하여 크기 변경 감지
        const resizeObserver = new ResizeObserver(throttle(updateCanvasSize, 200)); // 리사이즈 스로틀링 추가
        resizeObserver.observe(containerRef.current);

        return () => {
            resizeObserver.disconnect();
        };
    }, [containerRef, canvasSize]);

    // findNearestCandleTime 함수 대체 - Lightweight Charts API 활용
    const findNearestCandleUsingLightweightAPI = (targetTime: number): CandleData | null => {
        if (!chart || !mainSeries || candleStickData.length === 0) return null;

        // 시간 스케일에서 좌표 변환 기능 사용
        const timeScale = chart.timeScale();
        const point = timeScale.timeToCoordinate(targetTime as Time);

        // 좌표가 유효하지 않으면 null 반환
        if (point === null) {
            // fallback: 이진 탐색으로 가장 가까운 시각 찾기
            return findNearestCandleTime(candleStickData, targetTime);
        }

        // 좌표에서 시각으로 다시 변환 (가장 가까운 시각 포인트 가져옴)
        const nearestTime = timeScale.coordinateToTime(point);
        if (nearestTime === null) {
            // fallback: 이진 탐색으로 가장 가까운 시각 찾기
            return findNearestCandleTime(candleStickData, targetTime);
        }

        // 타겟 시각보다 큰 가장 가까운 캔들의 인덱스를 찾기
        let leftIdx = 0;
        let rightIdx = candleStickData.length - 1;
        let candidateIdx = -1; // 타겟 시각보다 큰 첫 번째 캔들 인덱스

        while (leftIdx <= rightIdx) {
            const midIdx = Math.floor((leftIdx + rightIdx) / 2);
            const candleTime = Number(candleStickData[midIdx].time);

            if (candleTime === targetTime) {
                // 정확히 일치하는 시각을 찾으면 바로 반환
                return candleStickData[midIdx];
            } else if (candleTime > targetTime) {
                // 타겟 시각보다 큰 캔들 찾음
                candidateIdx = midIdx;
                rightIdx = midIdx - 1;
            } else {
                leftIdx = midIdx + 1;
            }
        }

        // 타겟 시각보다 작거나 같은 캔들 중 가장 큰 시각을 가진 캔들 찾기
        if (candidateIdx > 0) {
            // 찾은 캔들의 바로 이전 캔들 반환 (타겟 시각보다 작거나 같은 캔들 중 가장 근접한 것)
            return candleStickData[candidateIdx - 1];
        } else if (candidateIdx === 0) {
            // 모든 캔들이 타겟 시각보다 크다면, 첫 번째 캔들 반환
            return candleStickData[0];
        } else {
            // 모든 캔들이 타겟 시각보다 작다면, 마지막 캔들 반환
            return candleStickData[candleStickData.length - 1];
        }
    };

    // 삼각형 마커 그리기 헬퍼 함수 (BaseChart.html SVG 모양 기준)
    const drawTriangleMarker = (
        ctx: CanvasRenderingContext2D,
        x: number,
        y: number,
        color: string,
        isEntry: boolean // true: 진입 (오른쪽 뾰족), false: 청산 (왼쪽 뾰족)
    ) => {
        const triangleWidth = 9;
        const triangleHeight = 11;
        const halfHeight = triangleHeight / 2; // 5.5

        ctx.fillStyle = color;
        ctx.beginPath();

        if (isEntry) {
            // 오른쪽을 가리키는 삼각형 (HTML의 position: 'left')
            ctx.moveTo(x - triangleWidth, y - halfHeight);
            ctx.lineTo(x - triangleWidth, y + halfHeight);
            ctx.lineTo(x, y);
        } else {
            // 왼쪽을 가리키는 삼각형 (HTML의 position: 'right')
            ctx.moveTo(x + triangleWidth, y - halfHeight);
            ctx.lineTo(x + triangleWidth, y + halfHeight);
            ctx.lineTo(x, y);
        }

        ctx.closePath();
        ctx.fill();

        // 검은색 테두리 추가
        ctx.strokeStyle = 'black';
        ctx.lineWidth = 1;
        ctx.stroke();
    };

    // 캐시 최적화를 위한 변수들 추가
    const cachedMarkerPositionsRef = useRef<{
        entryMarkers: Map<string, { x: number, y: number, tradeNumber: number, entryDirection: string }>;
        exitMarkers: Map<string, { x: number, y: number, entryDirection: string }>;
        tradeLines: Map<number, { x1: number, y1: number, x2: number, y2: number, netProfitLoss: number }>;
    }>({
        entryMarkers: new Map(),
        exitMarkers: new Map(),
        tradeLines: new Map()
    });

    // 캐시 초기화 함수
    const clearMarkerCache = () => {
        cachedMarkerPositionsRef.current.entryMarkers.clear();
        cachedMarkerPositionsRef.current.exitMarkers.clear();
        cachedMarkerPositionsRef.current.tradeLines.clear();
    };

    // 마커 그리기 함수를 최적화
    const drawMarkers = useCallback(() => {
        // 렌더링 상태 업데이트
        isRenderingScheduledRef.current = false;

        // 컨테이너가 실제로 보이는지 확인
        if (!containerRef.current || containerRef.current.offsetParent === null) {
            // 안 보이면 캔버스 클리어하고 종료
            const canvas = overlayCanvasRef.current;
            const ctx = canvas?.getContext('2d');
            if (ctx && canvas) {
                ctx.clearRect(0, 0, canvas.width, canvas.height);
            }
            return;
        }

        if (!chart || !mainSeries || !overlayCanvasRef.current || loading) {
            return;
        }

        const canvas = overlayCanvasRef.current;
        const ctx = canvas.getContext('2d', {alpha: true});
        if (!ctx) return;

        // 시간 범위 확인
        const timeScale = chart.timeScale();
        const visibleRange = timeScale.getVisibleRange();
        if (!visibleRange) {
            return;
        }

        const visibleStartTime = Number(visibleRange.from);
        const visibleEndTime = Number(visibleRange.to);

        // 차트가 움직이는 동안은 항상 업데이트하도록 rangeChanged 항상 true로 설정
        const rangeChanged = true;

        // 업데이트 완료 처리
        canvasNeedsUpdateRef.current = false;
        visibleRangeRef.current = {from: visibleStartTime, to: visibleEndTime};

        // 캔버스 크기 설정 (DPI 설정은 유지)
        if (canvas.width !== canvas.clientWidth || canvas.height !== canvas.clientHeight) {
            const containerRect = containerRef.current.getBoundingClientRect();
            canvas.width = containerRect.width;
            canvas.height = containerRect.height;
        }

        // 캔버스 비우기
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // 라인 정보 초기화
        tradeLinesRef.current = [];

        // === 클리핑 영역 설정 ===
        ctx.save();

        // 클리핑 영역 계산
        const clipX = 0;
        const clipY = 0;
        let clipWidth = canvas.width;
        let clipHeight = canvas.height;

        try {
            // 프라이스 스케일 너비 가져오기
            const priceScaleWidth = chart.priceScale('right').width() || 0;

            // 오직 0번 페인(메인 차트)의 높이만 사용
            let paneHeight = 0;
            if (chart.panes().length > 0) {
                paneHeight = chart.panes()[0].getHeight();
            }

            // 클리핑 영역 계산 (무조건 0번 페인 높이 기준)
            clipWidth = canvas.width - priceScaleWidth;
            clipHeight = paneHeight;

            // 페인 높이가 유효한 경우에만 클리핑 적용
            if (clipWidth > 0 && paneHeight > 0) {
                ctx.beginPath();
                ctx.rect(0, 0, clipWidth, paneHeight);
                ctx.clip();
            }
        } catch (e) {
            console.error("클리핑 영역 설정 오류:", e);
        }

        const {entryMarkers, exitMarkers, lines: tradeLines} = processedDataRef.current;

        // 마커 캐시 초기화 - 로직이 변경되었으니 항상 초기화
        clearMarkerCache();

        // === 마커 개수 확인 및 최적화 플래그 설정 ===
        let visibleMarkerCount = 0;
        for (const markerInfo of entryMarkers) {
            if (markerInfo.time >= visibleStartTime && markerInfo.time <= visibleEndTime) {
                visibleMarkerCount++;
            }
        }
        for (const markerInfo of exitMarkers) {
            if (markerInfo.time >= visibleStartTime && markerInfo.time <= visibleEndTime) {
                visibleMarkerCount++;
            }
        }
        const drawOnlyTriangles = visibleMarkerCount > 100; // 임계값 낮춤 (200 -> 100)
        // === 끝: 마커 개수 확인 ===

        renderedTradeNumbers.current.clear();
        const groupedEntryMarkers = new Map<string, MarkerItem[]>();
        const groupedExitMarkers = new Map<string, MarkerItem[]>();

        // 좌표가 클립 영역 내에 있는지 확인하는 헬퍼 함수
        const isInClipArea = (x: number, y: number): boolean => {
            return x >= clipX && x <= clipWidth && y >= clipY && y <= clipHeight;
        };

        // === 삼각형 마커를 먼저 그리기 위한 캐시된 마커 위치 저장용 배열 ===
        const triangleMarkersToRender: Array<{ x: number, y: number, color: string, isEntry: boolean }> = [];

        // 진입 삼각형 마커 처리 최적화
        const cachedEntryMarkers = cachedMarkerPositionsRef.current.entryMarkers;
        for (const markerInfo of entryMarkers) {
            const {time, trade} = markerInfo;
            if (time < visibleStartTime || time > (visibleEndTime + candleInterval - 1)) {
                continue;
            }

            const tradeNumber = Number(trade["거래 번호"]);
            const tradeKey = `e_${tradeNumber}`;

            // 캐시된 마커 정보가 있는지 확인
            let markerPosition = cachedEntryMarkers.get(tradeKey);

            if (!markerPosition || rangeChanged) {
                const nearestCandle = findNearestCandleUsingLightweightAPI(time);
                if (!nearestCandle) continue;

                const entryDirection = String(trade["진입 방향"]);
                const entryPrice = parseFloat(String(trade["진입 가격"]));

                const x = timeScale.timeToCoordinate(nearestCandle.time as Time);
                const y = mainSeries.priceToCoordinate(entryPrice);

                if (x === null || y === null) continue;

                // 새 위치 정보 캐시
                markerPosition = {x, y, tradeNumber, entryDirection};
                cachedEntryMarkers.set(tradeKey, markerPosition);

                // 텍스트 마커 그룹화 위한 정보 저장
                const key = `${nearestCandle.time}_${entryDirection}`;
                if (!groupedEntryMarkers.has(key)) groupedEntryMarkers.set(key, []);
                groupedEntryMarkers.get(key)?.push({trade, candle: nearestCandle});
            }

            // 마커가 클립 영역 내에 있고 아직 그려지지 않았으면 렌더링 목록에 추가
            if (isInClipArea(markerPosition.x, markerPosition.y) && !renderedTradeNumbers.current.has(tradeNumber)) {
                const color = markerPosition.entryDirection === "매수" ? C_UP : C_DN;
                triangleMarkersToRender.push({x: markerPosition.x, y: markerPosition.y, color, isEntry: true});
                renderedTradeNumbers.current.add(tradeNumber);
            }
        }

        // drawMarkers 내부 청산 마커 루프
        const cachedExitMarkers = cachedMarkerPositionsRef.current.exitMarkers;
        for (const markerInfo of exitMarkers) {
            const {time, trade} = markerInfo;
            const tradeNumber = Number(trade["거래 번호"]);
            if (time < visibleStartTime || time > (visibleEndTime + candleInterval - 1)) {
                continue;
            }

            const tradeKey = `x_${tradeNumber}`;
            let markerPosition = cachedExitMarkers.get(tradeKey);
            if (!markerPosition || rangeChanged) {
                const nearestCandle = findNearestCandleUsingLightweightAPI(time);
                if (!nearestCandle) {
                    continue;
                }

                const entryDirection = String(trade["진입 방향"]);
                const exitPrice = parseFloat(String(trade["청산 가격"]));
                const x = timeScale.timeToCoordinate(nearestCandle.time as Time);
                const y = mainSeries.priceToCoordinate(exitPrice);
                if (x === null || y === null) {
                    continue;
                }

                markerPosition = {x, y, entryDirection};
                cachedExitMarkers.set(tradeKey, markerPosition);
                const key = `${nearestCandle.time}_${entryDirection}`;
                if (!groupedExitMarkers.has(key)) {
                    groupedExitMarkers.set(key, []);
                }

                groupedExitMarkers.get(key)?.push({trade, candle: nearestCandle});
            }
            if (isInClipArea(markerPosition.x, markerPosition.y)) {
                const color = markerPosition.entryDirection === "매수" ? C_DN : C_UP;
                triangleMarkersToRender.push({x: markerPosition.x, y: markerPosition.y, color, isEntry: false});
            }
        }

        // 선 끝점 x: 차트가 주는 봉 번호로 (창 밖 시각이어도 창을 옮길 때마다 바뀌지 않는 같은 자리)
        //   봉 번호를 못 얻으면 예전처럼 창 안 가장 가까운 봉
        const lineX = (time: number): number | null => {
            const logical = timeToLogical?.(time);
            if (logical !== null && logical !== undefined) {
                return timeScale.logicalToCoordinate(logical as Logical);
            }

            const candle = findNearestCandleUsingLightweightAPI(time);
            return candle ? timeScale.timeToCoordinate(candle.time as Time) : null;
        };

        // === 텍스트 및 연결선 조건부 렌더링 ===
        if (!drawOnlyTriangles) {
            // === 모든 텍스트를 하나로 통합해서 처리 (위/아래 스택 2개만 사용) ===
            const allTexts: Array<{
                x: number;
                y: number;
                text: string;
                tradeNumber: number;
                candleTime: Time;
                stackType: 'top' | 'bottom';
            }> = [];

            // 진입 텍스트 수집
            for (const [_, markersGroup] of groupedEntryMarkers.entries()) {
                markersGroup.forEach((item: MarkerItem) => {
                    const {trade, candle} = item;
                    const tradeNumber = Number(trade["거래 번호"]);
                    const direction = String(trade["진입 방향"]);
                    const entryName = String(trade["진입 이름"]);
                    const basePrice = direction === '매수' ? candle.low : candle.high;
                    const y = mainSeries.priceToCoordinate(basePrice);
                    const x = timeScale.timeToCoordinate(candle.time as Time);
                    if (x !== null && y !== null) {
                        // 매수 진입(아래), 매도 진입(위)
                        allTexts.push({
                            x, y, text: entryName, tradeNumber, candleTime: candle.time,
                            stackType: direction === '매수' ? 'bottom' : 'top'
                        });
                    }
                });
            }
            // 청산 텍스트 수집
            for (const [_, markersGroup] of groupedExitMarkers.entries()) {
                markersGroup.forEach((item: MarkerItem) => {
                    const {trade, candle} = item;
                    const tradeNumber = Number(trade["거래 번호"]);
                    const direction = String(trade["진입 방향"]);
                    const exitName = String(trade["청산 이름"]);
                    const basePrice = direction === '매수' ? candle.high : candle.low;
                    const y = mainSeries.priceToCoordinate(basePrice);
                    const x = timeScale.timeToCoordinate(candle.time as Time);
                    if (x !== null && y !== null) {
                        // 매수 청산(위), 매도 청산(아래)
                        allTexts.push({
                            x, y, text: exitName, tradeNumber, candleTime: candle.time,
                            stackType: direction === '매수' ? 'top' : 'bottom'
                        });
                    }
                });
            }
            // 거래 번호 순으로 정렬
            allTexts.sort((a, b) => a.tradeNumber - b.tradeNumber);
            // 캔들별 위/아래 스택 관리
            const candleStacks = new Map<string, { top: number; bottom: number }>();
            // 각 텍스트의 최종 위치 계산
            const stackedTexts = allTexts.map(textInfo => {
                const candleKey = `${textInfo.candleTime}`;
                if (!candleStacks.has(candleKey)) {
                    candleStacks.set(candleKey, {top: 0, bottom: 0});
                }
                const stack = candleStacks.get(candleKey)!;
                let finalY: number;
                if (textInfo.stackType === 'top') {
                    finalY = textInfo.y - 15 - (stack.top * 20);
                    stack.top++;
                } else {
                    finalY = textInfo.y + 15 + (stack.bottom * 20);
                    stack.bottom++;
                }
                return {...textInfo, finalY};
            });

            // 텍스트 그리기: 이미 그린 이름과 겹쳐 읽을 수 없는 이름은 뺌 (긴 타임프레임에서는 거래가 몰림)
            //   고르고 넘어온 거래의 이름을 먼저 그림
            const drawnTexts: Array<{ x: number; y: number; width: number }> = [];
            const isMarked = (tradeNumber: number) => Number(tradeNumber === markedRef.current);
            stackedTexts.sort((a, b) => isMarked(b.tradeNumber) - isMarked(a.tradeNumber));
            ctx.font = '500 11px Geist, Pretendard, "Noto Sans KR", sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            stackedTexts.forEach(({finalY, ...textInfo}) => {
                const width = ctx.measureText(textInfo.text).width;
                const isCovered = drawnTexts.some(drawn =>
                    Math.abs(drawn.x - textInfo.x) < (drawn.width + width) / 2 && Math.abs(drawn.y - finalY) < 12);
                if (!isCovered && isInClipArea(textInfo.x, finalY)) {
                    drawnTexts.push({x: textInfo.x, y: finalY, width});
                    ctx.fillStyle = 'rgba(7, 7, 8, 0.9)';
                    ctx.fillText(textInfo.text, textInfo.x - 1, finalY - 1);
                    ctx.fillText(textInfo.text, textInfo.x + 1, finalY - 1);
                    ctx.fillText(textInfo.text, textInfo.x - 1, finalY + 1);
                    ctx.fillText(textInfo.text, textInfo.x + 1, finalY + 1);
                    ctx.fillStyle = '#c6c6cd';
                    ctx.fillText(textInfo.text, textInfo.x, finalY);
                }
            });

            // --- 연결선 그리기 (라인 좌표 저장 및 성능 최적화) ---
            ctx.save();
            ctx.setLineDash([4, 2]);
            ctx.lineWidth = 2;

            // 캐시된 라인 정보
            const cachedTradeLines = cachedMarkerPositionsRef.current.tradeLines;

            // 배치 그리기 위한 라인 정렬
            const profitLines: { x1: number, y1: number, x2: number, y2: number }[] = [];
            const lossLines: { x1: number, y1: number, x2: number, y2: number }[] = [];

            for (let i = 0; i < tradeLines.length; i++) {
                const line = tradeLines[i];
                const trade = line.trade;
                const tradeNumber = Number(trade["거래 번호"]);

                // 캐시 확인
                let lineInfo = cachedTradeLines.get(tradeNumber);

                if (!lineInfo || rangeChanged) {
                    const {
                        entryTime: entryTimestamp,
                        exitTime: exitTimestamp,
                        entryPrice,
                        exitPrice,
                        netProfitLoss
                    } = line;

                    // 시간 필터링: 시간 범위를 벗어나면 건너뛰기
                    if ((entryTimestamp < visibleStartTime && exitTimestamp < visibleStartTime) ||
                        (entryTimestamp > visibleEndTime && exitTimestamp > visibleEndTime)) {
                        continue;
                    }

                    const entryX = lineX(entryTimestamp);
                    const entryY = mainSeries.priceToCoordinate(entryPrice);
                    const exitX = lineX(exitTimestamp);
                    const exitY = mainSeries.priceToCoordinate(exitPrice);

                    if (entryX === null || entryY === null || exitX === null || exitY === null) continue;

                    // 계산된 정보 캐시
                    lineInfo = {x1: entryX, y1: entryY, x2: exitX, y2: exitY, netProfitLoss};
                    cachedTradeLines.set(tradeNumber, lineInfo);
                }

                // 클립 영역 체크: 양쪽 끝점이 모두 클립 영역 밖이면 그리지 않음
                const {x1, y1, x2, y2, netProfitLoss} = lineInfo;

                if (isInClipArea(x1, y1) || isInClipArea(x2, y2) ||
                    (x1 < clipX && x2 > clipWidth) || (x1 > clipWidth && x2 < clipX) ||
                    (y1 < clipY && y2 > clipHeight) || (y1 > clipHeight && y2 < clipY)) {

                    // 라인 정보 저장 (호버 효과를 위해)
                    tradeLinesRef.current.push({trade, x1, y1, x2, y2});

                    // 배치 그리기를 위해 분류
                    if (netProfitLoss > 0) {
                        profitLines.push({x1, y1, x2, y2});
                    } else {
                        lossLines.push({x1, y1, x2, y2});
                    }
                }
            }

            // 수익 라인 한번에 그리기
            if (profitLines.length > 0) {
                ctx.strokeStyle = C_UP;
                ctx.beginPath();
                for (const line of profitLines) {
                    ctx.moveTo(line.x1, line.y1);
                    ctx.lineTo(line.x2, line.y2);
                }
                ctx.stroke();
            }

            // 손실 라인 한번에 그리기
            if (lossLines.length > 0) {
                ctx.strokeStyle = C_DN;
                ctx.beginPath();
                for (const line of lossLines) {
                    ctx.moveTo(line.x1, line.y1);
                    ctx.lineTo(line.x2, line.y2);
                }
                ctx.stroke();
            }

            ctx.restore();
        }
        // === 끝: 텍스트 및 연결선 조건부 렌더링 ===

        // === 삼각형 마커를 마지막에 그리기 (점선 위에 그려지도록) ===
        triangleMarkersToRender.forEach(marker => {
            drawTriangleMarker(ctx, marker.x, marker.y, marker.color, marker.isEntry);
        });

        // === 다른 화면에서 고르고 넘어온 거래: 굵은 실선 + 진입 · 청산 자리의 고리 (분할 청산은 줄마다) ===
        for (const line of tradeLines) {
            if (Number(line.trade["거래 번호"]) !== markedRef.current) {
                continue;
            }

            const x1 = lineX(line.entryTime), y1 = mainSeries.priceToCoordinate(line.entryPrice);
            const x2 = lineX(line.exitTime), y2 = mainSeries.priceToCoordinate(line.exitPrice);
            if (x1 === null || y1 === null || x2 === null || y2 === null) {
                continue;
            }

            ctx.lineCap = 'round';
            ctx.setLineDash([]);
            for (const [width, color] of [[9, 'rgba(233, 184, 78, 0.18)'], [2.5, C_MARK]] as [number, string][]) {
                ctx.lineWidth = width;
                ctx.strokeStyle = color;
                ctx.beginPath();
                ctx.moveTo(x1, y1);
                ctx.lineTo(x2, y2);
                ctx.stroke();
            }
            for (const [x, y] of [[x1, y1], [x2, y2]]) {
                ctx.lineWidth = 9;
                ctx.strokeStyle = 'rgba(233, 184, 78, 0.18)';
                ctx.beginPath();
                ctx.arc(x, y, 13, 0, Math.PI * 2);
                ctx.stroke();
                ctx.lineWidth = 2;
                ctx.strokeStyle = C_MARK;
                ctx.stroke();
            }
        }

        // 클리핑 컨텍스트 복원
        ctx.restore();
    }, [chart, mainSeries, findNearestCandleUsingLightweightAPI, containerRef, timeToLogical]);

    // 차트 이벤트 구독 및 애니메이션 루프 최적화
    useEffect(() => {
        if (!chart) return;

        // 초기 렌더링
        canvasNeedsUpdateRef.current = true;

        // 매 프레임 확인하되, 화면이 바뀐 경우에만 다시 그림
        //   (차트 크기의 캔버스를 매 프레임 다시 그리면 마커가 많은 구간에서 래스터 비용으로 끄는 중 끊김)
        //   그림이 달라지는 입력: 보이는 구간 · 가격 축 범위 · 페인 높이 · 축 너비 · 캔버스 크기 · 표시 여부 · 마커 데이터
        let lastSignature = '';
        const signature = (): string => {
            try {
                const lr = chart.timeScale().getVisibleLogicalRange();
                const pr = mainSeries?.priceScale().getVisibleRange();
                const canvas = overlayCanvasRef.current;
                const panes = chart.panes();

                return [
                    lr?.from, lr?.to, pr?.from, pr?.to,
                    panes.length > 0 ? panes[0].getHeight() : 0,
                    chart.priceScale('right').width(),
                    canvas?.clientWidth, canvas?.clientHeight,
                    containerRef.current?.offsetParent ? 1 : 0
                ].join('|');
            } catch {
                return String(Math.random()); // 차트 정리 중: 그리는 쪽에서 처리
            }
        };
        let lastProcessed: unknown = null;

        const renderLoop = () => {
            // 차트 화면 위치 보정이 다음 그리기에 적용될 때까지는 직전 그림 유지 (어긋난 위치로 한 프레임 그리지 않게)
            const settling = viewSettlingRef?.current;
            if (settling && performance.now() < settling.until) {
                frameIdRef.current = requestAnimationFrame(renderLoop);
                return;
            }

            const sig = signature();
            const processed = processedDataRef.current;
            if (canvasNeedsUpdateRef.current || sig !== lastSignature || processed !== lastProcessed) {
                canvasNeedsUpdateRef.current = true;
                drawMarkers();

                // 실제로 그렸을 때만 기억 (로딩 중 · 숨김으로 건너뛰었으면 다음 프레임에 다시 시도)
                if (!canvasNeedsUpdateRef.current) {
                    lastSignature = sig;
                    lastProcessed = processed;
                }
            }
            frameIdRef.current = requestAnimationFrame(renderLoop);
        };

        // 첫 렌더링 시작
        frameIdRef.current = requestAnimationFrame(renderLoop);

        // 차트 상호작용 이벤트 핸들러 (축 크기 변경, 차트 확대/축소 등에 대응)
        const handleTimeScaleChange = () => {
            // 차트 범위가 변경되었을 때 즉시 렌더링 필요성 표시
            canvasNeedsUpdateRef.current = true;
            // 여기서 강제 업데이트는 필요 없음 - 애니메이션 루프가 항상 실행됨
        };

        // 이벤트 구독 - 우선순위 높게 설정
        chart.timeScale().subscribeVisibleLogicalRangeChange(handleTimeScaleChange);

        // 윈도우 리사이즈 이벤트 리스너 - 스로틀링 시간 줄임
        const handleResize = () => {
            canvasNeedsUpdateRef.current = true;
        };
        const onResize = throttle(handleResize, 100); // 200ms → 100ms
        window.addEventListener('resize', onResize);

        return () => {
            // 이벤트 구독 해제
            if (chart) {
                chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleTimeScaleChange);
            }

            window.removeEventListener('resize', onResize);

            // 애니메이션 프레임 정리
            if (frameIdRef.current !== null) {
                cancelAnimationFrame(frameIdRef.current);
                frameIdRef.current = null;
            }

            if (renderingTimeoutRef.current) {
                clearTimeout(renderingTimeoutRef.current);
                renderingTimeoutRef.current = null;
            }

            const canvas = overlayCanvasRef.current;
            const ctx = canvas?.getContext('2d');
            if (ctx && canvas) {
                ctx.clearRect(0, 0, canvas.width, canvas.height);
            }
        };
    }, [symbol, chart, mainSeries, filteredTrades, loading, candleVersion, drawMarkers]);

    // 툴팁 위치: 같은 거래 위에서 움직일 때는 React 렌더 없이 DOM만 바로 옮김 (매번 다시 그리면 한 프레임씩 늦게 따라와 떨림)
    const hoverPosRef = useRef<{ x: number; y: number }>({x: 0, y: 0});
    const hoveredTradeRef = useRef<any>(null);
    const placeTooltip = useCallback(() => {
        const el = tooltipRef.current;
        const container = containerRef.current;
        if (!el || !container || !chart) {
            return;
        }
        const {x, y} = hoverPosRef.current;
        // 모든 툴팁 같은 규칙: 마우스 오른쪽 아래, 넘치면 왼쪽 · 위로 (오른쪽 가격 축 앞까지)
        const priceScaleRightWidth = chart.priceScale('right').width() ?? 0;
        placeTip(el, x, y, {
            l: 4,
            t: 4,
            r: container.clientWidth - priceScaleRightWidth - 4,
            b: container.clientHeight - 4
        });
        el.style.visibility = 'visible';
    }, [chart, containerRef]);

    // 마우스 이동: 가장 가까운 거래 선 찾기 (거래가 바뀔 때만 상태 변경)
    useEffect(() => {
        const container = containerRef.current;
        if (!container) {
            return;
        }
        let frame = 0;
        let lastEvent: MouseEvent | null = null;

        const setHover = (trade: any) => {
            if (hoveredTradeRef.current === trade) {
                return;
            }
            hoveredTradeRef.current = trade;
            container.classList.toggle('on-trade', !!trade);
            setHoveredTrade(trade ? {trade, x: hoverPosRef.current.x, y: hoverPosRef.current.y} : null);
        };

        const update = () => {
            frame = 0;
            const event = lastEvent;
            const canvas = overlayCanvasRef.current;
            if (!event || !canvas || tradeLinesRef.current.length === 0) {
                setHover(null);
                return;
            }
            const rect = canvas.getBoundingClientRect(); // 캔버스 기준 좌표
            const point = {x: event.clientX - rect.left, y: event.clientY - rect.top};

            let closestLine = null;
            let minDistSq = 10 * 10;
            const lines = tradeLinesRef.current;
            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];
                const distSq = distToSegmentSquared(point, {x: line.x1, y: line.y1}, {x: line.x2, y: line.y2});
                if (distSq < minDistSq) {
                    minDistSq = distSq;
                    closestLine = line;
                }
            }

            hoverPosRef.current = point;
            if (closestLine) {
                if (hoveredTradeRef.current === closestLine.trade) {
                    placeTooltip();
                } else {
                    setHover(closestLine.trade);
                }
            } else {
                setHover(null);
            }
        };

        const handleMouseMove = (event: MouseEvent) => {
            lastEvent = event;
            if (!frame) {
                frame = requestAnimationFrame(update);
            }
        };
        const handleMouseLeave = () => {
            lastEvent = null;
            if (frame) {
                cancelAnimationFrame(frame);
                frame = 0;
            }
            setHover(null);
        };

        container.addEventListener('mousemove', handleMouseMove);
        container.addEventListener('mouseleave', handleMouseLeave);

        // 거래 선을 누르면 거래 메뉴, 빈 곳을 누르면 표시 해제
        const offClick = onStillClick(container, event => {
            const trade = hoveredTradeRef.current;
            if (trade) {
                openTradeMenu(Number(trade["거래 번호"]), event.clientX, event.clientY, 'Chart');
            } else {
                onUnmark();
            }
        });

        return () => {
            offClick();
            container.classList.remove('on-trade');
            container.removeEventListener('mousemove', handleMouseMove);
            container.removeEventListener('mouseleave', handleMouseLeave);
            if (frame) {
                cancelAnimationFrame(frame);
            }
        };
    }, [containerRef, placeTooltip, onUnmark]);

    // 거래가 바뀌면 그리기 전에(같은 프레임) 크기를 재서 위치 잡음
    useLayoutEffect(() => {
        if (hoveredTrade) {
            placeTooltip();
        }
    }, [hoveredTrade, placeTooltip]);

    // 타임프레임이 바뀌면 거래 선이 옮겨 가므로 떠 있던 툴팁을 거둠 (마우스를 움직이면 다시 찾음)
    useLayoutEffect(() => {
        hoveredTradeRef.current = null;
        containerRef.current?.classList.remove('on-trade');
        setHoveredTrade(null);
    }, [candleInterval, containerRef]);

    // 컴포넌트 정의 시 초기화 코드 추가
    useEffect(() => {
        renderedTradeNumbers.current.clear();

        // 컴포넌트 언마운트 시 정리
        return () => {
            renderedTradeNumbers.current.clear();
        };
    }, []);

    // 차트가 초기화될 때 마커를 확실히 그리기 위한 useEffect
    useEffect(() => {
        if (!chart || !mainSeries) return;

        // 약간의 지연 후 마커 그리기 (차트 초기화 완료 후)
        const timer = setTimeout(() => {
            canvasNeedsUpdateRef.current = true;
            drawMarkers();
        }, 300);

        return () => {
            clearTimeout(timer);
        };
    }, [chart, mainSeries, drawMarkers]);

    return (
        <>
            <canvas
                ref={overlayCanvasRef}
                style={{
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    width: '100%',
                    height: '100%',
                    pointerEvents: 'none',
                    zIndex: 100
                }}
            />
            {/* 거래 툴팁: 앱 공통 차트 값 툴팁(.bb-ctip) — 머리(거래 번호 · 방향) → 두 열의 이름 · 값 */}
            {hoveredTrade && (() => {
                const trade = hoveredTrade.trade;
                const direction = String(trade["진입 방향"] ?? "");
                const entries = Object.entries(trade).filter(([key]) =>
                    key !== "거래 번호" && key !== "심볼 이름" && key !== "진입 방향");
                const mid = Math.ceil(entries.length / 2);

                const toneOf = (key: string, value: any): string => {
                    const n = typeof value === 'number' ? value : parseFloat(String(value).replace(/,/g, ''));
                    if (isNaN(n)) {
                        return '';
                    }
                    if (TIP_SIGNED_KEYS.has(key)) {
                        return n === 0 ? '' : (n > 0 ? 'up' : 'dn');
                    }
                    if (key === "현재 자금") {
                        const initialBalance = processedDataRef.current.initialBalance;
                        return initialBalance === null ? '' : (n >= initialBalance ? 'up' : 'dn');
                    }
                    if (key === "최고 자금") {
                        return 'up';
                    }
                    if (key === "드로우다운" || key === "최고 드로우다운") {
                        return n === 0 ? 'up' : 'dn';
                    }
                    return '';
                };

                const renderColumn = (list: [string, any][]) => list.map(([key, value]) => {
                    let displayValue = formatValue(value as string | number, key, pricePrecision, config, symbol);
                    if ((key === "진입 시각" || key === "청산 시각") && typeof value === 'string' && value !== '-') {
                        const date = new Date(value);
                        if (!isNaN(date.getTime())) {
                            displayValue = `${value} (${DAYS[date.getDay()]})`;
                        }
                    }

                    return (
                        <React.Fragment key={key}>
                            <div className="bb-ctip-r">
                                <span>{key}</span>
                                <strong className={toneOf(key, value)}>{displayValue}</strong>
                            </div>
                            {TIP_DIVIDER_KEYS.has(key) && <div className="bb-ctip-sep"/>}
                        </React.Fragment>
                    );
                });

                return (
                    <div
                        key={trade["거래 번호"]}
                        ref={tooltipRef}
                        className="bb-ctip tm-tip"
                        // 위치는 placeTooltip이 DOM에 직접 씀 (React가 덮어쓰지 않게 style 없음)
                    >
                        <div className="bb-ctip-h">
                            <b>거래 #{Number(trade["거래 번호"]).toLocaleString('en-US')}</b>
                            {direction && (
                                <span className={direction === "매수" ? "tm-dir up" : "tm-dir dn"}>{direction}</span>
                            )}
                        </div>
                        <div className="tm-cols">
                            <div className="bb-ctip-b">{renderColumn(entries.slice(0, mid))}</div>
                            <div className="tm-col-sep"/>
                            <div className="bb-ctip-b">{renderColumn(entries.slice(mid))}</div>
                        </div>
                        <div className="bb-ctip-go">클릭해서 이동</div>
                    </div>
                );
            })()}
        </>
    );
};

export default TradeMarkers;
