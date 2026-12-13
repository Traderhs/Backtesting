import React from "react";
import {RotateCcw} from "lucide-react";
import {resetAllFilters} from "./FilterResetEvent";

// 모든 필터 초기화 (필터 패널 머리). 거르고 있는 필터가 없으면 꺼짐
const ResetAllFiltersButton: React.FC<{ disabled?: boolean }> = ({disabled = false}) => (
    <button type="button" className="bb-fpanel-reset" onClick={resetAllFilters} disabled={disabled}
            data-tip={disabled ? undefined : '모든 필터 초기화'}>
        <RotateCcw size={13} strokeWidth={2} aria-hidden="true"/>
        <span>초기화</span>
    </button>
);

export default ResetAllFiltersButton;
