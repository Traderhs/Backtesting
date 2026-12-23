import {useEffect, useState} from 'react';

/**
 * 선택 표시: 탭 · 세그먼트 · 목록에서 고른 항목 자리로 미끄러져 이동하는 바탕
 * - 항목들과 같은 부모 안 맨 앞에 둠. 자리 · 크기는 고른 항목(.on)을 CSS 앵커로 따라감 (theme.css 의 .bb-mark).
 *   직접 재지 않으므로 글꼴이 늦게 들어오거나 위 내용이 밀려도 어긋나지 않음
 * - 움직임은 고른 항목이 바뀔 때만 (data-slide). 처음 나타날 때 · 배치가 바뀔 때는 바로 그 자리
 */
export default function SlideMark({value, className}: {
    value: string;          // 고른 항목 (바뀌면 이동)
    className: string;
}) {
    const [last, setLast] = useState(value);
    const [slide, setSlide] = useState(false);

    if (last !== value) {
        setLast(value);
        setSlide(!matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    useEffect(() => {
        const t = setTimeout(() => setSlide(false), 400);

        return () => clearTimeout(t);
    }, [value]);

    return <span className={`bb-mark ${className}`} data-slide={slide ? '' : undefined} aria-hidden="true"/>;
}
