import React from 'react';
import NumericInput from '@/Components/StrategyEditor/NumericInput';
import {useStrategy} from './StrategyContext';
import {ArrowRight, Calendar as CalendarIcon} from 'lucide-react';
import {EditorGroup, EditorRow, PathText, Segmented, Switch, SwitchRow} from './EditorUI';
import StrategyEditorCalendar from '@/Components/StrategyEditor/StrategyEditorCalendar';
import {BarDataType, timeframeToString, TimeframeUnit} from '@/Types/BarData';

export default function ConfigSection() {
    const {engineConfig, setEngineConfig, barDataConfigs} = useStrategy();

    // 달력 상태
    const [showStartCalendar, setShowStartCalendar] = React.useState(false);
    const [showEndCalendar, setShowEndCalendar] = React.useState(false);
    const [startCalendarLastSelectedDate, setStartCalendarLastSelectedDate] = React.useState<Date | null>(null);
    const [startCalendarLastSelectedTime, setStartCalendarLastSelectedTime] = React.useState<string>('');
    const [endCalendarLastSelectedDate, setEndCalendarLastSelectedDate] = React.useState<Date | null>(null);
    const [endCalendarLastSelectedTime, setEndCalendarLastSelectedTime] = React.useState<string>('');

    // 숫자 입력용 로컬 문자열 상태 (typing 중 손실 없이 텍스트로 관리)
    const [initialBalanceInput, setInitialBalanceInput] = React.useState<string>(engineConfig.initialBalance !== undefined ? String(engineConfig.initialBalance) : '');
    const [takerFeeInput, setTakerFeeInput] = React.useState<string>(engineConfig.takerFeePercentage !== undefined ? String(engineConfig.takerFeePercentage) : '');
    const [makerFeeInput, setMakerFeeInput] = React.useState<string>(engineConfig.makerFeePercentage !== undefined ? String(engineConfig.makerFeePercentage) : '');
    const [slippageTakerInput, setSlippageTakerInput] = React.useState<string>(engineConfig.slippageTakerPercentage !== undefined ? String(engineConfig.slippageTakerPercentage) : '');
    const [slippageMakerInput, setSlippageMakerInput] = React.useState<string>(engineConfig.slippageMakerPercentage !== undefined ? String(engineConfig.slippageMakerPercentage) : '');
    const [slippageStressInput, setSlippageStressInput] = React.useState<string>(engineConfig.slippageStressMultiplier !== undefined ? String(engineConfig.slippageStressMultiplier) : '');

    // engineConfig가 외부에서 변경될 경우 로컬 상태 동기화
    React.useEffect(() => {
        setInitialBalanceInput(engineConfig.initialBalance !== undefined ? String(engineConfig.initialBalance) : '');
        setTakerFeeInput(engineConfig.takerFeePercentage !== undefined ? String(engineConfig.takerFeePercentage) : '');
        setMakerFeeInput(engineConfig.makerFeePercentage !== undefined ? String(engineConfig.makerFeePercentage) : '');
        setSlippageTakerInput(engineConfig.slippageTakerPercentage !== undefined ? String(engineConfig.slippageTakerPercentage) : '');
        setSlippageMakerInput(engineConfig.slippageMakerPercentage !== undefined ? String(engineConfig.slippageMakerPercentage) : '');
        setSlippageStressInput(engineConfig.slippageStressMultiplier !== undefined ? String(engineConfig.slippageStressMultiplier) : '');
    }, [engineConfig.initialBalance, engineConfig.takerFeePercentage, engineConfig.makerFeePercentage, engineConfig.slippageTakerPercentage, engineConfig.slippageMakerPercentage, engineConfig.slippageStressMultiplier]);

    const handleConfigChange = (field: keyof typeof engineConfig, value: any) => {
        setEngineConfig(prev => ({...prev, [field]: value}));
    };

    const parseDateTimeString = (datetimeStr: string) => {
        if (!datetimeStr) {
            return null;
        }

        const matched = datetimeStr.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/);
        if (!matched) {
            return null;
        }

        const [, Y, M, D, hh, mm, ss] = matched;
        return {
            date: new Date(Number(Y), Number(M) - 1, Number(D), Number(hh), Number(mm), Number(ss)),
            timeStr: `${hh}:${mm}:${ss}`
        };
    };

    const formatDate = (date: Date) => {
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    };

    const formatDateTime = (date: Date, timeStr: string) => {
        return `${formatDate(date)} ${timeStr}`;
    };

    const getStartCalendarInitial = () => {
        if (engineConfig.backtestPeriodStart && engineConfig.backtestPeriodStart.trim()) {
            const parsed = parseDateTimeString(engineConfig.backtestPeriodStart);
            if (parsed) {
                return parsed;
            }
        }

        // 기본: Unix epoch start (1970-01-01 00:00:00)
        return {date: new Date(0), timeStr: '00:00:00'};
    };

    const getEndCalendarInitial = () => {
        if (engineConfig.backtestPeriodEnd && engineConfig.backtestPeriodEnd.trim()) {
            const parsed = parseDateTimeString(engineConfig.backtestPeriodEnd);
            if (parsed) {
                return parsed;
            }
        }

        const now = new Date();
        const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
        return {date: now, timeStr};
    };

    const handleStartDateTimeSelected = (date: Date, time: string) => {
        const formatted = formatDateTime(date, time);
        handleConfigChange('backtestPeriodStart', formatted);
        handleConfigChange('useBacktestPeriodStart', false);
        setStartCalendarLastSelectedDate(date);
        setStartCalendarLastSelectedTime(time);
        setShowStartCalendar(false);
    };

    const handleEndDateTimeSelected = (date: Date, time: string) => {
        const formatted = formatDateTime(date, time);
        handleConfigChange('backtestPeriodEnd', formatted);
        handleConfigChange('useBacktestPeriodEnd', false);
        setEndCalendarLastSelectedDate(date);
        setEndCalendarLastSelectedTime(time);
        setShowEndCalendar(false);
    };

    // 기간 한쪽 끝 (자동이면 '데이터 처음/끝', 아니면 날짜 · 누르면 달력)
    const renderPeriodEnd = (which: 'start' | 'end') => {
        const isStart = which === 'start';
        const isAuto = isStart ? engineConfig.useBacktestPeriodStart : engineConfig.useBacktestPeriodEnd;
        const value = isStart ? engineConfig.backtestPeriodStart : engineConfig.backtestPeriodEnd;
        const isOpen = isStart ? showStartCalendar : showEndCalendar;
        const title = isStart ? '백테스팅 시작 시각 입력' : '백테스팅 종료 시각 입력';

        return (
            <button
                type="button"
                className={`se-range-end${isAuto ? ' auto' : ''}${isOpen ? ' open' : ''}`}
                disabled={isAuto}
                onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                }}
                onClick={() => {
                    if (isStart) {
                        if (showEndCalendar) {
                            setShowEndCalendar(false);
                            setShowStartCalendar(true);
                        } else {
                            setShowStartCalendar(prev => !prev);
                        }
                    } else if (showStartCalendar) {
                        setShowStartCalendar(false);
                        setShowEndCalendar(true);
                    } else {
                        setShowEndCalendar(prev => !prev);
                    }
                }}
                data-tip={isAuto ? undefined : title}
                aria-label={isAuto ? (isStart ? '데이터 처음부터' : '데이터 끝까지') : title}
            >
                {isStart && <CalendarIcon size={15} strokeWidth={1.75} className="se-range-icon"/>}
                {isAuto ? (
                    <span className="se-range-auto">{isStart ? '데이터 처음' : '데이터 끝'}</span>
                ) : (
                    <span
                        className={`num${value ? '' : ' placeholder'}`}>{value || (isStart ? '시작 시각' : '종료 시각')}</span>
                )}
            </button>
        );
    };

    return (
        <>
            <div className="se-cols">
                <EditorGroup title="기간 · 자금">
                    <EditorRow label="백테스팅 기간" hint="끄면 달력에서 직접 고릅니다" stack>
                        <div className="se-range">
                            {renderPeriodEnd('start')}
                            <ArrowRight size={14} strokeWidth={1.75} className="se-range-arrow" aria-hidden="true"/>
                            {renderPeriodEnd('end')}
                        </div>
                        <div className="se-range-toggles">
                            <Switch
                                checked={engineConfig.useBacktestPeriodStart}
                                onChange={(checked) => handleConfigChange('useBacktestPeriodStart', checked)}
                                label="데이터 처음부터"
                                text="처음부터"
                            />
                            <Switch
                                checked={engineConfig.useBacktestPeriodEnd}
                                onChange={(checked) => handleConfigChange('useBacktestPeriodEnd', checked)}
                                label="데이터 끝까지"
                                text="끝까지"
                            />
                        </div>
                    </EditorRow>

                    <EditorRow label="초기 자금" hint="USDT 기준">
                        <NumericInput
                            id="initial-balance"
                            value={initialBalanceInput}
                            onChange={(v) => {
                                setInitialBalanceInput(v);

                                const trimmed = v.trim();
                                // 빈 문자열은 undefined로 즉시 반영
                                if (trimmed === '') {
                                    handleConfigChange('initialBalance', undefined);
                                    return;
                                }

                                // 입력 중 상태('-', '12.')는 반영하지 않음
                                if (trimmed === '-' || trimmed.endsWith('.')) {
                                    return;
                                }

                                const num = parseFloat(trimmed);
                                if (!isNaN(num)) {
                                    handleConfigChange('initialBalance', num);
                                }
                            }}
                            onBlur={() => {
                                const v = initialBalanceInput.trim();
                                handleConfigChange('initialBalance', v === '' ? undefined : parseFloat(v));
                            }}
                            placeholder="초기 자금"
                            unit="$"
                            allowedChars="0123456789."
                            className="se-input w-num"
                        />
                    </EditorRow>

                    <EditorRow label="프로젝트 폴더" hint="빌드 · 데이터 기본 위치">
                        <div className="se-path readonly">
                            <PathText value={engineConfig.projectDirectory} placeholder="프로젝트 폴더"/>
                        </div>
                    </EditorRow>
                </EditorGroup>

                <EditorGroup title="비용 모델">
                    <EditorRow label="수수료율" hint="체결 금액 대비">
                        <div className="se-numfield">
                            <span className="se-numfield-label">테이커</span>
                            <NumericInput
                                id="taker-fee"
                                value={takerFeeInput}
                                onChange={(v) => {
                                    setTakerFeeInput(v);

                                    const trimmed = v.trim();
                                    if (trimmed === '') {
                                        handleConfigChange('takerFeePercentage', undefined);
                                        return;
                                    }

                                    if (trimmed === '-' || trimmed.endsWith('.')) {
                                        return;
                                    }

                                    const num = parseFloat(trimmed);
                                    if (!isNaN(num)) {
                                        handleConfigChange('takerFeePercentage', num);
                                    }
                                }}
                                onBlur={() => {
                                    const v = takerFeeInput.trim();
                                    handleConfigChange('takerFeePercentage', v === '' ? undefined : parseFloat(v));
                                }}
                                placeholder="테이커 수수료율"
                                unit="%"
                                allowedChars="0123456789."
                                className="se-input w-fee"
                            />
                        </div>
                        <div className="se-numfield">
                            <span className="se-numfield-label">메이커</span>
                            <NumericInput
                                id="maker-fee"
                                value={makerFeeInput}
                                onChange={(v) => {
                                    setMakerFeeInput(v);

                                    const trimmed = v.trim();
                                    if (trimmed === '') {
                                        handleConfigChange('makerFeePercentage', undefined);
                                        return;
                                    }

                                    if (trimmed === '-' || trimmed.endsWith('.')) {
                                        return;
                                    }

                                    const num = parseFloat(trimmed);
                                    if (!isNaN(num)) {
                                        handleConfigChange('makerFeePercentage', num);
                                    }
                                }}
                                onBlur={() => {
                                    const v = makerFeeInput.trim();
                                    handleConfigChange('makerFeePercentage', v === '' ? undefined : parseFloat(v));
                                }}
                                placeholder="메이커 수수료율"
                                unit="%"
                                allowedChars="0123456789."
                                className="se-input w-fee"
                            />
                        </div>
                    </EditorRow>

                    <EditorRow
                        label="슬리피지"
                        hint={engineConfig.slippageModel === 'PercentageSlippage' ? '체결 금액 대비 고정 비율' : '주문 크기 · 유동성으로 추정'}
                        stack
                    >
                        <Segmented
                            label="슬리피지 모델"
                            value={engineConfig.slippageModel === 'PercentageSlippage' ? 'PercentageSlippage' : 'MarketImpactSlippage'}
                            options={[
                                {value: 'PercentageSlippage', label: '퍼센트'},
                                {value: 'MarketImpactSlippage', label: '시장 충격'},
                            ]}
                            onChange={(v) => handleConfigChange('slippageModel', v)}
                        />

                        {engineConfig.slippageModel === 'PercentageSlippage' ? (
                            <div className="se-inline">
                                <div className="se-numfield">
                                    <span className="se-numfield-label">테이커</span>
                                    <NumericInput
                                        id="slippage-taker"
                                        value={slippageTakerInput}
                                        onChange={(v) => {
                                            setSlippageTakerInput(v);

                                            const trimmed = v.trim();
                                            if (trimmed === '') {
                                                handleConfigChange('slippageTakerPercentage', undefined);
                                                return;
                                            }

                                            if (trimmed === '-' || trimmed.endsWith('.')) {
                                                return;
                                            }

                                            const num = parseFloat(trimmed);
                                            if (!isNaN(num)) {
                                                handleConfigChange('slippageTakerPercentage', num);
                                            }
                                        }}
                                        onBlur={() => {
                                            const v = slippageTakerInput.trim();
                                            handleConfigChange('slippageTakerPercentage', v === '' ? undefined : parseFloat(v));
                                        }}
                                        placeholder="테이커 슬리피지율"
                                        unit="%"
                                        allowedChars="0123456789."
                                        className="se-input w-fee"
                                    />
                                </div>
                                <div className="se-numfield">
                                    <span className="se-numfield-label">메이커</span>
                                    <NumericInput
                                        id="slippage-maker"
                                        value={slippageMakerInput}
                                        onChange={(v) => {
                                            setSlippageMakerInput(v);

                                            const trimmed = v.trim();
                                            if (trimmed === '') {
                                                handleConfigChange('slippageMakerPercentage', undefined);
                                                return;
                                            }

                                            if (trimmed === '-' || trimmed.endsWith('.')) {
                                                return;
                                            }

                                            const num = parseFloat(trimmed);
                                            if (!isNaN(num)) {
                                                handleConfigChange('slippageMakerPercentage', num);
                                            }
                                        }}
                                        onBlur={() => {
                                            const v = slippageMakerInput.trim();
                                            handleConfigChange('slippageMakerPercentage', v === '' ? undefined : parseFloat(v));
                                        }}
                                        placeholder="메이커 슬리피지율"
                                        unit="%"
                                        allowedChars="0123456789."
                                        className="se-input w-fee"
                                    />
                                </div>
                            </div>
                        ) : (
                            <div className="se-numfield">
                                <span className="se-numfield-label">스트레스 계수</span>
                                <NumericInput
                                    id="slippage-stress"
                                    value={slippageStressInput}
                                    onChange={(v) => {
                                        setSlippageStressInput(v);

                                        const trimmed = v.trim();
                                        if (trimmed === '') {
                                            handleConfigChange('slippageStressMultiplier', undefined);
                                            return;
                                        }

                                        if (trimmed === '-' || trimmed.endsWith('.')) {
                                            return;
                                        }

                                        const num = parseFloat(trimmed);
                                        if (!isNaN(num)) {
                                            handleConfigChange('slippageStressMultiplier', num);
                                        }
                                    }}
                                    onBlur={() => {
                                        const v = slippageStressInput.trim();
                                        handleConfigChange('slippageStressMultiplier', v === '' ? undefined : parseFloat(v));
                                    }}
                                    placeholder="스트레스 계수"
                                    allowedChars="0123456789."
                                    className="se-input w-fee"
                                />
                            </div>
                        )}
                    </EditorRow>
                </EditorGroup>
            </div>

            <div className="se-cols">
                <EditorGroup title="주문 검사">
                    <SwitchRow checked={engineConfig.checkMarketMaxQty}
                               onChange={(c) => handleConfigChange('checkMarketMaxQty', c)}>시장가 최대 수량</SwitchRow>
                    <SwitchRow checked={engineConfig.checkMarketMinQty}
                               onChange={(c) => handleConfigChange('checkMarketMinQty', c)}>시장가 최소 수량</SwitchRow>
                    <SwitchRow checked={engineConfig.checkLimitMaxQty}
                               onChange={(c) => handleConfigChange('checkLimitMaxQty', c)}>지정가 최대 수량</SwitchRow>
                    <SwitchRow checked={engineConfig.checkLimitMinQty}
                               onChange={(c) => handleConfigChange('checkLimitMinQty', c)}>지정가 최소 수량</SwitchRow>
                    <SwitchRow checked={engineConfig.checkMinNotionalValue}
                               onChange={(c) => handleConfigChange('checkMinNotionalValue', c)}>최소 명목 가치</SwitchRow>
                </EditorGroup>

                <EditorGroup title="바 데이터 중복 검사">
                    <SwitchRow checked={engineConfig.checkSameBarDataTrading}
                               onChange={(c) => handleConfigChange('checkSameBarDataTrading', c)}>심볼 간 트레이딩 바
                        데이터</SwitchRow>
                    <SwitchRow checked={engineConfig.checkSameBarDataMagnifier}
                               onChange={(c) => handleConfigChange('checkSameBarDataMagnifier', c)}>심볼 간 돋보기 바
                        데이터</SwitchRow>
                    <SwitchRow checked={engineConfig.checkSameBarDataReference}
                               onChange={(c) => handleConfigChange('checkSameBarDataReference', c)}>심볼 간 참조 바
                        데이터</SwitchRow>
                    <SwitchRow checked={engineConfig.checkSameBarDataMarkPrice}
                               onChange={(c) => handleConfigChange('checkSameBarDataMarkPrice', c)}>심볼 간 마크 가격 바
                        데이터</SwitchRow>
                    <SwitchRow checked={engineConfig.checkSameBarDataWithTarget}
                               onChange={(c) => handleConfigChange('checkSameBarDataWithTarget', c)}>마크 가격과 목표 바
                        데이터</SwitchRow>
                </EditorGroup>
            </div>

            {/* 캘린더 모달 (시작/종료) */}
            {showStartCalendar && (
                <StrategyEditorCalendar
                    onClose={() => setShowStartCalendar(false)}
                    lastSelectedDate={(startCalendarLastSelectedDate) || getStartCalendarInitial().date}
                    lastSelectedTime={(startCalendarLastSelectedTime) || getStartCalendarInitial().timeStr}
                    onDateTimeSelected={handleStartDateTimeSelected}
                    mode={'start'}
                    timeframe={(function () {
                        // 우선 트레이딩 바데이터의 타임프레임을 사용
                        const trading = barDataConfigs.find(c => c.barDataType === '트레이딩' || c.barDataType === undefined);
                        if (trading && trading.timeframe) {
                            // 값/단위 중 하나라도 비어있으면 미설정으로 간주
                            const tfString = timeframeToString(trading.timeframe);
                            if (tfString && tfString.trim()) return tfString;
                        }

                        // 트레이딩 바 데이터의 타임프레임이 설정되지 않은 경우 1d 사용
                        return '1d';
                    })()}
                />
            )}

            {showEndCalendar && (
                <StrategyEditorCalendar
                    onClose={() => setShowEndCalendar(false)}
                    lastSelectedDate={(endCalendarLastSelectedDate) || getEndCalendarInitial().date}
                    lastSelectedTime={(endCalendarLastSelectedTime) || getEndCalendarInitial().timeStr}
                    onDateTimeSelected={handleEndDateTimeSelected}
                    mode={'end'}
                    timeframe={(function () {
                        const tradingBarData = barDataConfigs.find(config => config.barDataType === BarDataType.TRADING || config.barDataType === undefined);
                        if (tradingBarData && tradingBarData.timeframe && tradingBarData.timeframe.value !== null && tradingBarData.timeframe.unit !== TimeframeUnit.NULL) {
                            return timeframeToString(tradingBarData.timeframe);
                        }

                        return '1d';
                    })()}
                />
            )}
        </>
    );
}
