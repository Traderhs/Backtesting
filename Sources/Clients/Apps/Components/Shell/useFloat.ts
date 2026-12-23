import {useEffect, useState} from 'react';

/**
 * 떠 있는 상자(목록 · 달력 · 창)의 열고 닫기: 닫아도 사라지는 움직임이 끝날 때까지 남겨 둠
 * - shown: 그릴지 / closing: 닫히는 중 (CSS 의 .closing)
 * - 닫히는 중에 다시 열면 같은 상자를 이어 씀 → 지금 상태에서 되돌아가므로 연타해도 번쩍이지 않음
 */
export function useFloat(open: boolean, ms = 110) {
    const [shown, setShown] = useState(open);

    if (open && !shown) {
        setShown(true);
    }

    useEffect(() => {
        if (open || !shown) {
            return;
        }

        const t = setTimeout(() => setShown(false), ms);

        return () => clearTimeout(t);
    }, [open, shown, ms]);

    return {shown: open || shown, closing: !open && shown};
}
