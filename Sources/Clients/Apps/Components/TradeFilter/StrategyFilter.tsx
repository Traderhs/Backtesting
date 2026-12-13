import React, {useEffect} from "react";
import {toggleOption, useTradeFilter} from "./index.ts";
import {CheckGroup} from "./FilterUI";
import {RESET_STRATEGY_NAME_FILTER} from "./FilterResetEvent";

const StrategyFilter: React.FC<{ counts?: Map<string, number> }> = ({counts}) => {
    const {filter, setFilter, options} = useTradeFilter();

    // 전략 필터 초기화 함수
    const resetFilter = () => {
        setFilter(prev => ({
            ...prev,
            strategies: options.strategies.map(option => option.name)
        }));
    };

    // 외부에서 resetFilter를 호출할 수 있도록 이벤트 리스너 등록
    useEffect(() => {
        const handleResetEvent = () => {
            resetFilter();
        };

        // 이벤트 리스너 등록
        document.addEventListener(RESET_STRATEGY_NAME_FILTER, handleResetEvent);

        // 클린업 함수
        return () => {
            document.removeEventListener(RESET_STRATEGY_NAME_FILTER, handleResetEvent);
        };
    }, [resetFilter]);

    // 전체 선택/해제 핸들러
    const handleSelectAll = (checked: boolean) => {
        if (checked) {
            // 모든 옵션 선택
            setFilter(prev => ({
                ...prev,
                strategies: options.strategies.map(option => option.name)
            }));
        } else {
            // 모든 옵션 해제
            setFilter(prev => ({
                ...prev,
                strategies: []
            }));
        }
    };

    return (
        <CheckGroup
            title="전략 이름"
            items={options.strategies.map(option => option.name)}
            selected={filter.strategies}
            onToggle={(name, checked) => toggleOption("strategies", name, checked, setFilter)}
            onAll={handleSelectAll}
            counts={counts}
        />
    );
};

export default StrategyFilter;
