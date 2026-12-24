import React, {useCallback, useEffect, useRef, useState} from 'react';
import {flushSync} from 'react-dom';
import {useWebSocket} from '../Server/WebSocketContext';
import ServerAlert from '../Server/ServerAlert';
import {createChart, CrosshairMode, IChartApi, LineStyle, MismatchDirection} from 'lightweight-charts';
import {attachPriceAxisShrink} from '@/Components/Common/ChartAxis';
import IndicatorSeriesContainer from './IndicatorSeriesContainer';
import TimeSlider from "./TimeSlider";
import TopInfo from "./TopInfo";
import TimeAxisTooltip from "./TimeAxisTooltip.tsx";
import PriceAxisTooltip from "./PriceAxisTooltip";
import TradeMarkers from "./TradeMarkers";
import CandleStickRenderer, {CandleData} from './CandleStickRenderer';
import Calendar from './Calendar';
import {type BarRange, type ChartPlace, fills, overrun, placeOf, rangeOf, timeAt} from './ChartPlace';
import {timeframeSeconds} from '@/Components/Common/Timeframe';
import LoadingSpinner from '@/Components/Common/LoadingSpinner';
import type {TradeSpot} from '@/Components/Common/TradeLink';
import NoDataMessage from '@/Components/Common/NoDataMessage';
import '@/Components/Common/LoadingSpinner.css';
import {ChartDataResponse, ChartMeta, fetchChartData, fetchChartMeta, lowerIndexByTime, withEnds} from './ChartDataClient';

// 메인 차트 stretchFactor 계산 (페인 개수에 따라 변화)
// 페인 1개: 메인 75%, 페인 25% -> stretchFactor 비율 3:1
// 페인 2개: 메인 60%, 페인 20%, 페인 20% -> stretchFactor 비율 3:1:1
function calculateMainChartStretchFactor(paneCount: number): number {
    // 메인 차트 비율 계산 (기존 로직 유지)
    const ratio = 0.3 + 0.45 * Math.exp(-0.237 * (paneCount - 1));

    // 추가 페인 하나당 비율
    const paneRatio = (1 - ratio) / paneCount;

    // stretchFactor는 상대적 비율이므로, 메인차트/페인 비율을 반환
    return ratio / paneRatio;
}

export interface IndicatorDataPoint {
    time: number;
    value: number | null;
}

type IndicatorDataMap = Record<string, IndicatorDataPoint[]>;

function candleTime(candle: CandleData): number {
    return Number(candle.time);
}

// 그리기 n번 뒤
const frames = async (n: number) => {
    for (let i = 0; i < n; i++) {
        await new Promise(requestAnimationFrame);
    }
};

function isStrictlyIncreasing(data: { time: any }[]): boolean {
    for (let i = 1; i < data.length; i++) {
        if (!(Number(data[i].time) > Number(data[i - 1].time))) {
            return false;
        }
    }

    return true;
}

function normalizeCandleData(data: CandleData[]): CandleData[] {
    // 서버 응답은 이미 시간 순 · 중복 없음 → 확인만 하고 복사 · 정렬 생략
    if (isStrictlyIncreasing(data)) {
        return data;
    }

    const sorted = [...data].sort((a, b) => candleTime(a) - candleTime(b));
    const deduped: CandleData[] = [];
    let lastTime: number | null = null;

    sorted.forEach(candle => {
        const time = candleTime(candle);

        if (lastTime === time) {
            deduped[deduped.length - 1] = candle;
        } else {
            deduped.push(candle);
            lastTime = time;
        }
    });

    return deduped;
}

// 시간 순 배열을 앞/뒤로 이어 붙임 (겹치는 구간은 새 데이터 우선, 전체 재정렬 없음)
function appendByTime<T extends { time: any }>(cache: T[], incoming: T[]): T[] {
    if (incoming.length === 0) {
        return cache;
    }

    const firstNew = Number(incoming[0].time);
    let keep = cache.length;
    while (keep > 0 && Number(cache[keep - 1].time) >= firstNew) {
        keep--;
    }

    return (keep === cache.length ? cache : cache.slice(0, keep)).concat(incoming);
}

function prependByTime<T extends { time: any }>(cache: T[], incoming: T[]): T[] {
    if (incoming.length === 0) {
        return cache;
    }

    const lastNew = Number(incoming[incoming.length - 1].time);
    let skip = 0;
    while (skip < cache.length && Number(cache[skip].time) <= lastNew) {
        skip++;
    }

    return incoming.concat(skip === 0 ? cache : cache.slice(skip));
}

// 시각 범위 [from, to] 밖을 잘라냄 (정렬된 배열)
function clipByTime<T extends { time: any }>(data: T[], from: number, to: number): T[] {
    let a = 0, b = data.length;
    while (a < b && Number(data[a].time) < from) {
        a++;
    }
    while (b > a && Number(data[b - 1].time) > to) {
        b--;
    }

    return a === 0 && b === data.length ? data : data.slice(a, b);
}

// 시간 순 배열에서 시각 t 이상이 처음 나오는 위치
function lowerBoundTime(data: { time: any }[], t: number): number {
    let lo = 0, hi = data.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (Number(data[mid].time) < t) {
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }

    return lo;
}

// 받은 데이터는 메모리(뱅크)에 두고 차트에는 보는 곳 주변 창만 올림
//   차트 라이브러리는 시리즈에 setData할 때마다 시간축 전체를 다시 정렬 · 계산 → 비용이 "올려 둔 봉 수"에 비례 (바뀐 양과 무관)
//   창이 3만 봉이면 시리즈 하나에 30ms 안팎이라 끄는 중 이어 붙이면 끊김 → 창을 보이는 봉 + 양쪽 여유로 작게 유지
//   여유(한쪽): 화면 폭만큼, 최소 1500봉. 끝까지 여유가 절반 아래로 줄면 창을 옮김 (메모리에서, 시리즈 하나씩 프레임마다)
const MIN_REACH_BARS = 1500;

// 메모리에 받아 두는 최대 봉 수 (넘치면 보는 곳에서 먼 쪽부터 버림)
const BANK_MAX_BARS = 60000;

// 앞뒤로 더 받을 때 한 번에 받는 파일 수 (파일당 약 1만 봉) · 메모리 끝까지 이만큼 남으면 미리 받음
const EXTEND_FILES = 1;
const EXTEND_BARS = 10000 * EXTEND_FILES;

// 처음 · 점프 로딩 파일 수: 처음은 앞 3개, 점프는 목표 파일 + 앞뒤 1개씩
const WINDOW_LOAD_FILES = 3;

// 이동: 전략의 타임프레임은 목표 시각이 든 파일 + 앞뒤 1개씩, 그 밖에는 목표 시각의 양쪽으로 bars개씩 (도착 후 양쪽으로 바로 스크롤 가능)
const JUMP_BARS = 5000;
const requestAround = (time: number, bars: number) => ({
    type: 'around',
    referenceTime: Math.round(time),
    before: (WINDOW_LOAD_FILES - 1) / 2,
    after: (WINDOW_LOAD_FILES - 1) / 2,
    bars
});

// 앞뒤로 더 받지 못했을 때 다시 받아 보기까지 · 이어진 실패로 보고 다시 알리지 않는 사이 (ms)
const RETRY_MS = 10000;
const FAILING_MS = 60000;

// 시간축 맨 끝 번호를 찾을 때 쓰는 먼 미래 시각 (가장 가까운 번호 = 마지막 번호)
const FAR_FUTURE_TIME = 4e9;

// 한 번에 전부 올리는 파일 수 상한 (파일당 약 1만 봉 → 이하면 처음부터 전체 로딩)
const FULL_LOAD_MAX_FILES = 15;

// 심볼을 바꿨다 돌아와도 받아 둔 구간 · 보던 위치를 그대로 쓰도록 보관 (앱 실행 중에만, 메모리)
//   키: 결과 · 버전 · 심볼 · 타임프레임 · 지표 목록. 전체 봉 수가 상한을 넘으면 오래 안 본 심볼부터 버림
interface ChartBank {
    bars: CandleData[];
    ind: IndicatorDataMap;
}

interface OpenedBars {
    bank: ChartBank; // 메모리에 받아 둔 전체
    meta: ChartMeta | null;
}

interface ChartSnapshot extends OpenedBars {
    candles: CandleData[]; // 차트에 올라가 있던 창
    indicators: IndicatorDataMap;
    range: BarRange | null;
}

// 자리를 잡아 연 창
interface ChartView extends ChartSnapshot {
    range: BarRange;
    asked: ChartPlace;      // 보려던 자리 (데이터가 짧으면 range는 거기서 밀림)
}

const chartSnapshots = new Map<string, ChartSnapshot>();
const SNAPSHOT_MAX_BARS = 300000; // 1분봉 꽉 찬 메모리 5개 · 1시간봉 심볼 약 5개

function saveChartSnapshot(key: string, snap: ChartSnapshot) {
    chartSnapshots.delete(key);
    chartSnapshots.set(key, snap);

    let total = 0;
    chartSnapshots.forEach(v => {
        total += v.bank.bars.length;
    });

    for (const [k, v] of chartSnapshots) {
        if (total <= SNAPSHOT_MAX_BARS || k === key) {
            break;
        }

        total -= v.bank.bars.length;
        chartSnapshots.delete(k);
    }
}

// 차트에 그리는 지표 이름
const plottedIndicators = (config: any): string[] => (config?.['지표'] || [])
    .filter((i: any) => i['플롯']?.['플롯 종류'] !== '비활성화' && i['데이터 경로'])
    .map((i: any) => i['지표 이름']);

// 보관 키: 결과 · 버전 · 심볼 · 타임프레임 · 켜진 지표 목록
function chartSnapshotKey(result: string, resultVersion: number, symbol: string, timeframe: string, config: any): string {
    return `${result}|${resultVersion}|${symbol}|${timeframe}|${plottedIndicators(config).join(',')}`;
}

function takeChartSnapshot(key: string): ChartSnapshot | null {
    const snap = chartSnapshots.get(key);
    if (!snap) {
        return null;
    }

    // 최근 사용으로 갱신
    chartSnapshots.delete(key);
    chartSnapshots.set(key, snap);

    return snap;
}

// 지표를 봉과 같은 시각 범위로 자름
function clipIndicators(ind: IndicatorDataMap, bars: CandleData[]): IndicatorDataMap {
    const out: IndicatorDataMap = {};
    if (bars.length === 0) {
        return out;
    }

    const from = candleTime(bars[0]);
    const to = candleTime(bars[bars.length - 1]);
    Object.entries(ind).forEach(([name, data]) => {
        out[name] = clipByTime(data, from, to);
    });

    return out;
}

// 받아 둔 봉에서 보던 자리를 여는 창 · 화면 범위. 화면을 채우지 못하면 null (loose: 그래도 엶)
function openAt({bank, meta}: OpenedBars, timeframe: string, place: ChartPlace, loose = false): ChartView | null {
    const range = rangeOf(bank.bars, meta, timeframeSeconds(timeframe), place);
    if (!loose && !fills(bank.bars, meta, range)) {
        return null;
    }

    const margin = Math.round(Math.max(MIN_REACH_BARS, place.bars) * 1.5);
    const start = Math.max(0, Math.min(bank.bars.length - 1, Math.floor(range.from) - margin));
    const candles = bank.bars.slice(start, Math.max(start + 1, Math.ceil(range.to) + margin));

    return {
        bank, meta, candles, indicators: clipIndicators(bank.ind, candles),
        range: {from: range.from - start, to: range.to - start},
        asked: place
    };
}

// 심볼마다 마지막으로 보던 타임프레임 · 자리: 다른 심볼에서 타임프레임을 바꾸고 돌아와도 보던 곳을 엶
const lastViews = new Map<string, { timeframe: string; asked: ChartPlace }>();

const chartViewKey = (result: string, resultVersion: number, symbol: string) => `${result}|${resultVersion}|${symbol}`;

// 받지 않고 바로 열 수 있는 창 · 위치 (보관해 둔 구간이 없거나 마지막으로 보던 자리가 그 구간 밖이면 null)
function takeOpenable(key: string, viewKey: string, timeframe: string): ChartSnapshot | null {
    const snap = takeChartSnapshot(key);
    const last = lastViews.get(viewKey);

    return !snap || !last || last.timeframe === timeframe ? snap : openAt(snap, timeframe, last.asked);
}

// 차트 글꼴 · 색 (앱 공통 토큰과 같은 값, 자금 곡선과 동일)
const CHART_FONT = "Geist, Pretendard, 'Noto Sans KR', system-ui, sans-serif";
const CHART_TEXT = '#9d9da7';
const CHART_LINE = 'rgba(255, 255, 255, 0.07)';
const CHART_CROSSHAIR = 'rgba(255, 255, 255, 0.28)';

