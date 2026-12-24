import {lazy, type ReactNode, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState} from "react";
import {useWebSocket, WebSocketProvider} from '@/Components/Server/WebSocketContext';
import ServerAlert from "@/Components/Server/ServerAlert.tsx";
import {installSmoothScroll} from "@/Components/Common/SmoothScroll";
import {TradeFilterProvider} from "@/Components/TradeFilter/TradeFilterProvider.tsx";
import {LogoProvider, useLogo} from "@/Contexts/LogoContext";
import {ResultsProvider, useResults} from '@/Contexts/ResultsContext';
import Sidebar from "@/Components/Sidebar/Sidebar";
import TitleBar from "@/Components/Window/TitleBar";
import TimeframePicker from "@/Components/Chart/TimeframePicker";
import FilterPanel from "@/Components/Shell/FilterPanel";
import {type SymbolConfig, symbolChartConfig} from '@/Components/Shell/ScreenTabs';
import type {TradeSpot} from '@/Components/Common/TradeLink';
import TradeMenuLayer from '@/Components/Common/TradeMenu';
import {FILTER_TABS, tradeCount} from "@/Components/Shell/nav";
import {fadeOut, TAB_MS} from '@/Components/Shell/fadeOut';
import {TradeDataScope, useTradeData, useTradeFilterPanel} from "@/Components/TradeFilter";
import LoadingSpinner from '@/Components/Common/LoadingSpinner';
import TooltipLayer from '@/Components/Common/Tooltip';
import ValueCopyLayer from '@/Components/Common/ValueCopy';
import {clearChartGlobals} from "./Utils/clearChartGlobals";

// Plotly 미리 로딩 (앱 시작 시)
const plotlyPreloadPromise = import('react-plotly.js').then(module => {
    return module.default;
}).catch(err => {
    console.warn('[App] Plotly preload failed:', err);
    return null;
});

// 전역에서 Plotly 접근 가능하도록 window 객체에 추가
window.plotlyPreload = plotlyPreloadPromise;

// 코드 스플리팅으로 탭 컴포넌트들을 lazy 로딩
const StrategyEditor = lazy(() => import("@/Components/StrategyEditor/StrategyEditor"));
const Overview = lazy(() => import("@/Components/Overview/Overview"));
const Performance = lazy(() => import("@/Components/Performance/Performance"));
const Plot = lazy(() => import("@/Components/Plot/Plot"));
const Chart = lazy(() => import("@/Components/Chart/Chart.tsx"));
const TradeList = lazy(() => import("@/Components/TradeList/TradeList"));
const Config = lazy(() => import("@/Components/Config/Config"));
const Log = lazy(() => import("@/Components/Log/Log"));
const StarField = lazy(() => import("@/Components/StarField").then(module => ({
    default: module.StarField
})));

// 설정을 받기 전 심볼 목록 (매번 새 배열이면 오버뷰가 다시 그려짐)
const NO_SYMBOLS: SymbolConfig[] = [];

// 별 배경은 기본으로 끔 (숫자 가독성). localStorage 'backboard.starfield' = 'on' 이면 켬
const isStarFieldOn = () => {
    try {
        return localStorage.getItem('backboard.starfield') === 'on';
    } catch {
        return false;
    }
};

// 상단바 + 필터 결과 거래 수: 결과를 읽는 건 상단바만 (앱 틀 전체가 필터 바뀔 때마다 다시 그리지 않게)
// 상단바 + 필터가 거래를 걸러 내고 있는지 (필터 버튼의 금색 점, 결과 건수는 필터 패널 꼬리에만)
function FilterTitleBar(props: {
    activeTab: string;
    showFilterButton: boolean;
    filterOpen: boolean;
    onToggleFilter: () => void;
    children?: ReactNode;
}) {
    const {allTrades, filteredTrades} = useTradeData();

    return <TitleBar {...props} filterActive={tradeCount(filteredTrades) < tradeCount(allTrades)}/>;
}

