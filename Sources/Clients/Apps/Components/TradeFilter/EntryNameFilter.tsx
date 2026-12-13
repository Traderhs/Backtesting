import React, {useEffect} from "react";
import {toggleOption, useTradeFilter} from "./index.ts";
import {CheckGroup} from "./FilterUI";
import {RESET_ENTRY_NAME_FILTER} from "./FilterResetEvent";

const EntryNameFilter: React.FC<{ counts?: Map<string, number> }> = ({counts}) => {
    const {filter, setFilter, options, allTrades} = useTradeFilter();

    // 거래가 없는 경우 (거래 번호 0번만 있는 경우) 필터를 렌더링하지 않음
    if (allTrades.length <= 1) {
        return null;
    }

    // 진입 이름 필터 초기화 함수
    const resetFilter = () => {
        setFilter(prev => ({
            ...prev,
            entryNames: options.entryNames.map(option => option.name)
        }));
    };

    // 외부에서 resetFilter를 호출할 수 있도록 이벤트 리스너 등록
    useEffect(() => {
        const handleResetEvent = () => {
            resetFilter();
        };

        // 이벤트 리스너 등록
        document.addEventListener(RESET_ENTRY_NAME_FILTER, handleResetEvent);

        // 클린업 함수
        return () => {
            document.removeEventListener(RESET_ENTRY_NAME_FILTER, handleResetEvent);
        };
    }, [resetFilter]);

    // 전체 선택/해제 핸들러
    const handleSelectAll = (checked: boolean) => {
        if (checked) {
            // 모든 옵션 선택
            setFilter(prev => ({
                ...prev,
                entryNames: options.entryNames.map(option => option.name)
            }));
        } else {
            // 모든 옵션 해제
            setFilter(prev => ({
                ...prev,
                entryNames: []
            }));
        }
    };

    return (
        <CheckGroup
            title="진입 이름"
            items={options.entryNames.map(option => option.name)}
            selected={filter.entryNames}
            onToggle={(name, checked) => toggleOption("entryNames", name, checked, setFilter)}
            onAll={handleSelectAll}
            counts={counts}
        />
    );
};

export default EntryNameFilter;
