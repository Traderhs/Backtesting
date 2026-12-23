import ResetIcon from '@/Components/Common/ResetIcon';
import {useResetSpin} from '@/Components/Common/useResetSpin';
import './PathResetButton.css';

interface PathResetButtonProps {
    onClick: () => void;
}

export default function PathResetButton({onClick}: PathResetButtonProps) {
    const [spinning, events] = useResetSpin(onClick);

    return (
        <div className="strategy-editor-path-reset-button-container">
            <button
                {...events}
                className={`strategy-editor-path-reset-button${spinning ? ' bb-reset-spin' : ''}`}
                aria-label="경로 초기화"
                data-tip="기본 경로로 초기화"
            >
                <ResetIcon size={15}/>
            </button>
        </div>
    );
}