const Chart: React.FC<{
    symbol: string;
    timeframe: string;              // 고른 타임프레임
    tradingTimeframe: string;       // 전략의 타임프레임 (트레이딩 바)
    onTimeframeChange: (timeframe: string) => void;
    onTimeframeLoading: (loading: boolean) => void;
    priceStep: number;
    pricePrecision: number;
    config: any;
    result: string;
    resultVersion: number;
    onChartLoaded?: () => void;
    picked?: TradeSpot | null;      // 다른 화면에서 고르고 넘어온 거래
    onArrive?: () => void;          // 그 거래로 옮겼음
}> = ({
          symbol,
          timeframe,
          tradingTimeframe,
          onTimeframeChange,
          onTimeframeLoading,
          priceStep,
          pricePrecision,
          config,
          result,
          resultVersion,
          onChartLoaded,
          picked,
          onArrive
      }) => {
    const chartContainerRef = useRef<HTMLDivElement>(null);
    const chartRef = useRef<IChartApi | null>(null);
    const candleStickRendererRef = useRef<CandleStickRenderer | null>(null);
    const {ws} = useWebSocket();

    // 차트에 올려 둔 봉의 타임프레임. 다른 것을 고르면 다 받을 때까지 그대로 두었다가 한 번에 바꿈 ('타임프레임 바꾸기' 참고)
    const [shown, setShown] = useState(timeframe);
    const shownRef = useRef(shown);
    const secondsPerBar = timeframeSeconds(shown);

    // 심볼 탭 전환 관련 언마운트 플래그 추가
    const isUnmountingRef = useRef<boolean>(false);

    // 캔들 데이터 관련 상태 및 ref
    // 자식(슬라이더 · 정보칸 · 마커 · 툴팁)이 보는 캔들 구간: 참조로 넘기고 버전으로 다시 그리게 함
    //   (9만 봉 배열을 props로 넘기면 React 개발 모드가 렌더마다 배열 전체를 비교해 점프 · 추가 로딩 때 1초가량 멈춤)
    const candleViewRef = useRef<CandleData[]>([]);
    const [candleVersion, setCandleVersion] = useState(0);
    const setCandleStickData = useCallback((data: CandleData[]) => {
        candleViewRef.current = data;
        setCandleVersion(v => v + 1);
    }, []);
    const dataCacheRef = useRef<CandleData[]>([]);
    const loadedFromRef = useRef<number | null>(null);
    const loadedToRef = useRef<number | null>(null);
    const pendingRequestRef = useRef<boolean>(false);
    const requestIdRef = useRef<number>(0);
    const latestRequestIdRef = useRef<number | null>(null);
    const initialRangeRestorePendingRef = useRef<boolean>(false);
    const initialRenderFinalizePendingRef = useRef<boolean>(false);
    const initialRangeScheduledPassDoneRef = useRef<boolean>(false);
    const postSpinnerRangeRestorePendingRef = useRef<boolean>(false);

    // 지표 데이터 관련
    const pendingIndicatorRequestsRef = useRef<{ [key: string]: boolean }>({});
    const candleDataUpdatedRef = useRef<boolean>(false);
    // 지표 데이터 지도도 참조 + 버전으로 넘김 (큰 배열 props 비교 비용 회피, 캔들과 같은 이유)
    const indicatorMapRef = useRef<IndicatorDataMap>({});
    const [indicatorVersion, setIndicatorVersion] = useState(0);
    const setIndicatorDataMap = useCallback((m: IndicatorDataMap) => {
        indicatorMapRef.current = m;
        setIndicatorVersion(v => v + 1);
    }, []);

    // 차트 표시 관련
    const [isLoading, setIsLoading] = useState(true);
    const [hasError, setHasError] = useState(false);
    const [showSpinner, setShowSpinner] = useState(true);
    // 받아 둔 구간으로 다시 여는 경우: 스피너 · 대기 · 페이드 없이 준비되는 즉시 표시
    const [instantRestore] = useState(() => takeOpenable(
        chartSnapshotKey(result, resultVersion, symbol, timeframe, config), chartViewKey(result, resultVersion, symbol), timeframe
    ) !== null);
    const [isCandleReady, setIsCandleReady] = useState(false);
    const [chartVisible, setChartVisible] = useState(true);
    const [showNoDataMessage, setShowNoDataMessage] = useState(false);
    const [errorType, setErrorType] = useState<'candlestick' | 'indicator' | 'general'>('general');

    // 차트 초기화 완료 여부를 상태로 관리
    const [isChartInitialized, setIsChartInitialized] = useState(false);

    // 캔들스틱 시리즈 초기화 완료 여부
    const [isCandleSeriesReady, setIsCandleSeriesReady] = useState(false);

    // 데이터 로딩 요청 실패 횟수 추적
    const requestFailCountRef = useRef<number>(0);
    const MAX_RETRY_COUNT = 3;

    // 타임아웃 처리를 위한 타이머 (전략의 타임프레임이 아니면 바이낸스 요청 한도가 풀리기를 1분까지 기다릴 수 있음)
    const timeoutTimerRef = useRef<NodeJS.Timeout | null>(null);
    const timeoutOf = (name: string) => name === tradingTimeframe ? 30000 : 90000;

    // 시세를 받지 못한 이유 알림 (다시 뜰 때마다 id가 바뀜)
    const [notice, setNotice] = useState({id: 0, text: '', on: false});
    const notify = (text: string) => setNotice(prev => ({id: prev.id + 1, text, on: true}));
    // 앞뒤로 더 받기에 마지막으로 실패한 시각: 잠시 뒤에 스스로 다시 받음 (이어서 실패해도 알림은 처음 한 번만)
    const failedAtRef = useRef(-Infinity);

    // 지표 요청 중인지 추적하는 플래그 추가
    const indicatorRequestInProgressRef = useRef<boolean>(false);

    // 최신 isLoading 상태를 추적하는 ref
    const isLoadingRef = useRef<boolean>(true);

    // 현재 요청 타입을 추적하는 ref 추가 (date 타입일 때 데이터 초기화 위함)
    const currentRequestTypeRef = useRef<string | null>(null);

    // TimeSlider 잠금 상태를 관리하는 state 추가
    const [isTimeSliderLocked, setIsTimeSliderLocked] = useState(true);

    // TimeSlider로 이동할 목표 시각을 관리하는 state 추가
    const [targetTime, setTargetTime] = useState<number | undefined>(undefined);

    // 달력 이동 완료 여부를 추적하는 ref 추가
    const calendarMoveCompletedRef = useRef<boolean>(false);

    // 달력 표시 상태 관리
    const [showCalendar, setShowCalendar] = useState(false);

    // 달력 선택 정보를 저장하는 상태
    const [calendarLastSelectedDate, setCalendarLastSelectedDate] = useState<Date | null>(null);
    const [calendarLastSelectedTime, setCalendarLastSelectedTime] = useState<string>('00:00');

    // 달력이 처음 열리는 것인지 추적 (true면 첫 데이터 포인트 시각 사용)
    const [isCalendarFirstOpen, setIsCalendarFirstOpen] = useState(true);

    // 캘린더 이동 중 로딩 상태 관리
    const [isCalendarLoading, setIsCalendarLoading] = useState(false);

    // stretchFactor 설정 여부 추적
    const stretchFactorSetRef = useRef<boolean>(false);

    // 심볼 캔들 데이터의 전체 기간 (타임슬라이더 범위 · 앞뒤 로딩 끝 판정)
    const metaRef = useRef<ChartMeta | null>(null);
    const [chartMeta, setChartMeta] = useState<ChartMeta | null>(null);

    // 지표별로 현재 캔들 구간(차트에 올린 창)에 맞춘 데이터
    const indicatorCacheRef = useRef<IndicatorDataMap>({});

    // 메모리에 받아 둔 전체 (창은 이 안의 연속 구간). 달력은 이 범위 안이면 받지 않고 바로 이동
    const bankRef = useRef<ChartBank>({bars: [], ind: {}});
    const bankBarsRef = useRef<CandleData[]>([]);
    // 받아 둔 전체의 처음 · 끝 시각 (타임슬라이더의 밝은 띠)
    const [bankRange, setBankRange] = useState<{ from: number; to: number } | null>(null);
    const setBank = (bank: ChartBank) => {
        bankRef.current = bank;
        bankBarsRef.current = bank.bars;

        const from = bank.bars.length > 0 ? Number(bank.bars[0].time) : null;
        const to = bank.bars.length > 0 ? Number(bank.bars[bank.bars.length - 1].time) : null;
        setBankRange(prev => {
            if (from === null || to === null) {
                return null;
            }

            return prev && prev.from === from && prev.to === to ? prev : {from, to};
        });
    };
    // 보관해 둔 구간으로 되살릴 때 쓸 메모리 (처음 로딩 응답 처리에서 적용)
    const restoreBankRef = useRef<ChartBank | null>(null);
    // 점프로 받은 구간에서 창을 잡을 기준 시각
    const jumpTargetRef = useRef<number | null>(null);
    // 창 옮기기 확인 · 창 밖(메모리 안) 시점으로 바로 옮기기 (초기화 useEffect 안에서 정의)
    const windowCheckRef = useRef<(() => void) | null>(null);
    const ensureWindowAroundRef = useRef<((timestamp: number) => void) | null>(null);
    // 데이터를 바꾼 뒤 화면 위치 보정이 아직 그려지지 않은 동안 (마커 오버레이가 그사이 어긋난 위치로 그리지 않게)
    const viewSettlingRef = useRef<{ until: number; from: number } | null>(null);
    // 화면 위치를 그 자리에서 bars만큼 옮김 (초기화 useEffect 안에서 정의). 끄는 중 등 못 옮기면 false
    const shiftViewNowRef = useRef<((bars: number) => boolean) | null>(null);
    const shiftViewNow = useCallback((bars: number) => shiftViewNowRef.current?.(bars) ?? false, []);
    // 차트 봉 번호 − 메모리 봉 번호: 차트 캔들 시리즈에 지금 올라가 있는 첫 봉 (없으면 마지막 봉)이 차트 몇 번 · 메모리 몇 번인지
    //   창을 옮길 때 캔들 시리즈가 먼저 바뀌고 창 기록(dataCacheRef)은 몇 프레임 뒤에 바뀜 → 차트에 실제로 있는 봉으로 잡음
    const bankOffset = useCallback((): number | null => {
        const chart = chartRef.current;
        const series = window.mainSeries;
        const bank = bankRef.current.bars;
        if (!chart || !series || bank.length === 0) {
            return null;
        }

        for (const direction of [MismatchDirection.NearestRight, MismatchDirection.NearestLeft]) {
            const bar = series.dataByIndex(direction === MismatchDirection.NearestRight ? -1e9 : 1e9, direction);
            if (!bar) {
                continue;
            }

            const time = Number(bar.time);
            const index = chart.timeScale().timeToIndex(bar.time, false);
            const at = lowerBoundTime(bank, time);
            if (index !== null && at < bank.length && Number(bank[at].time) === time) {
                return Number(index) - at;
            }
        }

        return null;
    }, []);

    // 시각 → 차트 봉 번호 (정수). 차트에 올린 창 밖 시각이어도 창이 바뀌는 것과 무관하게 같은 시각은 같은 자리
    //   (거래 선 끝점이 창 밖이면 창 끝 봉에 붙여 그려, 창을 옮길 때마다 같은 선의 기울기 · 위치가 바뀌던 문제)
    //   창 밖이지만 메모리에 있으면 그 사이 봉 수로 정확히, 메모리 밖이면 봉 간격으로 늘려 잡음
    //   봉 안의 시각은 그 봉 (시작 시각이 그 시각 이하인 마지막 봉)
    const timeToLogical = useCallback((t: number): number | null => {
        const bank = bankRef.current.bars;
        const offset = Number.isFinite(t) ? bankOffset() : null;
        if (offset === null) {
            return null;
        }

        const first = Number(bank[0].time);
        const last = Number(bank[bank.length - 1].time);
        let index: number;
        if (t < first) {
            index = Math.floor((t - first) / secondsPerBar);
        } else if (t >= last) {
            index = bank.length - 1 + Math.floor((t - last) / secondsPerBar);
        } else {
            index = lowerBoundTime(bank, t);
            if (Number(bank[index].time) > t) {
                index--;
            }
        }

        return offset + index;
    }, [secondsPerBar, bankOffset]);

    // 화면에 잡은 자리: 보려던 자리 · 그때의 오른쪽 끝 시각 · 보인 봉 수 · 차트 너비
    const settledRef = useRef<{ asked: ChartPlace; right: number; bars: number; width: number } | null>(null);
    const settle = useCallback((asked: ChartPlace | null, bars: CandleData[], range: BarRange) => {
        settledRef.current = asked && {
            asked,
            right: timeAt(bars, timeframeSeconds(shownRef.current), range.to),
            bars: range.to - range.from,
            width: chartRef.current?.timeScale().width() ?? 0
        };
    }, []);

    // 지금 보는 자리 (seen). 자리를 잡은 뒤로 화면을 움직이지 않았으면 asked는 그때 보려던 자리 그대로
    //   (1시간 → 1개월 → 1시간처럼 데이터가 짧아 밀렸다가 돌아와도 제자리)
    //   차트 너비(가격 축 · 창 크기)가 달라지면 보이는 봉 수 · 가운데가 바뀌므로 오른쪽 끝 · 봉 간격으로 견줌
    const placeNow = (): { seen: ChartPlace; asked: ChartPlace } | null => {
        const timeScale = chartRef.current?.timeScale();
        const lr = timeScale?.getVisibleLogicalRange();
        const offset = bankOffset();
        if (!timeScale || !lr || offset === null) {
            return null;
        }

        const bars = bankRef.current.bars;
        const step = timeframeSeconds(shownRef.current);
        const range = {from: lr.from - offset, to: lr.to - offset};
        const seen = placeOf(bars, metaRef.current, step, range);
        const settled = settledRef.current;
        const wider = settled ? timeScale.width() / settled.width : 1;
        const still = settled && Math.abs(timeAt(bars, step, range.to) - settled.right) < step &&
            Math.abs(settled.bars * wider / seen.bars - 1) < 0.02;

        return {seen, asked: still ? {...settled.asked, bars: settled.asked.bars * wider} : seen};
    };

    // 응답 처리 · 타임프레임 바꾸기 함수 (초기화 useEffect 안에서 정의 — 심볼 · 결과에 묶임)
    const processResponseRef = useRef<((msg: ChartDataResponse) => void) | null>(null);
    const swapBarsRef = useRef<((name: string, view: ChartView) => void) | null>(null);

    // 구간을 이어 붙이는 동안 가장자리 감지가 중간 상태를 보고 다시 요청하지 않도록
    const suppressEdgeRef = useRef<boolean>(false);

    // 보관해 둔 구간으로 되살릴 때 보던 위치 (첫 화면 위치 대신 적용)
    const removeInteractionRef = useRef<(() => void) | null>(null);
    const restoreRangeRef = useRef<BarRange | null>(null);
    const restorePlaceRef = useRef<ChartPlace | null>(null);

    // 에러 상태 (정리 시 보관 여부 판단용)
    const hasErrorRef = useRef<boolean>(false);
    hasErrorRef.current = hasError;

    // 가장자리 재확인 (이어 붙인 뒤에도 아직 끝 근처면 연달아 불러오도록)
    const edgeCheckRef = useRef<(() => void) | null>(null);
    // 끝 근처 확인은 차트가 새 화면 위치를 그린 뒤에: 차트 라이브러리는 화면 위치 지정을 다음 그리기 때 적용해
    //   지정 직후 읽으면 옛 위치가 나옴 (점프 직후 옛 위치 [-99, 1]을 읽고 쓸데없이 과거 쪽을 받던 원인)
    //   그리기 콜백은 지정할 때 먼저 등록되므로 그 뒤에 등록한 이 콜백이 같은 프레임에서 그다음에 돎
    const scheduleEdgeCheck = useCallback(() => {
        requestAnimationFrame(() => edgeCheckRef.current?.());
    }, []);
    // 타임슬라이더를 끄는 중인지: 그동안은 이어 붙이기를 받지도 반영하지도 않음
    const sliderDraggingRef = useRef(false);
    const handleSliderDragging = useCallback((dragging: boolean) => {
        sliderDraggingRef.current = dragging;
        if (!dragging) {
            // 놓았는데 구간 안이면 끝 근처인지 다시 확인 (밖이면 점프 요청이 이미 나가 있어 무시됨)
            scheduleEdgeCheck();
        }
    }, []);

    // 마우스 오른쪽 클릭 이벤트 핸들러
    const handleContextMenu = useCallback((e: React.MouseEvent) => {
        e.preventDefault(); // 기본 컨텍스트 메뉴 방지
        setShowCalendar(true);
    }, []);

    // 다른 구간을 받아 옮기는 중 · 가격 축이나 페인 경계를 끄는 중인지 (그동안은 타임프레임을 바꾸지 않음)
    const movingRef = useRef(false);
    const resizingRef = useRef(false);

    // 캘린더 로딩 상태 제어 콜백
    const handleCalendarLoadingStart = useCallback(() => {
        movingRef.current = true;
        setIsCalendarLoading(true);
    }, []);

    const handleCalendarLoadingEnd = useCallback(() => {
        movingRef.current = false;
        setIsCalendarLoading(false);
        // 옮기는 중에는 끝 근처 확인을 건너뛰었으므로 목표 위치에서 한 번 확인
        scheduleEdgeCheck();
    }, [scheduleEdgeCheck]);

    const applyInitialVisibleRange = useCallback(() => {
        if (!chartRef.current || dataCacheRef.current.length === 0) {
            return;
        }

        // 보관해 둔 구간으로 되살린 경우: 첫 화면 대신 보던 위치
        if (restoreRangeRef.current) {
            chartRef.current.timeScale().setVisibleLogicalRange(restoreRangeRef.current);
            settle(restorePlaceRef.current, dataCacheRef.current, restoreRangeRef.current);
            return;
        }

        const firstPointIndex = 0;
        const visibleBars = Math.floor((chartRef.current.timeScale().width() / 10) * 0.8);

        chartRef.current.timeScale().setVisibleLogicalRange({
            from: firstPointIndex - Math.floor(visibleBars / 2),
            to: firstPointIndex + Math.floor(visibleBars / 2)
        });
    }, [settle]);

    const finishChartLoading = useCallback(() => {
        if (isLoadingRef.current) {
            setIsLoading(false);
            isLoadingRef.current = false;
        }
    }, []);

    // 지표 페인 생성 완료 콜백
    const handlePanesCreated = useCallback((paneCount: number) => {
        if (!chartRef.current) {
            return;
        }

        // 1. stretchFactor 설정 (페인이 추가된 경우)
        // paneCount는 메인 페인을 제외한, 추가된 페인의 수
        if (paneCount > 0 && !stretchFactorSetRef.current) {
            const panes = chartRef.current.panes();

            // 페인이 2개 이상일 때만 높이 비율 조정 (메인 페인 + 추가 페인)
            if (panes.length > 1) {
                // 메인 차트의 stretchFactor 계산 (paneCount는 추가 페인 개수)
                const mainStretchFactor = calculateMainChartStretchFactor(paneCount);

                // 메인 차트 (pane 0) stretchFactor 설정
                panes[0].setStretchFactor(mainStretchFactor);

                // 나머지 페인들은 기본값 1 유지 (균등 분배)
                for (let i = 1; i < panes.length; i++) {
                    panes[i].setStretchFactor(1);
                }
            }
            stretchFactorSetRef.current = true;
        }

        // 2. 메인 캔들 시리즈 생성
        // 지표들이 다 그려진 후 메인 캔들 시리즈 생성 (Z-Index 최상위 보장)
        if (candleStickRendererRef.current) {
            // 이미 생성되어 있어도 안전 (내부 체크) - 하지만 여기서 호출로 순서 보장
            candleStickRendererRef.current.initMainSeries();

            // 데이터 업데이트
            if (dataCacheRef.current.length > 0) {
                candleStickRendererRef.current.updateData(dataCacheRef.current);
            }
        }

        if (initialRangeRestorePendingRef.current) {
            applyInitialVisibleRange();
            initialRangeRestorePendingRef.current = false;
        }

        if (initialRenderFinalizePendingRef.current) {
            if (initialRangeScheduledPassDoneRef.current) {
                initialRenderFinalizePendingRef.current = false;
                postSpinnerRangeRestorePendingRef.current = true;
                finishChartLoading();
            }
            return;
        }

        // 3. 로딩 상태 해제
        finishChartLoading();

    }, [applyInitialVisibleRange, finishChartLoading]);

    // 특정 시각으로 차트 이동
    const moveToTimestamp = useCallback((timestamp: number) => {
        if (!chartRef.current || dataCacheRef.current.length === 0) return;

        // 창 밖이지만 메모리에 있는 시점이면 그 주변으로 창을 먼저 바꿈 (받지 않고 바로)
        ensureWindowAroundRef.current?.(timestamp);

        // 달력 이동 시작 플래그 설정
        calendarMoveCompletedRef.current = false;

        // 차트는 여기서 바로 그 시각이 든 봉을 가운데로 (보이는 폭 유지). 슬라이더도 아래 targetTime으로 같은 자리에 맞춤
        //   점프 직후 화면이 구간 맨 앞에 머무는 동안 끝 근처 확인이 쓸데없이 앞뒤를 받지 않게
        const data = dataCacheRef.current;
        const at = lowerIndexByTime(data, timestamp);
        const timeScale = chartRef.current.timeScale();
        const lr = timeScale.getVisibleLogicalRange();
        // 차트 시간축 번호로 (이어 붙이기 반영 중에는 배열 번호와 다를 수 있음)
        const chartIndex = timeScale.timeToIndex(data[at].time as any, true);
        const center = chartIndex === null ? at : Number(chartIndex);
        if (lr) {
            const half = (lr.to - lr.from) / 2;
            // 바로 옮김 (다음 그리기 때 적용하면 그사이 마커 오버레이가 바뀐 데이터 · 옛 위치로 한 번 그림). 못 옮기면 다음 그리기 때
            if (!shiftViewNowRef.current?.(center - half - lr.from)) {
                timeScale.setVisibleLogicalRange({from: center - half, to: center + half});
            }
        }

        // 새로운 방식: 같은 타임스탬프가 연속으로 선택되어도 이동할 수 있도록
        // 먼저 undefined로 설정했다가 바로 새 값으로 설정
        setTargetTime(undefined);

        // setTimeout을 사용하여 다음 렌더링 사이클에서 새 값을 설정
        setTimeout(() => {
            setTargetTime(timestamp);
        }, 0);
    }, []);

    /*──────────────────────────── 데이터 로드 함수 (통합) ────────────────────────────*/
    const loadChartData = (params: {
        initial?: boolean;
        referenceTime?: number;
        direction?: 'newer' | 'older';
        jumpTime?: number
    }): Promise<ChartDataResponse | null> => {
        if (!ws || ws.readyState !== WebSocket.OPEN) {
            if (params.initial) { // 초기 로드 재시도 관련
                requestFailCountRef.current += 1;

                if (requestFailCountRef.current >= MAX_RETRY_COUNT) {
                    setHasError(true);
                    setIsLoading(false); // 로딩 상태 해제
                    pendingRequestRef.current = false; // 요청 상태 해제
                } else {
                    setTimeout(() => loadChartData({initial: true}), 1000);
                }
            } else {
                // 초기 요청이 아닌 경우, 요청 실패 시 pendingRequestRef 해제
                pendingRequestRef.current = false;
            }
            return Promise.resolve(null);
        }

        const isInitialCall = !!params.initial;
        const isJump = params.jumpTime !== undefined;

        if (isInitialCall) { // 초기 로드
            setIsLoading(true);
            isLoadingRef.current = true; // isLoadingRef도 동기화
            setHasError(false);
            pendingIndicatorRequestsRef.current = {};
            candleDataUpdatedRef.current = false;
            indicatorRequestInProgressRef.current = false;
            pendingRequestRef.current = true; // 초기 로드도 요청 중으로 표시
            setIsTimeSliderLocked(true); // 데이터 로드 시작 시 슬라이더 잠금
        } else if (isJump) { // 특정 시각으로 이동 (달력 · 타임슬라이더) — 진행 중인 앞뒤 로딩은 요청 번호로 무시됨
            pendingRequestRef.current = true;
            jumpTargetRef.current = params.jumpTime ?? null;
        } else { // 메모리 앞뒤로 더 받기 (차트는 건드리지 않음 → 슬라이더 잠그지 않음)
            if (pendingRequestRef.current || isLoadingRef.current) {
                return Promise.resolve(null);
            }

            pendingRequestRef.current = true; // 요청 시작 플래그
        }

        const requestPayload: any = {
            action: "loadChartData",
            symbol,
            timeframe: shownRef.current,
            result,
            resultVersion,
            requestId: requestIdRef.current + 1,
            indicators: plottedIndicators(config),
            fileRequest: {} // 파일 요청 객체 초기화
        };
        requestIdRef.current = requestPayload.requestId;
        latestRequestIdRef.current = requestPayload.requestId;


        // 캔들 데이터의 시간 범위(from, to) 계산
        let from = null, to = null;
        if (isInitialCall && dataCacheRef.current.length > 0) {
            from = dataCacheRef.current[0].time;
            to = dataCacheRef.current[dataCacheRef.current.length - 1].time;
        } else if (!isInitialCall && dataCacheRef.current.length > 0) {
            // 추가 로딩 시 기존 데이터의 마지막 이후부터 요청
            from = dataCacheRef.current[dataCacheRef.current.length - 1].time;
            to = from; // 최소 단위로 맞춤 (서버에서 확장 처리)
        }

        if (isInitialCall) {
            // 초기 로딩
            // 파일 수가 적으면(1시간봉 등) 처음부터 전체, 많으면(1분봉 등) 앞 5개
            const fileCount = metaRef.current?.fileCount ?? 0;
            requestPayload.fileRequest = {
                type: "initial",
                count: fileCount > 0 && fileCount <= FULL_LOAD_MAX_FILES ? fileCount : WINDOW_LOAD_FILES,
                dataPoints: 10000 * WINDOW_LOAD_FILES,
                from,
                to
            };
            currentRequestTypeRef.current = "initial";
        } else if (isJump) {
            requestPayload.fileRequest = requestAround(params.jumpTime!, JUMP_BARS);
            currentRequestTypeRef.current = "around";
        } else if (params.referenceTime !== undefined) {
            // 추가 로딩 (오른쪽: newer, 왼쪽: older)
            const direction = params.direction ?? "newer";
            requestPayload.fileRequest = {
                type: direction,
                count: EXTEND_FILES,
                referenceTime: params.referenceTime,
                dataPoints: EXTEND_BARS,
                from,
                to
            };
            currentRequestTypeRef.current = direction;
        } else {
            // 유효한 fileRequest를 만들 수 없는 경우 (e.g. referenceTime 누락) 요청 중단
            pendingRequestRef.current = false; // 요청 중단 시 플래그 해제
            if (isInitialCall) {
                setIsLoading(false); // 유효하지 않은 요청 시 로딩 상태 해제
                isLoadingRef.current = false;
            }
            return Promise.resolve(null);
        }

        // 타임아웃 설정
        if (timeoutTimerRef.current) {
            clearTimeout(timeoutTimerRef.current);
        }

        timeoutTimerRef.current = setTimeout(() => {
            console.error('[차트] 데이터 로드 타임아웃');
            setErrorType('general');
            setHasError(true);
            setIsLoading(false);
            isLoadingRef.current = false;
            setShowSpinner(false);
            pendingRequestRef.current = false;
        }, timeoutOf(shownRef.current));

        // HTTP 바이너리로 받아 응답 처리 (예전 WebSocket JSON보다 작고 파싱 비용 없음)
        return fetchChartData(requestPayload)
            .then(msg => {
                processResponseRef.current?.(msg);

                return msg;
            })
            .catch(err => {
                if (isUnmountingRef.current || latestRequestIdRef.current !== requestPayload.requestId) {
                    return null;
                }

                console.error('[차트] 데이터 요청 오류:', err);

                if (timeoutTimerRef.current) {
                    clearTimeout(timeoutTimerRef.current);
                    timeoutTimerRef.current = null;
                }

                setErrorType('general');
                setHasError(true);
                setIsLoading(false);
                isLoadingRef.current = false;
                pendingRequestRef.current = false;
                setShowSpinner(false);

                return null;
            });
    };

    // 고른 타임프레임의 봉 · 지표 · 전체 기간 (place: 보던 자리 주변, 없으면 데이터의 처음부터). 받지 못하면 이유를 던짐
    const requestBars = async (name: string, place: ChartPlace | null, signal: AbortSignal): Promise<OpenedBars> => {
        const bars = place ? Math.ceil(place.bars / 2 + Math.max(MIN_REACH_BARS, place.bars) * 1.5) : 0;
        const [meta, msg] = await Promise.all([
            fetchChartMeta(symbol, name, result, resultVersion),
            fetchChartData({
                action: "loadChartData", symbol, timeframe: name, result, resultVersion, indicators: plottedIndicators(config),
                fileRequest: place ? requestAround(place.time, bars) : {type: 'initial', count: 1}
            }, AbortSignal.any([signal, AbortSignal.timeout(timeoutOf(name))])).catch(() => null)
        ]);
        if (!msg || msg.error || msg.candleData.length === 0) {
            throw new Error(msg?.error || '시세를 받지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
        }

        return {
            meta: withEnds(meta, msg, msg.candleData),
            bank: {
                bars: normalizeCandleData(msg.candleData),
                ind: Object.fromEntries(msg.indicatorResults.map(({indicatorName, data}) => [indicatorName, data]))
            }
        };
    };

    // 타임슬라이더로 받아 온 구간 밖 시점에 놓았을 때: 그 주변 구간을 받아 교체 후 이동
    //   달력 이동과 같은 순서 · 타이밍 (흐림 + 스피너 → 교체 완료 신호 → 100ms 뒤 이동)
    const jumpInFlightRef = useRef<boolean>(false);
    const jumpToTime = async (timestamp: number) => {
        // 메모리에 있는 구간이면 받지 않고 바로 (창 밖이면 이동하면서 창을 바꿈)
        const bank = bankRef.current.bars;
        const step = timeframeSeconds(shownRef.current);
        if (bank.length > 0 && timestamp >= Number(bank[0].time) && timestamp < Number(bank[bank.length - 1].time) + step) {
            moveToTimestamp(timestamp);
            return;
        }

        if (jumpInFlightRef.current || isLoadingRef.current) {
            return;
        }

        jumpInFlightRef.current = true;
        handleCalendarLoadingStart();

        try {
            const msg = await loadChartData({jumpTime: timestamp});
            if (!msg || !Array.isArray(msg.candleData) || msg.candleData.length === 0) {
                return;
            }

            await new Promise<void>((resolve) => {
                const checkInterval = setInterval(() => {
                    if ((window as any).calendarDataResetComplete === true) {
                        clearInterval(checkInterval);
                        clearTimeout(fallbackTimer);
                        (window as any).calendarDataResetComplete = false;

                        setTimeout(() => {
                            moveToTimestamp(timestamp);
                            resolve();
                        }, 100);
                    }
                }, 50);

                const fallbackTimer = setTimeout(() => {
                    clearInterval(checkInterval);
                    moveToTimestamp(timestamp);
                    resolve();
                }, 3000);
            });
        } finally {
            jumpInFlightRef.current = false;
            handleCalendarLoadingEnd();
        }
    };

    /*──────────────────────────── useEffect 초기화 ───────────────────────────*/
    useEffect(() => {
        // 초기화
        isUnmountingRef.current = false;
        loadedFromRef.current = null;
        loadedToRef.current = null;
        dataCacheRef.current = [];
        indicatorCacheRef.current = {};
        metaRef.current = null;
        setChartMeta(null);
        setBankRange(null);
        suppressEdgeRef.current = false;
        setCandleStickData([]);
        setIndicatorDataMap({});
        pendingRequestRef.current = false;
        pendingIndicatorRequestsRef.current = {};
        candleDataUpdatedRef.current = false;

        // 상태 초기화
        setIsLoading(true);
        setHasError(false);
        setIsCandleReady(false);
        setChartVisible(true);
        setIsChartInitialized(false); // 차트 초기화 상태 초기화
        setIsCandleSeriesReady(false); // 캔들 시리즈 초기화 상태 리셋

        requestFailCountRef.current = 0;
        window.paneCount = undefined;

        stretchFactorSetRef.current = false; // stretchFactor 설정 플래그 리셋
        if (!chartContainerRef.current) {
            return;
        }

        const chart = createChart(chartContainerRef.current, {
            // 앱 공통 차트 설정 (자금 곡선 등과 같은 글꼴 · 색 · 선)
            layout: {
                background: {color: "transparent"},
                textColor: CHART_TEXT,
                fontFamily: CHART_FONT,
                fontSize: 12,
                attributionLogo: false,
                panes: {
                    separatorColor: CHART_LINE,
                    separatorHoverColor: "transparent"
                }
            },
            grid: {
                vertLines: {visible: false},
                horzLines: {visible: false},
            },
            crosshair: {
                mode: CrosshairMode.Normal,
                vertLine: {
                    color: CHART_CROSSHAIR,
                    width: 1,
                    style: LineStyle.Dashed,
                    labelVisible: false,
                    visible: true
                },
                horzLine: {
                    color: CHART_CROSSHAIR,
                    width: 1,
                    style: LineStyle.Dashed,
                    labelVisible: false,
                    visible: true
                }
            },
            timeScale: {
                timeVisible: true,
                shiftVisibleRangeOnNewBar: false,
                ticksVisible: true,
                borderColor: CHART_LINE,
                allowBoldLabels: false
            },
            handleScroll: {pressedMouseMove: true, mouseWheel: true},
            handleScale: {axisPressedMouseMove: true, mouseWheel: true},
            localization: {
                locale: 'ko-KR',
                priceFormatter: (price: number) => {
                    return price.toLocaleString(undefined, {
                        minimumFractionDigits: pricePrecision,
                        maximumFractionDigits: pricePrecision
                    });
                }
            },
        });

        chart.priceScale("right").applyOptions({mode: 1});
        chart.priceScale("right").applyOptions({
            ticksVisible: true,
            borderColor: CHART_LINE
        });

        chartRef.current = chart;

        // 차트 영역(페인)을 마우스로 누르고 끄는 중인지 · 누른 요소 · 현재 위치
        //   끄는 중에 시간축 오른쪽 끝이 바뀌면 끌기 기준점을 다시 잡는 데 씀 (restartChartDrag)
        //   session: 누를 때마다 1씩 (다시 잡기 예약이 걸린 사이 손을 뗐다 다시 눌렀는지 구분)
        const drag = {down: false, target: null as Element | null, x0: 0, y0: 0, x: 0, y: 0, moved: false, session: 0};
        const onPointerDown = (e: PointerEvent) => {
            const target = e.target as Element | null;
            // 페인 행(가격축 칸 포함) 안이면서 가격축이 아닌 시간 영역
            const left = chart.chartElement().getBoundingClientRect().left + chart.priceScale('left').width();
            const onPane = !!target && e.button === 0 && e.pointerType === 'mouse' &&
                e.clientX >= left && e.clientX < left + chart.timeScale().width() &&
                chart.panes().some(pane => pane.getHTMLElement()?.contains(target));
            drag.down = true;
            drag.session++;
            drag.target = onPane ? target : null;
            resizingRef.current = e.button === 0 && !onPane;
            drag.x0 = drag.x = e.clientX;
            drag.y0 = drag.y = e.clientY;
            drag.moved = false;
        };
        const onPointerUp = () => {
            const wasDragging = drag.down && drag.moved;
            drag.down = false;
            drag.target = null;
            resizingRef.current = false;
            // 끄는 동안 미뤄 둔 창 옮기기를 손을 뗀 지금 (화면이 멈춰 있으면 화면 변경 알림이 오지 않음)
            if (wasDragging) {
                scheduleEdgeCheck();
            }
        };
        const onDocumentMove = (e: PointerEvent) => {
            if (!drag.down) {
                return;
            }

            drag.x = e.clientX;
            drag.y = e.clientY;
            // 차트 라이브러리는 5px 넘게 움직여야 끌기를 시작함
            if (!drag.moved && Math.abs(drag.x - drag.x0) + Math.abs(drag.y - drag.y0) >= 6) {
                drag.moved = true;
            }
        };
        // 데이터를 바꾼 뒤 걸어 둔 화면 위치 보정이 그려지면 (범위가 보정 목표가 되면) 마커 오버레이 대기 해제
        chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
            const settling = viewSettlingRef.current;
            const lr = settling ? chart.timeScale().getVisibleLogicalRange() : null;
            if (settling && lr && Math.abs(lr.from - settling.from) < 0.5) {
                viewSettlingRef.current = null;
            }
        });

        const chartEl = chart.chartElement();
        chartEl.addEventListener('pointerdown', onPointerDown);
        document.addEventListener('pointermove', onDocumentMove, {passive: true});
        document.addEventListener('pointerup', onPointerUp);
        document.addEventListener('pointercancel', onPointerUp);
        removeInteractionRef.current = () => {
            document.removeEventListener('pointermove', onDocumentMove);
            document.removeEventListener('pointerup', onPointerUp);
            document.removeEventListener('pointercancel', onPointerUp);
        };

        /* 끄는 중에 데이터를 바꿀 때: 라이브러리 끌기를 잠시 떼었다가 지금 위치에서 다시 누름
         *   차트 라이브러리는 끄는 동안 위치를 "끌기 시작 때의 오른쪽 끝 기준 거리"로 다시 계산 → 오른쪽 끝이 바뀌거나
         *   위치를 보정하면 다음 마우스 이동에서 그만큼 화면이 튐. 라이브러리 마우스 처리 그대로 떼기 → 누르기 → 이동을 보내 기준을 새로 잡음
         *   누르기는 위로 6px, 이동은 제자리로 두 번: 라이브러리는 5px 넘게 움직여야 끌기로 보고, 첫 끌기 이동에선 시작점만 잡음 */
        const root = document.documentElement;
        const fireMouse = (el: EventTarget, type: string, x: number, y: number) => el.dispatchEvent(new MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            view: window,
            clientX: x,
            clientY: y,
            button: 0,
            buttons: type === 'mouseup' ? 0 : 1
        }));
        const releaseChartDrag = () => {
            fireMouse(root, 'mouseup', drag.x, drag.y);
        };
        const pressChartDrag = () => {
            const target = drag.target;
            if (!drag.down || !target || !target.isConnected) {
                return;
            }

            fireMouse(target, 'mousedown', drag.x, drag.y - 6);
            fireMouse(root, 'mousemove', drag.x, drag.y - 1);
            fireMouse(root, 'mousemove', drag.x, drag.y);
        };

        // 누른 채 휠: 라이브러리는 확대축소를 바로 적용하지만, 끄는 중이면 다음 이동에서 끌기 시작 때 기준으로 위치를 다시 계산해
        //   방금 확대축소한 위치가 풀리며 화면이 튐 (커서 밑 봉이 이동 두 번 분량 밀림) → 휠을 처리한 직후 지금 위치에서 끌기 기준을 다시 잡음
        //   라이브러리 휠 처리는 같은 요소에 먼저 등록돼 이보다 앞서 돎. 화면 보정용 가상 휠은 제외
        const onChartWheel = (e: WheelEvent) => {
            if (!e.isTrusted || !drag.down || !drag.moved || !drag.target || !drag.target.isConnected) {
                return;
            }

            releaseChartDrag();
            pressChartDrag();
        };
        chartEl.addEventListener('wheel', onChartWheel, {passive: true});
        const removePointerTracking = removeInteractionRef.current;
        removeInteractionRef.current = () => {
            removePointerTracking?.();
            chartEl.removeEventListener('wheel', onChartWheel);
        };

        /* 화면 위치를 지금 바로 bars만큼 옮김 (+: 최신 쪽). 옮겼으면 true
         *   setVisibleLogicalRange는 다음 그리기 때 적용돼, 그사이 들어온 끌기 · 휠 입력을 덮어씀
         *   (끄는 중 화면이 한 프레임 되돌아갔다 따라오며 떨리고, 휠 확대축소가 풀림)
         *   라이브러리의 가로 휠 스크롤은 그 자리에서 위치를 바꾸므로 그 경로로 옮김 (휠 deltaX 1당 0.8px)
         *   기기 픽셀 비율에 따라 라이브러리가 휠 양을 나누기도 해서, 보낸 뒤 실제로 움직인 만큼으로 맞춰 남은 만큼 다시 보냄
         *   라이브러리가 끄는 중이면 이 스크롤이 끌기 기준을 덮어쓰므로 끌기를 뗀 상태에서만 부름 */
        const shiftViewNow = (bars: number): boolean => {
            const timeScale = chart.timeScale();
            let remaining = bars;
            let gain = 0; // 휠 deltaX 1당 봉 수
            for (let i = 0; i < 3 && Math.abs(remaining) > 1e-6; i++) {
                const lr = timeScale.getVisibleLogicalRange();
                const width = timeScale.width();
                if (!lr || width <= 0) {
                    return false;
                }
                if (gain === 0) {
                    gain = 0.8 * (lr.to - lr.from + 1) / width;
                }

                chartEl.dispatchEvent(new WheelEvent('wheel', {
                    deltaX: remaining / gain,
                    deltaMode: 0,
                    cancelable: true
                }));

                const after = timeScale.getVisibleLogicalRange();
                const moved = after ? after.from - lr.from : 0;
                if (Math.abs(moved) < 1e-9) {
                    return false;
                }
                gain *= moved / remaining;
                remaining -= moved;
            }

            return Math.abs(remaining) < 1e-3;
        };
        shiftViewNowRef.current = (bars: number) => {
            if (Math.abs(bars) < 1e-3) {
                return true;
            }

            // 라이브러리가 끄는 중이면 끌기 기준을 덮어쓰므로 옮기지 않음
            return !(drag.down && drag.moved) && shiftViewNow(bars);
        };
        attachPriceAxisShrink(chart); // 축 초기화 후 너비 복구 (요소와 함께 해제)

        // 초기 크기 설정
        if (chartContainerRef.current) {
            try {
                chart.applyOptions({
                    width: chartContainerRef.current.clientWidth,
                    height: chartContainerRef.current.clientHeight,
                });
            } catch {
                // 크기 적용 실패는 무시 (다음 크기 변경 때 다시 적용)
            }
        }

        const handleResize = () => {
            // offsetParent 확인하여 실제로 보이는지 검사
            if (isUnmountingRef.current || !chartRef.current || !chartContainerRef.current || chartContainerRef.current.offsetParent === null) return;

            // 컨테이너 크기가 유효할 때만 차트 크기 업데이트
            if (chartContainerRef.current.clientWidth > 0 && chartContainerRef.current.clientHeight > 0) {
                try {
                    // 바로 계산하게 함 → 끝을 지나친 만큼을 이 프레임에 그리기 전에 되돌림 (stopAtEnds)
                    chartRef.current.resize(chartContainerRef.current.clientWidth, chartContainerRef.current.clientHeight, true);
                } catch {
                    // 크기 적용 실패는 무시 (다음 크기 변경 때 다시 적용)
                }
            }
        };
        window.addEventListener("resize", handleResize);

        candleStickRendererRef.current = new CandleStickRenderer({
            chart,
            priceStep: priceStep,
            pricePrecision: pricePrecision
        });

        // 현재 심볼 정보를 전역 변수로 설정
        (window as any).symbol = symbol;

        let loadStarted = false;
        const abort = new AbortController();
        const viewKey = chartViewKey(result, resultVersion, symbol);
        const snapshotKeyOf = (name: string) => chartSnapshotKey(result, resultVersion, symbol, name, config);
        restoreRangeRef.current = null;

        // 받아 둔 구간으로 열기 (첫 로딩과 같은 흐름 · 타이밍)
        const openSnapshot = (snap: ChartSnapshot | ChartView) => {
            metaRef.current = snap.meta;
            setChartMeta(snap.meta);
            restoreRangeRef.current = snap.range;
            restorePlaceRef.current = 'asked' in snap ? snap.asked : lastViews.get(viewKey)?.asked ?? null;
            restoreBankRef.current = snap.bank;

            setIsLoading(true);
            isLoadingRef.current = true;
            setHasError(false);
            pendingIndicatorRequestsRef.current = {};
            candleDataUpdatedRef.current = false;
            indicatorRequestInProgressRef.current = false;
            setIsTimeSliderLocked(true);
            currentRequestTypeRef.current = "initial";
            latestRequestIdRef.current = null;

            // 화면 전환 렌더가 끝난 다음 처리 (네트워크 응답과 같은 비동기 순서)
            setTimeout(() => processResponseRef.current?.({
                action: "loadChartDataResponse",
                fileRequestType: "initial",
                symbol,
                result,
                resultVersion,
                candleData: snap.candles,
                indicatorResults: Object.entries(snap.indicators).map(([indicatorName, data]) => ({
                    indicatorName,
                    data
                }))
            }), 0);
        };

        // 전체 기간을 먼저 받고(수 ms) 초기 로딩 — 파일 수로 전체 로딩 여부를 정하고 슬라이더 범위를 잡음
        const openFromStart = () => {
            fetchChartMeta(symbol, shownRef.current, result, resultVersion).then(meta => {
                if (isUnmountingRef.current) {
                    return;
                }

                metaRef.current = meta;
                setChartMeta(meta);
                loadChartData({initial: true});
            });
        };

        const startInitialLoad = () => {
            if (loadStarted) {
                return;
            }
            loadStarted = true;

            // 받아 둔 구간이 있으면 서버 요청 없이 그대로
            const name = shownRef.current;
            const kept = takeOpenable(snapshotKeyOf(name), viewKey, name);
            if (kept) {
                openSnapshot(kept);
                return;
            }

            const place = lastViews.get(viewKey)?.asked ?? null;
            if (name === tradingTimeframe && !place) {
                openFromStart();
                return;
            }

            // 보던 심볼이면 보던 자리, 전략의 타임프레임이 아닌 봉으로 처음 여는 심볼이면 데이터의 처음부터
            requestBars(name, place, abort.signal).then(next => {
                if (abort.signal.aborted) {
                    return;
                }

                const candles = initialWindow(next.bank.bars, null);
                openSnapshot((place && openAt(next, name, place, true)) ??
                    {...next, candles, indicators: clipIndicators(next.bank.ind, candles), range: null});
            }).catch((error: Error) => {
                if (abort.signal.aborted) {
                    return;
                }
                if (name === tradingTimeframe) {
                    openFromStart();
                    return;
                }

                // 고른 봉으로 열지 못하면 이유를 알리고 전략의 타임프레임으로
                notify(error.message);
                shownRef.current = tradingTimeframe;
                setShown(tradingTimeframe);
                onTimeframeChange(tradingTimeframe);
                loadStarted = false;
                startInitialLoad();
            });
        };

        /* WebSocket: Open */
        const onWsOpen = () => {
            startInitialLoad();
        };

        // 데이터를 바꾸는 동안 보던 화면 유지: 화면 왼쪽 봉의 시각을 기준으로 위치를 다시 맞춤
        //   (앞에 붙이거나 앞에서 내리면 논리 번호가 밀리고, 오른쪽 끝을 바꾸면 오른쪽 기준 거리가 어긋남)
        //   보정은 그 자리에서 바로 (다음 그리기 때로 미루면 그사이 들어온 끌기 · 휠 입력을 덮어씀)
        //   끄는 중에 오른쪽 끝이 바뀌거나 위치를 보정하면 끌기를 뗐다가 보정 뒤 지금 위치에서 다시 누름 (안 하면 다음 이동에서 화면이 튐)
        const keepView = (apply: () => void) => {
            const chart = chartRef.current;
            if (!chart) {
                return;
            }

            const timeScale = chart.timeScale();
            const before = timeScale.getVisibleLogicalRange();
            const anchor = before && window.mainSeries
                ? window.mainSeries.dataByIndex(Math.round(before.from), MismatchDirection.NearestRight)
                : null;
            const anchorBefore = anchor ? timeScale.timeToIndex(anchor.time, true) : null;
            const rightBefore = timeScale.timeToIndex(FAR_FUTURE_TIME as any, true);
            // 라이브러리가 끄는 중인지 (누른 채 5px 넘게 움직임)
            const scrolling = drag.down && drag.target !== null && drag.target.isConnected && drag.moved;

            suppressEdgeRef.current = true;
            try {
                apply();

                const anchorAfter = anchor ? timeScale.timeToIndex(anchor.time, true) : null;
                if (!before || anchorBefore === null || anchorAfter === null) {
                    return;
                }

                const shift = Number(anchorAfter) - Number(anchorBefore);
                const target = {from: before.from + shift, to: before.to + shift};

                // 보던 봉에서 시간축 끝까지의 거리가 바뀌었으면 오른쪽 끝이 바뀐 것
                const rightAfter = timeScale.timeToIndex(FAR_FUTURE_TIME as any, true);
                const rightMoved = rightBefore !== null && rightAfter !== null &&
                    Number(rightAfter) - Number(anchorAfter) !== Number(rightBefore) - Number(anchorBefore);

                const now = timeScale.getVisibleLogicalRange();
                const offset = now ? target.from - now.from : 0;
                const sameWidth = !!now && Math.abs((now.to - now.from) - (target.to - target.from)) < 1e-3;
                const needMove = Math.abs(offset) > 1e-3;
                const restartDrag = scrolling && (rightMoved || needMove);

                if (restartDrag) {
                    releaseChartDrag();
                }

                if (!now || !sameWidth || (needMove && !shiftViewNow(offset))) {
                    // 바로 옮기지 못한 경우만 다음 그리기 때 적용 (그때까지 마커 오버레이는 옛 그림 유지)
                    timeScale.setVisibleLogicalRange(target);
                    viewSettlingRef.current = {from: target.from, until: performance.now() + 100};
                    if (restartDrag) {
                        const session = drag.session;
                        requestAnimationFrame(() => {
                            if (session === drag.session) {
                                pressChartDrag();
                            }
                        });
                    }
                } else if (restartDrag) {
                    pressChartDrag();
                }
            } finally {
                suppressEdgeRef.current = false;
            }
        };

        // 창에 맞춘 지표 값 (메모리 데이터를 창 시각 범위로 자름)
        const windowIndicators = (bars: CandleData[]) => clipIndicators(bankRef.current.ind, bars);

        // 창을 다 바꾼 뒤: 화면 위 요소들(상단 정보 · 슬라이더 · 마커)이 보는 구간 갱신
        const commitWindow = (bars: CandleData[], indicators: IndicatorDataMap) => {
            dataCacheRef.current = bars;
            indicatorCacheRef.current = indicators;
            loadedFromRef.current = Math.floor(Number(bars[0].time));
            loadedToRef.current = Math.floor(Number(bars[bars.length - 1].time));
            setCandleStickData(bars);
        };

        /* 창 옮기기: 시리즈 하나씩 프레임마다 넣음 (창이 작아 한 단계가 몇 ms → 끄는 중에도 매 프레임 진행)
         *   캔들이 먼저 (새 시각을 시간축에 넣음) → 거래량 → 지표 → 마지막에 화면 위 요소들(React) 갱신
         *   바뀌는 곳은 화면 밖 끝 쪽이라 몇 프레임 동안 시리즈끼리 범위가 달라도 보이지 않음
         *   진행 중에는 새로 옮기지 않음 (끝나면 다시 확인). 점프 · 구간 교체가 오면 남은 단계는 버림 */
        let activeJobGen: number | null = null;
        let jobGen = 0;
        const applyWindowInFrames = (bars: CandleData[]) => {
            const indicators = windowIndicators(bars);
            const steps: Array<() => void> = [
                () => candleStickRendererRef.current?.updateMain(bars),
                () => candleStickRendererRef.current?.updateVolume(bars),
                ...Object.entries(indicators).map(([name, data]) => () => {
                    const series = window.indicatorSeriesRefs?.[name];
                    if (series) {
                        try {
                            series.updateData(data, {reset: true, sync: true});
                        } catch (e) {
                            console.error(`[지표] ${name} 시리즈 updateData 오류:`, e);
                        }
                    }
                })
            ];

            const gen = ++jobGen;
            activeJobGen = gen;
            let index = 0;

            const run = () => {
                if (isUnmountingRef.current || !chartRef.current || gen !== jobGen) {
                    if (activeJobGen === gen) {
                        activeJobGen = null;
                    }
                    return;
                }

                try {
                    keepView(steps[index]);
                } catch (e) {
                    console.error('[차트] 창 옮기기 오류:', e);
                }
                index++;
                if (index < steps.length) {
                    requestAnimationFrame(run);
                    return;
                }

                // 마지막 시리즈를 넣은 그 프레임에 화면 위 요소들이 보는 구간도 바꿈
                //   (한 프레임이라도 차트 시간축과 어긋나면 슬라이더 · 상단 정보가 엉뚱한 봉 번호로 계산해 화면이 밀림)
                activeJobGen = null;
                commitWindow(bars, indicators);
                scheduleEdgeCheck();
            };
            run();
        };

        /* 보는 곳에 맞춰 창을 옮길지 확인 (화면이 움직일 때마다 · 손을 뗄 때 · 메모리에 더 받은 뒤)
         *   여유(reach) = 화면 폭, 최소 1500봉. 옮기면 가는 쪽 여유 2배 · 반대쪽 1.5배 (점프로 만든 창과 같은 여유)
         *     반대쪽이 1배(손 뗄 때 기준)에 가까우면 방향만 바꿔도 바로 다시 옮김 → 좌우로 살펴보기만 해도 손 뗄 때마다
         *     시리즈를 전부 다시 넣어 끊김 (예전 0.75배: 화면 1/4만 되돌아가도 옮김). 1.5배면 절반 넘게 되돌아갈 때만
         *   시간축 끝을 바꾸는 단계는 한 번에 십수 ms → 끄는 중이면 손을 뗄 때(되돌리는 사이)로 미룸:
         *     움직이는 쪽 여유가 1배 아래면 손을 뗐을 때 옮김, 절반 아래면 끄는 중이어도 바로 (끝이 비어 보이지 않게)
         *     반대쪽은 그쪽으로 움직일 때만 (옮긴 직후 반대쪽이 바로 걸려 왔다 갔다 하지 않게)
         *   줌인으로 창이 화면 + 여유 5개보다 커지면 손을 뗐을 때 양쪽 여유 1배로 줄임 */
        let lastViewTime: number | null = null;
        let moveDir = 0; // -1: 과거 쪽으로 움직이는 중, 1: 최신 쪽, 0: 모름
        const planWindow = () => {
            const chart = chartRef.current;
            if (!chart || activeJobGen !== null) {
                return;
            }

            const win = dataCacheRef.current;
            const bank = bankRef.current.bars;
            const lr = chart.timeScale().getVisibleLogicalRange();
            if (!lr || win.length === 0 || bank.length === 0) {
                return;
            }

            const offset = chart.timeScale().timeToIndex(win[0].time as any, false);
            const ws = lowerBoundTime(bank, Number(win[0].time));
            if (offset === null || ws >= bank.length || Number(bank[ws].time) !== Number(win[0].time)) {
                return;
            }

            const we = Math.min(bank.length, ws + win.length);
            const vf = ws + Math.floor(lr.from - Number(offset));
            const vt = ws + Math.ceil(lr.to - Number(offset));
            const visible = Math.max(1, vt - vf);
            const reach = Math.max(MIN_REACH_BARS, visible);

            // 움직이는 방향 (보는 곳 왼쪽 봉의 시각으로: 메모리 앞에 붙여도 번호와 달리 그대로)
            const viewTime = Number(bank[Math.min(bank.length - 1, Math.max(0, vf))].time);
            if (lastViewTime !== null && viewTime !== lastViewTime) {
                moveDir = viewTime < lastViewTime ? -1 : 1;
            }
            lastViewTime = viewTime;

            const pressed = drag.down && drag.moved;
            const want = (room: number, towards: boolean) => room < reach / 2 || (!pressed && towards && room < reach);

            let from: number;
            let to: number;
            if (ws > 0 && want(vf - ws, moveDir <= 0)) {
                from = vf - reach * 2;
                to = vt + Math.round(reach * 1.5);
            } else if (we < bank.length && want(we - vt, moveDir >= 0)) {
                from = vf - Math.round(reach * 1.5);
                to = vt + reach * 2;
            } else if (!pressed && we - ws > visible + reach * 5) {
                from = vf - reach;
                to = vt + reach;
            } else {
                return;
            }

            from = Math.max(0, from);
            to = Math.min(bank.length, to);
            if (to - from < 1 || (from === ws && to === we)) {
                return;
            }

            applyWindowInFrames(bank.slice(from, to));
        };
        windowCheckRef.current = planWindow;

        // 메모리 안 · 창 밖 시점으로 바로 이동 (달력 · 슬라이더): 그 주변으로 창을 한 번에 바꿈 (점프라 한 프레임에 다 넣음)
        const ensureWindowAround = (timestamp: number) => {
            const chart = chartRef.current;
            const bank = bankRef.current.bars;
            const win = dataCacheRef.current;
            if (!chart || bank.length === 0) {
                return;
            }

            const lr = chart.timeScale().getVisibleLogicalRange();
            const visible = lr ? Math.max(1, Math.round(lr.to - lr.from)) : 100;
            const reach = Math.max(MIN_REACH_BARS, visible);
            const half = Math.ceil(visible / 2);
            const t = Math.min(bank.length - 1, lowerBoundTime(bank, timestamp));

            // 이미 창 안에 화면 + 여유 절반이 들어가면 그대로
            if (win.length > 0) {
                const ws = lowerBoundTime(bank, Number(win[0].time));
                const we = ws + win.length;
                const leftOk = t - half - reach / 2 >= ws || ws === 0;
                const rightOk = t + half + reach / 2 <= we || we >= bank.length;
                if (t >= ws && t < we && leftOk && rightOk) {
                    return;
                }
            }

            // 양쪽 여유를 옮기기 기준(reach)보다 넉넉히: 딱 맞추면 반올림으로 1봉 모자라 도착하자마자 창을 또 옮김
            const margin = Math.round(reach * 1.5);
            const bars = bank.slice(Math.max(0, t - half - margin), Math.min(bank.length, t + half + margin));
            const indicators = windowIndicators(bars);

            // 진행 중인 창 옮기기는 버림
            jobGen++;
            activeJobGen = null;

            suppressEdgeRef.current = true;
            try {
                candleStickRendererRef.current?.updateMain(bars);
                candleStickRendererRef.current?.updateVolume(bars);
                Object.entries(indicators).forEach(([name, data]) => {
                    const series = window.indicatorSeriesRefs?.[name];
                    if (series) {
                        try {
                            series.updateData(data, {reset: true, sync: true});
                        } catch (e) {
                            console.error(`[지표] ${name} 시리즈 updateData 오류:`, e);
                        }
                    }
                });
            } finally {
                suppressEdgeRef.current = false;
            }

            commitWindow(bars, indicators);
        };
        ensureWindowAroundRef.current = ensureWindowAround;

        // 메모리가 상한을 넘으면 보는 곳(창)에서 먼 쪽부터 버림 (창 + 여유는 남김)
        const trimBank = (receivedOlder: boolean) => {
            const bank = bankRef.current;
            const win = dataCacheRef.current;
            if (bank.bars.length <= BANK_MAX_BARS || win.length === 0) {
                return;
            }

            const ws = lowerBoundTime(bank.bars, Number(win[0].time));
            const we = ws + win.length;
            const keepMargin = Math.max(EXTEND_BARS, win.length);
            let bars = bank.bars;
            if (receivedOlder) {
                // 과거 쪽을 받았으면 최신 쪽을 버림
                bars = bars.slice(0, Math.min(bars.length, Math.max(BANK_MAX_BARS, we + keepMargin)));
            } else {
                bars = bars.slice(Math.max(0, Math.min(bars.length - BANK_MAX_BARS, ws - keepMargin)));
            }
            if (bars.length === bank.bars.length) {
                return;
            }

            setBank({bars, ind: clipIndicators(bank.ind, bars)});
        };

        // 받아 둔 구간 · 보던 위치 보관 (정상 로딩이 끝난 경우만)
        const keepSnapshot = () => {
            if (dataCacheRef.current.length === 0 || isLoadingRef.current || hasErrorRef.current || !chartRef.current) {
                return;
            }

            let range: BarRange | null = null;
            let asked: ChartPlace | undefined;
            try {
                const lr = chartRef.current.timeScale().getVisibleLogicalRange();
                range = lr ? {from: lr.from, to: lr.to} : null;
                asked = placeNow()?.asked;
            } catch {
                // 차트 제거 중
            }

            const name = shownRef.current;
            saveChartSnapshot(snapshotKeyOf(name), {
                candles: dataCacheRef.current,
                indicators: {...indicatorCacheRef.current},
                bank: {bars: bankRef.current.bars, ind: {...bankRef.current.ind}},
                meta: metaRef.current,
                range
            });
            if (asked) {
                lastViews.set(viewKey, {timeframe: name, asked});
            }
        };

        /* 타임프레임 바꾸기: 차트 · 시리즈는 그대로 두고 봉 · 지표 · 화면 위치를 한 번에 바꿈 (빈 화면 · 스피너 없음)
         *   화면 위 요소들(상단 정보 · 슬라이더 · 거래 표시)도 같은 프레임에 바뀌게 React 갱신까지 여기서 끝냄 */
        const swapBars = (name: string, {bank, meta, candles, indicators, range, asked}: ChartView) => {
            keepSnapshot();

            // 앞 봉으로 하던 일은 여기서 끝냄: 받는 중인 요청 · 창 옮기기 · 끌기
            latestRequestIdRef.current = ++requestIdRef.current;
            pendingRequestRef.current = false;
            failedAtRef.current = -Infinity;
            if (timeoutTimerRef.current) {
                clearTimeout(timeoutTimerRef.current);
                timeoutTimerRef.current = null;
            }
            jobGen++;
            activeJobGen = null;
            lastViewTime = null;
            moveDir = 0;
            const scrolling = drag.down && drag.target !== null && drag.target.isConnected && drag.moved;
            if (scrolling) {
                releaseChartDrag();
            }

            const blank = candles.map(({time}) => ({time: Number(time), value: null}));
            suppressEdgeRef.current = true;
            try {
                candleStickRendererRef.current?.updateMain(candles);
                candleStickRendererRef.current?.updateVolume(candles);
                Object.entries(window.indicatorSeriesRefs ?? {}).forEach(([indicator, series]) => {
                    // 값이 없는 지표도 앞 봉의 시각이 시간축에 남지 않게 비움
                    const data = indicators[indicator];
                    series.updateData(data?.length ? data : blank, {reset: true, sync: true});
                });
            } finally {
                suppressEdgeRef.current = false;
            }

            // 봉마다 가격 폭이 다르므로 손으로 늘리고 줄인 가격 축은 풀어 줌
            chart.panes().forEach((_, pane) => chart.priceScale('right', pane).applyOptions({autoScale: true}));

            const now = chart.timeScale().getVisibleLogicalRange();
            const sameWidth = now !== null && Math.abs((now.to - now.from) - (range.to - range.from)) < 1e-3;
            const moved = sameWidth && shiftViewNow(range.from - now.from);
            if (!moved) {
                chart.timeScale().setVisibleLogicalRange(range);
                viewSettlingRef.current = {from: range.from, until: performance.now() + 100};
            }

            shownRef.current = name;
            metaRef.current = meta;
            indicatorMapRef.current = indicators;
            settle(asked, candles, range);
            flushSync(() => {
                setShown(name);
                setChartMeta(meta);
                setHasError(false);
                setBank(bank);
                commitWindow(candles, indicators);
            });

            if (scrolling) {
                const session = drag.session;
                const press = () => session === drag.session && pressChartDrag();
                if (moved) {
                    press();
                } else {
                    requestAnimationFrame(press);
                }
            }
            scheduleEdgeCheck();
        };
        swapBarsRef.current = swapBars;

        // 처음 · 점프로 받은 구간에서 차트에 올릴 창 (보는 곳 주변만): 처음은 맨 앞, 점프는 목표 시각 주변
        const initialWindow = (bars: CandleData[], target: number | null): CandleData[] => {
            const chart = chartRef.current;
            if (!chart || bars.length === 0) {
                return bars;
            }

            const lr = chart.timeScale().getVisibleLogicalRange();
            const visible = lr && target !== null
                ? Math.max(1, Math.round(lr.to - lr.from))
                : Math.max(1, Math.floor((chart.timeScale().width() / 10) * 0.8));
            const reach = Math.max(MIN_REACH_BARS, visible);
            const half = Math.ceil(visible / 2);
            const t = target === null ? 0 : Math.min(bars.length - 1, lowerBoundTime(bars, target));

            // 양쪽 여유를 옮기기 기준(reach)보다 넉넉히: 딱 맞추면 반올림으로 1봉 모자라 도착하자마자 창을 또 옮김
            const margin = Math.round(reach * 1.5);
            const from = Math.max(0, t - half - margin);
            const to = Math.min(bars.length, t + half + margin);
            return from === 0 && to === bars.length ? bars : bars.slice(from, to);
        };

        /* 응답 처리 (HTTP 바이너리 응답을 예전 WebSocket 메시지와 같은 모양으로 받음) */
        const processResponse = (msg: ChartDataResponse | any) => {
            // 언마운트된 경우 처리 중단
            if (isUnmountingRef.current) return;

            // 추가: 차트 컨테이너가 실제로 보이는지 확인 (WebSocket 메시지 처리 전)
            const isChartVisible = chartContainerRef.current?.offsetParent !== null;

            if (!chartRef.current || !candleStickRendererRef.current) {
                pendingRequestRef.current = false; // 중요한 참조가 없으면 요청 상태 해제
                if (isLoadingRef.current) setIsLoading(false); // 로딩 중이었다면 해제
                return;
            }
            try {
                if (msg.action === "loadChartDataResponse") {
                    if (typeof msg.requestId === "number" && msg.requestId !== latestRequestIdRef.current) {
                        return;
                    }
                    if (msg.symbol !== undefined && msg.symbol !== symbol) {
                        return;
                    }
                    if (msg.result !== undefined && msg.result !== result) {
                        return;
                    }
                    if (msg.resultVersion !== undefined && msg.resultVersion !== resultVersion) {
                        return;
                    }

                    const hasResponseRequestType = typeof msg.fileRequestType === "string";
                    const responseRequestType = typeof msg.fileRequestType === "string"
                        ? msg.fileRequestType
                        : currentRequestTypeRef.current;
                    const isInitialLoadResponse = responseRequestType === "initial" || dataCacheRef.current.length === 0;

                    // Calendar에서 온 date 요청인지 확인 (전역적으로 저장된 플래그 확인)
                    const isCalendarDateRequest = responseRequestType === "date" || responseRequestType === "around" ||
                        (!hasResponseRequestType && (window as any).lastCalendarDateRequest === true);
                    const isOlderResponse = responseRequestType === "older";
                    // 보관해 둔 구간으로 되살리기: 창 · 메모리를 보관한 그대로 씀
                    const restoreBank = isInitialLoadResponse ? restoreBankRef.current : null;
                    restoreBankRef.current = null;

                    if (isCalendarDateRequest) {
                        (window as any).lastCalendarDateRequest = false; // 플래그 리셋
                    }

                    const candleData: CandleData[] = msg.candleData;
                    const indicatorResults: {
                        indicatorName: string,
                        data: IndicatorDataPoint[],
                        error?: string
                    }[] = msg.indicatorResults;

                    let candleDataReceived = false;
                    // 캔들 데이터 처리
                    if (Array.isArray(candleData) && candleData.length > 0) {
                        candleDataReceived = true;

                        if (isInitialLoadResponse || isCalendarDateRequest) {
                            if (isCalendarDateRequest) {
                                // 지표 데이터도 초기화
                                setIndicatorDataMap({});

                                // 캘린더 요청 시 페인 카운트 초기화 (중복 증가 방지)
                                if (typeof window !== 'undefined') {
                                    (window as any).paneCount = undefined;
                                }

                                // loadedFrom/To 범위도 리셋
                                loadedFromRef.current = null;
                                loadedToRef.current = null;
                            }
                            // 메모리에는 받은 전체, 차트에는 보는 곳 주변 창만 (처음: 맨 앞, 점프: 목표 시각 주변)
                            const received = normalizeCandleData(candleData);
                            if (restoreBank) {
                                dataCacheRef.current = received;
                                setBank({bars: restoreBank.bars, ind: {...restoreBank.ind}});
                            } else {
                                dataCacheRef.current = initialWindow(received, isCalendarDateRequest ? jumpTargetRef.current : null);
                                setBank({bars: received, ind: {}});
                            }
                            jumpTargetRef.current = null;
                            // 구간 교체: 진행 중이던 창 옮기기는 버림
                            jobGen++;
                            activeJobGen = null;
                        } else {
                            // 앞뒤로 더 받은 구간: 메모리에만 붙임 (차트에는 창을 옮길 때 올림)
                            const bank = bankRef.current;
                            const incoming = normalizeCandleData(candleData);
                            setBank({
                                bars: isOlderResponse ? prependByTime(bank.bars, incoming) : appendByTime(bank.bars, incoming),
                                ind: bank.ind
                            });
                        }

                        if (dataCacheRef.current.length > 0) {
                            loadedFromRef.current = Math.floor(dataCacheRef.current[0].time);
                            loadedToRef.current = Math.floor(dataCacheRef.current[dataCacheRef.current.length - 1].time);
                        }

                        // 상태 업데이트하여 TimeSlider 리렌더링 트리거 (이어 붙이기는 차트에 다 반영한 뒤 마지막 프레임에)
                        if (isInitialLoadResponse || isCalendarDateRequest) {
                            setCandleStickData(dataCacheRef.current);
                        }

                        candleDataUpdatedRef.current = true; // 캔들 데이터 업데이트됨
                    } else if (isInitialLoadResponse && (!candleData || candleData.length === 0)) {
                        // 초기 로드인데 캔들 데이터가 없는 경우 (에러 상황 간주 가능)
                        console.error('[차트] 초기 로드에서 캔들스틱 데이터가 없습니다.');

                        // 타임아웃 해제
                        if (timeoutTimerRef.current) {
                            clearTimeout(timeoutTimerRef.current);
                            timeoutTimerRef.current = null;
                        }

                        setErrorType('candlestick');
                        setHasError(true);
                        setIsLoading(false);
                        isLoadingRef.current = false;
                        setShowSpinner(false);
                    }

                    // 지표 데이터 처리
                    let hasIndicatorError = false;

                    const isWindowExtend = !(isInitialLoadResponse || isCalendarDateRequest);

                    if (Array.isArray(indicatorResults)) {
                        // Calendar 요청인 경우 기존 지표 데이터 완전 초기화
                        const newIndicatorDataMap: IndicatorDataMap = isCalendarDateRequest ? {} : {...indicatorMapRef.current};
                        if (isInitialLoadResponse || isCalendarDateRequest) {
                            indicatorCacheRef.current = {};
                        }

                        const windowFrom = dataCacheRef.current.length > 0 ? Number(dataCacheRef.current[0].time) : -Infinity;
                        const windowTo = dataCacheRef.current.length > 0 ? Number(dataCacheRef.current[dataCacheRef.current.length - 1].time) : Infinity;

                        indicatorResults.forEach(result => {
                            const {indicatorName, error} = result;
                            let data = result.data;
                            if (error || !Array.isArray(data) || data.length === 0) {
                                hasIndicatorError = true;
                                if (pendingIndicatorRequestsRef.current[indicatorName]) {
                                    pendingIndicatorRequestsRef.current[indicatorName] = false;
                                }
                            } else if (isWindowExtend) {
                                // 앞뒤로 더 받은 지표: 메모리에만 붙임 (창을 옮길 때 창 범위로 잘라 올림)
                                const bank = bankRef.current;
                                const prevData = bank.ind[indicatorName] || [];
                                bank.ind[indicatorName] = isOlderResponse ? prependByTime(prevData, data) : appendByTime(prevData, data);

                                if (pendingIndicatorRequestsRef.current[indicatorName]) {
                                    pendingIndicatorRequestsRef.current[indicatorName] = false;
                                }
                            } else {
                                // 처음 · 점프: 메모리에는 받은 전체, 차트에는 창 범위만 (되살리기는 보관한 메모리 그대로)
                                if (!restoreBank) {
                                    bankRef.current.ind[indicatorName] = data;
                                }
                                data = clipByTime(data, windowFrom, windowTo);
                                newIndicatorDataMap[indicatorName] = data;
                                indicatorCacheRef.current[indicatorName] = data;

                                // TopInfo의 crosshairMove 이벤트에서 참조하는 window.indicatorData 업데이트
                                if (window.indicatorSeriesRefs && window.indicatorSeriesRefs[indicatorName] && isChartVisible) {
                                    try {
                                        const series = window.indicatorSeriesRefs[indicatorName];
                                        if (isCalendarDateRequest) {
                                            // Calendar 요청인 경우: reset 옵션으로 기존 데이터 초기화
                                            series.updateData(data, {reset: true});
                                        } else if (isInitialLoadResponse) {
                                            // 초기 로드인 경우도 reset 옵션 사용
                                            series.updateData(data, {reset: true});
                                        } else {
                                            // 기존 방식: 데이터 병합
                                            series.updateData(data);
                                        }
                                    } catch (e) {
                                        console.error(`[지표] ${indicatorName} 시리즈 updateData 오류:`, e);
                                    }
                                }
                                if (pendingIndicatorRequestsRef.current[indicatorName]) {
                                    pendingIndicatorRequestsRef.current[indicatorName] = false;
                                }
                            }
                        });

                        // 한 번에 상태 업데이트 (지도는 시리즈 생성 때만 쓰임 → 구간 교체 때만 갱신)
                        if (!isWindowExtend) {
                            setIndicatorDataMap(newIndicatorDataMap);
                        }

                        // 메모리가 상한을 넘으면 보는 곳에서 먼 쪽부터 버림
                        if (isWindowExtend && candleDataReceived) {
                            trimBank(isOlderResponse);
                        }
                    } else {
                        // 지표 결과가 없거나 배열이 아닌 경우도 에러로 처리
                        const firstCandle = dataCacheRef.current[0];
                        const lastCandle = dataCacheRef.current[dataCacheRef.current.length - 1];
                        const fromTime = firstCandle ? new Date(firstCandle.time * 1000).toISOString() : 'N/A';
                        const toTime = lastCandle ? new Date(lastCandle.time * 1000).toISOString() : 'N/A';
                        console.error('[차트][지표 데이터 없음] 심볼:', symbol, ', 타임프레임:', shownRef.current, ', 데이터범위:', fromTime, '~', toTime);
                        hasIndicatorError = true;
                    }

                    // 지표 에러가 있으면 에러 상태 설정 (초기 로드에서만)
                    if (hasIndicatorError && isInitialLoadResponse) {
                        console.error('[차트] 일부 지표 로딩에 실패했습니다.');

                        // 타임아웃 해제
                        if (timeoutTimerRef.current) {
                            clearTimeout(timeoutTimerRef.current);
                            timeoutTimerRef.current = null;
                        }

                        setErrorType('indicator');
                        setHasError(true);
                        setIsLoading(false);
                        isLoadingRef.current = false;
                        setShowSpinner(false);
                    }

                    // 요청 완료 (앞뒤로 더 받은 것은 메모리에만 붙였으므로 바로 다음 요청 허용)
                    pendingRequestRef.current = false;

                    // 타임아웃 해제
                    if (timeoutTimerRef.current) {
                        clearTimeout(timeoutTimerRef.current);
                        timeoutTimerRef.current = null;
                    }

                    if (!isInitialLoadResponse && !isCalendarDateRequest && !candleDataReceived) {
                        setIsTimeSliderLocked(false); // 더 받을 데이터가 없어도 슬라이더 잠금 해제
                    }

                    if (msg.error && !isInitialLoadResponse) {
                        // 받지 못함: 이유를 알리고 잠시 뒤에 다시
                        if (isCalendarDateRequest || performance.now() > failedAtRef.current + FAILING_MS) {
                            notify(msg.error);
                        }
                        failedAtRef.current = performance.now();
                        setTimeout(scheduleEdgeCheck, RETRY_MS);
                    } else if (!isInitialLoadResponse) {
                        failedAtRef.current = -Infinity;
                        setNotice(prev => prev.on ? {...prev, on: false} : prev);
                        metaRef.current = withEnds(metaRef.current, msg, candleDataReceived ? msg.candleData : bankRef.current.bars);
                    }

                    if (isInitialLoadResponse || (!candleDataReceived && msg.candleData?.length === 0)) { // 초기로드 응답이거나, 스크롤 시 빈 데이터 응답이어도 로딩 해제
                        // 지표가 없는 경우 여기서 해제
                        const hasIndicators = config && config['지표'] && config['지표'].some((indicator: any) =>
                            indicator['플롯']?.['플롯 종류'] !== '비활성화' && indicator['데이터 경로']);

                        if (!hasIndicators && !candleDataReceived) {
                            setIsLoading(false);
                            isLoadingRef.current = false;
                        }
                    }


                    // 모든 데이터 (캔들 + 지표) 수신 후 UI 업데이트 로직
                    if (isChartVisible) {
                        if ((isInitialLoadResponse || isCalendarDateRequest) && candleDataReceived) { // 초기 로드 또는 Calendar 요청이고 캔들 데이터가 실제로 왔을 때
                            setIsCandleReady(true);

                            // 지표 에러가 없을 때만 에러 상태 해제
                            if (!hasIndicatorError) {
                                setHasError(false); // 성공적으로 데이터 받았으므로 에러 상태 해제
                                setErrorType('general'); // 에러 타입도 초기화
                            }

                            if (chartRef.current && dataCacheRef.current.length > 0) {
                                // 캔들스틱 및 거래량 시리즈 생성, 데이터 설정
                                // Calendar 요청도 초기 로드처럼 처리

                                // 지표 유무 확인
                                const hasIndicators = config && config['지표'] && config['지표'].some((indicator: any) =>
                                    indicator['플롯']?.['플롯 종류'] !== '비활성화' && indicator['데이터 경로']);

                                initialRangeRestorePendingRef.current = isInitialLoadResponse && !isCalendarDateRequest && hasIndicators;
                                initialRenderFinalizePendingRef.current = isInitialLoadResponse && !isCalendarDateRequest;
                                initialRangeScheduledPassDoneRef.current = false;

                                // 시리즈 초기화 로직 분리
                                if (hasIndicators) {
                                    // 지표가 있는 경우: 볼륨만 먼저 생성 -> 지표 생성 -> handlePanesCreated에서 메인 캔들 생성
                                    candleStickRendererRef.current.initVolumeSeries();
                                } else {
                                    // 지표가 없는 경우: 볼륨과 메인 캔들 모두 생성
                                    candleStickRendererRef.current.initVolumeSeries();
                                    candleStickRendererRef.current.initMainSeries();
                                }

                                candleStickRendererRef.current.updateData(dataCacheRef.current);

                                // 캔들 시리즈 초기화 완료 - 지표 시리즈 생성 허용
                                // 메인 페인 높이는 onPanesCreated 콜백에서 모든 페인 생성 후 설정
                                setIsCandleSeriesReady(true);

                                requestAnimationFrame(() => {
                                    if (!chartRef.current || !isChartVisible) {
                                        return;
                                    }

                                    // 2단계 렌더링 보장
                                    setTimeout(() => {
                                        if (candleStickRendererRef.current && isChartVisible) {
                                            // 마지막 업데이트 강제
                                            candleStickRendererRef.current.updateData([...dataCacheRef.current], {});
                                        }

                                        // 초기 데이터 로드 시만 기본 중앙 위치로 이동
                                        if (chartRef.current && dataCacheRef.current.length > 0 && isChartVisible) {
                                            if (!isCalendarDateRequest) {
                                                applyInitialVisibleRange();
                                            } else {
                                                // 캘린더 요청인 경우: 초기 중앙 이동은 생략하고
                                                // Calendar -> Chart 흐름에서 Calendar가 완료 신호를 받은 후
                                                // 바로 목표 시각으로 이동
                                            }
                                        }

                                        // 차트가 완전히 초기화된 후에 요청 허용
                                        setIsChartInitialized(true);
                                        setIsTimeSliderLocked(false); // 초기 로드 및 모든 처리 완료 후 슬라이더 잠금 해제

                                        initialRangeScheduledPassDoneRef.current = true;
                                        if (initialRenderFinalizePendingRef.current && !initialRangeRestorePendingRef.current) {
                                            initialRenderFinalizePendingRef.current = false;
                                            postSpinnerRangeRestorePendingRef.current = true;
                                            finishChartLoading();
                                        }

                                        // Calendar 요청인 경우 완료 신호 전송
                                        if (isCalendarDateRequest) {
                                            setTimeout(() => {
                                                (window as any).calendarDataResetComplete = true;

                                                // 달력 이동 완료 플래그 설정
                                                calendarMoveCompletedRef.current = true;
                                            }, 100);
                                        }
                                    }, 100);
                                });
                            }
                        } else if (!isInitialLoadResponse && candleDataUpdatedRef.current) { // 메모리에 더 받음 → 창을 옮겨야 하는지 확인
                            candleDataUpdatedRef.current = false;
                            scheduleEdgeCheck();
                        }
                    } else { // 차트가 보이지 않을 때
                        if (isInitialLoadResponse) {
                            setIsCandleReady(true);

                            // 지표 에러가 없을 때만 에러 상태 해제
                            if (!hasIndicatorError) {
                                setHasError(false);
                                setErrorType('general'); // 에러 타입도 초기화
                            }
                        }
                        candleDataUpdatedRef.current = false;
                        pendingIndicatorRequestsRef.current = {};
                    }
                } else if (msg.action === "error") {
                    console.error('[차트] 서버 에러:', msg.message || '알 수 없는 에러가 발생했습니다.');

                    // 타임아웃 해제
                    if (timeoutTimerRef.current) {
                        clearTimeout(timeoutTimerRef.current);
                        timeoutTimerRef.current = null;
                    }

                    setErrorType('general');
                    setHasError(true);
                    setIsLoading(false);
                    isLoadingRef.current = false;
                    pendingRequestRef.current = false;
                }
            } catch (error) {
                console.error('[클라이언트] WebSocket 메시지 처리 오류:', error);

                // 타임아웃 해제
                if (timeoutTimerRef.current) {
                    clearTimeout(timeoutTimerRef.current);
                    timeoutTimerRef.current = null;
                }

                setErrorType('general');
                setHasError(true);
                setIsLoading(false);
                isLoadingRef.current = false;
                pendingRequestRef.current = false;
                setShowSpinner(false); // 스피너도 숨김
            }
        };

        processResponseRef.current = processResponse;

        if (ws) {
            if (ws.readyState === WebSocket.OPEN) {
                startInitialLoad();
            } else {
                ws.addEventListener("open", onWsOpen);
            }
            ws.addEventListener("error", () => {
                console.error('[차트] WebSocket 연결 에러');

                // 타임아웃 해제
                if (timeoutTimerRef.current) {
                    clearTimeout(timeoutTimerRef.current);
                    timeoutTimerRef.current = null;
                }

                setErrorType('general');
                setHasError(true);
                setIsLoading(false);
                isLoadingRef.current = false;
                setShowSpinner(false);
            });
            ws.addEventListener("close", () => {
                console.error('[차트] WebSocket 연결이 종료되었습니다');

                // 타임아웃 해제
                if (timeoutTimerRef.current) {
                    clearTimeout(timeoutTimerRef.current);
                    timeoutTimerRef.current = null;
                }

                setErrorType('general');
                setHasError(true);
                setIsLoading(false);
                isLoadingRef.current = false;
                setShowSpinner(false);
            });
        }

        return () => {
            keepSnapshot();

            isUnmountingRef.current = true;
            abort.abort();
            swapBarsRef.current = null;
            processResponseRef.current = null;
            shiftViewNowRef.current = null;
            removeInteractionRef.current?.();
            removeInteractionRef.current = null;
            window.removeEventListener("resize", handleResize);
            if (ws) {
                ws.removeEventListener("open", onWsOpen);
                ws.removeEventListener("error", () => {
                });
                ws.removeEventListener("close", () => {
                });
            }

            pendingRequestRef.current = false;
            pendingIndicatorRequestsRef.current = {};

            // 타임아웃 해제
            if (timeoutTimerRef.current) {
                clearTimeout(timeoutTimerRef.current);
                timeoutTimerRef.current = null;
            }

            // 언마운트 시 로딩 상태 재설정
            setIsLoading(false);
            setHasError(false);
            setErrorType('general');

            // 지표 시리즈 정리 (dispose만 호출하고, window.indicatorSeriesRefs 초기화는 IndicatorSeriesContainer에서 담당)
            if (window.indicatorSeriesRefs) {
                try {
                    Object.values(window.indicatorSeriesRefs).forEach(seriesRef => {
                        if (seriesRef && typeof seriesRef.dispose === 'function') {
                            seriesRef.dispose();
                        }
                    });
                } catch {
                    // 이미 정리된 경우 무시
                }
            }

            // 캔들스틱 렌더러 정리
            if (candleStickRendererRef.current) {
                try {
                    candleStickRendererRef.current.dispose();
                } catch {
                    // 이미 정리된 경우 무시
                }
                candleStickRendererRef.current = null;
            }

            // 차트 정리
            if (chartRef.current) {
                try {
                    chartRef.current.remove();
                } catch {
                    // 이미 정리된 경우 무시
                }
                chartRef.current = null;
            }

            // 상태 초기화
            setCandleStickData([]);
            setIndicatorDataMap({});
            setIsCandleReady(false);
            setChartVisible(true);
        };
    }, [symbol, priceStep, pricePrecision, ws, config]);

    // isLoading 상태를 감시하는 useEffect에 추가
    useEffect(() => {
        // isLoadingRef를 항상 최신 상태로 유지
        isLoadingRef.current = isLoading;

        let timerId: NodeJS.Timeout | null = null;
        if (isLoading) {
            setShowSpinner(true);
        } else {
            timerId = setTimeout(() => {
                // 언마운트 확인
                if (isUnmountingRef.current) return;
                setShowSpinner(false);

                if (postSpinnerRangeRestorePendingRef.current) {
                    postSpinnerRangeRestorePendingRef.current = false;
                    requestAnimationFrame(() => {
                        requestAnimationFrame(() => {
                            if (!isUnmountingRef.current) {
                                applyInitialVisibleRange();
                                restoreRangeRef.current = null; // 첫 화면 위치 적용 끝
                            }
                        });
                    });
                }

                // 스피너 숨김 후 로딩 완료 콜백 호출
                if (onChartLoaded) {
                    onChartLoaded();
                }
            }, instantRestore ? 0 : 500);
        }

        // 컴포넌트 언마운트 또는 isLoading 변경 시 타이머 정리
        return () => {
            if (timerId) {
                clearTimeout(timerId);
            }
        };
    }, [isLoading, onChartLoaded, applyInitialVisibleRange, instantRestore]);

    // 다른 화면에서 고르고 넘어온 거래: 차트가 준비되면 그 자리로 옮기고 표시
    //   처음 여는 차트면 옮길 때까지 스피너로 덮음 (첫 화면이 잠깐 보였다 건너뛰지 않게)
    const target = picked?.symbol === symbol ? picked : null;
    const [firstArrival, setFirstArrival] = useState(target !== null);
    const arriving = firstArrival && target !== null;
    const [marked, setMarked] = useState<TradeSpot | null>(null);
    const unmark = useCallback(() => setMarked(null), []);
    const showingRef = useRef(false);
    const targetRef = useRef<TradeSpot | null>(null);
    const showTrade = async (trade: TradeSpot) => {
        // 스피너가 걷힌 뒤 두 프레임에 걸쳐 첫 화면 위치를 잡으므로 그 뒤에. 다른 구간을 받는 중이면 끝날 때까지 기다림
        await frames(3);
        for (let i = 0; i < 600 && !isUnmountingRef.current && (jumpInFlightRef.current || isLoadingRef.current); i++) {
            await frames(1);
        }

        const timeScale = chartRef.current?.timeScale();
        if (isUnmountingRef.current || !timeScale) {
            return;
        }

        // 진입과 청산이 한 화면에 들어가면 가운데를, 너무 길면(봉 간격 2px 미만) 진입 봉을 가운데로
        const need = (trade.exit - trade.entry) / secondsPerBar * 1.5;
        const fits = need <= timeScale.width() / 2;
        window.mainSeries?.priceScale().applyOptions({autoScale: true});
        await jumpToTime(fits ? (trade.entry + trade.exit) / 2 : trade.entry);
        await frames(2);
        if (isUnmountingRef.current) {
            return;
        }

        const lr = timeScale.getVisibleLogicalRange();
        const a = timeToLogical(trade.entry), b = timeToLogical(trade.exit);
        if (fits && lr && a !== null && b !== null && need > lr.to - lr.from) {
            timeScale.setVisibleLogicalRange({from: (a + b - need) / 2, to: (a + b + need) / 2});
            await frames(1);
        }
    };
    const showTradeRef = useRef(showTrade);
    showTradeRef.current = showTrade;
    useEffect(() => {
        if (!target || targetRef.current === target || isLoading || showSpinner || !isChartInitialized) {
            return;
        }

        targetRef.current = target;
        setMarked(target);
        showingRef.current = true;
        void showTradeRef.current(target).finally(() => {
            showingRef.current = false;
            if (!isUnmountingRef.current) {
                setFirstArrival(false);
                onArrive?.();
            }
        });
    }, [target, isLoading, showSpinner, isChartInitialized, onArrive]);

    /*──────────────────────────── 타임프레임 바꾸기 ────────────────────────────*/
    // 지금 보는 자리. 고르고 넘어온 거래가 화면에 있으면 그 거래를 가운데로 (봉이 짧아져 거래가 화면보다 길어지면 진입 봉)
    const placeFor = (name: string): ChartPlace | null => {
        const place = placeNow();
        if (!place) {
            return null;
        }

        const {seen, asked} = place;
        const half = seen.bars / 2 * timeframeSeconds(shownRef.current);
        if (!marked || marked.exit < seen.time - half || marked.entry > seen.time + half) {
            return asked;
        }

        // 거래에 맞춰 넓힌 화면은 가격 축의 폭 · 소수점 차이로 거래보다 조금 좁을 수 있음
        const fits = (marked.exit - marked.entry) / timeframeSeconds(name) * 1.5 <= asked.bars * 1.02;

        return {...asked, time: fits ? (marked.entry + marked.exit) / 2 : marked.entry};
    };
    const placeForRef = useRef(placeFor);
    placeForRef.current = placeFor;

    const isChanging = timeframe !== shown;
    useEffect(() => {
        onTimeframeLoading(isChanging);

        return () => onTimeframeLoading(false);
    }, [isChanging, onTimeframeLoading]);

    // 고른 봉을 다 받을 때까지 앞 봉을 그대로 두고, 그때 보고 있는 자리에서 한 번에 바꿈
    const ready = !isLoading && !showSpinner && isChartInitialized && !arriving;
    useEffect(() => {
        if (timeframe === shown || !ready) {
            return;
        }

        const abort = new AbortController();
        const change = async () => {
            // 스피너가 걷힌 뒤 두 프레임에 걸쳐 첫 화면 위치를 잡으므로 그 뒤에
            await frames(3);

            let next: OpenedBars | null = takeChartSnapshot(chartSnapshotKey(result, resultVersion, symbol, timeframe, config));
            let received = 0;
            for (; ;) {
                // 그리는 차례(프레임 콜백) 밖에서 바꿈: 안에서 바꾸면 거래 표시가 한 프레임 비어 보임
                await new Promise(resolve => setTimeout(resolve));
                if (abort.signal.aborted) {
                    return;
                }

                // 다른 구간을 받아 옮기는 중 · 슬라이더나 축을 끄는 중 · 거래로 옮기는 중이면 끝날 때까지 기다림
                if (movingRef.current || sliderDraggingRef.current || resizingRef.current || showingRef.current) {
                    await frames(1);
                    continue;
                }

                const place = placeForRef.current(timeframe);
                if (!place) {
                    return;
                }

                // 받는 동안 멀리 옮겨 화면을 채우지 못하면 그 자리로 다시 받음 (세 번 받아도 모자라면 있는 만큼)
                const opened = next && openAt(next, timeframe, place, received > 2);
                if (opened) {
                    swapBarsRef.current?.(timeframe, opened);
                    return;
                }

                next = await requestBars(timeframe, place, abort.signal);
                received++;
            }
        };

        setNotice(prev => ({...prev, on: false}));
        change().catch((error: Error) => {
            if (!abort.signal.aborted) {
                notify(error.message);
                onTimeframeChange(shown);
            }
        });

        return () => abort.abort();
    }, [timeframe, shown, ready]);

    // 지표 로딩 완료 감지해서 isLoading 상태 업데이트
    useEffect(() => {
        const checkLoadingStatus = () => {
            const pendingIndicators = Object.keys(pendingIndicatorRequestsRef.current);
            const allIndicatorsReceived =
                pendingIndicators.length === 0 ||
                pendingIndicators.every(key => !pendingIndicatorRequestsRef.current[key]);

            if (initialRenderFinalizePendingRef.current) {
                return;
            }

            if (allIndicatorsReceived && isCandleReady && isLoadingRef.current && !pendingRequestRef.current) {
                setIsLoading(false);
            }
        };

        // 간격을 500ms에서 1000ms로 늘림
        const intervalId = setInterval(checkLoadingStatus, 1000);

        return () => clearInterval(intervalId);
    }, [isCandleReady, isLoading]); // isLoading 의존성 추가

    useEffect(() => {
        if (chartVisible && candleStickRendererRef.current) {
            candleStickRendererRef.current.updateData([...dataCacheRef.current], {});
        }
    }, [chartVisible]);

    // 에러 상태 감지하여 NoDataMessage 표시 여부 결정
    useEffect(() => {
        if (hasError && (dataCacheRef.current.length === 0 || errorType === 'indicator')) {
            setShowNoDataMessage(true);
        } else {
            setShowNoDataMessage(false);
        }
    }, [hasError, errorType]);


    // 전역 차트 초기화 이벤트 및 데이터 로드 재시도 타이머 관리
    useEffect(() => {
        let initTimer: NodeJS.Timeout | null = null;

        // 초기화 완료 시점에 isChartInitialized를 설정하는 함수
        const completeInitialization = () => {
            setIsChartInitialized(true);
        };

        // 데이터 로드 후 일정 시간 지연 후 초기화 완료 설정
        if (
            isCandleReady &&
            dataCacheRef.current.length > 0 &&
            !isChartInitialized &&
            !initialRenderFinalizePendingRef.current
        ) {
            initTimer = setTimeout(completeInitialization, 1000);
        }

        return () => {
            if (initTimer) {
                clearTimeout(initTimer);
            }
        };
    }, [isCandleReady, isChartInitialized]);

    // 차트 오른쪽 경계 도달 시 추가 데이터 로드 이벤트 추가
    useEffect(() => {
        if (!chartRef.current || !isChartInitialized) {
            return;
        }

        // 스로틀링 구현을 위한 변수들
        let isThrottled = false;
        let pendingRangeCheck = false;
        const THROTTLE_TIME = 1000; // 1초 스로틀링

        // 첫 봉 · 마지막 봉은 화면 가운데까지만 (타임슬라이더가 끝에 닿는 자리에서 화면도 멈춤)
        //   차트 라이브러리에는 이 자리에서 멈추는 설정이 없음 → 지나친 만큼 되돌리기를 걸면 같은 프레임의 그리기 직전에 적용됨
        const stopAtEnds = () => {
            const timeScale = chartRef.current!.timeScale();
            const lr = timeScale.getVisibleLogicalRange();
            const win = dataCacheRef.current;
            const first = win.length > 0 ? timeScale.timeToIndex(win[0].time as any, false) : null;
            if (!lr || first === null) {
                return;
            }

            const over = overrun(win, metaRef.current, {from: lr.from - Number(first), to: lr.to - Number(first)});
            if (Math.abs(over) > 1e-3) {
                timeScale.scrollToPosition(timeScale.scrollPosition() - over, false);
                viewSettlingRef.current = {from: lr.from - over, until: performance.now() + 100};
            }
        };

        // 화면이 움직일 때마다: 1) 메모리 안에서 창 옮기기  2) 메모리 끝에 가까워지면 다음 파일을 미리 받음
        //   확인은 라이브러리 알림이 끝난 직후(마이크로태스크)에: 알림은 휠 확대축소 · 끌기 계산 도중에 오는데, 그 안에서 창을 바꾸면
        //   라이브러리가 남은 계산을 옛 봉 번호로 해 화면이 붙인 봉 수만큼 튐 (휠 확대축소 중 수천 봉 튀던 원인)
        let checkQueued = false;
        const handleVisibleRangeChange = () => {
            // 창을 바꾸는 중간 상태면 무시 (이 알림은 데이터를 넣는 도중에 옴)
            if (suppressEdgeRef.current || checkQueued) {
                return;
            }

            checkQueued = true;
            queueMicrotask(() => {
                checkQueued = false;
                checkVisibleRange();
            });
        };

        const checkVisibleRange = () => {
            if (!chartRef.current || !isChartInitialized || isUnmountingRef.current) {
                return;
            }

            // 창을 바꾸는 중간 상태 · 처음 로딩 중이면 무시
            //   슬라이더로 끄는 중에도 무시 (밖으로 나가면 놓을 때 점프). 다른 구간을 받아 옮기는 중(슬라이더 · 달력)에도 무시:
            //   새 구간을 넣은 직후 목표 시점으로 옮기기 전까지 화면이 잠깐 엉뚱한 곳에 있어, 그 주변으로 창을 옮겨 버림
            if (suppressEdgeRef.current || isLoadingRef.current || sliderDraggingRef.current || movingRef.current) {
                return;
            }

            try {
                stopAtEnds();
                windowCheckRef.current?.();

                if (pendingRequestRef.current || performance.now() < failedAtRef.current + RETRY_MS) {
                    return;
                }

                // 스로틀링 적용 - 마지막 요청 후 일정 시간 동안 추가 요청 방지
                if (isThrottled) {
                    pendingRangeCheck = true; // 스로틀링 중에 요청이 있었다고 표시
                    return;
                }

                const logicalRange = chartRef.current.timeScale().getVisibleLogicalRange();
                const win = dataCacheRef.current;
                const bank = bankRef.current.bars;
                if (!logicalRange || win.length === 0 || bank.length === 0) {
                    return;
                }

                // 메모리 끝까지 남은 봉이 이만큼 아래면 다음 파일 (화면 폭 4배, 최소 5천 봉 → 끝에 닿기 한참 전에 도착)
                const visibleCount = Math.max(1, logicalRange.to - logicalRange.from);
                const prefetchBars = Math.max(5000, visibleCount * 4);
                const ws = lowerBoundTime(bank, Number(win[0].time));
                const we = ws + win.length;
                const olderRoom = ws;
                const newerRoom = bank.length - we;

                const meta = metaRef.current;
                const firstTime = Number(bank[0].time);
                const lastTime = Number(bank[bank.length - 1].time);
                // 전략의 타임프레임은 마지막 파일의 끝 시각, 그 밖에는 마지막 봉의 시각
                const slack = shownRef.current === tradingTimeframe ? timeframeSeconds(tradingTimeframe) : 0;
                const hasNewer = !meta || lastTime < meta.to - slack;
                const hasOlder = !!meta && firstTime > meta.from;

                // 남은 봉이 적은 쪽부터 (과거: 첫 봉 이전 파일, 최신: 마지막 봉 다음 파일)
                let direction: 'newer' | 'older' | null = null;
                const needOlder = hasOlder && olderRoom < prefetchBars;
                const needNewer = hasNewer && newerRoom < prefetchBars;
                if (needOlder && (!needNewer || olderRoom <= newerRoom)) {
                    direction = 'older';
                } else if (needNewer) {
                    direction = 'newer';
                }

                if (direction) {
                    // 스로틀링 시작
                    isThrottled = true;
                    pendingRangeCheck = false;

                    loadChartData({
                        referenceTime: direction === 'newer' ? lastTime : firstTime,
                        direction
                    });

                    // 스로틀링 타이머 설정
                    setTimeout(() => {
                        isThrottled = false;

                        // 스로틀링 중에 요청이 있었다면 다시 체크
                        if (pendingRangeCheck) {
                            handleVisibleRangeChange();
                        }
                    }, THROTTLE_TIME);
                }
            } catch (error) {
                console.error('[차트] 창 · 앞뒤 로딩 확인 오류:', error);
            }
        };

        // 이벤트 구독
        chartRef.current.timeScale().subscribeVisibleLogicalRangeChange(handleVisibleRangeChange);
        edgeCheckRef.current = handleVisibleRangeChange;

        // 클린업 함수
        return () => {
            if (edgeCheckRef.current === handleVisibleRangeChange) {
                edgeCheckRef.current = null;
            }

            if (chartRef.current) {
                try {
                    chartRef.current.timeScale().unsubscribeVisibleLogicalRangeChange(handleVisibleRangeChange);
                } catch (error) {
                    console.error('[차트] 이벤트 해제 오류:', error);
                }
            }
        };
    }, [symbol, isChartInitialized]);

    // 에러가 있고 데이터가 없으면 NoDataMessage 표시
    if (showNoDataMessage) {
        let errorMessage: string;

        switch (errorType) {
            case 'candlestick':
                errorMessage = "캔들스틱 데이터를 불러올 수 없습니다";
                break;
            case 'indicator':
                errorMessage = "지표 데이터를 불러올 수 없습니다";
                break;
            case 'general':
            default:
                errorMessage = "차트 데이터를 불러올 수 없습니다";
                break;
        }

        return <NoDataMessage message={errorMessage} icon="error" description="서버 연결과 바 데이터 폴더를 확인해 주세요"/>;
    }

    return (
        // isolation: 차트 안의 높은 z-index(범례 · 툴팁)가 화면 위 심볼 드롭다운 목록을 덮지 않도록 차트 안에 가둠
        <div style={{position: "relative", width: "100%", height: "100%", overflow: "hidden", isolation: "isolate"}}>
            {/* 로딩 중일 때 스피너 표시 (showSpinner 상태 사용) */}
            {(arriving || (showSpinner && !instantRestore)) && <LoadingSpinner/>}
            <ServerAlert key={notice.id} serverError={notice.on} message={notice.text}/>

            {/* 캘린더 로딩 중일 때 블러 처리된 오버레이와 스피너 */}
            {isCalendarLoading && !arriving && (
                <div style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    right: 0,
                    bottom: 0,
                    backdropFilter: "blur(4px)",
                    backgroundColor: "rgba(7, 7, 8, 0.45)",
                    display: "flex",
                    justifyContent: "center",
                    alignItems: "center",
                    zIndex: 10000,
                    isolation: "isolate",
                    transform: "translateZ(0)",
                    backfaceVisibility: "hidden",
                    WebkitFontSmoothing: "antialiased",
                    MozOsxFontSmoothing: "grayscale"
                }}>
                    <div className="loading-spinner-ring"/>
                </div>
            )}

            <div
                ref={chartContainerRef}
                style={{
                    width: "100%",
                    height: "100%",
                    // showSpinner 상태에 따라 opacity 및 pointerEvents 조절
                    opacity: showSpinner || arriving ? 0 : 1,
                    pointerEvents: showSpinner || arriving ? "none" : "auto",
                    transition: instantRestore ? "none" : "opacity 0.3s ease"
                }}
                onContextMenu={handleContextMenu}
            >
                {(() => {
                    return (
                        <>
                            {showCalendar && (
                                <Calendar
                                    chart={chartRef.current}
                                    candleDataRef={dataCacheRef}
                                    onClose={() => setShowCalendar(false)}
                                    onDateSelected={moveToTimestamp}
                                    timeframe={shown}
                                    // 저장된 달력 상태 전달 (처음 열 때는 null 전달하여 첫 데이터 사용)
                                    lastSelectedDate={isCalendarFirstOpen ? null : calendarLastSelectedDate}
                                    lastSelectedTime={isCalendarFirstOpen ? '' : (calendarLastSelectedTime || '00:00')}
                                    // 달력에서 선택 시 상태 업데이트 콜백
                                    onDateTimeSelected={(date: Date, time: string) => {
                                        setCalendarLastSelectedDate(date);
                                        setCalendarLastSelectedTime(time);
                                        setIsCalendarFirstOpen(false); // 날짜 선택 후에는 첫 열기 아님으로 변경
                                    }}
                                    // 캘린더 로딩 상태 제어 콜백 추가
                                    onLoadingStart={handleCalendarLoadingStart}
                                    onLoadingEnd={handleCalendarLoadingEnd}
                                    requestJumpData={(timestamp: number) => loadChartData({jumpTime: timestamp})}
                                    dataRange={chartMeta}
                                />
                            )}
                            <IndicatorSeriesContainer
                                key={`${symbol}::${result}`}
                                chart={chartRef.current}
                                indicatorDataRef={indicatorMapRef}
                                indicatorVersion={indicatorVersion}
                                priceStep={priceStep}
                                pricePrecision={pricePrecision}
                                config={config}
                                isCandleSeriesReady={isCandleSeriesReady}
                                onPanesCreated={handlePanesCreated}
                            />
                            <TimeSlider
                                chart={chartRef.current}
                                candleDataRef={candleViewRef}
                                candleVersion={candleVersion}
                                containerRef={chartContainerRef}
                                isLocked={isTimeSliderLocked}
                                targetTime={targetTime}
                                range={chartMeta}
                                bankRange={bankRange}
                                secondsPerBar={secondsPerBar}
                                onJump={jumpToTime}
                                onDraggingChange={handleSliderDragging}
                                shiftView={shiftViewNow}
                            />
                            <TopInfo
                                symbol={symbol}
                                chart={chartRef.current}
                                candleDataRef={candleViewRef}
                                pricePrecision={pricePrecision}
                                containerRef={chartContainerRef}
                                config={config}
                                busy={isLoading}
                                timeframe={shown}
                            />
                            <TimeAxisTooltip
                                chart={chartRef.current}
                                candleDataRef={candleViewRef}
                                candleVersion={candleVersion}
                                containerRef={chartContainerRef}
                            />
                            <PriceAxisTooltip
                                chart={chartRef.current}
                                containerRef={chartContainerRef}
                                pricePrecision={pricePrecision}
                                timeframe={shown}
                            />
                            <TradeMarkers
                                symbol={symbol}
                                chart={chartRef.current}
                                mainSeries={window.mainSeries}
                                candleDataRef={candleViewRef}
                                candleVersion={candleVersion}
                                containerRef={chartContainerRef}
                                pricePrecision={pricePrecision}
                                config={config}
                                candleInterval={secondsPerBar}
                                viewSettlingRef={viewSettlingRef}
                                timeToLogical={timeToLogical}
                                marked={marked?.no ?? null}
                                onUnmark={unmark}
                            />
                        </>
                    );
                })()}
            </div>
        </div>
    );
}

export default Chart;
