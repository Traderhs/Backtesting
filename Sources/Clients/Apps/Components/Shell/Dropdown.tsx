import React, {Fragment, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {Check} from 'lucide-react';
import {scrollListTo} from './scrollList';
import {useFloat} from './useFloat';

/**
 * 앱 공통 드롭다운 (결과 선택 드롭다운과 같은 동작 · 모양)
 * - 바깥 클릭 · Esc · Tab으로 닫힘, ↑↓ · Home · End로 이동, Enter · Space로 선택
 * - 열 때 선택된 항목을 강조하고 그 위치로 스크롤
 * - 목록 아래에 고정 영역(footer)을 둘 수 있음 (예: '페어 추가')
 */

const DD_PAD = 8;
const DD_MIN = 160;
const DD_TOP = 44 + DD_PAD;   // 상단바 아래 (본문은 그 위로 잘림)

// 목록(높이 h)을 이 버튼 위로 열지: 아래 자리가 목록(최소 160px)보다 좁고 위가 더 넓을 때
function opensUp(b: { top: number, bottom: number }, h: number) {
    const below = window.innerHeight - DD_PAD - (b.bottom + 6);
    const above = b.top - 6 - DD_TOP;
    return h > below && below < Math.min(h, DD_MIN) && above > below;
}

// 배치 기준 상자 안에서의 자리 (소수점까지, 스크롤과 무관)
function spotOf(el: HTMLElement) {
    const r = el.getBoundingClientRect();
    const base = el.offsetParent;
    const b = base?.getBoundingClientRect();
    return {x: r.left - (b?.left ?? 0) + (base?.scrollLeft ?? 0), y: r.top - (b?.top ?? 0) + (base?.scrollTop ?? 0)};
}

export interface DropdownOption<T> {
    value: T;
    label: React.ReactNode;
    disabled?: boolean;
    extra?: React.ReactNode; // 항목 오른쪽 부가 버튼 (예: 삭제)
    head?: string; // 이 항목부터 시작하는 묶음의 이름
}

export interface DropdownProps<T> {
    value: T | null | undefined;
    options: DropdownOption<T>[];
    onChange: (value: T) => void;
    renderTrigger: (open: boolean) => React.ReactNode;
    ariaLabel: string;
    className?: string; // 바깥 상자
    triggerClassName?: string;
    listClassName?: string;
    align?: 'left' | 'right';
    disabled?: boolean;
    busy?: boolean; // true면 열리지 않음
    loading?: boolean;
    loadingText?: string;
    emptyText?: string;
    onOpenChange?: (open: boolean) => void;
    footer?: (close: () => void) => React.ReactNode;
    tip?: string; // 툴팁 (앱 공용)
}

export default function Dropdown<T>({
                                        value,
                                        options,
                                        onChange,
                                        renderTrigger,
                                        ariaLabel,
                                        className,
                                        triggerClassName,
                                        listClassName,
                                        align = 'left',
                                        disabled,
                                        busy,
                                        loading,
                                        loadingText = '불러오는 중…',
                                        emptyText = '항목이 없습니다',
                                        onOpenChange,
                                        footer,
                                        tip
                                    }: DropdownProps<T>) {
    const [open, setOpen] = useState(false);
    const {shown, closing} = useFloat(open);
    const [active, setActive] = useState(-1);
    const [up, setUp] = useState(false);   // 위로 열림(열려 있을 땐 실제 방향, 닫혀 있을 땐 열면 갈 방향) → 화살표가 반대로
    const listHRef = useRef(0);            // 지난번에 연 목록 높이 (닫혀 있을 때 방향 예측용)
    const wrapRef = useRef<HTMLDivElement | null>(null);
    const btnRef = useRef<HTMLButtonElement | null>(null);
    const listRef = useRef<HTMLDivElement | null>(null);
    const popRef = useRef<HTMLDivElement | null>(null);
    const spotRef = useRef({x: 0, y: 0, dx: 0});    // 연 순간의 버튼 자리 · 목록을 창 안으로 당긴 거리
    const hoverRef = useRef(false); // 마지막 강조 변경이 마우스에서 왔는지
    const idRef = useRef(`bb-dd-${Math.random().toString(36).slice(2, 9)}`);

    const selectedIndex = options.findIndex(o => o.value === value);

    const setOpenState = (next: boolean) => {
        setOpen(next);
        if (!next) {
            setActive(-1);
        }
        onOpenChange?.(next);
    };

    // 열릴 때: 선택된 항목 강조 + 바깥 클릭 감지
    useEffect(() => {
        if (!open) {
            return;
        }

        setActive(selectedIndex >= 0 ? selectedIndex : 0);

        const onDocDown = (ev: MouseEvent) => {
            if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) {
                setOpenState(false);
            }
        };

        document.addEventListener('mousedown', onDocDown);

        return () => document.removeEventListener('mousedown', onDocDown);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    // 열 때: 창 아래로 넘치면 남은 높이까지만 (아래가 너무 좁고 위가 더 넓으면 위로 엶), 옆으로 넘치면 안으로 당김
    useLayoutEffect(() => {
        const wrap = wrapRef.current;
        const pop = popRef.current;
        const btn = btnRef.current;
        if (!open || !wrap || !pop || !btn) {
            return;
        }

        const fit = () => {
            pop.style.maxHeight = '';
            pop.style.marginLeft = '';
            pop.style.marginTop = '';
            pop.classList.remove('up');
            // 여는 움직임에 흔들리지 않게 크기는 offset 값으로
            const b = btn.getBoundingClientRect();
            const h = pop.offsetHeight;
            listHRef.current = h;
            const below = window.innerHeight - DD_PAD - (b.bottom + 6);
            const above = b.top - 6 - DD_TOP;
            const goUp = h > below && opensUp(b, h);
            if (h > below) {
                pop.classList.toggle('up', goUp);
                pop.style.maxHeight = `${Math.max(80, Math.min(h, goUp ? above : below))}px`;
            }
            setUp(goUp);
            const r = pop.getBoundingClientRect();
            const dx = r.right > window.innerWidth - DD_PAD ? window.innerWidth - DD_PAD - r.right : 0;
            pop.style.marginLeft = dx ? `${dx}px` : '';
            spotRef.current = {...spotOf(wrap), dx};
        };
        fit();
        window.addEventListener('resize', fit);

        return () => window.removeEventListener('resize', fit);
    }, [open, options.length, loading]);

    // 떠 있는 동안 옆 버튼이 늘거나 줄어 누른 버튼이 밀려도 목록은 연 자리에 그대로 (예: 목록의 별로 즐겨찾기를 켬)
    useLayoutEffect(() => {
        const wrap = wrapRef.current;
        const pop = popRef.current;
        if (!shown || !wrap || !pop) {
            return;
        }

        const now = spotOf(wrap);
        const left = Math.round((spotRef.current.dx + spotRef.current.x - now.x) * 100) / 100;
        const top = Math.round((spotRef.current.y - now.y) * 100) / 100;
        pop.style.marginLeft = left ? `${left}px` : '';
        pop.style.marginTop = top ? `${top}px` : '';
    });

    // 닫혀 있을 때: 열면 위로 갈지 미리 알아 화살표 방향을 맞춤
    //   (스크롤 · 창 크기마다 재지 않고, 아래 남은 자리 경계를 넘을 때만 IntersectionObserver 가 알려 줌)
    useEffect(() => {
        const btn = btnRef.current;
        if (open || !btn || typeof IntersectionObserver === 'undefined') {
            return;
        }

        const h = listHRef.current || options.length * 36 + 10 + (footer ? 44 : 0);
        const need = Math.min(h, DD_MIN) + 6 + DD_PAD;
        const io = new IntersectionObserver((entries) => {
            const e = entries[entries.length - 1];
            if (e.boundingClientRect.height > 0) {
                setUp(opensUp(e.boundingClientRect, h));
            }
        }, {rootMargin: `0px 0px -${need}px 0px`, threshold: [0, 1]});
        io.observe(btn);

        return () => io.disconnect();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, options.length]);

    // 열 때: 선택 항목을 목록 가운데로 (그리기 전에 맞춰서 깜빡임 없음)
    useLayoutEffect(() => {
        if (open && listRef.current) {
            scrollListTo(listRef.current, listRef.current.querySelector<HTMLElement>(`[data-idx="${selectedIndex}"]`), 'center');
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    // 키보드로 옮긴 강조 항목이 보이도록 스크롤
    // (마우스로 강조한 경우는 스크롤하지 않음: 가장자리 항목에 커서를 대면 목록이 계속 밀리는 문제 방지)
    useEffect(() => {
        if (hoverRef.current) {
            hoverRef.current = false;
            return;
        }

        if (!open || active < 0 || !listRef.current) {
            return;
        }

        scrollListTo(listRef.current, listRef.current.querySelector<HTMLElement>(`[data-idx="${active}"]`), 'nearest');
    }, [open, active]);

    // 비활성화되면 닫음
    useEffect(() => {
        if (disabled && open) {
            setOpenState(false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [disabled]);

    const close = () => {
        setOpenState(false);
        btnRef.current?.focus();
    };

    const pick = (index: number) => {
        const option = options[index];
        if (!option || option.disabled) {
            return;
        }

        close();
        onChange(option.value);
    };

    const move = (from: number, step: number) => {
        const n = options.length;
        if (n === 0) {
            return -1;
        }

        let i = from;
        for (let k = 0; k < n; k++) {
            i = Math.min(n - 1, Math.max(0, i + step));
            if (!options[i].disabled) {
                return i;
            }
            if (i === 0 || i === n - 1) {
                break;
            }
        }

        return from;
    };

    const onKeyDown = (e: React.KeyboardEvent) => {
        if (!open) {
            if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                if (!busy && !disabled) {
                    setOpenState(true);
                }
            }

            return;
        }

        if (e.key === 'Escape' || e.key === 'Tab') {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
            }
            close();
        } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive(i => move(i, 1));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive(i => move(i, -1));
        } else if (e.key === 'Home') {
            e.preventDefault();
            setActive(move(-1, 1));
        } else if (e.key === 'End') {
            e.preventDefault();
            setActive(move(options.length, -1));
        } else if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (!loading) {
                pick(active);
            }
        }
    };

    return (
        <div className={`bb-dd${up ? ' up' : ''}${className ? ` ${className}` : ''}`} ref={wrapRef}>
            <button
                ref={btnRef}
                type="button"
                className={triggerClassName}
                aria-haspopup="listbox"
                aria-expanded={open}
                aria-label={ariaLabel}
                aria-busy={busy || undefined}
                aria-controls={open ? idRef.current : undefined}
                aria-activedescendant={open && active >= 0 ? `${idRef.current}-${active}` : undefined}
                data-tip={tip}
                disabled={disabled}
                onClick={() => !busy && setOpenState(!open)}
                onKeyDown={onKeyDown}
            >
                {renderTrigger(open)}
            </button>

            {shown && (
                <div
                    ref={popRef}
                    id={idRef.current}
                    className={`bb-pop bb-float bb-dd-list${up ? ' up' : ''}${closing ? ' closing' : ''}${align === 'right' ? ' right' : ''}${listClassName ? ` ${listClassName}` : ''}`}
                    role="listbox"
                    aria-label={ariaLabel}
                >
                    <div className="bb-dd-scroll" ref={listRef}>
                        {loading ? (
                            <div className="bb-dd-empty"><span>{loadingText}</span></div>
                        ) : options.length === 0 ? (
                            <div className="bb-dd-empty"><span>{emptyText}</span></div>
                        ) : options.map((o, i) => {
                            const selected = i === selectedIndex;

                            return (
                                <Fragment key={String(o.value)}>
                                    {o.head && <div className="bb-opt-head"><span>{o.head}</span></div>}
                                    <div
                                        id={`${idRef.current}-${i}`}
                                        data-idx={i}
                                        role="option"
                                        aria-selected={selected}
                                        aria-disabled={o.disabled || undefined}
                                        className={`bb-opt${i === active ? ' active' : ''}${selected ? ' selected' : ''}${o.disabled ? ' disabled' : ''}`}
                                        onMouseMove={() => {
                                            if (i !== active && !o.disabled) {
                                                hoverRef.current = true;
                                                setActive(i);
                                            }
                                        }}
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={() => pick(i)}
                                    >
                                        <span className="nm">{o.label}</span>
                                        {o.extra}
                                        <Check size={14} className="ck" aria-hidden="true"/>
                                    </div>
                                </Fragment>
                            );
                        })}
                    </div>

                    {footer && <div className="bb-dd-foot">{footer(close)}</div>}
                </div>
            )}
        </div>
    );
}
