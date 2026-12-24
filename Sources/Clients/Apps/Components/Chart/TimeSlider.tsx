import React, {useCallback, useEffect, useRef, useState} from "react";
import {flushSync} from "react-dom";
import {IChartApi, Time} from "lightweight-charts";
import {lowerIndexByTime, nearestIndexByTime} from "./ChartDataClient";
import "./TimeSlider.css";

// 타임슬라이더: 받아 온 구간이 아니라 데이터 전체 기간을 가리킴
//   - 받아 온 구간 안으로 끌면 차트가 바로 따라 움직임
//   - 구간 밖으로 끌면 날짜만 보여 주고, 놓는 순간 그 시점 주변을 받아 이동 (onJump)
//   - 레일의 밝은 띠 = 지금 메모리에 있는 구간 (즉시 이동 가능한 범위)
//     차트에 올린 창(candleDataRef)은 줌할 때마다 늘었다 줄어 띠로 그리면 폭이 깜빡임

interface TimeSliderProps {
    chart: IChartApi | null;
    candleDataRef: React.RefObject<{ time: any }[]>; // 받아 온 캔들 구간 (참조)
    candleVersion: number;                     // 구간이 바뀔 때마다 증가
    containerRef: React.RefObject<HTMLDivElement | null>;
    isLocked?: boolean;                         // 데이터 로드 중 차트 → 슬라이더 동기화 잠금
    targetTime?: number;                        // 이 시각으로 이동 (달력)
    range?: { from: number; to: number } | null; // 데이터 전체 기간 (초)
    bankRange?: { from: number; to: number } | null; // 메모리에 받아 둔 기간 (초)
    secondsPerBar: number;
    onJump?: (timestamp: number) => void;       // 받아 온 구간 밖으로 이동
    onDraggingChange?: (dragging: boolean) => void; // 끄는 중 여부 (그동안 차트는 이어 붙이기를 미룸)
    shiftView?: (bars: number) => boolean;      // 차트 화면을 그 자리에서 bars만큼 옮김 (못 옮기면 false)
}

const MIN_THUMB = 28;
const DAYS = ["일", "월", "화", "수", "목", "금", "토"];