function AppContent() {
    const {serverError} = useWebSocket();
    const {isGlobalLoading} = useLogo(); // 전체 로딩 상태 가져오기
    const [tab, setTab] = useState("StrategyEditor");
    const [prevTab, setPrevTab] = useState("StrategyEditor");
    const [isAnimating, setIsAnimating] = useState(false);
    const {selectedResult, isSelectingResult, selectedResultVersion} = useResults();
    const {filterExpanded, setFilterExpanded} = useTradeFilterPanel();
    const [starFieldOn] = useState(isStarFieldOn);

    // 각 탭의 방문 상태 추적
    const [visitedTabs, setVisitedTabs] = useState<Record<string, boolean>>({
        StrategyEditor: true, // 초기 탭은 기본으로 방문한 것으로 설정
        Overview: false,
        Performance: false,
        Plot: false,
        Chart: false,
        TradeList: false,
        Config: false,
        Log: false
    });

    const [chartConfig, setChartConfig] = useState<{
        symbol: string;
        timeframe: string;
        priceStep: number;
        pricePrecision: number;
    } | null>(null);
    const [isChartLoading, setIsChartLoading] = useState(false);
    // 차트에서 고른 타임프레임: 심볼을 바꿔도 그대로, 다른 결과를 열면 다시 전략의 타임프레임
    const chartResult = `${selectedResult || 'no-result'}::${selectedResultVersion}`;
    const [chartView, setChartView] = useState<{ result: string; timeframe: string } | null>(null);
    const chartTimeframe = (chartView?.result === chartResult ? chartView.timeframe : chartConfig?.timeframe) ?? '';
    const pickTimeframe = (timeframe: string) => setChartView({result: chartResult, timeframe});
    const [isTimeframeLoading, setIsTimeframeLoading] = useState(false); // 고른 타임프레임의 봉을 받는 중
    const [config, setConfig] = useState<any>(null);
    // 거래 메뉴로 고르고 넘어온 거래 (그 화면이 옮기고 나면 비움)
    const [picked, setPicked] = useState<{ Chart?: TradeSpot; TradeList?: TradeSpot }>({});
    const arriveChart = useCallback(() => setPicked(p => ({...p, Chart: undefined})), []);
    const arriveList = useCallback(() => setPicked(p => ({...p, TradeList: undefined})), []);
    const [configResult, setConfigResult] = useState<string | null>(null);

    // StrategyEditor가 내부 준비 되었는지 여부
    const [isStrategyEditorReady, setIsStrategyEditorReady] = useState(false);

    // 성과 분석: 바로가기로 이동할 구역 (이동 뒤 성과 분석이 '' 로 되돌림)
    const [activePlotType, setActivePlotType] = useState<string>("");

    // StarField 워커 참조 (전역 상태 공유를 위해)
    const starFieldWorkerRef = useRef<Worker | null>(null);

    // 애니메이션 상태 변경 시 StarField 워커에 알리기
    useEffect(() => {
        if (starFieldWorkerRef.current) {
            starFieldWorkerRef.current.postMessage({
                type: 'animatingStateChange',
                isAnimating: isAnimating
            });
        }
    }, [isAnimating]);

    // 탭 전환 함수
    const handleSelectTab = (
        tabName: string,
        request?: {
            symbol?: string;
            timeframe?: string;
            priceStep?: number;
            pricePrecision?: number;
            plotType?: string;
            trade?: TradeSpot;
        }
    ) => {
        // 고른 거래를 차트에서: 그 심볼의 차트 설정을 붙임
        const trade = request?.trade;
        const tradeSymbol = trade && tabName === "Chart"
            ? config?.["심볼"]?.find((s: SymbolConfig) => s["심볼 이름"] === trade.symbol)
            : undefined;
        const configParam = tradeSymbol ? {...request, ...symbolChartConfig(tradeSymbol)} : request;

        // 같은 탭을 클릭했고, 설정 변경이 없는 경우 무시
        if (tabName === tab && !configParam) {
            return;
        }

        // 모든 필요한 상태를 미리 계산하고 저장 (DOM 읽기 작업 선행)
        const currentPrevTab = tab;
        const newTab = tabName;
        const isNewVisit = !visitedTabs[tabName];

        // 차트 설정 업데이트 필요 여부 (실제로 변경이 있을 때만)
        const needsChartUpdate =
            tabName === "Chart" &&
            configParam &&
            'symbol' in configParam &&
            'timeframe' in configParam &&
            'priceStep' in configParam &&
            'pricePrecision' in configParam &&
            (
                !chartConfig || // 차트 설정이 아직 없거나
                chartConfig.symbol !== configParam.symbol || // 심볼이 다르거나
                chartConfig.timeframe !== configParam.timeframe || // 타임프레임이 다르거나
                chartConfig.priceStep !== configParam.priceStep || // 가격 최소 단위가 다르거나
                chartConfig.pricePrecision !== configParam.pricePrecision // 가격 소수점 정밀도가 다를 때만
            );

        // 플롯 타입 업데이트 필요 여부
        const needsPlotUpdate =
            tabName === "Plot" &&
            configParam &&
            'plotType' in configParam &&
            configParam.plotType;

        // 모든 DOM 변경을 다음 프레임으로 지연 (강제 레이아웃 계산 방지)
        requestAnimationFrame(() => {
            // 앞 화면 · 필터 패널이 지금 있는 자리 (전환이 끝날 때까지 이 자리에서 옅어짐)
            if (currentPrevTab !== newTab) {
                ghostsRef.current = [...document.querySelectorAll<HTMLElement>(`.tab-content[data-tab="${currentPrevTab}"], .bb-fpanel:not([hidden])`)]
                    .map(el => ({el, at: el.getBoundingClientRect()}));
            }

            setIsAnimating(true);

            // 현재 탭을 이전 상태로 저장
            setPrevTab(currentPrevTab);

            // 탭 변경 먼저 적용
            setTab(newTab);

            // 탭 방문 상태 업데이트
            if (isNewVisit) {
                setVisitedTabs(prev => ({
                    ...prev,
                    [newTab]: true
                }));
            }

            // 이전 탭 요소를 일시적으로 비활성화 (가시성 감지를 통한 성능 최적화)
            if (currentPrevTab !== newTab) {
                const prevTabElement = document.querySelector(`.tab-content[data-tab="${currentPrevTab}"]`);
                if (prevTabElement) {
                    // 이전 탭에 특별한 클래스 추가 - CSS에서 렌더링을 최적화하는 속성 적용
                    prevTabElement.classList.add('tab-inactive');

                    // 이벤트 디스패치 - 컴포넌트에게 비활성화 알림
                    prevTabElement.dispatchEvent(new CustomEvent('tabInactive', {
                        bubbles: true,
                        detail: {
                            previousTab: currentPrevTab,
                            newTab: newTab
                        }
                    }));
                }

                // 새 탭 요소 활성화
                const newTabElement = document.querySelector(`.tab-content[data-tab="${newTab}"]`);
                if (newTabElement) {
                    // 비활성 클래스 제거
                    newTabElement.classList.remove('tab-inactive');

                    // 이벤트 디스패치 - 컴포넌트에게 활성화 알림
                    newTabElement.dispatchEvent(new CustomEvent('tabActive', {
                        bubbles: true,
                        detail: {
                            previousTab: currentPrevTab,
                            newTab: newTab
                        }
                    }));
                }
            }

            // 차트 관련 설정 업데이트 (탭 변경 후)
            if (needsChartUpdate) {
                // 필요한 모든 속성이 있는 경우에만 chartConfig 업데이트
                const newChartConfig = {
                    symbol: configParam.symbol as string,
                    timeframe: configParam.timeframe as string,
                    priceStep: configParam.priceStep as number,
                    pricePrecision: configParam.pricePrecision as number,
                };

                // 차트 로딩 상태 활성화 및 새 설정 적용
                setIsChartLoading(true);
                setChartConfig(newChartConfig);
            }

            // 고른 거래 (거래 없이 다른 심볼로 넘기면 옮기다 만 거래는 버림)
            if (tabName === "TradeList" && trade) {
                setPicked(p => ({...p, TradeList: trade}));
            } else if (tabName === "Chart" && configParam) {
                setPicked(p => ({...p, Chart: trade}));
            }

            // 성과 분석(Plot) 관련 설정 업데이트
            if (needsPlotUpdate) {
                // 플롯 타입이 있으면 그 값으로 설정
                if (configParam.plotType) {
                    setActivePlotType(configParam.plotType);
                }
            }

            // 애니메이션 종료 후 상태 정리 및 탭 리렌더링 트리거
            setTimeout(() => {
                requestAnimationFrame(() => {
                    setIsAnimating(false);

                    // 약간의 딜레이 후 상태 변경으로 리렌더링 유도
                    setTimeout(() => {
                        requestAnimationFrame(() => {
                            // 상태 업데이트를 통해 리렌더링 트리거
                            setVisitedTabs(prev => ({...prev}));
                        });
                    }, 50);
                });
            }, TAB_MS);
        });
    };

    // 성과 분석: 바로가기 구역 이동을 마치면 비움 (같은 바로가기를 다시 눌러도 이동하게)
    useEffect(() => {
        const onPlotActive = (ev: Event) => {
            const id = (ev as CustomEvent)?.detail;
            if (typeof id === 'string') {
                setActivePlotType(id);
            }
        };
        window.addEventListener('backboard.plotActive', onPlotActive as EventListener);
        return () => window.removeEventListener('backboard.plotActive', onPlotActive as EventListener);
    }, []);

    // 외부에서 프로그래밍 방식으로 탭 전환을 요청할 수 있도록 전역 이벤트 수신기 등록
    useEffect(() => {
        const onSelectTabRequest = (ev: Event) => {
            try {
                const detail = (ev as CustomEvent)?.detail as any;
                if (!detail || typeof detail.tab !== 'string') {
                    return;
                }

                handleSelectTab(detail.tab, detail.config as any);
            } catch {
                // 무시
            }
        };

        window.addEventListener('backboard.selectTab', onSelectTabRequest as EventListener);
        return () => window.removeEventListener('backboard.selectTab', onSelectTabRequest as EventListener);
    }, [handleSelectTab]);

    // 차트 로딩 완료 처리 함수
    const handleChartLoaded = () => {
        setIsChartLoading(false);
    };

    // 차트 설정이 변경될 때마다 로딩 상태 리셋
    useEffect(() => {
        if (chartConfig) {
            // 차트 설정이 변경되면(다른 심볼 선택 시) 로딩 상태 활성화
            setIsChartLoading(true);
        }
    }, [chartConfig]);

    // 문서 타이틀 동적 업데이트: 끝에 항상 "| BackBoard"를 추가
    useEffect(() => {
        const tabLabelMap: Record<string, string> = {
            StrategyEditor: '전략 에디터',
            Overview: '오버뷰',
            Performance: '성과 지표',
            Plot: '성과 분석',
            Chart: '거래 차트',
            TradeList: '거래 내역',
            Config: '백테스팅 설정',
            Log: '백테스팅 로그'
        };

        let title: string;

        if (tab === 'Chart' && chartConfig && chartConfig.symbol) {
            // '심볼 - 거래 차트' 형식
            title = `${chartConfig.symbol} - 거래 차트`;
        } else {
            // 기본: 탭 레이블만
            title = tabLabelMap[tab] || tab;
        }

        // 항상 BackBoard 접미사 추가
        document.title = `${title} | BackBoard`;
    }, [tab, chartConfig]);

    // config를 백그라운드에서 로딩 (3회 재시도). 실패해도 UI 오류는 표시하지 않음
    useEffect(() => {
        let cancelled = false;

        // result 전환 시 이전 result의 차트 전역 변수들을 초기화
        if (typeof window !== 'undefined') {
            clearChartGlobals();
        }

        setConfig(null);
        setConfigResult(null);

        const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

        const loadConfigWithRetries = async (maxAttempts = 3) => {
            if (!selectedResult) {
                setConfig(null);
                setConfigResult(null);
                return;
            }

            for (let attempt = 1; attempt <= maxAttempts; attempt++) {
                try {
                    const configUrl = `/api/config?result=${encodeURIComponent(selectedResult)}&version=${selectedResultVersion}`;
                    const data = await (window.__resultsFetchParsed
                        ? window.__resultsFetchParsed(configUrl)
                        : (await (await fetch(configUrl)).json()));

                    if (cancelled) {
                        return;
                    }

                    // 성공 시 상태 업데이트
                    setConfig(data);
                    setConfigResult(selectedResult);
                    // 열어 둔 차트는 같은 심볼을 새 결과의 설정으로 (없는 심볼이면 첫 심볼)
                    setChartConfig(prev => {
                        const symbols: SymbolConfig[] = data['심볼'] ?? [];
                        const symbol = prev && (symbols.find(s => s['심볼 이름'] === prev.symbol) ?? symbols[0]);
                        const next = symbol && symbolChartConfig(symbol);

                        return next && JSON.stringify(next) !== JSON.stringify(prev) ? next : prev;
                    });

                    // config 로딩 후 window.indicatorPaths 전역 공유
                    (window as any).indicatorPaths = {};
                    data['지표']?.forEach((indicator: any) => {
                        const indicatorName = indicator['지표 이름'] || 'unknown_indicator';
                        const indicatorPath = indicator['데이터 경로'] || '';
                        const plotType = indicator['플롯']?.['플롯 종류'];

                        if (plotType !== '비활성화' && indicatorPath) {
                            (window as any).indicatorPaths[indicatorName] = indicatorPath.replace(/\/[^/]*$/, '');
                        }
                    });

                    return; // 성공하면 종료
                } catch {
                    // 마지막 시도 전에는 경고만 남기고 잠시 대기 후 재시도
                    if (attempt < maxAttempts) {
                        // 간단한 지연(지수 백오프의 단순화)
                        // 첫 재시도는 200ms, 다음은 500ms
                        await sleep(attempt === 1 ? 200 : 500);

                        continue;
                    }

                    // 모든 시도 실패: 오류 표시를 내리지 않고 조용히 처리
                    if (cancelled) {
                        setConfigResult(null);
                        return;
                    }

                    setConfig(null);
                    return;
                }
            }
        };

        loadConfigWithRetries(3).then();

        return () => {
            cancelled = true;
        };
    }, [selectedResult, selectedResultVersion]);

    // 초기 설정 (줌 방지 등)
    useEffect(() => {
        // 줌인/아웃 방지
        const preventZoom = (event: WheelEvent | KeyboardEvent) => {
            if (
                (event instanceof WheelEvent && event.ctrlKey) ||
                (event instanceof KeyboardEvent && event.ctrlKey &&
                    (event.key === '+' || event.key === '-' || event.key === '0'))
            ) {
                event.preventDefault();
            }
        };

        window.addEventListener('wheel', preventZoom, {passive: false});
        window.addEventListener('keydown', preventZoom);

        // 앱 전체 부드러운 스크롤 (백테스팅 로그와 같은 움직임)
        const removeSmoothScroll = installSmoothScroll();

        return () => {
            window.removeEventListener('wheel', preventZoom);
            window.removeEventListener('keydown', preventZoom);
            removeSmoothScroll();
        };
    }, []);

    // 탭의 CSS 클래스 (전환 중에는 옅어지는 앞 화면도 보이는 상태)
    const getTabClass = (tabName: string) => {
        const shown = tabName === tab || (isAnimating && tabName === prevTab);

        return `tab-content${shown ? '' : ' tab-content-hidden'}`;
    };

    // 탭 컨텐츠의 스타일 결정
    const getTabStyle = (tabName: string) => {
        const isCurrentTab = tabName === tab;
        const isAnimatingTab = isAnimating && (tabName === tab || tabName === prevTab);

        // 타입 미리 정의
        const pointerEventsValue: "auto" | "none" = isCurrentTab || (isAnimating && tabName === tab) ? "auto" : "none";

        // 방문한 탭은 숨기되 언마운트하지 않음 - visibility와 opacity 사용
        const visibilityValue: "visible" | "hidden" = (isCurrentTab || isAnimatingTab) ? "visible" : "hidden";
        const opacityValue = (isCurrentTab || isAnimatingTab) ? 1 : 0;

        return {
            height: "100%",
            width: "100%",
            position: "absolute" as const,
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: tabName === "Performance" ? 'transparent' : undefined, // Performance 배경 투명 유지
            overflow: 'clip',   // 스크롤은 화면마다 안쪽 상자가 함 → 떠 있는 패널 때문에 바깥에 스크롤바가 생기지 않게
            pointerEvents: pointerEventsValue, // 현재 탭만 인터랙션 허용
            display: visitedTabs[tabName] ? 'block' : 'none', // 방문한 탭은 DOM에 유지
            visibility: visibilityValue, // visibility로 시각적 표시 제어
            opacity: opacityValue,
        };
    };

    // 필터 패널: 결과가 있고 거래 기반 화면일 때만
    const filterPanelOpen = Boolean(selectedResult) && filterExpanded && FILTER_TABS.includes(tab);

    // 화면 전환 (Styles/theme.css '화면 전환' 설명): 새 화면은 바로 제자리에 다 그려져 있고, 앞 화면이 그 위에서 옅어짐
    // - 앞 화면 · 빠지는 패널은 있던 자리에 고정(.bb-ghost) → 필터 패널이 들어오고 빠져 본문 폭이 바뀌어도 밀리지 않음
    const ghostsRef = useRef<{ el: HTMLElement; at: DOMRect }[]>([]);
    useLayoutEffect(() => {
        const ghosts = ghostsRef.current;
        ghostsRef.current = [];
        if (!isAnimating || prevTab === tab || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            return;
        }

        const fades = ghosts
            .filter(({el}) => el.dataset.tab === prevTab || el.hidden)
            .map(({el, at}) => {
                el.classList.add('bb-ghost');
                Object.entries({left: at.left, top: at.top, width: at.width, height: at.height})
                    .forEach(([k, v]) => el.style.setProperty(`--g-${k}`, `${v}px`));

                return {el, fade: fadeOut(el)};
            });

        return () => fades.forEach(({el, fade}) => {
            el.classList.remove('bb-ghost');
            fade.cancel();
        });
    }, [isAnimating, tab, prevTab]);

    // 패널을 넣고 뺀 바로 그 프레임에 바뀐 본문 폭에 맞춰 차트들이 크기를 맞추게 (옅어지는 앞 화면을 고정한 다음에)
    useLayoutEffect(() => {
        window.dispatchEvent(new Event('resize'));
    }, [filterPanelOpen]);

    return (
        <div className="bb-shell">
            {/* 이미지 로딩 중이거나 StrategyEditor가 활성화되어 있지만 아직 준비되지 않은 경우 전체 화면 로딩 스피너 표시 */}
            {(isGlobalLoading || isSelectingResult || (tab === 'StrategyEditor' && !isStrategyEditorReady)) &&
                <LoadingSpinner/>}

            {/* 별 배경: 옵션으로만 (기본 꺼짐), 차트 탭에서는 숨김 */}
            {starFieldOn && (
                <div style={{
                    position: 'absolute',
                    inset: 0,
                    opacity: tab === "Chart" ? 0 : 1,
                    zIndex: 0,
                    pointerEvents: 'none',
                    visibility: tab === "Chart" ? 'hidden' : 'visible',
                }}>
                    <Suspense fallback={<div/>}>
                        <StarField/>
                    </Suspense>
                </div>
            )}

            {/* 서버 오류 발생 시 배너 표시 */}
            {serverError && <ServerAlert serverError={serverError}/>}

            <Sidebar
                onSelectTab={handleSelectTab}
                activeTab={tab}
                config={config || {}}
                isChartLoading={isChartLoading}
                activeSymbol={tab === "Chart" ? chartConfig?.symbol : undefined}
                lastChartSymbol={chartConfig?.symbol}
                isAnimating={isAnimating}
                timeframe={chartConfig?.timeframe}
            />

            <div className="bb-main-col">
                <FilterTitleBar
                    activeTab={tab}
                    showFilterButton={Boolean(selectedResult) && FILTER_TABS.includes(tab)}
                    filterOpen={filterPanelOpen}
                    onToggleFilter={() => setFilterExpanded(v => !v)}
                >
                    {tab === "Chart" && selectedResult && chartConfig && (
                        <TimeframePicker
                            value={chartTimeframe}
                            own={chartConfig.timeframe}
                            loading={isTimeframeLoading}
                            onPick={pickTimeframe}
                        />
                    )}
                </FilterTitleBar>

                <div className="bb-body">
            <main
                className="h-full overflow-hidden flex flex-col w-full main-content bb-content"
                style={{zIndex: 1}}
            >
                {/* 애니메이션 컨테이너 - 항상 overflow hidden으로 설정하여 중첩 스크롤바 방지 */}
                <div className="tab-container"
                     style={{overflow: "hidden", flex: 1, minHeight: 0}}>
                    {/* 각 탭 컨텐츠를 방문 상태에 기반하여 조건부 렌더링 */}

                    <div
                        className={getTabClass("StrategyEditor")}
                        style={getTabStyle("StrategyEditor")}
                        data-tab="StrategyEditor"
                    >
                        {/* StrategyEditor는 방문한 경우에만 렌더링, 이후에는 display로 제어 */}
                        {visitedTabs["StrategyEditor"] && (
                            <Suspense fallback={<div/>}>
                                <StrategyEditor
                                    isActive={tab === "StrategyEditor"}
                                    onFullyLoaded={() => setIsStrategyEditorReady(true)}
                                />
                            </Suspense>
                        )}
                    </div>

                    <div
                        className={getTabClass("Overview")}
                        style={getTabStyle("Overview")}
                        data-tab="Overview"
                    >
                        {/* Overview는 방문한 경우에만 렌더링, 이후에는 display로 제어 */}
                        {visitedTabs["Overview"] && (
                            <TradeDataScope deferred={tab !== "Overview"}>
                                <Suspense fallback={<LoadingSpinner/>}>
                                    <Overview symbols={config?.["심볼"] ?? NO_SYMBOLS}/>
                                </Suspense>
                            </TradeDataScope>
                        )}
                    </div>

                    <div
                        className={getTabClass("Performance")}
                        style={getTabStyle("Performance")}
                        data-tab="Performance"
                    >
                        {/* Performance는 방문한 경우에만 렌더링, 이후에는 display로 제어 */}
                        {visitedTabs["Performance"] && (
                            <TradeDataScope deferred={tab !== "Performance"}>
                                <Suspense fallback={<LoadingSpinner/>}>
                                    <Performance config={config || {}}/>
                                </Suspense>
                            </TradeDataScope>
                        )}
                    </div>

                    <div
                        className={getTabClass("Plot")}
                        style={getTabStyle("Plot")}
                        data-tab="Plot"
                    >
                        {/* Plot 탭은 방문한 경우에만 렌더링, 이후에는 display로 제어 */}
                        {visitedTabs["Plot"] && (
                            <TradeDataScope deferred={tab !== "Plot"}>
                                <Suspense fallback={<LoadingSpinner/>}>
                                    <Plot plotType={activePlotType} config={config}/>
                                </Suspense>
                            </TradeDataScope>
                        )}
                    </div>

                    <div
                        className={getTabClass("Chart")}
                        style={getTabStyle("Chart")}
                        data-tab="Chart"
                    >
                        {/* Chart 탭은 방문한 경우에만 렌더링하고 chartConfig와 config가 있고, 현재 선택된 result와 config의 result가 일치할 때만 렌더링 */}
                        {visitedTabs["Chart"] && chartConfig && config && configResult === (selectedResult || '') && (
                            <TradeDataScope deferred={tab !== "Chart"}>
                                <Suspense fallback={<LoadingSpinner/>}>
                                    <Chart
                                        key={`${chartConfig.symbol}::${chartResult}`}
                                        symbol={chartConfig.symbol}
                                        timeframe={chartTimeframe}
                                        tradingTimeframe={chartConfig.timeframe}
                                        onTimeframeChange={pickTimeframe}
                                        onTimeframeLoading={setIsTimeframeLoading}
                                        priceStep={chartConfig.priceStep}
                                        pricePrecision={chartConfig.pricePrecision}
                                        config={config}
                                        result={selectedResult || ''}
                                        resultVersion={selectedResultVersion}
                                        onChartLoaded={handleChartLoaded}
                                        picked={picked.Chart}
                                        onArrive={arriveChart}
                                    />
                                </Suspense>
                            </TradeDataScope>
                        )}

                        {/* Chart가 완전 언마운트 되는 동안 또는 config 로딩 중일 때 로딩 표시 */}
                        {visitedTabs["Chart"] && chartConfig && !config && (
                            <div style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                height: '100%'
                            }}>
                                <LoadingSpinner/>
                            </div>
                        )}
                    </div>

                    <div
                        className={getTabClass("TradeList")}
                        style={getTabStyle("TradeList")}
                        data-tab="TradeList"
                    >
                        {/* TradeList 탭은 방문한 경우에만 렌더링, 이후에는 display로 제어 */}
                        {visitedTabs["TradeList"] && (
                            <TradeDataScope deferred={tab !== "TradeList"}>
                                <Suspense fallback={<LoadingSpinner/>}>
                                    <TradeList config={config || {}} picked={picked.TradeList} onArrive={arriveList}/>
                                </Suspense>
                            </TradeDataScope>
                        )}
                    </div>

                    <div
                        className={getTabClass("Config")}
                        style={getTabStyle("Config")}
                        data-tab="Config"
                    >
                        {/* Config 탭은 방문한 경우에만 렌더링, 이후에는 display로 제어 */}
                        {visitedTabs["Config"] && (
                            <Suspense fallback={<LoadingSpinner/>}>
                                <Config config={config || {}}/>
                            </Suspense>
                        )}
                    </div>

                    <div
                        className={getTabClass("Log")}
                        style={getTabStyle("Log")}
                        data-tab="Log"
                    >
                        {/* Log 탭은 방문한 경우에만 렌더링, 이후에는 display로 제어 */}
                        {visitedTabs["Log"] && (
                            <Suspense fallback={<LoadingSpinner/>}>
                                <Log/>
                            </Suspense>
                        )}
                    </div>
                </div>
            </main>

                    {/* 한 번 연 패널은 거래 기반이 아닌 화면(전략 에디터 등)에서도 숨겨 두기만 함
                        (돌아올 때 필터 분포를 다시 계산하지 않아 전환이 바로 끝남) */}
                    {Boolean(selectedResult) && filterExpanded && (
                        <FilterPanel timeframe={chartConfig?.timeframe} hidden={!filterPanelOpen}/>
                    )}
                </div>
            </div>

        </div>
    );
}

function App() {
    return (
        <WebSocketProvider>
            <ResultsProvider>
                <TradeFilterProvider>
                    <LogoProvider>
                        <AppContent/>
                        <TooltipLayer/>
                        <ValueCopyLayer/>
                        <TradeMenuLayer/>
                    </LogoProvider>
                </TradeFilterProvider>
            </ResultsProvider>
        </WebSocketProvider>
    );
}

export default App;
