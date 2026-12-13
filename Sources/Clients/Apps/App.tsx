import {lazy, Suspense, useEffect, useLayoutEffect, useRef, useState} from "react";
import {useWebSocket, WebSocketProvider} from '@/Components/Server/WebSocketContext';
import ServerAlert from "@/Components/Server/ServerAlert.tsx";
import {installSmoothScroll} from "@/Components/Common/SmoothScroll";
import {TradeFilterProvider} from "@/Components/TradeFilter/TradeFilterProvider.tsx";
import {LogoProvider, useLogo} from "@/Contexts/LogoContext";
import {ResultsProvider, useResults} from '@/Contexts/ResultsContext';
import Sidebar from "@/Components/Sidebar/Sidebar";
import TitleBar from "@/Components/Window/TitleBar";
import FilterPanel from "@/Components/Shell/FilterPanel";
import {FILTER_TABS, PLOT_TYPES, tradeCount} from "@/Components/Shell/nav";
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

// 별 배경은 기본으로 끔 (숫자 가독성). localStorage 'backboard.starfield' = 'on' 이면 켬
const isStarFieldOn = () => {
    try {
        return localStorage.getItem('backboard.starfield') === 'on';
    } catch {
        return false;
    }
};

// CSS cubic-bezier(x1, y1, x2, y2) 와 같은 곡선 (화면 전환 루프용)
const cubicBezier = (x1: number, y1: number, x2: number, y2: number) => {
    const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
    const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
    const X = (t: number) => ((ax * t + bx) * t + cx) * t;
    const Y = (t: number) => ((ay * t + by) * t + cy) * t;
    return (x: number) => {
        if (x <= 0) return 0;
        if (x >= 1) return 1;
        let lo = 0, hi = 1, t = x;
        for (let i = 0; i < 40; i++) {
            if (X(t) < x) lo = t; else hi = t;
            t = (lo + hi) / 2;
        }
        return Y(t);
    };
};

// 화면 전환: 0.5s, 구간마다 이 곡선 (0~30% 나감 · 30~75% 들어옴, Styles/theme.css '화면 전환' 설명)
const TAB_EASE = cubicBezier(0.16, 1, 0.3, 1);
const TAB_DUR = 500;
const TAB_SHIFT = 32;

// 상단바 + 필터 결과 거래 수: 결과를 읽는 건 상단바만 (앱 틀 전체가 필터 바뀔 때마다 다시 그리지 않게)
// 상단바 + 필터가 거래를 걸러 내고 있는지 (필터 버튼의 금색 점, 결과 건수는 필터 패널 꼬리에만)
function FilterTitleBar(props: {
    activeTab: string;
    showFilterButton: boolean;
    filterOpen: boolean;
    onToggleFilter: () => void;
}) {
    const {allTrades, filteredTrades} = useTradeData();

    return <TitleBar {...props} filterActive={tradeCount(filteredTrades) < tradeCount(allTrades)}/>;
}

