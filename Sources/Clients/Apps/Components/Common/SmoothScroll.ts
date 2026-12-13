/**
 * 앱 전체 부드러운 스크롤 (백테스팅 로그 목록 LogView 와 같은 움직임)
 * - 휠 · 키보드(↑↓←→ · PageUp/Down · Space) 스크롤을 남은 거리의 지수 감쇠(시간 상수 55ms)로 옮김
 * - 같은 방향으로 더 굴리면 남은 거리에 더하고, 방향을 바꾸면 남은 거리는 버리고 바로 돌아섬
 * - 움직이는 동안 · 멈춘 뒤 모두 정수 px (반 픽셀 위치면 글자가 흐려짐)
 * - 대상: 휠을 굴린 곳에서 가장 가까운 '그 방향으로 더 갈 수 있는' 스크롤 상자 (코드 보기 · 목록 · 페이지 모두)
 *   한 번 굴리기 시작한 상자는 잠깐(300ms) 붙잡아, 끝에 닿아도 바깥 상자가 갑자기 움직이지 않음 (브라우저 기본과 같음)
 * - 손대지 않는 것: Ctrl + 휠(확대), 다른 코드가 이미 처리한 휠 · 키(preventDefault — 차트 · 로그 목록 등),
 *   data-native-wheel 안쪽, 글 입력칸 · 선택 위젯의 키
 * - 스크롤바 끌기 · 다른 코드의 스크롤이 끼어들면 그 자리에서 멈춤
 */

const EASE = 55;            // 시간 상수 (ms)
const LINE = 40;            // 줄 단위 휠(deltaMode 1) 한 줄 = px
const KEY_STEP = 48;        // ↑↓←→ 한 번 (로그: 두 줄)
const LATCH_MS = 300;       // 같은 상자를 붙잡아 두는 시간

type Axis = 'y' | 'x';

interface Glide {
    pos: number;    // 실수 위치 (화면에는 반올림)
    rem: number;    // 남은 거리
    last: number;   // 마지막으로 놓은 정수 위치 (끼어든 스크롤 감지)
    raf: number;
    ts: number;
}

const glides = new WeakMap<Element, { y?: Glide, x?: Glide }>();
let latch: { el: Element, axis: Axis, t: number } | null = null;

const root = () => document.scrollingElement ?? document.documentElement;

const cur = (el: Element, axis: Axis) => axis === 'y' ? el.scrollTop : el.scrollLeft;
const max = (el: Element, axis: Axis) => axis === 'y' ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth;

const put = (el: Element, axis: Axis, v: number) => {
    // 'instant': 요소에 scroll-behavior: smooth 가 있어도 매 프레임 그대로 놓음
    const opt: ScrollToOptions = axis === 'y' ? {top: v, behavior: 'instant'} : {left: v, behavior: 'instant'};
    if (el === root()) {
        window.scrollTo(opt);
    } else {
        el.scrollTo(opt);
    }
};

// 사용자가 스크롤할 수 있는 상자인가 (overflow auto · scroll · overlay 이고 내용이 넘침)
const scrollable = (el: Element, axis: Axis) => {
    if (max(el, axis) < 1) {
        return false;
    }
    if (el === root()) {
        return true;
    }
    const cs = getComputedStyle(el);
    return /(auto|scroll|overlay)/.test(axis === 'y' ? cs.overflowY : cs.overflowX);
};

// 진행 중인 움직임까지 감안해 그 방향으로 더 갈 자리가 있는가
const hasRoom = (el: Element, axis: Axis, dir: number) => {
    const g = glides.get(el)?.[axis];
    const at = g && g.raf ? g.pos + g.rem : cur(el, axis);
    return dir > 0 ? at < max(el, axis) - 0.5 : at > 0.5;
};

const stopsChain = (el: Element, axis: Axis) => {
    const cs = getComputedStyle(el);
    return (axis === 'y' ? cs.overscrollBehaviorY : cs.overscrollBehaviorX) !== 'auto';
};

