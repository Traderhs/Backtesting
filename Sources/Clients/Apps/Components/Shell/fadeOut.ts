// 화면 · 탭 전환 시간
export const TAB_MS = 110;

// 화면 · 탭 전환: 새 내용은 바로 제자리에 다 그려져 있고, 앞 내용이 그 위에서 옅어짐
export const fadeOut = (el: HTMLElement) =>
    el.animate({opacity: [1, 0]}, {duration: TAB_MS, easing: 'ease-out', fill: 'forwards'});
