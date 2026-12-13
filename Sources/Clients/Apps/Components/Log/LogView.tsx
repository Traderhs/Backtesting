import React, {forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState} from 'react';
import {flushSync} from 'react-dom';
import {LogLine} from '@/Components/Common/LogLine';

/* =================================================================
   로그 목록 (수백만 줄 · 줄마다 높이가 다름)
   - 위치 = '맨 위에 걸린 줄 번호 + 그 줄 안에서 지난 픽셀'. 전체 높이를 몰라도 되므로 긴 메시지를 여러 줄로 넘길 수 있음
   - 화면 근처 줄만 그리고, 그린 줄의 실제 높이를 재서 그 자리에서 바로 맞춤 (화면에 칠하기 전)
   - 휠 · 키는 남은 거리를 매 프레임 조금씩 줄이며 움직임 (브라우저 기본 부드러운 스크롤과 같은 느낌)
   - 스크롤바는 전체 줄 수에 대한 비율
   ================================================================= */

export const SEP_FLAG = 0x80000000;
export const LINE_MASK = 0x7fffffff;

const ROW = 24;                 // 한 줄짜리 높이
const SEP = 17;                 // 구분선 높이 (위 8 + 선 1 + 아래 8)
const MAX_SCROLL = 16_000_000;  // 브라우저가 다룰 수 있는 스크롤 높이 안쪽
const DRAW = 16;                // 화면 위아래로 더 그려 둘 줄 수
const NEAR = 6;                 // 남은 여유가 이보다 적으면 더 그림
const EASE = 55;                // 부드러운 스크롤 시간 상수 (ms)

// '[YYYY-MM-DD HH:MM:SS] [LEVEL] [file:line] | message'
const LINE_RE = /^\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})] \[([A-Z]+)] \[([^\]]*)] ?(.*)$/;

export interface LogViewHandle {
    top: () => number           // 맨 위에 걸린 줄
    show: (i: number) => void   // 그 줄이 화면에 없으면 가운데로
    home: () => void
    end: () => void
}

interface Props {
    view: Uint32Array           // 보기 순서의 줄 번호 (최상위 비트 = 앞에 구분선)
    sep: boolean                // 구분선을 그릴지
    start: number               // 처음 보여 줄 줄
    textOf: (line: number) => string | undefined
    load: (from: number, to: number) => void
    re: RegExp | null
    isHit: (i: number) => boolean
    cur: number                 // 지금 검색 결과 줄 (-1 = 없음)
    onPick: (i: number) => void     // 줄을 누름
    onStep: (d: number) => void     // 다음 · 이전 검색 결과
    onPos: (last: number, atTop: boolean, atEnd: boolean) => void
    onResize: (h: number) => void
}

interface ItemProps {
    i: number
    sep: boolean
    last: boolean
    text: string | undefined
    re: RegExp | null
    mark: string
}

const Item = memo(function Item({i, sep, last, text, re, mark}: ItemProps) {
    const m = text === undefined ? null : LINE_RE.exec(text);
    return (
        <div className={`lg-item${i === 0 ? ' first' : ''}${last ? ' last' : ''}`}>
            {sep && <div className="se-log-sep" role="separator"/>}
            {text === undefined
                ? <div className="lg-wait" aria-hidden="true"/>
                : m
                    ? <LogLine level={m[2]} message={m[4]} timestamp={m[1]} file={m[3]} re={re} className={mark}/>
                    // 형식 밖의 줄 (여러 줄 메시지의 이어짐 등): 메시지 칸에 그대로
                    : <LogLine level="" message={text} re={re} className={mark}/>}
        </div>
    );
});

