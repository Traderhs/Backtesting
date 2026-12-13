import React, {useEffect, useRef, useState} from "react"
import 'react-datepicker/dist/react-datepicker.css'
import {
    BarChart3,
    CandlestickChart,
    Code2,
    FileText,
    LayoutDashboard,
    LineChart,
    SlidersHorizontal,
    Table2
} from 'lucide-react'
import {useLogo} from "@/Contexts/LogoContext"
import {useResults} from '@/Contexts/ResultsContext';
import {RAIL, useMedia} from '@/Components/Shell/useMedia';
import {symbolChartConfig} from "@/Components/Shell/ScreenTabs";
import ResultPicker from "./ResultPicker";
import './Sidebar.css';

// 탭 순서 정의 (애니메이션 방향 결정에 사용)
const tabOrder = ["StrategyEditor", "Overview", "Performance", "Plot", "Chart", "TradeList", "Config", "Log"];

// Plot 탭 내부 순서 정의
const plotTypeOrder = ["equity-drawdown", "profit-loss-comparison", "holding-time-pnl-distribution", "symbol-performance"];

// 사이드바 아이콘은 서버 API를 통해 가져옴 (필터 영역 등 기존 화면에서 계속 사용)
const getSidebarIconUrl = (name: string) => {
    return `/api/icon?name=${encodeURIComponent(name)}`;
};

// 기존 .ico 아이콘 컴포넌트: 이미지 로드 실패 시 표시하지 않음
const SidebarIcon: React.FC<{ name: string; alt?: string; className?: string }> = ({name, alt, className}) => {
    const [failed, setFailed] = useState(false);
    const src = getSidebarIconUrl(name);

    if (failed) {
        return null;
    }

    return (
        <img
            src={src}
            alt={alt}
            className={className}
            onError={() => setFailed(true)}
            style={{width: '27px', height: '27px', verticalAlign: 'middle'}}
        />
    );
};

/**
 * 사이드바 컴포넌트 Props 인터페이스
 * @property onSelectTab - 탭 선택 시 호출될 콜백 함수, 탭 이름, 차트 설정, 애니메이션 방향을 받을 수 있음
 * @property activeTab - 현재 활성화된 탭 이름
 * @property config - 백테스팅 설정 및 심볼 정보를 포함한 설정 객체
 * @property isChartLoading - 차트 로딩 중 여부
 * @property activeSymbol - 현재 활성화된 차트 심볼
 * @property activePlotType - 활성화된 Plot 타입
 * @property lastChartSymbol - 마지막으로 본 차트 심볼 (거래 차트를 다시 열 때 사용)
 * @property isAnimating - 탭 전환 애니메이션 중인지 여부
 * @property timeframe - 차트의 타임프레임 (필터 패널로 전달용, 사이드바에서는 사용하지 않음)
 */
interface SidebarProps {
    onSelectTab: (tab: string, configParam?: {
        symbol?: string,
        timeframe?: string,
        priceStep?: number,
        pricePrecision?: number,
        plotType?: string
    }, direction?: 'left' | 'right') => void
    activeTab: string
    config: any;
    isChartLoading?: boolean;
    activeSymbol?: string;
    activePlotType?: string;
    lastChartSymbol?: string;
    isAnimating?: boolean;
    timeframe?: string;
}

