import type {CandleData} from './CandleStickRenderer';
import {type ChartMeta, lowerIndexByTime} from './ChartDataClient';

/**
 * 차트에서 보던 자리: 타임프레임을 바꾸거나 다른 심볼에 갔다 와도 같은 곳이 보이게
 * - 봉 번호는 타임프레임마다 다르므로 시각으로 기억. 봉 하나가 [번호 − 0.5, 번호 + 0.5]를 차지
 */
export interface ChartPlace {
    time: number;       // 화면 가운데의 시각 (초)
    bars: number;       // 화면에 보이는 봉 수
    left: number;       // 첫 봉 앞의 빈 자리 (봉 수, 첫 봉이 안 보이면 0)
    right: number;      // 마지막 봉 뒤의 빈 자리
}

export interface BarRange {
    from: number;
    to: number;
}

const EDGE_ROOM = 0.05;         // 데이터 끝이 화면에 들어올 때 두는 빈 자리 (화면 폭에 대한 비율)
const FILL_BARS = 60;           // 데이터가 이보다 짧으면 봉을 더 넓히지 않음

const timeOf = (bar: CandleData) => Number(bar.time);

// 데이터의 처음 · 끝까지 가졌는지
const reachesStart = (bars: CandleData[], meta: ChartMeta | null) => !!meta && timeOf(bars[0]) <= meta.from;
const reachesEnd = (bars: CandleData[], meta: ChartMeta | null) => !!meta && timeOf(bars[bars.length - 1]) >= meta.to;

// 봉 하나의 길이: 다음 봉까지 (월봉은 달마다 다름. 사이에 빠진 봉이 있으면 타임프레임 길이)
const lengthOf = (bars: CandleData[], step: number, i: number) =>
    i < bars.length - 1 ? Math.min(step, timeOf(bars[i + 1]) - timeOf(bars[i])) : step;

// 봉 번호 → 시각 · 시각 → 봉 번호. 가진 봉의 앞뒤는 봉 길이로 늘려 잡음
export const timeAt = (bars: CandleData[], step: number, index: number) => {
    const i = Math.max(0, Math.min(bars.length - 1, Math.round(index)));

    return timeOf(bars[i]) + (index - i + 0.5) * lengthOf(bars, step, i);
};

const indexAt = (bars: CandleData[], step: number, time: number) => {
    const i = lowerIndexByTime(bars, time);
    const inside = (time - timeOf(bars[i])) / lengthOf(bars, step, i);

    // 빠진 봉이 있는 자리의 시각은 그 앞 봉의 끝
    return i - 0.5 + (i < bars.length - 1 ? Math.min(1, inside) : inside);
};

// 보이는 범위(bars의 번호) → 보던 자리
export const placeOf = (bars: CandleData[], meta: ChartMeta | null, step: number, {from, to}: BarRange): ChartPlace => ({
    time: timeAt(bars, step, (from + to) / 2),
    bars: to - from,
    left: reachesStart(bars, meta) ? Math.max(0, -from) : 0,
    right: reachesEnd(bars, meta) ? Math.max(0, to - (bars.length - 1)) : 0
});

// 가진 봉으로 그 범위를 다 채우는지 (데이터의 처음 앞 · 끝 뒤는 원래 빈 자리)
export const fills = (bars: CandleData[], meta: ChartMeta | null, {from, to}: BarRange) =>
    (from >= 0 || reachesStart(bars, meta)) && (to <= bars.length - 1 || reachesEnd(bars, meta));

// 화면 가운데가 데이터의 첫 봉 앞(−) · 마지막 봉 뒤(+)로 지나친 봉 수 (지나치지 않았으면 0)
export const overrun = (bars: CandleData[], meta: ChartMeta | null, {from, to}: BarRange) => {
    const center = (from + to) / 2;
    const last = bars.length - 1;

    return center < 0 && reachesStart(bars, meta) ? center
        : center > last && reachesEnd(bars, meta) ? center - last : 0;
};

/**
 * 보던 자리 → 보일 범위(bars의 번호)
 * - 봉 폭 · 가운데 시각은 그대로. 데이터 끝이 화면에 들어오면 빈 자리는 보던 만큼까지만 (안 보였으면 화면의 5%)
 * - 전체가 화면보다 짧으면 봉을 넓혀 화면을 채움. 그래도 짧으면 첫 봉이 화면 가운데
 */
export function rangeOf(bars: CandleData[], meta: ChartMeta | null, step: number, place: ChartPlace): BarRange {
    const start = reachesStart(bars, meta);
    const end = reachesEnd(bars, meta);
    const last = bars.length - 1;
    const count = start && end ? Math.min(place.bars, Math.max(FILL_BARS, bars.length * (1 + 2 * EDGE_ROOM))) : place.bars;
    const room = (blank: number) => Math.max(blank * count / place.bars, count * EDGE_ROOM);

    const earliest = start ? -room(place.left) : -Infinity;
    const latest = end ? last + room(place.right) - count : Infinity;
    const wish = Math.min(latest, Math.max(earliest, indexAt(bars, step, place.time) - count / 2));
    const from = wish - overrun(bars, meta, {from: wish, to: wish + count});

    return {from, to: from + count};
}
