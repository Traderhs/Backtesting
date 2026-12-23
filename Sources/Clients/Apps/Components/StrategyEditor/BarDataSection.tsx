import React, {useLayoutEffect, useRef, useState} from 'react';
import {
    CandlestickChart,
    ChevronDown,
    Download,
    Layers,
    Percent,
    Plus,
    RefreshCw,
    Target,
    X,
    ZoomIn
} from 'lucide-react';
import Dropdown from '@/Components/Shell/Dropdown';
import {easeHeight} from '@/Components/Shell/easeHeight';
import {BarDataConfig, BarDataType, TimeframeUnit} from '@/Types/BarData.ts';
import {useStrategy} from './StrategyContext';
import {EditorGroup, PathField, Switch} from './EditorUI';
import './StrategyEditor.css';

// 타임프레임 단위 옵션
const TIMEFRAME_UNIT_OPTIONS = [
    {value: TimeframeUnit.SECOND, label: '초'},
    {value: TimeframeUnit.MINUTE, label: '분'},
    {value: TimeframeUnit.HOUR, label: '시간'},
    {value: TimeframeUnit.DAY, label: '일'},
    {value: TimeframeUnit.WEEK, label: '주'},
    {value: TimeframeUnit.MONTH, label: '개월'},
    {value: TimeframeUnit.YEAR, label: '년'}
];

// 기본 경로 상수
const DEFAULT_CONTINUOUS_KLINES_PATH = 'Data/Continuous Klines';
const DEFAULT_MARK_PRICE_KLINES_PATH = 'Data/Mark Price Klines';
const DEFAULT_FUNDING_RATES_PATH = 'Data/Funding Rates';

/**
 * 바 데이터 설정 섹션 컴포넌트
 * 트레이딩/돋보기/참조/마크 가격 바 데이터 설정 관리
 */
