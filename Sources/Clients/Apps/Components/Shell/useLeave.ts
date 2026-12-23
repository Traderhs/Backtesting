import {type RefObject, useLayoutEffect} from 'react';

/**
 * 빠지는 상자를 잠깐 남겨 흐려지며 사라지게 함
 * - 여닫는 상태를 부모가 쥐고 있어 스스로 남을 수 없는 것(달력 · 로딩 막)에 씀. 여닫음을 직접 아는 곳은 useFloat
 * - React 가 떼어 낸 그 요소를 그대로 다시 붙이므로 입력값까지 마지막 모습 그대로 (조작은 안 됨)
 * - 다시 붙이면 새로 나타난 것으로 쳐서 여는 움직임이 한 번 더 돎 → 안쪽 떠 있는 상자(.bb-float)의 전환을 끔
 * - 흐려지는 것은 바탕이 불투명한 상자 (달력은 투명한 바깥 상자 대신 안쪽 상자): 글자 굵기가 그대로
 */
export function useLeave(ref: RefObject<HTMLElement | null>, ms: number, onLeave?: (el: HTMLElement) => void) {
    useLayoutEffect(() => {
        const el = ref.current;
        const parent = el?.parentElement;

        return () => {
            // 떼었다 붙이면 스크롤이 맨 위로 돌아가므로 미리 적어 둠 (달력의 시각 목록)
            const scrolled = [...el?.querySelectorAll('*') ?? []].filter(x => x.scrollTop > 0).map(x => [x, x.scrollTop] as const);

            // 떼어 낸 직후, 다음 그림 전
            queueMicrotask(() => {
                // 화면째 빠졌으면 남길 자리가 없음. 아직 붙어 있으면 빠진 것이 아님
                if (!el || !parent?.isConnected || el.isConnected || matchMedia('(prefers-reduced-motion: reduce)').matches) {
                    return;
                }

                el.inert = true;
                el.style.animation = 'none';
                el.style.transition = 'none';
                el.style.pointerEvents = 'none';

                const floats = el.querySelectorAll<HTMLElement>('.bb-float');
                floats.forEach(box => {
                    box.style.transition = 'none';
                });

                parent.append(el);
                scrolled.forEach(([x, top]) => {
                    x.scrollTop = top;
                });
                onLeave?.(el);

                const fade = (floats[0] ?? el).animate({opacity: [1, 0]}, {duration: ms, easing: 'ease-out', fill: 'forwards'});
                fade.onfinish = fade.oncancel = () => el.remove();
            });
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
}
