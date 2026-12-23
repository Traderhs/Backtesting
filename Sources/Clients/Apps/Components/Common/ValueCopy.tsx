import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {placeTip} from './Tooltip';
import './ValueCopy.css';

/**
 * 값 복사 (앱 전체)
 * - 숫자가 든 값 위에서 오른쪽 클릭 → [값 복사 · 전체 값 복사] 메뉴 (전체 값은 줄이거나 반올림해 보인 값에만)
 * - 값 위에 마우스를 둔 채 Ctrl+C → 가장 정확한 값(전체 값이 있으면 그것) 복사. 글자를 드래그해 골랐으면 보통 복사
 * - 숫자가 없는 값(이름 · 경로)은 감싼 상자에 data-copy 를 달아 복사 대상으로 (data-copy="전체 값" 이면 그것을 복사)
 * - data-selcopy 안(코드 보기)에서 글자를 드래그로 고르고 오른쪽 클릭 → [복사] 메뉴
 * - 글자 없는 아이콘이 값을 대신하면(파일 아이콘 = 경로) data-copy-whole="값"
 * - 전체 값은 요소의 data-full (툴팁에 뜨는 그 값). 화면 표시용 빼기 기호(−)는 붙여 넣기 좋게 '-' 로
 * - 입력칸 · 편집기 · 메뉴 안에서는 아무것도 가로채지 않음
 */

const MAX_LEN = 32;     // 이보다 긴 글자는 '값'이 아니라 문장 · 묶음으로 봄 (가장 긴 값: '2019-09-19 20:00:00 (목)')
const MAX_SPACES = 3;   // 빈칸이 이보다 많으면 문장으로 봄 ('16시간 59분' 1개, 시각 2개)
const WEEKDAY = /^\([월화수목금토일]\)$/;

// 값 하나인지: 띄어 쓴 조각마다 숫자가 있어야 함 (끝의 요일 괄호만 예외)
//  값: '-$467.69' · '16시간 59분' · '2019-09-19 20:00:00 (목)' · '7년 6일'
//  아님: '진입 1,078회'(이름표+값) · '522회 · 48.4%'(값 둘) · '2019-09-19 ~ 2026-09-23'(범위) · '≤ -46.1%'(구간)
const isSingleValue = (s: string) => {
    const parts = s.split(' ');
    if (parts.length - 1 > MAX_SPACES) {
        return false;
    }
    return parts.every((p, i) => /\d/.test(p) || (i === parts.length - 1 && i > 0 && WEEKDAY.test(p)));
};
const EDGE = 8;

interface Found {
    el: Element;
    shown: string;
    full: string | null;
}

const clean = (s: string) => s.replace(/−/g, '-').replace(/\s+/g, ' ').trim();

const findValue = (target: EventTarget | null): Found | null => {
    if (!(target instanceof Element)) {
        return null;
    }
    // 글자 없이 아이콘만 있는 값(예: 파일 아이콘 = 경로): data-copy-whole 의 글자가 곧 값
    const whole = target.closest('[data-copy-whole]');
    if (whole) {
        const v = clean(whole.getAttribute('data-copy-whole') ?? '');
        return v ? {el: whole, shown: v, full: null} : null;
    }
    // 제외: 입력칸 · 편집기 · 차트(축 눈금은 값이 아니라 눈금 — 차트 값은 차트 툴팁으로) ·
    //       로그(문장이라 드래그로 골라 복사) · 번호 · 연도 같은 이름표(data-nocopy)
    if (target.closest('input, textarea, select, [contenteditable="true"], .monaco-editor, .bb-cmenu, svg, canvas, .tv-lightweight-charts, .log-container, [data-nocopy]')) {
        return null;
    }
    // 복사는 언제나 값 하나: 안에 다른 요소가 없는 글자 상자만 (축 눈금 묶음 · 행 · 카드처럼 여러 값을 담은 상자는 제외)
    if (target.childElementCount > 0) {
        return null;
    }
    const shown = clean(target.textContent ?? '');
    if (!shown) {
        return null;
    }
    // 값 칸으로 표시된 곳(data-copy)은 숫자가 없어도 값 (이름 · 경로 · 모드). data-copy 에 글자가 있으면 그것이 전체 값 (예: 줄인 경로 → 전체 경로)
    const opt = target.closest('[data-copy]');
    if (opt) {
        const raw = opt.getAttribute('data-copy');
        const full = raw && clean(opt.textContent ?? '') === shown ? clean(raw) : null;
        return {el: target, shown, full: full && full !== shown ? full : null};
    }
    if (shown.length > MAX_LEN || !isSingleValue(shown)) {
        return null;
    }
    // 전체 값: 이 값 하나만 감싼 상자의 data-full (상자 글자가 이 값과 같을 때만)
    const box = target.closest('[data-full]');
    const raw = box && clean(box.textContent ?? '') === shown ? box.getAttribute('data-full') : null;
    const full = raw ? clean(raw) : null;
    return {el: target, shown, full: full && full !== shown ? full : null};
};

