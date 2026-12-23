import React from "react";
import ResetIcon from '@/Components/Common/ResetIcon';
import {useResetSpin} from '@/Components/Common/useResetSpin';
import {resetAllFilters} from "./FilterResetEvent";

// 모든 필터 초기화 (필터 종류 탭 오른쪽 아이콘 버튼). 거르고 있는 필터가 없으면 꺼짐, 누른 직후에는 한 바퀴 돈 뒤에 꺼짐
const ResetAllFiltersButton: React.FC<{ disabled?: boolean }> = ({disabled = false}) => {
    const [spinning, events] = useResetSpin(resetAllFilters);

    return (
        <button type="button" className={`bb-ib tf-reset-all${spinning ? ' bb-reset-spin' : ''}`} {...events}
                disabled={disabled && !spinning} aria-label="모든 필터 초기화" data-tip="모든 필터 초기화">
            <ResetIcon size={15}/>
        </button>
    );
};

export default ResetAllFiltersButton;