const formatTime = (t: number) => {
    const d = new Date(t * 1000);

    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")} ` +
        `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} (${DAYS[d.getUTCDay()]})`;
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const TimeSlider: React.FC<TimeSliderProps> = ({
                                                   chart,
                                                   candleDataRef,
                                                   candleVersion,
                                                   containerRef,
                                                   isLocked,
                                                   targetTime,
                                                   range,
                                                   bankRange,
                                                   secondsPerBar,
                                                   onJump,
                                                   onDraggingChange,
                                                   shiftView
                                               }) => {
    const railRef = useRef<HTMLDivElement>(null);
    const bubbleRef = useRef<HTMLDivElement>(null);

    const [layout, setLayout] = useState({left: 0, width: 0, rightScale: 0});
    const [value, setValue] = useState<number | null>(null);         // 슬라이더가 가리키는 시각 (초)
    const [visibleSpan, setVisibleSpan] = useState(0);                // 화면에 보이는 기간 (초)
    const [dragging, setDragging] = useState(false);
    const [hoverTime, setHoverTime] = useState<number | null>(null);

    const draggingRef = useRef(false);
    const grabOffsetRef = useRef(0);             // 손잡이 안에서 잡은 위치 (px, 손잡이 중심 기준)
    const pendingJumpRef = useRef<number | null>(null);
    const userDraggedChartRef = useRef(false);

    const candleStickData = candleDataRef.current || [];
    // 항상 차트에 들어간 최신 구간을 읽음 (렌더 전 값이면 구간 교체 중 엉뚱한 시각 → 손잡이가 처음으로 튐)
    const dataRef = useRef({
        get current() {
            return candleDataRef.current || [];
        }
    }).current;

    // 구간 밖으로 이동한 뒤 새 구간이 도착해 그 시점이 화면에 올 때까지 손잡이를 목표에 고정
    const jumpHoldRef = useRef<{ time: number; until: number } | null>(null);

    const loadedFrom = candleStickData.length > 0 ? Number(candleStickData[0].time) : null;
    const loadedTo = candleStickData.length > 0 ? Number(candleStickData[candleStickData.length - 1].time) : null;

    // 전체 기간 (메타가 없으면 받아 온 구간)
    const domFrom = range ? Math.min(range.from, loadedFrom ?? range.from) : loadedFrom;
    const domTo = range ? Math.max(range.to, loadedTo ?? range.to) : loadedTo;
    const domSpan = domFrom !== null && domTo !== null ? Math.max(1, domTo - domFrom) : 1;

    const trackWidth = layout.width;
    const thumbWidth = clamp(trackWidth * (visibleSpan / domSpan), MIN_THUMB, Math.max(MIN_THUMB, trackWidth));
    const travel = Math.max(1, trackWidth - thumbWidth);

    // 손잡이 중심 x. 화면을 데이터 끝 너머(빈 곳)까지 끌어도 손잡이는 레일 끝에 멈춤 (레일 밖으로 나가지 않음)
    //   (손잡이가 레일을 꽉 채우면 움직일 거리 0: 나눗셈용 travel 의 최소 1px 을 쓰면 1px 삐져나옴)
    const timeToX = (t: number) => clamp((t - (domFrom ?? 0)) / domSpan, 0, 1) * Math.max(0, trackWidth - thumbWidth) + thumbWidth / 2;
    const xToTime = (x: number) => (domFrom ?? 0) + clamp((x - thumbWidth / 2) / travel, 0, 1) * domSpan;

    /*──────────────── 레이아웃: 시간 축 영역에 맞춤 ────────────────*/
    const updateLayout = useCallback(() => {
        if (!chart) {
            return;
        }

        try {
            const left = chart.priceScale("left").width();
            const rightScale = chart.priceScale("right").width();
            const width = chart.timeScale().width();

            setLayout(prev => (prev.left === left && prev.width === width && prev.rightScale === rightScale)
                ? prev : {left, width, rightScale});
        } catch {
            // 차트 제거 중
        }
    }, [chart]);

    useEffect(() => {
        updateLayout();
        if (!chart) {
            return;
        }

        const timeScale = chart.timeScale();
        timeScale.subscribeSizeChange(updateLayout);
        window.addEventListener("resize", updateLayout);

        return () => {
            try {
                timeScale.unsubscribeSizeChange(updateLayout);
            } catch {
                // 차트 제거 중
            }
            window.removeEventListener("resize", updateLayout);
        };
    }, [chart, updateLayout]);

    // 차트 봉 번호 = 배열 번호 + 이 값. 이어 붙이기를 프레임마다 나눠 반영하는 동안 차트 시간축이 배열과 잠시 다를 수 있어
    //   배열 첫 봉이 차트에서 몇 번인지로 맞춤 (번호를 배열 그대로 쓰면 화면 · 손잡이가 엉뚱한 시점으로 감)
    const chartIndexOffset = useCallback((data: { time: any }[]): number => {
        if (!chart || data.length === 0) {
            return 0;
        }
        try {
            const i = chart.timeScale().timeToIndex(data[0].time as Time, true);
            return i === null ? 0 : Number(i);
        } catch {
            return 0;
        }
    }, [chart]);

    /*──────────────── 차트 → 슬라이더 ────────────────*/
    const centerTimeOfChart = useCallback((): { center: number; span: number } | null => {
        if (!chart) {
            return null;
        }

        const data = dataRef.current;
        const lr = chart.timeScale().getVisibleLogicalRange();
        if (!lr || data.length === 0) {
            return null;
        }

        const offset = chartIndexOffset(data);
        const timeAt = (logical: number) => {
            const i = Math.round(logical) - offset;
            if (i < 0) {
                return Number(data[0].time) + i * secondsPerBar;
            }
            if (i >= data.length) {
                return Number(data[data.length - 1].time) + (i - data.length + 1) * secondsPerBar;
            }

            return Number(data[i].time);
        };

        return {
            center: timeAt((lr.from + lr.to) / 2),
            span: Math.max(secondsPerBar, (lr.to - lr.from) * secondsPerBar)
        };
    }, [chart, secondsPerBar, chartIndexOffset]);

    useEffect(() => {
        if (!chart) {
            return;
        }

        const sync = () => {
            const c = centerTimeOfChart();
            if (!c) {
                return;
            }

            setVisibleSpan(c.span);

            // 슬라이더를 끄는 중이면 손잡이는 손이 정한 위치 유지
            if (draggingRef.current) {
                return;
            }

            // 데이터 로드 중(isLocked)이고 사용자가 차트를 직접 끄는 중이 아니면 무시
            if (isLocked && !userDraggedChartRef.current) {
                return;
            }

            // 이동 대기 중: 새 구간이 목표 시점을 화면에 보일 때까지 손잡이는 목표 위치 유지 (최대 5초)
            const hold = jumpHoldRef.current;
            if (hold) {
                const data = dataRef.current;
                const first = data.length > 0 ? Number(data[0].time) : NaN;
                const last = data.length > 0 ? Number(data[data.length - 1].time) : NaN;
                const target = clamp(hold.time, first, last);
                const arrived = data.length > 0 && hold.time >= first - c.span && hold.time <= last + c.span &&
                    Math.abs(c.center - target) <= c.span;

                if (!arrived && performance.now() < hold.until && !userDraggedChartRef.current) {
                    return;
                }

                jumpHoldRef.current = null;
            }

            setValue(c.center);
        };

        sync();

        // 줌 · 이동은 차트와 같은 프레임에 그림: 창을 옮기는 몇 프레임 동안 React 갱신이 뒤로 밀려 손잡이가 멈췄다 한 번에 넓어짐
        //   한 번에 알림이 여러 번 와도 (창 교체 · 위치 보정) 다 끝난 뒤 최종 범위로 한 번만
        let queued = false;
        let disposed = false;
        const syncThisFrame = () => {
            if (queued) {
                return;
            }

            queued = true;
            queueMicrotask(() => {
                queued = false;
                if (!disposed) {
                    flushSync(sync);
                }
            });
        };

        const el = chart.chartElement();
        const down = () => {
            userDraggedChartRef.current = true;
        };
        const up = () => {
            userDraggedChartRef.current = false;
        };

        el?.addEventListener("mousedown", down);
        document.addEventListener("mouseup", up);
        chart.timeScale().subscribeVisibleLogicalRangeChange(syncThisFrame);

        return () => {
            disposed = true;
            el?.removeEventListener("mousedown", down);
            document.removeEventListener("mouseup", up);
            try {
                chart.timeScale().unsubscribeVisibleLogicalRangeChange(syncThisFrame);
            } catch {
                // 차트 제거 중
            }
        };
    }, [chart, isLocked, candleVersion, centerTimeOfChart]);

    /*──────────────── 슬라이더 → 차트 ────────────────*/
    // 받아 온 구간 안이면 그 봉을 화면 가운데로 (보이는 폭 유지)
    const centerChartOn = useCallback((t: number): boolean => {
        const data = dataRef.current;
        if (!chart || data.length === 0) {
            return false;
        }

        const first = Number(data[0].time);
        const last = Number(data[data.length - 1].time);
        if (t < first - secondsPerBar || t > last + secondsPerBar) {
            return false;
        }

        const idx = nearestIndexByTime(data, t) + chartIndexOffset(data);
        const timeScale = chart.timeScale();
        const lr = timeScale.getVisibleLogicalRange();

        let visibleCount: number;
        if (lr) {
            visibleCount = lr.to - lr.from;
        } else {
            try {
                visibleCount = Math.floor((timeScale.width() / 10) * 0.8);
            } catch {
                visibleCount = 50;
            }
        }

        // 바로 옮김: 다음 그리기 때 적용하면 그사이 차트가 창을 옮기며 봉 번호가 밀려 엉뚱한 곳으로 감
        if (lr && shiftView?.(idx - visibleCount / 2 - lr.from)) {
            return true;
        }
        timeScale.setVisibleLogicalRange({from: idx - visibleCount / 2, to: idx + visibleCount / 2});

        return true;
    }, [chart, secondsPerBar, chartIndexOffset, shiftView]);

    const seek = useCallback((t: number) => {
        setValue(t);

        if (centerChartOn(t)) {
            pendingJumpRef.current = null;
        } else {
            pendingJumpRef.current = t;
        }
    }, [centerChartOn]);

    const commitJump = useCallback(() => {
        const t = pendingJumpRef.current;
        pendingJumpRef.current = null;

        if (t !== null && onJump) {
            jumpHoldRef.current = {time: t, until: performance.now() + 5000};
            onJump(Math.round(t));
        }
    }, [onJump]);

    // 달력에서 이동 (targetTime)
    useEffect(() => {
        if (targetTime === undefined) {
            return;
        }

        const data = dataRef.current;
        if (!chart || data.length === 0) {
            return;
        }

        const idx = lowerIndexByTime(data, targetTime);
        setValue(Number(data[idx].time));
        centerChartOn(Number(data[idx].time));
    }, [targetTime]);

    /*──────────────── 포인터 · 키보드 ────────────────*/
    const pointerX = (e: { clientX: number }) => {
        const rect = railRef.current?.getBoundingClientRect();

        return rect ? e.clientX - rect.left : 0;
    };

    const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.button !== 0 || domFrom === null || trackWidth <= 0) {
            return;
        }

        e.preventDefault();
        railRef.current?.setPointerCapture(e.pointerId);
        railRef.current?.focus({preventScroll: true});

        const x = pointerX(e);
        const thumbCenter = value !== null ? timeToX(value) : thumbWidth / 2;

        // 손잡이를 잡으면 잡은 위치 유지, 레일을 누르면 그 위치로 손잡이 중심 이동
        grabOffsetRef.current = Math.abs(x - thumbCenter) <= thumbWidth / 2 ? x - thumbCenter : 0;

        draggingRef.current = true;
        setDragging(true);
        onDraggingChange?.(true);
        seek(xToTime(x - grabOffsetRef.current));
    };

    const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
        if (domFrom === null) {
            return;
        }

        const x = pointerX(e);
        if (draggingRef.current) {
            seek(xToTime(x - grabOffsetRef.current));
        } else {
            setHoverTime(xToTime(x));
        }
    };

    const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
        if (!draggingRef.current) {
            return;
        }

        railRef.current?.releasePointerCapture?.(e.pointerId);
        draggingRef.current = false;
        setDragging(false);
        commitJump();
        onDraggingChange?.(false);
    };

    const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
        if (value === null || domFrom === null || domTo === null) {
            return;
        }

        const page = Math.max(secondsPerBar, visibleSpan);
        let next: number | null = null;
        switch (e.key) {
            case "ArrowLeft":
            case "ArrowDown":
                next = value - (e.shiftKey ? page / 2 : secondsPerBar);
                break;
            case "ArrowRight":
            case "ArrowUp":
                next = value + (e.shiftKey ? page / 2 : secondsPerBar);
                break;
            case "PageDown":
                next = value - page;
                break;
            case "PageUp":
                next = value + page;
                break;
            case "Home":
                next = domFrom;
                break;
            case "End":
                next = domTo;
                break;
            default:
                return;
        }

        e.preventDefault();
        seek(clamp(next, domFrom, domTo));
        commitJump();
    };

    /*──────────────── 날짜 말풍선 위치 ────────────────*/
    const bubbleTime = dragging ? value : hoverTime;
    const bubbleX = bubbleTime !== null ? timeToX(bubbleTime) : 0;

    useEffect(() => {
        const bubble = bubbleRef.current;
        const container = containerRef.current;
        if (!bubble || !container || bubbleTime === null) {
            return;
        }

        // 컨테이너 좌우(오른쪽은 가격 축 앞)에서 넘치지 않게
        const w = bubble.offsetWidth;
        const containerWidth = container.clientWidth;
        const x = layout.left + bubbleX;
        const maxRight = containerWidth - layout.rightScale - 1;
        const leftPx = clamp(x - w / 2, 0, Math.max(0, maxRight - w));

        bubble.style.left = `${leftPx}px`;
    }, [bubbleTime, bubbleX, layout, containerRef]);

    if (domFrom === null || domTo === null || trackWidth <= 0) {
        return null;
    }

    const thumbLeft = value !== null ? timeToX(value) - thumbWidth / 2 : 0;
    const bandLeft = bankRange ? clamp(((bankRange.from - domFrom) / domSpan) * trackWidth, 0, trackWidth) : 0;
    const bandRight = bankRange ? clamp(((bankRange.to - domFrom) / domSpan) * trackWidth, 0, trackWidth) : 0;

    return (
        <>
            <div
                ref={railRef}
                className={`ts-rail${dragging ? " is-dragging" : ""}`}
                style={{left: layout.left, width: trackWidth}}
                role="slider"
                tabIndex={0}
                aria-label="차트 시점"
                aria-valuemin={domFrom}
                aria-valuemax={domTo}
                aria-valuenow={value ?? domFrom}
                aria-valuetext={value !== null ? formatTime(value) : undefined}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onPointerLeave={() => setHoverTime(null)}
                onKeyDown={onKeyDown}
            >
                <div className="ts-track">
                    {range && bankRange &&
                        <div className="ts-band" style={{left: bandLeft, width: Math.max(2, bandRight - bandLeft)}}/>}
                </div>
                {value !== null && <div className="ts-thumb" style={{left: thumbLeft, width: thumbWidth}}/>}
            </div>
            {bubbleTime !== null && (
                <div ref={bubbleRef} className={`bb-axis-tip ts-bubble${dragging ? " is-active" : ""}`}>
                    {formatTime(bubbleTime)}
                </div>
            )}
        </>
    );
};

export default TimeSlider;