// 시작점에서 바깥으로: 그 방향으로 갈 수 있는 첫 스크롤 상자 (없으면 null, 넘김 막힌 상자에서 끝나면 'stop')
const findTarget = (start: Element | null, axis: Axis, dir: number): Element | 'stop' | null => {
    for (let n = start; n; n = n.parentElement) {
        if (n instanceof HTMLElement && n.dataset.nativeWheel !== undefined) {
            return null;
        }
        if (scrollable(n, axis)) {
            if (hasRoom(n, axis, dir)) {
                return n;
            }
            if (stopsChain(n, axis)) {
                return 'stop';
            }
        }
        if (n === document.documentElement) {
            break;
        }
    }
    const r = root();
    return scrollable(r, axis) && hasRoom(r, axis, dir) ? r : null;
};

const tick = (el: Element, axis: Axis, g: Glide, ts: number) => {
    // 상자가 없어졌거나, 스크롤바 끌기 등으로 위치가 바뀌었으면 그 자리에서 멈춤
    if (!el.isConnected || Math.abs(cur(el, axis) - g.last) > 1) {
        g.rem = 0;
        g.raf = 0;
        return;
    }
    const dt = Math.min(50, Math.max(4, ts - g.ts));
    g.ts = ts;
    let d = g.rem * (1 - Math.exp(-dt / EASE));
    if (Math.abs(g.rem) < 1) {
        d = g.rem;
    }
    g.rem -= d;
    g.pos += d;
    // 내용이 줄어 끝이 당겨졌으면 그 안으로
    const m = Math.max(0, max(el, axis));
    if (g.pos > m || g.pos < 0) {
        g.pos = Math.min(m, Math.max(0, g.pos));
        g.rem = 0;
    }
    const v = Math.round(g.pos);
    if (v !== g.last) {
        put(el, axis, v);
        g.last = v;
    }
    if (g.rem === 0) {
        g.pos = v;
        g.raf = 0;
    } else {
        g.raf = requestAnimationFrame(t => tick(el, axis, g, t));
    }
};

// 상자를 d 만큼 부드럽게 (같은 방향이면 남은 거리에 더함, 반대면 바로 돌아섬)
export const glideBy = (el: Element, axis: Axis, d: number) => {
    const slot = glides.get(el) ?? {};
    glides.set(el, slot);
    let g = slot[axis];
    const now = cur(el, axis);
    if (!g) {
        g = {pos: now, rem: 0, last: Math.round(now), raf: 0, ts: 0};
        slot[axis] = g;
    }
    if (!g.raf || Math.abs(now - g.last) > 1) {
        // 멈춰 있었거나 다른 스크롤이 끼어들었으면 지금 위치에서 다시
        g.pos = now;
        g.last = Math.round(now);
        g.rem = 0;
    }
    g.rem = Math.sign(d) === Math.sign(g.rem) ? g.rem + d : d;
    // 끝을 넘는 만큼은 버림 (끝에서 남은 거리가 쌓여 반대로 굴려도 한참 안 돌아오는 일 없음)
    g.rem = Math.min(Math.max(0, max(el, axis)), Math.max(0, g.pos + g.rem)) - g.pos;
    if (!g.raf && g.rem !== 0) {
        g.ts = performance.now() - 8;
        const gg = g;
        g.raf = requestAnimationFrame(t => tick(el, axis, gg, t));
    }
};

/**
 * 휠 하나를 부드러운 스크롤로 처리 (처리했으면 true, 기본 동작은 막음)
 * 차트 위에서 휠을 페이지로 넘기는 곳(usePassWheel 등)은 전파를 끊으므로 이 함수를 직접 부름
 */