export default function BarDataSection({onFetchOrUpdateBarData, isBacktestingRunning}: {
    onFetchOrUpdateBarData?: (operation: 'download' | 'update') => void
    isBacktestingRunning?: boolean
}) {
    const {
        barDataConfigs,
        setBarDataConfigs,
        fundingRatesDirectory,
        setFundingRatesDirectory,
        engineConfig,
        setEngineConfig
    } = useStrategy();

    const {projectDirectory, useBarMagnifier} = engineConfig;

    // 타임프레임 단위 드롭다운 열린 인덱스
    const [openUnitDropdownIndex, setOpenUnitDropdownIndex] = useState<number | null>(null);

    // 참조 줄 추가 · 삭제: 새 줄은 위에서부터 펼쳐지며 아래 줄을 밀어내고, 지운 자리는 아래 줄이 따라 올라와 메움
    const tableRef = useRef<HTMLDivElement>(null);
    const lastConfigsRef = useRef(barDataConfigs);

    useLayoutEffect(() => {
        const last = lastConfigsRef.current;
        lastConfigsRef.current = barDataConfigs;

        const grown = barDataConfigs.length - last.length;
        const rows = tableRef.current?.querySelectorAll<HTMLElement>(':scope > .se-tr');
        if (!rows || Math.abs(grown) !== 1) {
            return;
        }

        // 처음으로 달라진 줄 = 새 줄 / 지운 자리 (0번은 머리 줄). 지운 자리는 바로 윗줄 밑
        const [more, less] = grown > 0 ? [barDataConfigs, last] : [last, barDataConfigs];
        const at = 1 + more.findIndex((c, i) => c !== less[i]);
        easeHeight(rows[grown > 0 ? at : at - 1], grown * rows[at].offsetHeight);
    }, [barDataConfigs]);

    const toPosix = (p: string) => (p || '').replace(/\\/g, '/');

    const joinPosix = (basePath: string, childPath: string) => {
        const base = toPosix(basePath).replace(/\/+$/, '');
        const child = toPosix(childPath).replace(/^\/+/, '');

        if (!base) {
            return child;
        }

        return `${base}/${child}`;
    };

    // 참조 바 데이터 추가
    const handleAddReferenceBarData = () => {
        const safeProjectDir = projectDirectory ? toPosix(projectDirectory) : '';
        const defaultKlinesDir = safeProjectDir ? joinPosix(safeProjectDir, DEFAULT_CONTINUOUS_KLINES_PATH) : '';

        const newConfig: BarDataConfig = {
            timeframe: {value: null, unit: TimeframeUnit.NULL},
            klinesDirectory: defaultKlinesDir,
            barDataType: BarDataType.REFERENCE
        };

        const markPriceIndex = barDataConfigs.findIndex(c => c.barDataType === BarDataType.MARK_PRICE);
        const newConfigs = [...barDataConfigs];
        const insertIndex = markPriceIndex === -1 ? newConfigs.length : markPriceIndex;

        newConfigs.splice(insertIndex, 0, newConfig);
        setBarDataConfigs(newConfigs);
    };

    // 참조 바 데이터 삭제
    const handleRemoveReferenceBar = (index: number) => {
        if (barDataConfigs[index] && barDataConfigs[index].barDataType === BarDataType.REFERENCE) {
            const newConfigs = barDataConfigs.filter((_, i) => i !== index);
            setBarDataConfigs(newConfigs);
        }
    };

    // 바 데이터 설정 업데이트
    const updateBarDataConfig = (index: number, updates: Partial<BarDataConfig>) => {
        const newConfigs = [...barDataConfigs];
        newConfigs[index] = {...newConfigs[index], ...updates};
        setBarDataConfigs(newConfigs);
    };

    // 폴더 선택 핸들러
    const handleSelectDirectory = async (index: number) => {
        try {
            if (!window.electronAPI) {
                console.error('Electron API가 사용 불가능합니다.');
                return;
            }

            const result = await window.electronAPI.selectPath('directory');

            if (result && !result.canceled && result.filePaths.length > 0) {
                updateBarDataConfig(index, {klinesDirectory: toPosix(result.filePaths[0])});
            }
        } catch (error) {
            console.error('폴더 선택 오류:', error);
        }
    };

    // 경로 초기화 핸들러
    const handleResetDirectory = (index: number) => {
        const baseDir = toPosix(projectDirectory || '').replace(/\/+$/, '');
        if (!baseDir) {
            return;
        }

        const config = barDataConfigs[index];
        const defaultPath = config.barDataType === BarDataType.MARK_PRICE
            ? DEFAULT_MARK_PRICE_KLINES_PATH
            : DEFAULT_CONTINUOUS_KLINES_PATH;

        updateBarDataConfig(index, {klinesDirectory: joinPosix(baseDir, defaultPath)});
    };

    // 펀딩 비율 폴더 선택 핸들러
    const handleSelectFundingDirectory = async () => {
        try {
            if (!window.electronAPI) {
                console.error('Electron API가 사용 불가능합니다.');
                return;
            }

            const result = await window.electronAPI.selectPath('directory');
            if (result && !result.canceled && result.filePaths.length > 0) {
                setFundingRatesDirectory(toPosix(result.filePaths[0]));
            }
        } catch (error) {
            console.error('펀딩 폴더 선택 오류:', error);
        }
    };

    const handleResetFundingDirectory = () => {
        const baseDir = toPosix(projectDirectory || '').replace(/\/+$/, '');
        if (!baseDir) {
            return;
        }

        setFundingRatesDirectory(joinPosix(baseDir, DEFAULT_FUNDING_RATES_PATH));
    };

    // 바 데이터 타입 라벨
    const getBarDataTypeLabel = (type: BarDataType) => {
        switch (type) {
            case BarDataType.TRADING:
                return '트레이딩 바 데이터';
            case BarDataType.MAGNIFIER:
                return '돋보기 바 데이터';
            case BarDataType.REFERENCE:
                return '참조 바 데이터';
            case BarDataType.MARK_PRICE:
                return '마크 가격 바 데이터';
            default:
                return '바 데이터';
        }
    };

    // 타임프레임 단위 라벨
    const getUnitLabel = (unit: TimeframeUnit) => {
        const option = TIMEFRAME_UNIT_OPTIONS.find(o => o.value === unit);
        return option ? option.label : '단위';
    };

    // 행 이름 · 설명 · 아이콘 (표 첫 칸)
    const getRowMeta = (type: BarDataType) => {
        switch (type) {
            case BarDataType.TRADING:
                return {name: '트레이딩', desc: '신호 · 체결 기준 봉', Icon: CandlestickChart};
            case BarDataType.MAGNIFIER:
                return {name: '돋보기', desc: '봉 안 체결 순서 정밀 계산', Icon: ZoomIn};
            case BarDataType.REFERENCE:
                return {name: '참조', desc: '다른 타임프레임 지표 참조용', Icon: Layers};
            case BarDataType.MARK_PRICE:
                return {name: '마크 가격', desc: '미실현 손익 · 강제 청산 판정', Icon: Target};
            default:
                return {name: '바 데이터', desc: '', Icon: CandlestickChart};
        }
    };

    const actions = (
        <>
            <button
                type="button"
                onClick={() => {
                    if (onFetchOrUpdateBarData && !isBacktestingRunning) {
                        onFetchOrUpdateBarData('download');
                    }
                }}
                className="se-btn sm"
                data-tip="바 데이터 다운로드"
                disabled={isBacktestingRunning}
            >
                <Download size={15} strokeWidth={1.75}/><span>다운로드</span>
            </button>

            <button
                type="button"
                onClick={() => {
                    if (onFetchOrUpdateBarData && !isBacktestingRunning) {
                        onFetchOrUpdateBarData('update');
                    }
                }}
                className="se-btn sm"
                data-tip="바 데이터 업데이트"
                disabled={isBacktestingRunning}
            >
                <RefreshCw size={15} strokeWidth={1.75}/><span>업데이트</span>
            </button>
        </>
    );

    return (
        <EditorGroup
            title="바 데이터"
            actions={actions}
            className="se-bardata"
        >
            <div ref={tableRef} className="se-table" role="table" aria-label="바 데이터">
                <div className="se-tr se-th" role="row">
                    <span role="columnheader">종류</span>
                    <span role="columnheader">타임프레임</span>
                    <span role="columnheader">폴더</span>
                    <span aria-hidden="true"/>
                </div>

                {barDataConfigs.map((config, index) => {
                    const isDisabled = config.barDataType === BarDataType.MAGNIFIER && !useBarMagnifier;
                    const canDelete = config.barDataType === BarDataType.REFERENCE;
                    const {name, desc, Icon} = getRowMeta(config.barDataType);
                    const isUnitOpen = openUnitDropdownIndex === index && !isDisabled;

                    return (
                        <div key={index} className={`se-tr${isDisabled ? ' off' : ''}`} role="row">
                            <div className="se-kind">
                                <span className="se-kind-icon"><Icon size={16} strokeWidth={1.75}/></span>
                                <span className="se-kind-text">
                                    <b>{name}</b>
                                    <span>{desc}</span>
                                </span>

                                {config.barDataType === BarDataType.MAGNIFIER && (
                                    <Switch
                                        checked={useBarMagnifier}
                                        onChange={(checked) => {
                                            setEngineConfig(prev => ({
                                                ...prev,
                                                useBarMagnifier: checked
                                            }));
                                        }}
                                        label="바 돋보기 사용"
                                    />
                                )}
                            </div>

                            {/* 타임프레임: 값 + 단위 */}
                            <div
                                className={`se-tf${isUnitOpen ? ' open' : ''}${isDisabled ? ' disabled' : ''}`}
                            >
                                <input
                                    type="text"
                                    inputMode="numeric"
                                    value={config.timeframe.value ?? ''}
                                    onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
                                        if (e.ctrlKey || e.metaKey) {
                                            return;
                                        }

                                        const allowed = /^(?:[0-9]|Backspace|Delete|ArrowLeft|ArrowRight|Tab|Home|End)$/;
                                        if (!allowed.test(e.key)) {
                                            e.preventDefault();
                                        }
                                    }}
                                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                                        const raw = e.target.value || '';
                                        const digits = raw.replace(/\D/g, '');
                                        const noLeading = digits.replace(/^0+/, '');
                                        const finalValue = noLeading === '' ? null : parseInt(noLeading, 10);
                                        updateBarDataConfig(index, {
                                            timeframe: {...config.timeframe, value: finalValue}
                                        });
                                    }}
                                    disabled={isDisabled}
                                    className="se-tf-value num"
                                    placeholder="값"
                                    aria-label={`${getBarDataTypeLabel(config.barDataType)} 타임프레임 값`}
                                />

                                <Dropdown
                                    className="se-tf-dd"
                                    triggerClassName={`se-tf-unit${config.timeframe.unit === TimeframeUnit.NULL ? ' placeholder' : ''}`}
                                    ariaLabel={`${getBarDataTypeLabel(config.barDataType)} 타임프레임 단위`}
                                    disabled={isDisabled}
                                    value={config.timeframe.unit}
                                    options={TIMEFRAME_UNIT_OPTIONS.map(option => ({
                                        value: option.value,
                                        label: option.label
                                    }))}
                                    onOpenChange={(open) => setOpenUnitDropdownIndex(prev => open ? index : (prev === index ? null : prev))}
                                    onChange={(unit) => {
                                        updateBarDataConfig(index, {
                                            timeframe: {
                                                ...config.timeframe,
                                                unit: unit
                                            }
                                        });
                                    }}
                                    renderTrigger={() => (
                                        <>
                                            <span>{getUnitLabel(config.timeframe.unit)}</span>
                                            <ChevronDown size={15} strokeWidth={1.75} className="se-chev"/>
                                        </>
                                    )}
                                />
                            </div>

                            {/* 폴더 경로 */}
                            <PathField
                                value={config.klinesDirectory}
                                placeholder="폴더 경로"
                                onReset={() => handleResetDirectory(index)}
                                onBrowse={() => handleSelectDirectory(index)}
                                browseTitle={`${getBarDataTypeLabel(config.barDataType)} 폴더 선택`}
                                disabled={isDisabled}
                            />

                            {canDelete ? (
                                <button
                                    type="button"
                                    onClick={() => handleRemoveReferenceBar(index)}
                                    className="se-ib danger"
                                    data-tip="참조 바 데이터 삭제"
                                    aria-label="참조 바 데이터 삭제"
                                >
                                    <X size={14} strokeWidth={1.75}/>
                                </button>
                            ) : <span aria-hidden="true"/>}
                        </div>
                    );
                })}

                {/* 펀딩 비율 */}
                <div className="se-tr" role="row">
                    <div className="se-kind">
                        <span className="se-kind-icon"><Percent size={16} strokeWidth={1.75}/></span>
                        <span className="se-kind-text">
                            <b>펀딩 비율</b>
                            <span>펀딩비 정산 기록</span>
                        </span>
                    </div>
                    <span className="se-tf-none" aria-label="타임프레임 없음">—</span>
                    <PathField
                        value={fundingRatesDirectory}
                        placeholder="펀딩 비율 폴더 경로"
                        onReset={handleResetFundingDirectory}
                        onBrowse={handleSelectFundingDirectory}
                        browseTitle="펀딩 비율 폴더 선택"
                    />
                    <span aria-hidden="true"/>
                </div>

                <button type="button" className="se-addrow" onClick={handleAddReferenceBarData}>
                    <span className="se-addrow-ic" aria-hidden="true"><Plus size={14} strokeWidth={2}/></span><span>참조 바 데이터 추가</span>
                </button>
            </div>
        </EditorGroup>
    );
}
