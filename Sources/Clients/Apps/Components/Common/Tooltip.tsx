import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import './Tooltip.css';

/**
 * 앱 공용 툴팁
 * - 요소에 data-tip 만 달면 됨 (레이아웃을 바꾸는 감싸는 요소 없음). 앱에 TooltipLayer 하나만 둠
 * - 내용 순서는 항상 이름 → 설명 → 계산 → 참고 (없는 칸은 생략)
 * - 뜨는 규칙은 앱의 모든 툴팁(설명 · 잘린 값 · 차트 값 · 복사 알림)이 같음
 *   자리: 마우스 오른쪽 아래 16px, 마우스를 따라다님. 자리가 없으면 왼쪽 · 위로 (placeTip)
 *   시간: 대상에 올리고 0.2초 뒤 짧게 나타나고, 벗어나면 바로 사라짐 (Tooltip.css 의 bb-tip-in)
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

const GAP = 16;             // 마우스와 툴팁 사이
const EDGE = 8;             // 창 가장자리 여백

export interface TipArea {
    l: number;
    t: number;
    r: number;
    b: number;
}

/**
 * 툴팁 자리 (앱의 모든 툴팁 같은 규칙)
 * - x, y: 마우스 자리 (툴팁의 위치 기준 상자 좌표)
 * - area: 툴팁이 들어갈 칸 (차트는 축을 뺀 그림 영역, 그 밖에는 창 전체). 넘치면 왼쪽 · 위로, 그래도 넘치면 칸 안으로
 */
export const placeTip = (el: HTMLElement, x: number, y: number, area: TipArea = {
    l: EDGE, t: EDGE, r: window.innerWidth - EDGE, b: window.innerHeight - EDGE,
}) => {
    const w = el.offsetWidth, h = el.offsetHeight;
    let left = x + GAP;
    if (left + w > area.r) {
        left = x - GAP - w;
    }
    let top = y + GAP;
    if (top + h > area.b) {
        top = y - GAP - h;
    }
    left = Math.max(area.l, Math.min(left, area.r - w));
    top = Math.max(area.t, Math.min(top, area.b - h));
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
};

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

export function TooltipLayer() {
    const [shown, setShown] = useState<{ id: number; data: TipData | string } | null>(null);
    const boxRef = useRef<HTMLDivElement | null>(null);
    const mouse = useRef({x: 0, y: 0});

    // 새 대상의 툴팁은 처음부터 마우스 자리에
    useLayoutEffect(() => {
        if (boxRef.current) {
            placeTip(boxRef.current, mouse.current.x, mouse.current.y);
        }
    }, [shown]);

    useEffect(() => {
        let current: HTMLElement | null = null;
        let id = 0;

        const hide = () => {
            current = null;
            setShown(null);
        };

        const onOver = (e: PointerEvent) => {
            if (e.pointerType === 'touch') {
                return;
            }
            adoptTitle(e.target as Element | null);
            adoptCut(e.target as Element | null);
            const el = (e.target as Element | null)?.closest?.('[data-tip]') as HTMLElement | null;
            if (el === current) {
                return;
            }

            const raw = el?.getAttribute('data-tip');
            if (!raw) {
                hide();
                return;
            }
            current = el;
            mouse.current = {x: e.clientX, y: e.clientY};
            setShown({id: ++id, data: parse(raw)});
        };

        const onMove = (e: PointerEvent) => {
            mouse.current = {x: e.clientX, y: e.clientY};
            if (current && boxRef.current) {
                placeTip(boxRef.current, e.clientX, e.clientY);
            }
        };

        // 창 밖으로 나감 (창 안에서 옮겨 다니는 것은 onOver 가 맡음)
        const onOut = (e: PointerEvent) => {
            if (!e.relatedTarget) {
                hide();
            }
        };

        // Esc 로 닫음. Ctrl + C 는 같은 자리에 복사 알림이 뜨므로 비켜 줌
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape' || (e.ctrlKey && e.key.toLowerCase() === 'c')) {
                hide();
            }
        };

        document.addEventListener('pointerover', onOver);
        document.addEventListener('pointermove', onMove);
        document.addEventListener('pointerout', onOut);
        document.addEventListener('pointerdown', hide, true);
        document.addEventListener('scroll', hide, true);
        document.addEventListener('keydown', onKey);
        window.addEventListener('blur', hide);
        window.addEventListener('resize', hide);
        return () => {
            document.removeEventListener('pointerover', onOver);
            document.removeEventListener('pointermove', onMove);
            document.removeEventListener('pointerout', onOut);
            document.removeEventListener('pointerdown', hide, true);
            document.removeEventListener('scroll', hide, true);
            document.removeEventListener('keydown', onKey);
            window.removeEventListener('blur', hide);
            window.removeEventListener('resize', hide);
        };
    }, []);

    if (!shown) {
        return null;
    }

    const d = shown.data;
    const rich = typeof d !== 'string';

    return createPortal(
        <div key={shown.id} ref={boxRef} className={`bb-tip ${rich ? 'rich' : 'plain'}`} role="tooltip">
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
