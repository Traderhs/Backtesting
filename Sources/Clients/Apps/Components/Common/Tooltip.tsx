import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import './Tooltip.css';

/**
 * 앱 공용 툴팁
 * - 요소에 data-tip 만 달면 됨 (레이아웃을 바꾸는 감싸는 요소 없음). 앱에 TooltipLayer 하나만 둠
 * - 내용 순서는 항상 이름 → 설명 → 계산 → 참고 (없는 칸은 생략)
 * - 0.4초 머문 뒤 열림. 열려 있거나 막 닫힌 직후 옆 요소로 옮기면 바로 바뀜 (표를 훑어볼 때 기다리지 않게)
 * - 스크롤 · 클릭 · Esc · 창 포커스 이탈 시 바로 닫힘
 * - 말줄임(…)으로 잘린 글자는 따로 달지 않아도 전체 글자를 띄움 (잘리지 않았으면 뜨지 않음)
 *   여러 조각으로 나뉜 글자(경로 등)는 감싼 요소에 data-tip-full 로 전체 글자를 줌
 * - 전역: 앱 어디든 title 속성은 쓰지 말고 data-tip 을 쓸 것. 혹시 남은 title 도 마우스를 올리는 순간
 *   data-tip 으로 옮겨 이 툴팁으로 띄움 (윈도우 기본 툴팁이 뜨지 않게 title 은 지움)
 */

export interface TipData {
    t?: string;     // 이름
    d?: string;     // 설명: 무엇을 뜻하는지
    f?: string;     // 계산: 어떻게 구하는지
    fl?: string;    // 계산 칸 이름 (기본 '계산')
    n?: string;     // 참고: 기준 · 예외 · 해석
}

// data-tip 값 만들기 (문자열은 한 줄 툴팁)
export const tip = (data?: TipData | string | null): string | undefined => {
    if (!data) {
        return undefined;
    }
    if (typeof data === 'string') {
        return data;
    }
    return data.d || data.f || data.n || data.t ? JSON.stringify(data) : undefined;
};

const parse = (raw: string): TipData | string => {
    if (raw.startsWith('{')) {
        try {
            return JSON.parse(raw) as TipData;
        } catch {
            return raw;
        }
    }
    return raw;
};

// 줄은 줄바꿈 문자로만 나눔 (자동 줄바꿈 없음)
const lines = (text: string) => text.split('\n').map((l, i) => <span key={i}>{l}</span>);

const OPEN_DELAY = 400;     // 처음 열릴 때 머무는 시간
const WARM = 300;           // 닫힌 뒤 이 시간 안에 다른 요소로 가면 바로 열림
const GAP = 8;              // 대상과 툴팁 사이
const EDGE = 8;             // 화면 가장자리 여백

// title → data-tip (기본 툴팁 대신 이 툴팁). 글자가 없는 아이콘 버튼은 접근성 이름을 aria-label 로 남김
const adoptTitle = (target: Element | null) => {
    // SVG 도형의 <title> 도 윈도우 기본 툴팁을 띄우므로 같은 방식으로 옮김
    const svgTitle = target instanceof SVGElement ? target.querySelector(':scope > title') : null;
    if (svgTitle && target) {
        target.setAttribute('data-tip', svgTitle.textContent ?? '');
        svgTitle.remove();
        return;
    }
    const el = target?.closest?.('[title]') as HTMLElement | null;
    if (!el || el instanceof SVGElement) {
        return;
    }
    const text = el.getAttribute('title');
    el.removeAttribute('title');
    if (!text) {
        return;
    }
    // 직접 단 data-tip 이 있으면 그대로, title 에서 옮겨 온 것이면 새 값으로 바꿈 (title 이 바뀐 경우)
    if (!el.hasAttribute('data-tip') || el.hasAttribute('data-tip-title')) {
        el.setAttribute('data-tip', text);
        el.setAttribute('data-tip-title', '');
    }
    if (!el.getAttribute('aria-label') && !el.textContent?.trim()) {
        el.setAttribute('aria-label', text);
    }
};

