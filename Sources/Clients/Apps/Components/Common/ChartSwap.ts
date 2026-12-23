import type {IChartApi} from 'lightweight-charts';

const SWAP_MS = 220;

/**
 * 차트를 지우고 새로 그릴 때(지표 · 구간 · 눈금 · 필터 바꿈) 앞 그림에서 새 그림으로 이어지게 함
 * - 바꾸기 직전에 부름: 그때 모습을 사진으로 host 위에 남겨 흐려지게 하고, 그동안(data-swap) host 안 차트는 나타남 (theme.css 의 .bb-chart-old)
 * - host: 차트를 다시 그려도 그대로 남는 상자 (위치 기준 + isolation)
 * - 보고 있지 않은 차트는 바로 바뀜
 */
export function swapChart(host: HTMLElement | null | undefined, chart: IChartApi | null) {
    if (!host?.isConnected || !chart || !host.checkVisibility({visibilityProperty: true})
        || matchMedia('(prefers-reduced-motion: reduce)').matches) {
        return;
    }

    const at = chart.chartElement().getBoundingClientRect();
    if (at.width === 0 || at.bottom <= 0 || at.top >= innerHeight) {
        return;
    }

    const box = host.getBoundingClientRect();
    const old = chart.takeScreenshot();
    old.className = 'bb-chart-old';
    old.style.left = `${at.left - box.left}px`;
    old.style.top = `${at.top - box.top}px`;
    old.style.width = `${at.width}px`;
    old.style.height = `${at.height}px`;

    // 빠르게 이어서 바꾸면 사진은 늘 한 장만
    host.querySelector(':scope > .bb-chart-old')?.remove();
    host.append(old);
    host.dataset.swap = '';

    // 새 차트가 한두 프레임 늦게 그려져도 나타나기가 끊기지 않게 조금 더 남겨 둠
    const fade = old.animate({opacity: [1, 0]}, {duration: SWAP_MS, endDelay: 120, fill: 'forwards'});
    fade.onfinish = fade.oncancel = () => {
        if (old.isConnected) {      // 그새 다음 사진으로 바뀌었으면 그쪽이 정리
            old.remove();
            delete host.dataset.swap;
        }
    };
}
