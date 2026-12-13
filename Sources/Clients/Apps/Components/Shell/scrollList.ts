/**
 * 앱 공통 목록 스크롤 (드롭다운 · 추천 목록 · 달력 시각 목록)
 * - 목록 상자 안에서만 움직임 (scrollIntoView는 바깥 페이지까지 움직여서 화면이 튐)
 * - center: 열 때 선택 항목을 가운데로 / nearest: 키보드 이동 때 보이는 만큼만
 * - 항목의 offsetTop은 목록 상자 기준이어야 함 (상자에 position: relative)
 */
export function scrollListTo(box: HTMLElement | null, el: HTMLElement | null, mode: 'center' | 'nearest') {
    if (!box || !el) {
        return;
    }

    if (mode === 'center') {
        const max = box.scrollHeight - box.clientHeight;
        const target = el.offsetTop + el.offsetHeight / 2 - box.clientHeight / 2;
        box.scrollTop = Math.max(0, Math.min(max, Math.round(target)));
        return;
    }

    const pad = 4;
    const top = el.offsetTop - pad;
    const bottom = el.offsetTop + el.offsetHeight + pad;

    if (top < box.scrollTop) {
        box.scrollTop = top;
    } else if (bottom > box.scrollTop + box.clientHeight) {
        box.scrollTop = bottom - box.clientHeight;
    }
}