const LogView = forwardRef<LogViewHandle, Props>(function LogView(
    {view, sep, start, textOf, load, re, isHit, cur, onPick, onStep, onPos, onResize}, ref) {
    const count = view.length;
    const bodyRef = useRef<HTMLDivElement | null>(null);
    const portRef = useRef<HTMLDivElement | null>(null);
    const stripRef = useRef<HTMLDivElement | null>(null);
    const padRef = useRef<HTMLDivElement | null>(null);

    const H = useRef(0);
    const W = useRef(0);
    const pos = useRef({i: Math.max(0, Math.min(count - 1, start)), off: 0});
    const pin = useRef<{ kind: 'end' } | { kind: 'center'; i: number } | null>(null);  // 높이를 다 잴 때까지 지킬 자리
    const heights = useRef(new Map<number, number>());
    const selfTop = useRef(0);      // 내가 맞춘 스크롤바 위치
    const dragging = useRef(false); // 스크롤바를 잡고 있음
    const rem = useRef(0);          // 부드러운 스크롤에 남은 거리
    const raf = useRef(0);
    const lastTs = useRef(0);

    const [win, setWin] = useState(() => ({a: Math.max(0, pos.current.i - DRAW), b: Math.min(count, pos.current.i + 60)}));
    const winRef = useRef(win);

    const hasSep = (i: number) => sep && i > 0 && (view[i] & SEP_FLAG) !== 0;
    const hOf = (i: number) => heights.current.get(i)
        ?? ROW + (hasSep(i) ? SEP : 0) + (i === 0 ? 6 : 0) + (i === count - 1 ? 12 : 0);

    // 아래 끝에 닿았을 때의 위치
    const endPos = () => {
        let i = count;
        let left = H.current;
        while (i > 0 && left > 0) {
            i--;
            left -= hOf(i);
        }
        return {i, off: Math.max(0, -left)};
    };

    // 위치를 줄 안쪽으로 정리하고 위아래 끝에서 멈춤. 끝에 닿으면 true
    const settle = () => {
        const p = pos.current;
        while (p.off < 0 && p.i > 0) {
            p.i--;
            p.off += hOf(p.i);
        }
        while (p.i < count - 1 && p.off >= hOf(p.i)) {
            p.off -= hOf(p.i);
            p.i++;
        }
        if (p.off <= 0 && p.i === 0) {
            p.off = 0;
            return true;
        }
        if (count - p.i <= H.current / ROW + 1) {
            const e = endPos();
            if (p.i > e.i || (p.i === e.i && p.off >= e.off)) {
                pos.current = e;
                return true;
            }
        }
        return false;
    };

    // 지금 위치를 화면 · 스크롤바 · 위치 표시에 반영
    const place = (sync: boolean) => {
        const el = bodyRef.current;
        if (!el || H.current <= 0 || count === 0) {
            return;
        }
        const {i, off} = pos.current;
        let last = i;
        let y = hOf(i) - off;
        while (y < H.current && last < count - 1) {
            last++;
            y += hOf(last);
        }

        // 그려 둔 범위가 모자라면 더 그림
        const w = winRef.current;
        if ((i - w.a < NEAR && w.a > 0) || (w.b - 1 - last < NEAR && w.b < count) || i >= w.b) {
            const n = {a: Math.max(0, i - DRAW), b: Math.min(count, last + 1 + DRAW)};
            winRef.current = n;
            if (sync && (i < w.a || last >= w.b)) {
                flushSync(() => setWin(n));   // 빈 곳이 보일 참이면 이번 프레임 안에 그림
            } else {
                setWin(n);
            }
        }
        const drawn = Number(stripRef.current?.dataset.a ?? 0);
        if (stripRef.current) {
            let top = -off;
            for (let k = i; k < drawn; k++) {
                top += hOf(k);
            }
            for (let k = drawn; k < i; k++) {
                top -= hOf(k);
            }
            const dpr = window.devicePixelRatio || 1;
            stripRef.current.style.transform = `translateY(${Math.round(top * dpr) / dpr}px)`;
        }

        const e = endPos();
        const scrollable = e.i > 0 || e.off > 0;
        const endF = e.i + e.off / hOf(e.i);
        const frac = scrollable ? Math.min(1, (i + off / hOf(i)) / endF) : 0;
        // 스크롤바를 잡고 있는 동안엔 길이를 바꾸지 않음 (손잡이가 손에서 벗어나지 않게)
        if (padRef.current && !dragging.current) {
            let total = H.current;
            if (scrollable && count <= 3000) {
                total = 0;
                for (let k = 0; k < count; k++) {
                    total += hOf(k);
                }
            } else if (scrollable) {
                total = (count * H.current) / Math.max(1, count - endF);
            }
            const sh = scrollable ? Math.max(H.current + 40, Math.min(MAX_SCROLL, total)) : H.current;
            padRef.current.style.height = `${Math.round(sh - H.current)}px`;
        }
        if (!dragging.current) {
            el.scrollTop = frac * (el.scrollHeight - el.clientHeight);
        }
        selfTop.current = el.scrollTop;
        onPos(last, i === 0 && off <= 0, !scrollable || frac >= 1);
    };

    const stop = () => {
        rem.current = 0;
        cancelAnimationFrame(raf.current);
        raf.current = 0;
    };

    const tick = (ts: number) => {
        const dt = Math.min(50, Math.max(4, ts - lastTs.current));
        lastTs.current = ts;
        let d = rem.current * (1 - Math.exp(-dt / EASE));
        if (Math.abs(rem.current) < 1) {
            d = rem.current;
        }
        rem.current -= d;
        pos.current.off += d;
        if (settle()) {
            rem.current = 0;
        }
        if (rem.current === 0) {
            pos.current.off = Math.round(pos.current.off);
            raf.current = 0;
        } else {
            raf.current = requestAnimationFrame(tick);
        }
        place(true);
    };

    const glide = (dy: number) => {
        pin.current = null;
        // 방향을 바꾸면 남은 거리는 버리고 바로 돌아섬
        rem.current = Math.sign(dy) === Math.sign(rem.current) ? rem.current + dy : dy;
        if (!raf.current) {
            lastTs.current = performance.now() - 8;
            raf.current = requestAnimationFrame(tick);
        }
    };

    const goEnd = () => {
        stop();
        pin.current = {kind: 'end'};
        pos.current = endPos();
        place(false);
    };

    // 지켜야 할 자리(맨 끝 · 가운데)를 지금 아는 높이로 다시 계산
    const applyPin = () => {
        const p = pin.current;
        if (p?.kind === 'end') {
            pos.current = endPos();
        } else if (p?.kind === 'center') {
            pos.current = {i: p.i, off: Math.round(hOf(p.i) / 2 - H.current / 2)};
            settle();
        }
    };

    const measure = () => {
        const strip = stripRef.current;
        if (!strip || H.current <= 0) {
            return;
        }
        const a = Number(strip.dataset.a);
        for (let k = 0; k < strip.children.length; k++) {
            heights.current.set(a + k, (strip.children[k] as HTMLElement).offsetHeight);
        }
    };

    useImperativeHandle(ref, () => ({
        top: () => pos.current.i,
        show: i => {
            stop();
            // 이미 화면 안(위아래 2줄 여유)이면 움직이지 않음
            let y = -pos.current.off;
            for (let k = pos.current.i; k < i && y < H.current; k++) {
                y += hOf(k);
            }
            if (i >= pos.current.i && y >= ROW * 2 && y + hOf(i) <= H.current - ROW * 2) {
                return;
            }
            pin.current = {kind: 'center', i};
            applyPin();
            place(false);
        },
        home: () => {
            stop();
            pin.current = null;
            pos.current = {i: 0, off: 0};
            place(false);
        },
        end: goEnd,
    }));

    // 그릴 때마다: 실제 높이를 재고 자리를 맞춤 (칠하기 전)
    useLayoutEffect(() => {
        if (!portRef.current || !bodyRef.current) {
            return;
        }
        if (!H.current) {
            H.current = bodyRef.current.clientHeight;
            W.current = bodyRef.current.clientWidth;
            portRef.current.style.height = `${H.current}px`;
        }
        measure();
        applyPin();
        if (!raf.current) {
            settle();
        }
        place(false);
    });

    // 크기가 바뀌면 줄바꿈이 달라지므로 높이를 다시 잼
    useEffect(() => {
        const el = bodyRef.current;
        if (!el) {
            return;
        }
        const ro = new ResizeObserver(() => {
            const h = el.clientHeight;
            if (h <= 0) {
                return;     // 다른 화면에 있는 동안
            }
            const wide = el.clientWidth !== W.current;
            H.current = h;
            W.current = el.clientWidth;
            if (portRef.current) {
                portRef.current.style.height = `${h}px`;
            }
            if (wide) {
                heights.current.clear();
            }
            measure();
            applyPin();
            settle();
            place(false);
            onResize(h);
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    const glideRef = useRef(glide);
    glideRef.current = glide;
    const placeRef = useRef(place);
    placeRef.current = place;
    useEffect(() => {
        const el = bodyRef.current;
        if (!el) {
            return;
        }
        const onWheel = (e: WheelEvent) => {
            if (e.ctrlKey || e.shiftKey || !e.deltaY) {
                return;
            }
            e.preventDefault();
            glideRef.current(e.deltaMode === 1 ? e.deltaY * ROW : e.deltaMode === 2 ? e.deltaY * H.current : e.deltaY);
        };
        const onUp = () => {
            if (dragging.current) {
                dragging.current = false;
                placeRef.current(false);
            }
        };
        el.addEventListener('wheel', onWheel, {passive: false});
        window.addEventListener('pointerup', onUp);
        return () => {
            el.removeEventListener('wheel', onWheel);
            window.removeEventListener('pointerup', onUp);
            cancelAnimationFrame(raf.current);
        };
    }, []);

    const onScroll = () => {
        const el = bodyRef.current;
        if (!el || H.current <= 0 || Math.abs(el.scrollTop - selfTop.current) <= 1) {
            return;
        }
        stop();
        pin.current = null;
        if (dragging.current) {
            // 스크롤바: 전체에 대한 비율로
            const f = el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight);
            const e = endPos();
            if (f >= 0.9999) {
                pin.current = {kind: 'end'};
                pos.current = e;
            } else {
                const t = f * (e.i + e.off / hOf(e.i));
                const i = Math.floor(t);
                pos.current = {i, off: Math.round((t - i) * hOf(i))};
            }
        } else {
            // 글자를 끌어 선택하며 넘길 때 등: 움직인 픽셀만큼
            pos.current.off += el.scrollTop - selfTop.current;
            settle();
        }
        place(true);
    };

    const onKeyDown = (e: React.KeyboardEvent) => {
        const page = Math.max(ROW, H.current - ROW * 2);
        const go: Record<string, number> = {
            ArrowDown: ROW * 2, ArrowUp: -ROW * 2, PageDown: page, PageUp: -page, ' ': e.shiftKey ? -page : page,
        };
        if (e.key in go) {
            e.preventDefault();
            glide(go[e.key]);
        } else if (e.key === 'Enter') {
            e.preventDefault();
            onStep(e.shiftKey ? -1 : 1);
        } else if (e.key === 'Home') {
            e.preventDefault();
            stop();
            pin.current = null;
            pos.current = {i: 0, off: 0};
            place(true);
        } else if (e.key === 'End') {
            e.preventDefault();
            goEnd();
        }
    };

    const {a, b} = win;
    useEffect(() => load(a, b), [a, b, load]);

    const keepDrag = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
        const el = e.currentTarget;
        dragging.current = e.target === el && e.clientX - el.getBoundingClientRect().left >= el.clientWidth;
    }, []);

    const onClick = (e: React.MouseEvent) => {
        const item = (e.target as HTMLElement).closest('.lg-item');
        // 글자를 끌어 선택한 경우는 누른 것으로 치지 않음
        if (item && stripRef.current && window.getSelection()?.isCollapsed !== false) {
            onPick(a + Array.prototype.indexOf.call(stripRef.current.children, item));
        }
    };

    const items: React.ReactNode[] = [];
    for (let i = a; i < b; i++) {
        items.push(<Item key={i} i={i} sep={hasSep(i)} last={i === count - 1} text={textOf(view[i] & LINE_MASK)} re={re}
                         mark={i === cur ? 'cur' : isHit(i) ? 'hit' : ''}/>);
    }

    return (
        <div ref={bodyRef} className="lg-body" tabIndex={0} aria-label="로그" onScroll={onScroll} onKeyDown={onKeyDown}
             onPointerDown={keepDrag} onClick={onClick}>
            <div ref={portRef} className="lg-port">
                <div ref={stripRef} className="lg-strip" data-a={a}>{items}</div>
            </div>
            <div ref={padRef} aria-hidden="true"/>
        </div>
    );
});

export default LogView;