export const smoothWheel = (e: WheelEvent): boolean => {
    // 코드가 만든 가상 휠(차트 화면 이동 등)은 그대로
    if (!e.isTrusted || e.ctrlKey || e.defaultPrevented || !e.cancelable) {
        return false;
    }
    const start = e.target instanceof Element ? e.target : null;
    let dx = e.deltaX;
    let dy = e.deltaY;
    if (e.shiftKey && !dx) {
        dx = dy;
        dy = 0;
    }
    const axis: Axis = Math.abs(dy) >= Math.abs(dx) ? 'y' : 'x';
    let d = axis === 'y' ? dy : dx;
    if (!d) {
        return false;
    }

    // 붙잡은 상자: 같은 축이고 커서가 아직 그 안이면 계속 그 상자로
    const now = performance.now();
    let target: Element | 'stop' | null = null;
    if (latch && now - latch.t < LATCH_MS && latch.axis === axis && latch.el.isConnected
        && (latch.el === root() || (start && latch.el.contains(start)))) {
        target = latch.el;
    } else {
        target = findTarget(start, axis, Math.sign(d));
    }
    if (!target) {
        return false;
    }
    e.preventDefault();
    if (target === 'stop') {
        return true;
    }

    if (e.deltaMode === 1) {
        d *= LINE;
    } else if (e.deltaMode === 2) {
        d *= axis === 'y' ? target.clientHeight : target.clientWidth;
    }
    latch = {el: target, axis, t: now};
    glideBy(target, axis, d);
    return true;
};

// 키보드 스크롤을 맡지 않는 곳: 글 입력 · 선택 위젯 (그 안에서 화살표 · Space 는 그 위젯의 동작)
//   체크박스 · 단추류 input 은 화살표 · Page 키를 쓰지 않으므로 스크롤은 맡고 Space 만 그 동작으로
const TYPING = 'input:not([type=checkbox]):not([type=button]):not([type=submit]):not([type=reset]):not([type=image]):not([type=file]):not([type=color]), textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"], [role="slider"], [role="spinbutton"], [role="listbox"], [role="option"], [role="menu"], [role="menuitem"], [role="tab"], [role="tablist"], [role="radio"], [role="radiogroup"], [role="grid"], [role="combobox"], [role="tree"]';
const PRESSABLE = 'button, a[href], summary, input, [role="button"], [role="checkbox"], [role="switch"], label';

let lastPointer: Element | null = null;

const onKeyDown = (e: KeyboardEvent) => {
    if (!e.isTrusted || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) {
        return;
    }
    const k = e.key;
    if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'PageDown', 'PageUp', ' '].includes(k)) {
        return;
    }
    const active = document.activeElement;
    // 한 줄 입력칸은 PageUp/Down 을 쓰지 않아 브라우저도 스크롤함 → 그것만 맡음
    const singleLine = active instanceof HTMLInputElement && (k === 'PageDown' || k === 'PageUp');
    if (active instanceof Element && active !== document.body && active.closest(TYPING) && !singleLine) {
        return;
    }
    if (k === ' ' && active instanceof Element && active.closest(PRESSABLE)) {
        return; // Space 는 단추 누름
    }
    // 키보드 스크롤 대상: 포커스가 있으면 그 안쪽, 없으면 마지막으로 누른 곳 (브라우저 기본과 같은 기준)
    const start = active instanceof Element && active !== document.body ? active : lastPointer;
    const axis: Axis = k === 'ArrowLeft' || k === 'ArrowRight' ? 'x' : 'y';
    const down = k === 'ArrowDown' || k === 'ArrowRight' || k === 'PageDown' || (k === ' ' && !e.shiftKey);
    const dir = down ? 1 : -1;
    const target = findTarget(start && start.isConnected ? start : null, axis, dir);
    if (!target || target === 'stop') {
        return;
    }
    e.preventDefault();
    const page = Math.max(KEY_STEP, (axis === 'y' ? target.clientHeight : target.clientWidth) - KEY_STEP);
    const step = k.startsWith('Arrow') ? KEY_STEP : page;
    glideBy(target, axis, dir * step);
};

const onWheel = (e: WheelEvent) => {
    smoothWheel(e);
};

const onPointerDown = (e: PointerEvent) => {
    lastPointer = e.target instanceof Element ? e.target : null;
};

// 앱 시작 때 한 번 (다른 코드가 처리한 휠 · 키는 그대로 두도록 버블 단계에서 받음)
export const installSmoothScroll = (): (() => void) => {
    window.addEventListener('wheel', onWheel, {passive: false});
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown, {capture: true, passive: true});

    return () => {
        window.removeEventListener('wheel', onWheel);
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('pointerdown', onPointerDown, {capture: true});
    };
};