// 말줄임으로 잘렸는지 (입력칸은 값이 칸보다 긴지)
const isCut = (el: HTMLElement) => {
    if (el.scrollWidth <= el.clientWidth + 1) {
        return false;
    }
    return el instanceof HTMLInputElement
        ? el.type === 'text' && el !== document.activeElement
        : getComputedStyle(el).textOverflow === 'ellipsis';
};

// 잘린 글자 → data-tip 에 전체 글자. 넓어져 다 보이면 다시 뗌. 직접 단 data-tip 이 있는 요소 안은 그대로 둠
const adoptCut = (target: Element | null) => {
    if (!(target instanceof HTMLElement) || target.closest('[data-tip]:not([data-tip-auto])')) {
        return;
    }
    let el: HTMLElement | null = target.closest<HTMLElement>('[data-tip-full]') ?? target;
    for (let i = 0; el && i < 4; i++, el = el.parentElement) {
        const whole = el.dataset.tipFull;
        const cut = whole !== undefined
            ? isCut(el) || [...el.querySelectorAll<HTMLElement>('*')].some(isCut)
            : isCut(el);
        const text = cut ? (whole ?? (el instanceof HTMLInputElement ? el.value : el.textContent) ?? '').trim() : '';
        if (text) {
            el.setAttribute('data-tip', text);
            el.setAttribute('data-tip-auto', '');
            return;
        }
        if (el.hasAttribute('data-tip-auto')) {
            el.removeAttribute('data-tip');
            el.removeAttribute('data-tip-auto');
        }
    }
};

interface Shown {
    el: HTMLElement;
    data: TipData | string;
    instant: boolean;       // 옮겨 가며 바뀐 경우 등장 움직임 없음
}

