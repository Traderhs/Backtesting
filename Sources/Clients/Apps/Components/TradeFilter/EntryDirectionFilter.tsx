import React, {useEffect} from "react";
import {toggleOption, useTradeFilter} from "./index.ts";
import {CheckGroup} from "./FilterUI";
import {RESET_ENTRY_DIRECTION_FILTER} from "./FilterResetEvent";

const EntryDirectionFilter: React.FC<{ counts?: Map<string, number> }> = ({counts}) => {
    const {filter, setFilter, allTrades} = useTradeFilter();

    // 거래가 없는 경우 (거래 번호 0번만 있는 경우) 필터를 렌더링하지 않음
    if (allTrades.length <= 1) {
        return null;
    }

    // 진입 방향 옵션들
    const directions = ["매수", "매도"];

    // 진입 방향 필터 초기화 함수
    const resetFilter = () => {
        setFilter(prev => ({
            ...prev,
            entryDirections: [...directions]
        }));
    };

    // 외부에서 resetFilter를 호출할 수 있도록 이벤트 리스너 등록
    useEffect(() => {
        const handleResetEvent = () => {
            resetFilter();
        };

        // 이벤트 리스너 등록
        document.addEventListener(RESET_ENTRY_DIRECTION_FILTER, handleResetEvent);

        // 클린업 함수
        return () => {
            document.removeEventListener(RESET_ENTRY_DIRECTION_FILTER, handleResetEvent);
        };
    }, [resetFilter]);

    // 전체 선택/해제 핸들러
    const handleSelectAll = (checked: boolean) => {
        if (checked) {
            // 모든 옵션 선택
            setFilter(prev => ({
                ...prev,
                entryDirections: [...directions]
            }));
        } else {
            // 모든 옵션 해제
            setFilter(prev => ({
                ...prev,
                entryDirections: []
            }));
        }
    };

    return (
        <CheckGroup
            title="진입 방향"
            items={directions}
            selected={filter.entryDirections}
            onToggle={(name, checked) => toggleOption("entryDirections", name, checked, setFilter)}
            onAll={handleSelectAll}
            counts={counts}
            render={name => <span className={`tf-dir ${name === "매수" ? "buy" : "sell"}`}><span>{name}</span></span>}
        />
    );
};

export default EntryDirectionFilter;
