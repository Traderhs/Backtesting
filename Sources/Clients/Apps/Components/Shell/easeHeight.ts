/**
 * 상자가 갑자기 길어지거나 짧아졌을 때(줄 추가 · 삭제) 아래 내용이 이어서 움직이게 함
 * - grown: 늘어난 높이(px). 늘면 위에서부터 펼쳐지며 아래 내용을 밀어내고, 줄면(음수) 아래 내용이 따라 올라옴
 * - 실제 배치는 이미 끝난 상태라 스크롤 상자 안쪽 위치는 그대로
 */
export function easeHeight(el: HTMLElement | null | undefined, grown: number) {
    if (!el || !grown || matchMedia('(prefers-reduced-motion: reduce)').matches) {
        return;
    }

    const clip = Math.max(0, grown);
    el.animate(
        {marginBottom: [`${-grown}px`, '0px'], clipPath: [`inset(0 0 ${clip}px)`, 'inset(0 0 0px)']},
        {duration: 260, easing: 'cubic-bezier(0.3, 0.7, 0.1, 1)'},
    );
}