export function TooltipLayer() {
    const [shown, setShown] = useState<Shown | null>(null);
    const [pos, setPos] = useState<{ x: number; y: number; below: boolean } | null>(null);
    const boxRef = useRef<HTMLDivElement | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const current = useRef<HTMLElement | null>(null);
    const lastHide = useRef(0);
    const open = useRef(false);

    useEffect(() => {
        const hide = () => {
            clearTimeout(timer.current);
            if (open.current) {
                lastHide.current = performance.now();
            }
            open.current = false;
            current.current = null;
            setShown(null);
        };

        const show = (el: HTMLElement, instant: boolean) => {
            const raw = el.getAttribute('data-tip');
            if (!raw || !el.isConnected) {
                return;
            }
            open.current = true;
            setPos(null);
            setShown({el, data: parse(raw), instant});
        };

        const onOver = (e: PointerEvent) => {
            if (e.pointerType === 'touch') {
                return;
            }
            adoptTitle(e.target as Element | null);
            adoptCut(e.target as Element | null);
            const el = (e.target as Element | null)?.closest?.('[data-tip]') as HTMLElement | null;
            if (el === current.current) {
                return;
            }
            clearTimeout(timer.current);
            if (!el) {
                if (current.current) {
                    hide();
                }
                return;
            }

            const warm = open.current || performance.now() - lastHide.current < WARM;
            current.current = el;
            if (warm) {
                show(el, true);
            } else {
                setShown(null);
                timer.current = setTimeout(() => show(el, false), OPEN_DELAY);
            }
        };

        const onOut = (e: PointerEvent) => {
            const to = e.relatedTarget as Node | null;
            if (current.current && (!to || !current.current.contains(to))) {
                // 다른 data-tip 요소로 들어가면 onOver 가 이어받음
                const next = (to as Element | null)?.closest?.('[data-tip]');
                if (!next) {
                    hide();
                }
            }
        };

        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                hide();
            }
        };

        document.addEventListener('pointerover', onOver);
        document.addEventListener('pointerout', onOut);
        document.addEventListener('pointerdown', hide, true);
        document.addEventListener('scroll', hide, true);
        document.addEventListener('keydown', onKey);
        window.addEventListener('blur', hide);
        window.addEventListener('resize', hide);
        return () => {
            clearTimeout(timer.current);
            document.removeEventListener('pointerover', onOver);
            document.removeEventListener('pointerout', onOut);
            document.removeEventListener('pointerdown', hide, true);
            document.removeEventListener('scroll', hide, true);
            document.removeEventListener('keydown', onKey);
            window.removeEventListener('blur', hide);
            window.removeEventListener('resize', hide);
        };
    }, []);

    // 대상 위 가운데 (자리가 없으면 아래). 가로는 글자 기준, 세로는 요소 기준
    useLayoutEffect(() => {
        const box = boxRef.current;
        if (!shown || !box) {
            return;
        }
        const el = shown.el;
        const r = el.getBoundingClientRect();
        const inner = (el.querySelector(':scope > span') as HTMLElement | null)?.getBoundingClientRect();
        const t = inner && inner.width > 0 ? inner : r;
        const w = box.offsetWidth;
        const h = box.offsetHeight;
        const below = r.top - GAP - h < EDGE;
        // data-tip-align="start": 왼쪽 정렬 이름표는 툴팁 글자 시작을 이름 글자 시작에 맞춤 (안쪽 여백 12px)
        const want = el.dataset.tipAlign === 'start' ? t.left - 13 : t.left + t.width / 2 - w / 2;
        const x = Math.round(Math.min(Math.max(want, EDGE), window.innerWidth - w - EDGE));
        const y = Math.round(below ? r.bottom + GAP : r.top - GAP - h);
        setPos({x, y, below});
    }, [shown]);

    if (!shown) {
        return null;
    }

    const d = shown.data;
    const rich = typeof d !== 'string';
    const cls = [
        'bb-tip',
        rich ? 'rich' : 'plain',
        pos ? 'on' : '',
        pos?.below ? 'below' : '',
        shown.instant ? 'instant' : '',
    ].filter(Boolean).join(' ');

    return createPortal(
        <div
            ref={boxRef}
            className={cls}
            role="tooltip"
            style={pos ? {left: pos.x, top: pos.y} : {left: -9999, top: -9999}}
        >
            {rich ? (
                <>
                    {d.t && <b className="bb-tip-t">{d.t}</b>}
                    {d.d && <p className="bb-tip-d">{lines(d.d)}</p>}
                    {d.f && <p className="bb-tip-f"><i>{d.fl ?? '계산'}</i><span>{lines(d.f)}</span></p>}
                    {d.n && <p className="bb-tip-n">{lines(d.n)}</p>}
                </>
            ) : <span>{d}</span>}
        </div>,
        document.body
    );
}

export default TooltipLayer;


/**
 * 차트 값 툴팁 자리 (모든 차트 같은 규칙, 모양은 Tooltip.css 의 .bb-ctip)
 * - x, y: 커서 자리 (툴팁의 위치 기준 상자 좌표)
 * - area: 툴팁이 들어갈 칸 (보통 축을 뺀 그림 영역). 오른쪽 아래 16px, 넘치면 왼쪽 · 위로, 그래도 넘치면 칸 안으로
 */
export const CTIP_GAP = 16;

export const placeChartTip = (
    el: HTMLElement,
    x: number,
    y: number,
    area: { l: number; t: number; r: number; b: number },
) => {
    const w = el.offsetWidth, h = el.offsetHeight;
    let left = x + CTIP_GAP;
    if (left + w > area.r) {
        left = x - CTIP_GAP - w;
    }
    let top = y + CTIP_GAP;
    if (top + h > area.b) {
        top = y - CTIP_GAP - h;
    }
    left = Math.max(area.l, Math.min(left, area.r - w));
    top = Math.max(area.t, Math.min(top, area.b - h));
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
};