function AppContent() {
    const {serverError} = useWebSocket();
    const {isGlobalLoading} = useLogo(); // 전체 로딩 상태 가져오기
    const [tab, setTab] = useState("StrategyEditor");
    const [prevTab, setPrevTab] = useState("StrategyEditor");
    const [animationDirection, setAnimationDirection] = useState<"" | "slide-in-left" | "slide-in-right">("");
    const [isAnimating, setIsAnimating] = useState(false);
    const {selectedResult, isSelectingResult, selectedResultVersion} = useResults();
    const {filterExpanded, setFilterExpanded} = useTradeFilterPanel();
    const [starFieldOn] = useState(isStarFieldOn);

    // 탭 순서 정의
    const tabOrder = ["StrategyEditor", "Overview", "Performance", "Plot", "Chart", "TradeList", "Config", "Log"];

    // 플롯 타입 순서 정의 (애니메이션 방향 결정용)
    const plotTypeOrder = PLOT_TYPES.map(p => p.id);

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
    const [config, setConfig] = useState<any>(null);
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
        configParam?: {
            symbol?: string;
            timeframe?: string;
            priceStep?: number;
            pricePrecision?: number;
            plotType?: string;
        },
        sidebarDirection?: 'left' | 'right'
    ) => {
        // 같은 탭을 클릭했고, 설정 변경이 없는 경우 무시
        if (tabName === tab && !configParam) {
            return;
        }

        // 이동 방향 설정
        let direction: "slide-in-left" | "slide-in-right";

        // Sidebar에서 전달받은 direction이 있으면 우선 사용
        if (sidebarDirection) {
            direction = sidebarDirection === 'left' ? "slide-in-left" : "slide-in-right";
        }
        // Sidebar에서 전달받은 direction이 없는 경우에만 기존 로직 사용
        else if (tabName === "Chart" && configParam && 'symbol' in configParam) {
            const symbols = config?.["심볼"] || [];

            // 현재 활성화된 심볼 (이전 심볼)
            const currentSymbol = chartConfig?.symbol;
            // 새로 선택된 심볼
            const newSymbol = configParam.symbol;

            // 현재 심볼이 없으면 (첫 차트 진입) 항상, 오른쪽에서 등장
            if (!currentSymbol) {
                direction = "slide-in-right";
            } else {
                // 인덱스 기반 방향 결정 (인덱스가 확실하게 있을 때만)
                const currentIndex = symbols.findIndex((s: any) => s["심볼 이름"] === currentSymbol);
                const newIndex = symbols.findIndex((s: any) => s["심볼 이름"] === newSymbol);

                if (currentIndex !== -1 && newIndex !== -1) {
                    // 인덱스 값이 커질수록 오른쪽에서 들어오게 (탭 이동과 일치)
                    direction = currentIndex < newIndex ? "slide-in-right" : "slide-in-left";
                } else {
                    // 인덱스를 찾지 못한 경우 기본값
                    direction = "slide-in-right";
                }
            }
        }
        // Plot 타입 변경 시 핸들링 - configParam에서 plotType 확인
        else if (tabName === "Plot" && configParam && 'plotType' in configParam && configParam.plotType && configParam.plotType !== activePlotType) {
            // Plot 탭 내에서 플롯 타입 변경 시 인덱스 기반 방향 결정
            const currentPlotTypeIndex = plotTypeOrder.indexOf(activePlotType);
            const newPlotTypeIndex = plotTypeOrder.indexOf(configParam.plotType);

            if (currentPlotTypeIndex !== -1 && newPlotTypeIndex !== -1) {
                direction = currentPlotTypeIndex < newPlotTypeIndex ? "slide-in-right" : "slide-in-left";
            } else {
                // 인덱스를 찾지 못한 경우 기본값 (오른쪽)
                direction = "slide-in-right";
            }
        } else if (tabName === tab) {
            // 같은 탭에서 다른 변경 (거의 발생하지 않음)
            direction = "slide-in-right";
        } else {
            // 다른 탭으로 이동
            const prevIndex = tabOrder.indexOf(tab);
            const newIndex = tabOrder.indexOf(tabName);
            direction = prevIndex < newIndex ? "slide-in-right" : "slide-in-left";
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
            // 애니메이션 설정
            setIsAnimating(true);
            setAnimationDirection(direction);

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
                    setAnimationDirection("");

                    // 약간의 딜레이 후 상태 변경으로 리렌더링 유도
                    setTimeout(() => {
                        requestAnimationFrame(() => {
                            // 상태 업데이트를 통해 리렌더링 트리거
                            setVisitedTabs(prev => ({...prev}));
                        });
                    }, 50);
                });
            }, 500);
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

                handleSelectTab(detail.tab, detail.config as any, detail.direction as any);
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

    // 탭의 CSS 클래스 결정 (탭 전환 애니메이션 용도)
    const getTabClass = (tabName: string) => {
        const baseClass = "tab-content";
        let resultClass;

        if (!isAnimating) {
            // 애니메이션 없을 때 현재 탭은 기본 클래스만
            resultClass = tabName === tab ? baseClass : `${baseClass} tab-content-hidden`; // 비활성 탭은 숨김 클래스 추가
        } else {
            // 애니메이션 중일 때
            if (tabName === tab) { // 새로 활성화될 탭
                resultClass = `${baseClass} tab-content-enter`;
            } else if (tabName === prevTab) { // 비활성화될 탭
                resultClass = `${baseClass} tab-content-exit`;
            } else {
                // 그 외 (애니메이션과 관련 없는 탭)
                resultClass = `${baseClass} tab-content-hidden`; // 기본적으로 숨김
            }
        }

        return resultClass;
    };

    // 탭 컨텐츠의 스타일 결정
    const getTabStyle = (tabName: string) => {
        const isCurrentTab = tabName === tab;
        const isAnimatingTab = isAnimating && (tabName === tab || tabName === prevTab);

        // 타입 미리 정의
        const overflowValue: "hidden" | "auto" = isAnimating ? "hidden" : (isCurrentTab ? "auto" : "hidden");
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
            overflow: overflowValue,
            pointerEvents: pointerEventsValue, // 현재 탭만 인터랙션 허용
            display: visitedTabs[tabName] ? 'block' : 'none', // 방문한 탭은 DOM에 유지
            visibility: visibilityValue, // visibility로 시각적 표시 제어
            opacity: opacityValue, // 전환 중 두 화면의 보이기 · 움직임은 아래 화면 전환 루프가 그림
        };
    };

    // 필터 패널: 결과가 있고 거래 기반 화면일 때만
    const filterPanelOpen = Boolean(selectedResult) && filterExpanded && FILTER_TABS.includes(tab);

    // 실제로 보이는 패널: 화면 전환이 아니면 바로(버튼으로 열고 닫기 등), 화면 전환이면 덮개가 다 덮은 30% 순간에 바뀜
    const [panelShown, setPanelShown] = useState(false);
    useLayoutEffect(() => {
        if (!isAnimating) {
            setPanelShown(filterPanelOpen);
        }
    }, [filterPanelOpen, isAnimating]);

    // 화면 전환 그리기 (Styles/theme.css '화면 전환' 설명): 덮개 · 두 화면 움직임 · 바꿔 끼우기 · 패널을 한 프레임 루프로
    // - 화면은 GPU 층에 올리지 않음(글자가 끝나고 진해지지 않게): 흐려짐은 바탕색 덮개, 움직임은 정수 px translate
    // - 바꿔 끼우기 · 패널 넣고 빼기는 덮개가 다 덮은 프레임에 한 번에 (중간에 비치는 프레임 없음)
    const xfadeRef = useRef<HTMLDivElement | null>(null);
    useLayoutEffect(() => {
        if (!isAnimating || !animationDirection || prevTab === tab) {
            return;
        }
        const enter = document.querySelector<HTMLElement>(`.tab-content[data-tab="${tab}"]`);
        const exit = document.querySelector<HTMLElement>(`.tab-content[data-tab="${prevTab}"]`);
        const cover = xfadeRef.current;
        const panel = document.querySelector<HTMLElement>('.bb-fpanel');
        const panelCover = panel?.querySelector<HTMLElement>(':scope > .bb-xfade') ?? null;
        const panelTo = filterPanelOpen;
        const panelSwap = Boolean(panel) && panel!.hidden === panelTo;
        const dir = animationDirection === 'slide-in-right' ? 1 : -1;     // 들어오는 화면이 오른쪽(+)에서
        const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

        const veil = (el: HTMLElement | null, o: number) => {
            if (el) {
                el.style.display = o > 0 ? 'block' : 'none';
                el.style.opacity = String(o);
            }
        };
        const shift = (el: HTMLElement | null, x: number) => {
            if (el) {
                el.style.translate = Math.round(x) ? `${Math.round(x)}px 0` : '';
            }
        };

        let swapped = false;
        const swap = () => {
            swapped = true;
            if (exit) {
                // 나간 화면은 바로 숨김: 그 안의 차트 캔버스(GPU 층)가 남아 있으면 겹친 새 화면도 GPU 층으로 올라가
                // 전환이 끝날 때까지 글씨가 흐리게(회색조) 그려졌다가 끝나는 순간 진해짐
                exit.style.opacity = '0';
                exit.style.visibility = 'hidden';
                shift(exit, 0);
            }
            if (enter) {
                enter.style.opacity = '1';
            }
            if (panel && panelSwap) {
                // DOM 만 바로 바꿈. React 상태(panelShown)는 전환이 끝난 뒤 맞춤 (여기서 앱 전체를 다시 그리면 루프가 멈춰 빈 화면이 길어짐)
                panel.hidden = !panelTo;
                panel.style.display = panelTo ? '' : 'none';
                requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
            }
        };
        const finish = () => {
            if (!swapped) {
                swap();
            }
            shift(enter, 0);
            veil(cover, 0);
            veil(panelCover, 0);
        };

        // 첫 그림 전에: 들어오는 화면은 30%까지 숨김 (예전 불투명도 전환은 끔)
        for (const el of [enter, exit]) {
            if (el) {
                el.style.transition = 'none';
            }
        }
        if (enter) {
            enter.style.opacity = '0';
        }

        let raf = 0;
        const t0 = performance.now();
        const frame = (now: number) => {
            const p = still ? 1 : Math.min(1, (now - t0) / TAB_DUR);
            if (p < 0.3) {
                const k = TAB_EASE(p / 0.3);
                veil(cover, k);
                if (panelSwap) {
                    veil(panelCover, k);
                }
                shift(exit, -TAB_SHIFT * dir * k);
            } else {
                if (!swapped) {
                    swap();
                }
                const k = p < 0.75 ? TAB_EASE((p - 0.3) / 0.45) : 1;
                veil(cover, 1 - k);
                if (panelSwap) {
                    veil(panelCover, 1 - k);
                }
                shift(enter, TAB_SHIFT * dir * (1 - k));
            }
            if (p < 1) {
                raf = requestAnimationFrame(frame);
            } else {
                finish();
            }
        };
        frame(t0);

        return () => {
            cancelAnimationFrame(raf);
            finish();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isAnimating, tab, prevTab, animationDirection]);

    // 패널이 실제로 들어오고 빠지면 본문 폭이 바뀌므로 차트들이 다시 크기를 맞추도록 resize 이벤트 전달
    useEffect(() => {
        const fire = () => window.dispatchEvent(new Event('resize'));
        const raf = requestAnimationFrame(fire);
        const t = setTimeout(fire, 220);

        return () => {
            cancelAnimationFrame(raf);
            clearTimeout(t);
        };
    }, [panelShown]);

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
                activePlotType={tab === "Plot" ? activePlotType : undefined}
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
                />

                <div className="bb-body">
            <main
                className="h-full overflow-hidden flex flex-col w-full main-content bb-content"
                style={{zIndex: 1}}
            >
                {/* 애니메이션 컨테이너 - 항상 overflow hidden으로 설정하여 중첩 스크롤바 방지 */}
                <div className={`tab-container ${animationDirection}`}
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
                                    <Overview/>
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
                                        key={`${chartConfig.symbol}::${chartConfig.timeframe}::${selectedResult || 'no-result'}::${selectedResultVersion}`}
                                        symbol={chartConfig.symbol}
                                        timeframe={chartConfig.timeframe}
                                        priceStep={chartConfig.priceStep}
                                        pricePrecision={chartConfig.pricePrecision}
                                        config={config}
                                        result={selectedResult || ''}
                                        resultVersion={selectedResultVersion}
                                        onChartLoaded={handleChartLoaded}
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
                                    <TradeList config={config || {}}/>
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
                {/* 화면 전환 덮개 (아래 화면 전환 루프가 씀) */}
                <div ref={xfadeRef} className="bb-xfade" aria-hidden="true"/>
            </main>

                    {/* 한 번 연 패널은 거래 기반이 아닌 화면(전략 에디터 등)에서도 숨겨 두기만 함
                        (돌아올 때 필터 분포를 다시 계산하지 않아 전환이 바로 끝남) */}
                    {Boolean(selectedResult) && filterExpanded && (
                        <FilterPanel timeframe={chartConfig?.timeframe} hidden={!panelShown}
                                     onClose={() => setFilterExpanded(false)}/>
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
                    </LogoProvider>
                </TradeFilterProvider>
            </ResultsProvider>
        </WebSocketProvider>
    );
}

export default App;
