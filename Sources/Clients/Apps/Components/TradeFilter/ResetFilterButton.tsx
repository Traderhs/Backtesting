import React from 'react';
import ResetIcon from '@/Components/Common/ResetIcon';
import {useResetSpin} from '@/Components/Common/useResetSpin';

interface ResetFilterButtonProps {
    active: boolean;
    onClick: () => void;
    label?: string;
}

// 필터 하나 초기화 (머리 오른쪽 아이콘 버튼). 거르는 중에만 보이고, 누르면 한 바퀴 돈 뒤에 사라짐
const ResetFilterButton: React.FC<ResetFilterButtonProps> = ({active, onClick, label = '필터 초기화'}) => {
    const [spinning, events] = useResetSpin(onClick);

    if (!active && !spinning) return null;

    return (
        <button type="button" className={`tf-reset${spinning ? ' bb-reset-spin' : ''}`} {...events}
                aria-label={label} data-tip={label}>
            <ResetIcon size={13}/>
        </button>
    );
};

export default ResetFilterButton;