export default function Sidebar({
                                    onSelectTab,
                                    activeTab,
                                    config,
                                    isChartLoading: externalChartLoading,
                                    activePlotType,
                                    lastChartSymbol,
                                    isAnimating
                                }: SidebarProps) {
    const [internalChartLoading, setInternalChartLoading] = useState(false);
    const isChartLoading = externalChartLoading !== undefined ? externalChartLoading : internalChartLoading;
    const chartLoadingTimerRef = useRef<NodeJS.Timeout | null>(null);
    const [logosPreloaded, setLogosPreloaded] = useState(false);
    const {preloadLogos} = useLogo();
    const sidebarRef = useRef<HTMLElement>(null);
    const {selectedResult} = useResults();

    // 이전 활성 탭 인덱스를 저장하기 위한 Ref
    const prevActiveTabIndexRef = useRef<number | null>(null);

    useEffect(() => {
        const initialIndex = tabOrder.indexOf(activeTab);
        prevActiveTabIndexRef.current = initialIndex !== -1 ? initialIndex : null;
    }, [activeTab]);

    // 다른 탭으로 이동 시 로딩 상태 즉시 해제
    useEffect(() => {
        if (activeTab !== "Chart" && externalChartLoading === undefined && internalChartLoading) {
            setInternalChartLoading(false);
            if (chartLoadingTimerRef.current) {
                clearTimeout(chartLoadingTimerRef.current);
                chartLoadingTimerRef.current = null;
            }
        }
    }, [activeTab, externalChartLoading, internalChartLoading]);

    // 컴포넌트 마운트 시 심볼 로고 프리로딩
    useEffect(() => {
        if (config && config["심볼"] && !logosPreloaded) {
            preloadLogos(config["심볼"].map((sym: any) => sym["심볼 이름"]));
            setLogosPreloaded(true);
        }
    }, [config, preloadLogos, logosPreloaded]);

    const hasSelectedResult = Boolean(selectedResult);

    useEffect(() => {
        const el = sidebarRef.current;
        if (!el) {
            return;
        }

        const editorOnly = !hasSelectedResult;
        el.classList.toggle('sidebar-editor-only', Boolean(editorOnly));

        // selectedResult가 없는 경우 전략 에디터로 강제 이동
        if (editorOnly && activeTab !== 'StrategyEditor') {
            onSelectTab('StrategyEditor');
        }
    }, [hasSelectedResult, activeTab, onSelectTab]);


    /**
     * 탭 전환 (애니메이션 중에는 무시, 방향은 탭 순서로 결정)
     */
    const handleTabChange = (tab: string, chartConfig?: any, plotType?: string) => {
        if (isAnimating) {
            return;
        }

        if (chartLoadingTimerRef.current) {
            clearTimeout(chartLoadingTimerRef.current);
            chartLoadingTimerRef.current = null;
        }

        let direction: 'left' | 'right' | undefined = undefined;

        const currentTabIndex = tabOrder.indexOf(activeTab);
        const targetTabIndex = tabOrder.indexOf(tab);

        const isSymbolChange = tab === "Chart" && activeTab === "Chart" && chartConfig;
        const isPlotTypeChange = tab === "Plot" && activeTab === "Plot" && plotType;

        if (isPlotTypeChange) {
            const currentPlotTypeIndex = plotTypeOrder.indexOf(activePlotType || '');
            const targetPlotTypeIndex = plotTypeOrder.indexOf(plotType);

            if (currentPlotTypeIndex !== -1 && targetPlotTypeIndex !== -1) {
                if (targetPlotTypeIndex > currentPlotTypeIndex) {
                    direction = 'right';
                } else if (targetPlotTypeIndex < currentPlotTypeIndex) {
                    direction = 'left';
                }
            }
        } else if (!isSymbolChange && !isPlotTypeChange && currentTabIndex !== -1 && targetTabIndex !== -1) {
            if (targetTabIndex > currentTabIndex) {
                direction = 'right';
            } else if (targetTabIndex < currentTabIndex) {
                direction = 'left';
            }
        }

        if (tab === "Chart" && chartConfig) {
            if (externalChartLoading === undefined) {
                setInternalChartLoading(false);
            }

            onSelectTab(tab, chartConfig, direction);
        } else if (tab === "Plot" && plotType) {
            onSelectTab(tab, {plotType: plotType}, direction);
        } else {
            if (externalChartLoading === undefined) {
                setInternalChartLoading(false);
            }

            onSelectTab(tab, undefined, direction);
        }

        if (targetTabIndex !== -1) {
            prevActiveTabIndexRef.current = targetTabIndex;
        }
    };

    // 거래 차트: 마지막으로 본 심볼(없으면 첫 심볼)로 연다. 심볼 전환은 화면 위 탭에서
    const openChart = () => {
        if (isAnimating || (activeTab === "Chart" && isChartLoading)) return;
        if (activeTab === "Chart") return;

        const list: any[] = (config && config["심볼"]) || [];
        const sym = list.find((x: any) => x["심볼 이름"] === lastChartSymbol) || list[0];
        if (!sym) return;

        handleTabChange("Chart", symbolChartConfig(sym));
    };

    // 성과 분석: 한 페이지라 그냥 연다 (마지막 스크롤 위치 유지)
    const openPlot = () => {
        if (isAnimating || activeTab === "Plot") return;

        handleTabChange("Plot");
    };

    const locked = !hasSelectedResult;
    const rail = useMedia(RAIL);    // 좁은 창: 아이콘만 보이므로 이름은 툴팁으로

    const navBtn = (tab: string, label: string, icon: React.ReactNode, extra?: React.ReactNode, onOpen?: () => void) => (
        <button
            type="button"
            className={`bb-nav ${activeTab === tab ? 'on' : ''}`}
            aria-current={activeTab === tab ? 'page' : undefined}
            aria-label={label}
            data-tip={rail ? label : undefined}
            disabled={locked && tab !== 'StrategyEditor'}
            onClick={() => (onOpen ? onOpen() : handleTabChange(tab))}
        >
            {icon}
            <span>{label}</span>
            {extra}
        </button>
    );

    return (
        <nav ref={sidebarRef} className="bb bb-sidebar" aria-label="주 메뉴">
            <div className="bb-brand">
                <img src={getSidebarIconUrl("backboard.ico")} alt="" width={22} height={22}
                     onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')}/>
                <b>BackBoard</b>
            </div>

            <ResultPicker/>

            <div className="bb-grp">작업공간</div>
            {navBtn('StrategyEditor', '전략 에디터', <Code2 size={18} strokeWidth={1.75}/>)}

            <div className="bb-grp">결과{locked && <small> · 첫 실행 후 열림</small>}</div>
            {navBtn('Overview', '오버뷰', <LayoutDashboard size={18} strokeWidth={1.75}/>)}
            {navBtn('Performance', '성과 지표', <BarChart3 size={18} strokeWidth={1.75}/>)}

            {navBtn('Plot', '성과 분석', <LineChart size={18} strokeWidth={1.75}/>, undefined, openPlot)}
            {navBtn('Chart', '거래 차트', <CandlestickChart size={18} strokeWidth={1.75}/>, undefined, openChart)}
            {navBtn('TradeList', '거래 내역', <Table2 size={18} strokeWidth={1.75}/>)}

            <div className="bb-grp">기록</div>
            {navBtn('Config', '백테스팅 설정', <SlidersHorizontal size={18} strokeWidth={1.75}/>)}
            {navBtn('Log', '백테스팅 로그', <FileText size={18} strokeWidth={1.75}/>)}

        </nav>
    )
}

export {SidebarIcon}
