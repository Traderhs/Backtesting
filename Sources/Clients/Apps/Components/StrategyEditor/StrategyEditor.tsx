import {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {FileText, Play, Square} from 'lucide-react';
import {useWebSocket} from '../Server/WebSocketContext';
import {BarDataType, timeframeToString, TimeframeUnit} from '@/Types/BarData.ts';
import EditorSection from './EditorSection';
import SymbolSection from './SymbolSection';
import BarDataSection from './BarDataSection';
import ConfigSection from './ConfigSection';
import ExchangeSection from './ExchangeSection';
import StrategySection from './StrategySection';
import StrategyPicker from './StrategyPicker';
import SlideMark from '../Shell/SlideMark';
import SwapFade from '../Shell/SwapFade';
import {StrategyProvider, useStrategy} from './StrategyContext';
import '../Common/LoadingSpinner.css';
import './StrategyEditor.css';

// 에디터 탭 목록
type EditorTab = 'data' | 'engine' | 'strategy';

const EDITOR_TABS: { id: EditorTab; label: string }[] = [
    {id: 'data', label: '심볼 · 바 데이터'},
    {id: 'engine', label: '엔진'},
    {id: 'strategy', label: '전략 · 거래소'},
];

function StrategyEditorContent({isActive, onFullyLoaded}: { isActive: boolean, onFullyLoaded?: () => void }) {
    const mainContentRef = useRef<HTMLDivElement | null>(null);

    // 에디터 탭 (데이터 / 엔진 / 전략 · 거래소)
    const [editorTab, setEditorTab] = useState<EditorTab>('data');
    const [titleBarPortal, setTitleBarPortal] = useState<HTMLElement | null>(null);
    const containerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        setTitleBarPortal(document.getElementById('titlebar-actions-portal'));
    }, []);

    // StrategyEditor의 진입 애니메이션(탭 활성화 + fade + motion)이 완전히 끝난 뒤에만 준비 완료 신호 전송
    useEffect(() => {
        if (!isActive || fullyLoadedCalledRef.current || !onFullyLoaded) {
            return;
        }

        let fallbackTimer: number | null = null;
        let scheduleTimer: number | null = null;
        let tabHandled = false;

        const scheduleFullyLoaded = () => {
            if (fullyLoadedCalledRef.current) {
                return;
            }

            // 안전 마진: App 탭 딜레이(≈550ms) + fade/motion(≈400ms) + 여유
            scheduleTimer = window.setTimeout(() => {
                fullyLoadedCalledRef.current = true;
                try {
                    onFullyLoaded();
                } catch {
                    // 안전하게 무시
                }
            }, 1200);
        };

        const tabContent = containerRef.current?.closest('.tab-content');
        const onTabActive = () => {
            tabHandled = true;

            if (fallbackTimer) {
                clearTimeout(fallbackTimer);
                fallbackTimer = null;
            }

            scheduleFullyLoaded();
        };

        if (tabContent) {
            tabContent.addEventListener('tabActive', onTabActive, {once: true});
        }

        // 초기 마운트 시 tabActive 이벤트가 발생하지 않을 수 있으므로 짧게 대기 후 스케줄
        fallbackTimer = window.setTimeout(() => {
            if (!tabHandled) {
                scheduleFullyLoaded();
            }
        }, 50);

        return () => {
            if (fallbackTimer) {
                clearTimeout(fallbackTimer);
            }

            if (scheduleTimer) {
                clearTimeout(scheduleTimer);
            }

            if (tabContent) {
                tabContent.removeEventListener('tabActive', onTabActive as EventListener);
            }
        };
    }, [isActive, onFullyLoaded]);

    const {
        addLog,
        clearLogs,
        isBacktestingRunning,
        setIsBacktestingRunning,
        exchangeConfig,
        symbolConfigs,
        barDataConfigs,
        fundingRatesDirectory,
        engineConfig,
        strategyConfig
    } = useStrategy();

    const {ws} = useWebSocket();

    // 설정의 이전 해시값 저장 (변경 감지용)
    const previousConfigHash = useRef<string>('');
    const barDataNeedsReloadRef = useRef(false);

    // 준비 완료 신호 중복 방지를 위한 플래그
    const fullyLoadedCalledRef = useRef(false);

    // 중단 요청 중복 방지를 위한 플래그
    const stopRequestedRef = useRef(false);

    // 빌드 중 여부를 추적하는 플래그
    const isBuildingRef = useRef(false);

    const [isLogPanelOpen, setIsLogPanelOpen] = useState(false);
    const [logPanelHeight, setLogPanelHeight] = useState(400);

    // 백테스팅 완료/실패/중지 메시지 수신 시 실행 상태 해제
    useEffect(() => {
        if (!ws) {
            return;
        }

        const handleMessage = (event: MessageEvent) => {
            try {
                const data = JSON.parse(event.data);

                if (data.action === 'fetchSuccess') {
                    barDataNeedsReloadRef.current = true;
                }

                if (data.action === 'backtestingSuccess' ||
                    data.action === 'backtestingFailed' ||
                    data.action === 'backtestingStopped' ||
                    data.action === 'fetchSuccess' ||
                    data.action === 'fetchFailed' ||
                    data.action === 'fetchStopped') {
                    setIsBacktestingRunning(false);
                    stopRequestedRef.current = false;
                }
            } catch {
                // JSON 파싱 실패 시 무시
            }
        };

        ws.addEventListener('message', handleMessage);

        return () => {
            ws.removeEventListener('message', handleMessage);
        };
    }, [ws, setIsBacktestingRunning]);

    // 바 데이터 설정 해시 계산 (심볼 리스트 + 바 데이터 설정 + 바 돋보기 상태)
    const calculateConfigHash = () => {
        const config = {
            symbols: [...symbolConfigs],  // 심볼 추가 순서가 의미 있으므로 순서를 보존하여 비교
            barData: barDataConfigs.map(c => ({
                timeframe: timeframeToString(c.timeframe),
                klinesDirectory: c.klinesDirectory,
                barDataType: c.barDataType
            })),
            useBarMagnifier: engineConfig.useBarMagnifier
        };

        return JSON.stringify(config);
    };

    // 백테스팅 실행
    const handleRunSingleBacktesting = async () => {
        // 백테스팅 시작 시각
        const backtestingStartTime = Date.now();

        // 로그 초기화
        clearLogs();

        // 로그 패널이 닫혀있으면 자동으로 열기
        if (!isLogPanelOpen) {
            setIsLogPanelOpen(true);
        }

        if (!ws || ws.readyState !== WebSocket.OPEN) {
            addLog('ERROR', 'WebSocket 연결이 없습니다.');
            return;
        }

        if (!exchangeConfig.apiKeyEnvVar.trim()) {
            addLog('ERROR', 'Binance API Key의 환경 변수 이름을 입력해 주세요.');
            return;
        }

        if (!exchangeConfig.apiSecretEnvVar.trim()) {
            addLog('ERROR', 'Binance API Secret의 환경 변수 이름을 입력해 주세요.');
            return;
        }

        if (!exchangeConfig.exchangeInfoPath.trim()) {
            addLog('ERROR', '거래소 정보 파일 경로를 입력해 주세요.');
            return;
        }

        if (!exchangeConfig.leverageBracketPath.trim()) {
            addLog('ERROR', '레버리지 구간 파일 경로를 입력해 주세요.');
            return;
        }

        if (symbolConfigs.length === 0) {
            addLog('ERROR', '백테스팅을 실행하려면 최소 1개의 심볼이 필요합니다. 심볼을 추가해 주세요.');
            return;
        }

        const configsToValidate = barDataConfigs.filter(config =>
            config.barDataType !== BarDataType.MAGNIFIER || engineConfig.useBarMagnifier
        );

        for (const config of configsToValidate) {
            if (!config.klinesDirectory.trim()) {
                addLog('ERROR', `${config.barDataType} 바 데이터의 폴더를 입력해 주세요.`);
                return;
            }
        }

        // 타임프레임 유효성 검사
        for (const config of configsToValidate) {
            const tf = config.timeframe;
            if (!tf || tf.value === null) {
                addLog('ERROR', `${config.barDataType} 바 데이터의 타임프레임 값을 입력해 주세요.`);
                return;
            }

            if (!tf || tf.unit === TimeframeUnit.NULL) {
                addLog('ERROR', `${config.barDataType} 바 데이터의 타임프레임 단위를 입력해 주세요.`);
                return;
            }
        }

        if (!fundingRatesDirectory.trim()) {
            addLog('ERROR', '펀딩 비율 폴더를 입력해 주세요.');
            return;
        }

        // 엔진 설정 검사
        // 백테스팅 기간 체크 박스 검증: 체크 안되어있는데 칸이 비워져 있는 경우
        if (!engineConfig.useBacktestPeriodStart && !engineConfig.backtestPeriodStart.trim()) {
            addLog('ERROR', '백테스팅 시작 시각을 입력하거나 [처음부터] 체크 박스를 선택해 주세요.');
            return;
        }

        if (!engineConfig.useBacktestPeriodEnd && !engineConfig.backtestPeriodEnd.trim()) {
            addLog('ERROR', '백테스팅 종료 시각을 입력하거나 [끝까지] 체크 박스를 선택해 주세요.');
            return;
        }

        if (engineConfig.initialBalance == 0) {
            addLog('ERROR', '초기 자금을 0보다 큰 값으로 입력해 주세요.');
            return;
        }

        if (!engineConfig.initialBalance) {
            addLog('ERROR', '초기 자금을 입력해 주세요.');
            return;
        }

        if (engineConfig.takerFeePercentage == null) {
            addLog('ERROR', '테이커 수수료율을 입력해 주세요.');
            return;
        }

        if (engineConfig.makerFeePercentage == null) {
            addLog('ERROR', '메이커 수수료율을 입력해 주세요.');
            return;
        }

        if (engineConfig.slippageModel == 'PercentageSlippage') {
            if (engineConfig.slippageTakerPercentage == null) {
                addLog('ERROR', '테이커 슬리피지율을 입력해 주세요.');
                return;
            }

            if (engineConfig.slippageMakerPercentage == null) {
                addLog('ERROR', '메이커 슬리피지율을 입력해 주세요.');
                return;
            }
        } else if (engineConfig.slippageModel == 'MarketImpactSlippage') {
            if (engineConfig.slippageStressMultiplier == null) {
                addLog('ERROR', '슬리피지 스트레스 계수를 입력해 주세요.');
                return;
            }
        }

        // 전략 빌드 먼저 수행
        if (strategyConfig && strategyConfig.strategySourcePath) {
            addLog('INFO', `[${strategyConfig.name}] 전략의 빌드를 시작합니다.`);

            // strategyHeaderPath 검증
            if (!strategyConfig.strategyHeaderPath) {
                addLog('ERROR', '전략 헤더 파일 경로가 존재하지 않습니다.');
                return;
            }

            // 빌드 시작 전 실행 상태 설정
            setIsBacktestingRunning(true);
            stopRequestedRef.current = false;
            isBuildingRef.current = true;

            try {
                const buildResponse = await fetch('/api/strategy/build', {
                    method: 'POST',
                    headers: {'Content-Type': 'application/json'},
                    body: JSON.stringify({
                        strategySourcePath: strategyConfig.strategySourcePath,
                        strategyHeaderPath: strategyConfig.strategyHeaderPath,
                        indicatorHeaderDirs: strategyConfig.indicatorHeaderDirs,
                        indicatorSourceDirs: strategyConfig.indicatorSourceDirs
                    })
                });

                const buildResult = await buildResponse.json();

                if (buildResult.success) {
                    addLog("SEPARATOR", "");
                    isBuildingRef.current = false;

                    // 빌드 중 중단 요청이 있었으면 C++를 실행하지 않고 중지
                    if (stopRequestedRef.current) {
                        addLog('INFO', '백테스팅이 중지되었습니다.');

                        setIsBacktestingRunning(false);
                        stopRequestedRef.current = false;
                        return;
                    }
                } else {
                    isBuildingRef.current = false;
                    setIsBacktestingRunning(false);
                    stopRequestedRef.current = false;
                    return;
                }
            } catch (err: any) {
                addLog('ERROR', `빌드 요청 실패: ${err.message}`);

                isBuildingRef.current = false;
                setIsBacktestingRunning(false);
                stopRequestedRef.current = false;
                return;
            }
        } else {
            addLog('ERROR', '전략을 추가해 주세요.');
            return;
        }

        // =============================================================================================================
        const configsToSend = barDataConfigs.filter(config =>
            config.barDataType !== BarDataType.MAGNIFIER || engineConfig.useBarMagnifier
        );

        // 현재 바 데이터 설정의 해시값 계산
        const currentHash = calculateConfigHash();

        // 해시가 없거나 (최초 실행) 해시가 변경된 경우에만 clear and add
        const needsClearAndAdd = previousConfigHash.current === '' ||
            currentHash !== previousConfigHash.current ||
            barDataNeedsReloadRef.current;

        ws.send(JSON.stringify({
            action: 'runSingleBacktesting',
            backtestingStartTime: backtestingStartTime,
            symbolConfigs: symbolConfigs,
            barDataConfigs: configsToSend.map(config => ({
                timeframe: timeframeToString(config.timeframe),
                klinesDirectory: (config.klinesDirectory || '').replace(/\\/g, '/'),
                barDataType: config.barDataType
            })),
            fundingRatesDirectory: (fundingRatesDirectory || '').replace(/\\/g, '/'),
            useBarMagnifier: engineConfig.useBarMagnifier,
            clearAndAddBarData: needsClearAndAdd,
            strategyConfig: strategyConfig
        }));

        // 현재 해시값 저장
        previousConfigHash.current = currentHash;
        barDataNeedsReloadRef.current = false;
    };

    // 백테스팅 중지
    const handleStopBacktesting = () => {
        if (stopRequestedRef.current) {
            return;
        }

        stopRequestedRef.current = true;

        // 빌드 중이면 플래그만 설정하고 명령은 보내지 않음 (빌드 완료 후 체크)
        if (isBuildingRef.current) {
            return;
        }

        // 빌드 중이 아니면 즉시 C++에 중지 명령 전송
        if (!ws || ws.readyState !== WebSocket.OPEN) {
            setIsBacktestingRunning(false);
            stopRequestedRef.current = false;
            return;
        }

        ws.send(JSON.stringify({action: 'stopSingleBacktesting'}));
    };

    // 데이터 다운로드 / 업데이트
    const handleFetchOrUpdateBarData = async (operation: 'download' | 'update') => {
        const confirmMsg = operation === 'download' ? '추가된 심볼들의 바 데이터를 다운로드하시겠습니까?' : '추가된 심볼들의 바 데이터를 업데이트하시겠습니까?';

        // Electron 환경이면 네이티브 다이얼로그 사용, 아니면 브라우저 confirm으로 폴백
        let confirmed: boolean;
        try {
            if (window && (window as any).electronAPI && (window as any).electronAPI.showConfirm) {
                confirmed = await (window as any).electronAPI.showConfirm({
                    title: 'BackBoard',
                    message: confirmMsg
                });
            } else {
                confirmed = confirm(confirmMsg);
            }
        } catch {
            // 실패 시 안전하게 폴백
            confirmed = confirm(confirmMsg);
        }

        if (!confirmed) {
            return;
        }

        // 로그 초기화
        clearLogs();

        // 로그 패널이 닫혀있으면 자동으로 열기
        if (!isLogPanelOpen) {
            setIsLogPanelOpen(true);
        }

        if (!ws || ws.readyState !== WebSocket.OPEN) {
            addLog('ERROR', 'WebSocket 연결이 없습니다.');
            return;
        }

        if (!exchangeConfig.apiKeyEnvVar.trim()) {
            addLog('ERROR', 'Binance API Key의 환경 변수 이름을 입력해 주세요.');
            return;
        }

        if (!exchangeConfig.apiSecretEnvVar.trim()) {
            addLog('ERROR', 'Binance API Secret의 환경 변수 이름을 입력해 주세요.');
            return;
        }

        if (!symbolConfigs || symbolConfigs.length === 0) {
            addLog('ERROR', operation === 'download' ? '바 데이터를 다운로드하려면 최소 1개의 심볼이 필요합니다. 심볼을 추가해 주세요.' : '바 데이터를 업데이트하려면 최소 1개의 심볼이 필요합니다. 심볼을 추가해 주세요.');
            return;
        }

        // 전송 대상에서 다음 항목들은 제외
        // - 타임프레임의 값 또는 단위가 비어있는 항목
        // - BarDataType.MAGNIFIER 이고 engineConfig.useBarMagnifier === false
        const payloadBarDataConfigs = barDataConfigs
            .filter(config => {
                const timeframe = config.timeframe;

                const hasValidTimeframe = !!timeframe && timeframe.value !== null && timeframe.unit !== TimeframeUnit.NULL;
                const magnifierAllowed = config.barDataType !== BarDataType.MAGNIFIER || engineConfig.useBarMagnifier;

                return hasValidTimeframe && magnifierAllowed;
            })
            .map(config => ({
                timeframe: timeframeToString(config.timeframe),
                klinesDirectory: (config.klinesDirectory || '').replace(/\\/g, '/'),
                barDataType: config.barDataType,
            }));

        // 전송할 바 데이터 설정이 없으면 중단
        if (payloadBarDataConfigs.length === 0) {
            addLog('ERROR', operation === 'download' ? '다운로드할 바 데이터가 없습니다.' : '업데이트할 바 데이터가 없습니다.');
            return;
        }

        // 페치를 시작하면 시작 버튼을 중지 버튼으로 변경
        setIsBacktestingRunning(true);
        stopRequestedRef.current = false;

        ws.send(JSON.stringify({
            action: 'fetchOrUpdateBarData',
            operation: operation === 'download' ? 'download' : 'update',
            symbolConfigs: symbolConfigs,
            barDataConfigs: payloadBarDataConfigs,
            fundingRatesDirectory: (fundingRatesDirectory || '').replace(/\\/g, '/'),
        }));
    };

    return (
        <div ref={(el) => {
            containerRef.current = el;
        }} className="relative flex flex-col h-full w-full">
            <SwapFade value={editorTab} box={() => mainContentRef.current} head=".se-head"/>

            {/* 메인 콘텐츠 영역 (로그 패널은 이 위에 떠 있음 → 로그를 열어도 본문 높이 · 스크롤은 그대로) */}
            <div className="strategy-editor-main-content"
                 ref={mainContentRef}
                 style={{height: '100%'}}>
                {isActive && titleBarPortal && createPortal(
                    <div
                        className="flex items-center gap-2"
                        style={{
                            WebkitAppRegion: 'no-drag',
                            gap: '10px'
                        } as any}
                    >
                        <button
                            type="button"
                            onClick={isBacktestingRunning ? handleStopBacktesting : handleRunSingleBacktesting}
                            data-tip={isBacktestingRunning ? '백테스팅 중지' : '백테스팅 실행'}
                            aria-label={isBacktestingRunning ? '백테스팅 중지' : '백테스팅 실행'}
                            className={`strategy-editor-action-button ${isBacktestingRunning ? 'stop' : 'play'}`}
                        >
                            {isBacktestingRunning ? <Square size={18} strokeWidth={1.75}/> :
                                <Play size={18} strokeWidth={1.75}/>}
                        </button>

                        <button
                            type="button"
                            onClick={() => setIsLogPanelOpen(prev => !prev)}
                            data-tip={isLogPanelOpen ? '로그 숨기기' : '로그 표시'}
                            aria-pressed={isLogPanelOpen}
                            aria-label={isLogPanelOpen ? '로그 숨기기' : '로그 표시'}
                            className="strategy-editor-action-button log"
                        >
                            <FileText size={18} strokeWidth={1.75}/>
                        </button>
                    </div>,
                    titleBarPortal
                )}

                <div className="se-page strategy-editor-fade-area">
                    {/* 전략 이름(전략 선택) · 탭 · 자동 저장을 한 줄에 */}
                    <header className="se-head">
                        <StrategyPicker/>
                        <span className="se-head-div" aria-hidden="true"/>
                        <nav className="se-tabs" role="tablist" aria-label="전략 에디터">
                            <SlideMark value={editorTab} className="bb-subtab-mark"/>
                            {EDITOR_TABS.map(tab => (
                                <button
                                    key={tab.id}
                                    type="button"
                                    role="tab"
                                    aria-selected={editorTab === tab.id}
                                    className={`bb-subtab${editorTab === tab.id ? ' on' : ''}`}
                                    onClick={() => setEditorTab(tab.id)}
                                >
                                    <span>{tab.label}</span>
                                </button>
                            ))}
                        </nav>
                        <span className="se-sp"/>
                        <span className="se-save" data-tip="변경 사항은 자동 저장됩니다"><i aria-hidden="true"/><span>변경 사항은 자동 저장됩니다</span></span>
                    </header>

                    {/* 탭 내용 (상태를 잃지 않도록 모두 그려두고 숨김) */}
                    <div className="se-panel" role="tabpanel" hidden={editorTab !== 'data'}>
                        <SymbolSection/>
                        <BarDataSection
                            onFetchOrUpdateBarData={handleFetchOrUpdateBarData}
                            isBacktestingRunning={isBacktestingRunning}
                        />
                    </div>

                    <div className="se-panel" role="tabpanel" hidden={editorTab !== 'engine'}>
                        <ConfigSection/>
                    </div>

                    <div className="se-panel" role="tabpanel" hidden={editorTab !== 'strategy'}>
                        <StrategySection/>
                        <ExchangeSection/>
                    </div>
                </div>
            </div>

            {/* 에디터 설정 */}
            <EditorSection
                isLogPanelOpen={isLogPanelOpen}
                setIsLogPanelOpen={setIsLogPanelOpen}
                logPanelHeight={logPanelHeight}
                setLogPanelHeight={setLogPanelHeight}
            />
        </div>
    );
}

/**
 * 전략 에디터 컴포넌트
 * 백테스팅 전략을 편집하고 실행할 수 있는 UI 제공
 */
export default function StrategyEditor({isActive, onFullyLoaded}: { isActive?: boolean, onFullyLoaded?: () => void }) {
    return (
        <StrategyProvider>
            <StrategyEditorContent isActive={isActive ?? true} onFullyLoaded={onFullyLoaded}/>
        </StrategyProvider>
    );
}
