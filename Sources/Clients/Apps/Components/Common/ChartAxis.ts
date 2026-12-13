import type {IChartApi} from 'lightweight-charts';

// 가격 축 너비가 다시 줄어들게 함 (모든 차트 공통)
//   lightweight-charts는 축 라벨이 길어지면 축을 넓히지만, 짧아질 땐 레이아웃을 다시 계산하지 않아
//   (늘어남만 감지) 축을 크게 늘렸다가 더블 클릭으로 초기화해도 넓은 채로 남음.
//   축 조작(더블 클릭 초기화 · 드래그 · 휠 확대)이 끝나면 전체 레이아웃을 한 번 다시 계산시켜 라벨에 맞게 줄임.
//   돌려주는 함수로 해제.
export const attachPriceAxisShrink = (chart: IChartApi): (() => void) => {
    const el = chart.chartElement();
    let frame = 0;
    let wheelTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const relayout = () => {
        if (frame) {
            cancelAnimationFrame(frame);
        }

        // 축 초기화 · 이동이 반영된 다음 프레임에 (라벨이 새 범위 기준일 때) 계산
        frame = requestAnimationFrame(() => {
            frame = 0;
            if (disposed) {
                return;
            }

            try {
                chart.applyOptions({});
            } catch {
                // 차트 제거 중
            }
        });
    };

    const onWheel = (e: WheelEvent) => {
        // 차트가 화면 위치를 그 자리에서 보정할 때 보내는 가상 휠은 축 조작이 아님 (끄는 중 축 너비가 바뀌어 화면이 밀리지 않게)
        if (!e.isTrusted) {
            return;
        }

        if (wheelTimer) {
            clearTimeout(wheelTimer);
        }

        wheelTimer = setTimeout(relayout, 150);
    };

    el.addEventListener('dblclick', relayout);
    el.addEventListener('mouseup', relayout);
    el.addEventListener('touchend', relayout);
    el.addEventListener('wheel', onWheel, {passive: true});

    return () => {
        disposed = true;
        if (frame) {
            cancelAnimationFrame(frame);
        }
        if (wheelTimer) {
            clearTimeout(wheelTimer);
        }

        el.removeEventListener('dblclick', relayout);
        el.removeEventListener('mouseup', relayout);
        el.removeEventListener('touchend', relayout);
        el.removeEventListener('wheel', onWheel);
    };
};

// 세로축 십자선 값 표시의 위치 (모든 차트 공통): 커서 높이 가운데, 단 그 페인 위 · 아래 끝을 넘지 않게 붙여 둠
//   (페인 끝에 커서를 대면 표시 반쪽이 카드 밖으로 잘리거나 위 제목을 덮지 않음, 커서가 페인을 벗어나면 차트가 표시를 숨김)
export const axisLabelTop = (y: number, labelHeight: number, paneTop: number, paneBottom: number): number =>
    Math.round(Math.max(paneTop, Math.min(paneBottom - labelHeight, y - labelHeight / 2)));