const copyText = async (text: string) => {
    try {
        await navigator.clipboard.writeText(text);
    } catch {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;left:-9999px;top:0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
    }
};

interface Menu extends Found {
    x: number;
    y: number;
    sel?: string;   // 고른 글자 복사 (코드 보기처럼 data-selcopy 인 곳에서 드래그로 고른 뒤 오른쪽 클릭)
}

// data-selcopy 안에서 고른 글자 (오른쪽 클릭한 곳도 그 안일 때만)
const selectionIn = (target: EventTarget | null): string | null => {
    if (!(target instanceof Element)) {
        return null;
    }
    const box = target.closest('[data-selcopy]');
    const sel = window.getSelection();
    if (!box || !sel || sel.rangeCount === 0 || sel.isCollapsed) {
        return null;
    }
    const text = sel.toString();
    return text && box.contains(sel.getRangeAt(0).commonAncestorContainer) ? text : null;
};

const preview = (t: string) => {
    const lines = t.replace(/\n$/, '').split('\n');
    const first = lines[0].trim();
    const head = first.length > 28 ? `${first.slice(0, 28)}…` : first;
    return lines.length > 1 ? `${lines.length}줄` : head;
};

export default function ValueCopyLayer() {
    const [menu, setMenu] = useState<Menu | null>(null);
    // 복사 알림: 복사한 값에 붙어 있음 (dx · dy = 값 상자 기준 위치) → 스크롤하면 값과 함께 움직이고, 값이 가려지면 닫힘
    const [done, setDone] = useState<{ el: Element; dx: number; dy: number; x: number; y: number; text: string } | null>(null);
    const menuRef = useRef<HTMLDivElement | null>(null);
    const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
    const hoverRef = useRef<{ target: EventTarget | null; x: number; y: number }>({target: null, x: 0, y: 0});
    const doneTimer = useRef<number | null>(null);
    const doneRef = useRef<HTMLDivElement | null>(null);

    const flash = (el: Element, x: number, y: number, text: string) => {
        if (doneTimer.current !== null) {
            clearTimeout(doneTimer.current);
        }
        const r = el.getBoundingClientRect();
        setDone({el, dx: x - r.left, dy: y - r.top, x, y, text});
        doneTimer.current = window.setTimeout(() => setDone(null), 1200);
    };

    useEffect(() => {
        const onMove = (e: MouseEvent) => {
            hoverRef.current = {target: e.target, x: e.clientX, y: e.clientY};
        };
        const onContext = (e: MouseEvent) => {
            if (e.defaultPrevented) {
                return;
            }
            const sel = selectionIn(e.target);
            if (sel !== null && e.target instanceof Element) {
                e.preventDefault();
                setPos(null);
                setMenu({el: e.target, shown: preview(sel), full: null, sel, x: e.clientX, y: e.clientY});
                return;
            }
            const v = findValue(e.target);
            if (!v) {
                return;
            }
            e.preventDefault();
            setPos(null);
            setMenu({...v, x: e.clientX, y: e.clientY});
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                setMenu(null);
                return;
            }
            if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'c' || e.defaultPrevented) {
                return;
            }
            const sel = window.getSelection();
            if (sel && sel.toString().length > 0) {
                return;     // 드래그로 고른 글자는 보통 복사
            }
            const a = document.activeElement;
            if (a && a.closest('input, textarea, select, [contenteditable="true"], .monaco-editor')) {
                return;
            }
            const h = hoverRef.current;
            const v = findValue(h.target);
            if (!v) {
                return;
            }
            e.preventDefault();
            const text = v.full ?? v.shown;
            void copyText(text);
            flash(v.el, h.x, h.y, text);
        };
        document.addEventListener('mousemove', onMove, {passive: true});
        document.addEventListener('contextmenu', onContext);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('contextmenu', onContext);
            document.removeEventListener('keydown', onKey);
        };
    }, []);

    // 메뉴가 열려 있는 동안: 밖을 누르거나 스크롤 · 창 크기 변경 · 포커스 이탈이면 닫힘
    useEffect(() => {
        if (!menu) {
            return;
        }
        const close = () => setMenu(null);
        const onDown = (e: MouseEvent) => {
            if (!(e.target instanceof Node) || !menuRef.current?.contains(e.target)) {
                close();
            }
        };
        document.addEventListener('mousedown', onDown, true);
        window.addEventListener('scroll', close, true);
        window.addEventListener('resize', close);
        window.addEventListener('blur', close);
        return () => {
            document.removeEventListener('mousedown', onDown, true);
            window.removeEventListener('scroll', close, true);
            window.removeEventListener('resize', close);
            window.removeEventListener('blur', close);
        };
    }, [menu]);

    // 화면 밖으로 나가면 커서 반대쪽으로
    useLayoutEffect(() => {
        const el = menuRef.current;
        if (!menu || !el) {
            return;
        }
        const r = el.getBoundingClientRect();
        let left = menu.x;
        let top = menu.y;
        if (left + r.width > window.innerWidth - EDGE) {
            left = Math.max(EDGE, menu.x - r.width);
        }
        if (top + r.height > window.innerHeight - EDGE) {
            top = Math.max(EDGE, menu.y - r.height);
        }
        setPos({left, top});
    }, [menu]);

    useEffect(() => () => {
        if (doneTimer.current !== null) {
            clearTimeout(doneTimer.current);
        }
    }, []);

    // 복사 알림 자리: 다른 툴팁과 같은 규칙 (누른 자리의 오른쪽 아래)
    useLayoutEffect(() => {
        if (done && doneRef.current) {
            placeTip(doneRef.current, done.x, done.y);
        }
    }, [done]);

    // 알림이 떠 있는 동안 스크롤 · 창 크기 변경을 따라 값 위치로 옮김 (값이 사라지거나 가려지면 닫음)
    const doneEl = done?.el;
    useEffect(() => {
        if (!doneEl) {
            return;
        }
        let raf: number | null = null;
        const follow = () => {
            raf = null;
            setDone(d => {
                if (!d) {
                    return d;
                }
                if (!d.el.isConnected) {
                    return null;
                }
                const r = d.el.getBoundingClientRect();
                const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
                if (r.width === 0 || !hit || (hit !== d.el && !d.el.contains(hit))) {
                    return null;
                }
                const x = r.left + d.dx;
                const y = r.top + d.dy;
                return x === d.x && y === d.y ? d : {...d, x, y};
            });
        };
        const onMove = () => {
            if (raf === null) {
                raf = requestAnimationFrame(follow);
            }
        };
        window.addEventListener('scroll', onMove, true);
        window.addEventListener('resize', onMove);
        return () => {
            window.removeEventListener('scroll', onMove, true);
            window.removeEventListener('resize', onMove);
            if (raf !== null) {
                cancelAnimationFrame(raf);
            }
        };
    }, [doneEl]);

    const pick = (text: string) => {
        if (!menu) {
            return;
        }
        void copyText(text);
        flash(menu.el, menu.x, menu.y, menu.sel !== undefined ? preview(text) : text);
        setMenu(null);
    };

    return createPortal(
        <>
            {menu && (
                <div
                    ref={menuRef}
                    className="bb bb-pop bb-cmenu"
                    role="menu"
                    style={{left: pos?.left ?? menu.x, top: pos?.top ?? menu.y, visibility: pos ? 'visible' : 'hidden'}}
                    onContextMenu={e => e.preventDefault()}
                >
                    <button type="button" role="menuitem" className="bb-opt" onClick={() => pick(menu.sel ?? menu.shown)}>
                        <span className="nm">{menu.sel !== undefined ? '복사' : '값 복사'}</span>
                        <span className="cnt bb-num">{menu.shown}</span>
                    </button>
                    {menu.full && (
                        <button type="button" role="menuitem" className="bb-opt" onClick={() => pick(menu.full!)}>
                            <span className="nm">전체 값 복사</span>
                            <span className="cnt bb-num">{menu.full}</span>
                        </button>
                    )}
                </div>
            )}
            {done && (
                <div ref={doneRef} className="bb-tip plain bb-copied" role="status">
                    복사됨 <span className="bb-num">{done.text}</span>
                </div>
            )}
        </>,
        document.body,
    );
}
