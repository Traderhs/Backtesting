import {useEffect, useRef, useState} from 'react';
import {ChevronDown} from 'lucide-react';
import {useStrategy} from './StrategyContext';
import Dropdown from '@/Components/Shell/Dropdown';

const toPosix = (p: string) => (p || '').replace(/\\/g, '/');

const joinPosix = (basePath: string, childPath: string) => {
    const base = toPosix(basePath).replace(/\/+$/, '');
    const child = toPosix(childPath).replace(/^\/+/, '');

    if (!base) {
        return child;
    }

    return `${base}/${child}`;
};

interface StrategyInfo {
    name: string;
    strategyHeaderPath?: string;
    strategySourcePath: string;
}

/**
 * 페이지 제목 겸 전략 선택 드롭다운
 * - 열 때 · 전략/지표 폴더가 바뀔 때 전략 목록 새로고침 (기존 동작)
 */
export default function StrategyPicker() {
    const {engineConfig, strategyConfig, setStrategyConfig, addLog} = useStrategy();
    const [availableStrategies, setAvailableStrategies] = useState<StrategyInfo[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const isFetchingRef = useRef(false);

    const project_dir = toPosix(engineConfig?.projectDirectory || '').replace(/\/+$/, '');

    // 전략 목록 새로고침
    const handleRefreshStrategies = async () => {
        if (isFetchingRef.current) {
            return;
        }

        isFetchingRef.current = true;
        setIsLoading(true);

        try {
            const response = await fetch('/api/strategies');
            const result = await response.json();

            if (result.strategies) {
                setAvailableStrategies(result.strategies);
            } else {
                addLog('ERROR', `전략 목록 조회 실패: ${result.error || '알 수 없는 오류'}`);
                setAvailableStrategies([]);
            }
        } catch (err: any) {
            addLog('ERROR', `전략 목록 조회 실패: ${err.message}`);
            setAvailableStrategies([]);
        } finally {
            setIsLoading(false);
            isFetchingRef.current = false;
        }
    };

    // 전략 선택
    const handleSelectStrategy = (strategy: StrategyInfo) => {
        if (!project_dir) {
            addLog('ERROR', '프로젝트 폴더가 설정되지 않아 DLL 경로를 만들 수 없습니다.');
            return;
        }

        // DLL 경로를 프로젝트 구조에 맞게 생성: {프로젝트 폴더}/Builds/Strategies/{전략명}/{전략명}.dll
        const dllPath = joinPosix(project_dir, `Builds/Strategies/${strategy.name}/${strategy.name}.dll`);

        setStrategyConfig(prev => ({
            ...(prev || {name: ''}),
            name: strategy.name,
            dllPath: dllPath,
            strategySourcePath: strategy.strategySourcePath,
            strategyHeaderPath: strategy.strategyHeaderPath || null,
        }));
    };

    // 마운트 · 폴더 변경 시 전략 목록 로드
    useEffect(() => {
        handleRefreshStrategies().then();
    }, [strategyConfig?.strategyHeaderDirs, strategyConfig?.strategySourceDirs, strategyConfig?.indicatorHeaderDirs, strategyConfig?.indicatorSourceDirs]);

    return (
        <Dropdown
            className="se-head-pick"
            triggerClassName="se-head-title"
            ariaLabel="전략 선택"
            tip="전략 선택"
            value={strategyConfig?.name || null}
            options={availableStrategies.map(s => ({value: s.name, label: s.name}))}
            loading={isLoading && availableStrategies.length === 0}
            emptyText="전략 폴더에서 찾은 전략이 없습니다"
            onOpenChange={(open) => {
                // 드롭다운 열 때 자동 새로고침
                if (open) {
                    handleRefreshStrategies().then();
                }
            }}
            onChange={(name) => {
                const strategy = availableStrategies.find(s => s.name === name);
                if (strategy) {
                    handleSelectStrategy(strategy);
                }
            }}
            renderTrigger={() => (
                <>
                    <h1 className={strategyConfig?.name ? '' : 'placeholder'}>{strategyConfig?.name || '전략 선택'}</h1>
                    <ChevronDown size={18} strokeWidth={1.75} className="se-head-chev" aria-hidden="true"/>
                </>
            )}
        />
    );
}
