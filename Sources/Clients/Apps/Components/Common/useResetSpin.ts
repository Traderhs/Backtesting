import {useCallback, useEffect, useRef, useState} from 'react';

const LIMIT_MS = 1200;  // 회전 중에 화면에서 숨겨져 끝났다는 신호가 안 올 때 (회전은 0.6초, ResetIcon.css)

/**
 * 초기화 버튼을 누르면 아이콘이 한 바퀴 도는 동안 true, 버튼에 함께 넘길 이벤트
 * - 도는 동안 다시 누르면 무시
 * - 끝은 실제 회전이 끝난 때 (필터 계산으로 회전이 늦게 시작해도 끝까지 돎)
 */
export function useResetSpin(onReset: () => void): [boolean, { onClick: () => void; onAnimationEnd: () => void }] {
    const [spinning, setSpinning] = useState(false);
    const timer = useRef<number | undefined>(undefined);

    useEffect(() => () => window.clearTimeout(timer.current), []);

    const onAnimationEnd = useCallback(() => {
        window.clearTimeout(timer.current);
        setSpinning(false);
    }, []);

    const onClick = useCallback(() => {
        if (spinning) return;

        setSpinning(true);
        timer.current = window.setTimeout(() => setSpinning(false), LIMIT_MS);
        onReset();
    }, [spinning, onReset]);

    return [spinning, {onClick, onAnimationEnd}];
}
