import {SymbolName} from '@/Components/Common/SymbolName';
import {SymbolLogo} from '@/Components/Common/LogLine';
import React, {useEffect} from "react";
import {toggleOption, useTradeFilter} from "./index.ts";
import {CheckGroup} from "./FilterUI";
import {RESET_SYMBOL_NAME_FILTER} from "./FilterResetEvent";

const SymbolFilter: React.FC<{ counts?: Map<string, number> }> = ({counts}) => {
    const {filter, setFilter, options} = useTradeFilter();

    // 심볼 필터 초기화 함수
    const resetFilter = () => {
        setFilter(prev => ({
            ...prev,
            symbols: options.symbols.map(option => option.name)
        }));
    };

    // 외부에서 resetFilter를 호출할 수 있도록 이벤트 리스너 등록
    useEffect(() => {
        const handleResetEvent = () => {
            resetFilter();
        };

        // 이벤트 리스너 등록
        document.addEventListener(RESET_SYMBOL_NAME_FILTER, handleResetEvent);

        // 클린업 함수
        return () => {
            document.removeEventListener(RESET_SYMBOL_NAME_FILTER, handleResetEvent);
        };
    }, [resetFilter]);

    // 전체 선택/해제 핸들러
    const handleSelectAll = (checked: boolean) => {
        if (checked) {
            // 모든 옵션 선택
            setFilter(prev => ({
                ...prev,
                symbols: options.symbols.map(option => option.name)
            }));
        } else {
            // 모든 옵션 해제
            setFilter(prev => ({
                ...prev,
                symbols: []
            }));
        }
    };

    return (
        <CheckGroup
            title="심볼 이름"
            items={options.symbols.map(option => option.name)}
            selected={filter.symbols}
            onToggle={(name, checked) => toggleOption("symbols", name, checked, setFilter)}
            onAll={handleSelectAll}
            counts={counts}
            render={name => <span className="tf-sym"><SymbolLogo symbol={name} className="tf-logo"/><span><SymbolName
                symbol={name}/></span></span>}
        />
    );
};

export default SymbolFilter;
