import React from 'react';
import {RotateCcw} from 'lucide-react';

interface ResetFilterButtonProps {
    onClick: () => void;
    label?: string;
}

// 필터 하나 초기화 (머리 오른쪽 아이콘 버튼)
const ResetFilterButton: React.FC<ResetFilterButtonProps> = ({onClick, label = '필터 초기화'}) => (
    <button type="button" className="tf-reset" onClick={onClick} aria-label={label} data-tip={label}>
        <RotateCcw size={13} strokeWidth={2}/>
    </button>
);

export default ResetFilterButton;
