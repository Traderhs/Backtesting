import React, {useEffect, useMemo, useRef} from "react";
import {X} from "lucide-react";
import {CheckBox} from "./FilterUI";
import {useLeave} from "@/Components/Shell/useLeave";
import {TradeItem} from "./TradeFilterContext";
import "@/Styles/calendar.css";

/**
 * 진입 · 청산 시각 고급 필터 창의 모양 (값 · 적용 · 취소 · 끌기 로직은 각 Modal 파일이 그대로 가짐)
 * - 창 겉모양은 앱 공통 달력(.bb-cal)과 같음
 * - 각 조건은 칩 격자: 눌러서 켜고 끔, 누른 채 끌면 지나간 칩을 같은 상태로 칠함
 * - 칩 바닥의 가는 막대 = 그 값에 해당하는 거래 수 (왼쪽부터 길이, 조건 안에서 가장 많은 값 기준 · 칩 툴팁에 건수)
 */

export interface TimeSection {
    label: string;
    options: number[];
    selected: number[];
    text: (v: number) => string;
    cols?: number;          // 한 줄 칩 수 (없으면 폭에 맞춰 자동)
    onChange: (next: number[]) => void;
}

type Counts = Map<number, number>;

function Chips({s, counts}: { s: TimeSection; counts?: Counts }) {
    const max = Math.max(1, ...s.options.map(o => counts?.get(o) ?? 0));
    const picked = new Set(s.selected);
    const paint = useRef<{ on: boolean; set: Set<number> } | null>(null);

    useEffect(() => {
        const end = () => {
            paint.current = null;
        };
        window.addEventListener('pointerup', end);
        window.addEventListener('pointercancel', end);
        return () => {
            window.removeEventListener('pointerup', end);
            window.removeEventListener('pointercancel', end);
        };
    }, []);

    // 끄는 동안 바뀐 상태를 모아 두고 한 번에 넘김 (빠르게 끌어도 앞 칸 변경을 잃지 않게)
    const apply = (v: number) => {
        const p = paint.current;
        if (!p) {
            return;
        }
        if (p.on) {
            p.set.add(v);
        } else {
            p.set.delete(v);
        }
        s.onChange(s.options.filter(o => p.set.has(o)));
    };

    return (
        <div
            className={`tf-chips${s.cols ? '' : ' auto'}`}
            data-cols={s.cols}
            style={s.cols ? {'--cols': s.cols} as React.CSSProperties : undefined}
            role="group"
            aria-label={s.label}
        >
            {s.options.map(v => {
                const on = picked.has(v);
                return (
                    <button
                        key={v}
                        type="button"
                        className={`tf-chip num${on ? ' on' : ''}`}
                        aria-pressed={on}
                        data-tip={counts ? `거래 ${(counts.get(v) ?? 0).toLocaleString('en-US')}건` : undefined}
                        onPointerDown={e => {
                            if (e.button !== 0) {
                                return;
                            }
                            e.preventDefault();
                            paint.current = {on: !on, set: new Set(s.selected)};
                            apply(v);
                        }}
                        onPointerEnter={() => apply(v)}
                        onClick={e => {
                            // 키보드(Space): 하나만 켜고 끔
                            if (e.detail === 0) {
                                s.onChange(on ? s.selected.filter(x => x !== v) : s.options.filter(o => picked.has(o) || o === v));
                            }
                        }}
                        onKeyDown={e => {
                            // Enter는 창의 '적용'으로 (칩을 바꾸지 않음)
                            if (e.key === 'Enter') {
                                e.preventDefault();
                            }
                        }}
                    >
                        {counts && <i className="tf-chip-bar" style={{width: `${(Math.sqrt((counts.get(v) ?? 0) / max) * 100).toFixed(1)}%`}}/>}
                        <span>{s.text(v)}</span>
                    </button>
                );
            })}
        </div>
    );
}

function Section({s, counts}: { s: TimeSection; counts?: Counts }) {
    const picked = new Set(s.selected);
    const n = s.options.filter(o => picked.has(o)).length;
    const all = n === s.options.length;

    return (
        <section className="tf-advm-sec">
            <label className="tf-group-h tf-check">
                <CheckBox
                    checked={all}
                    indeterminate={n > 0 && !all}
                    onChange={c => s.onChange(c ? s.options : [])}
                    label={`${s.label} 전체`}
                />
                <span className={`tf-group-t${all ? '' : ' on'}`}>{s.label}</span>
                <span className="tf-group-n num">{n} / {s.options.length}</span>
            </label>
            <Chips s={s} counts={counts}/>
        </section>
    );
}

export interface AdvancedTimeDialogProps {
    title: string;
    sections: TimeSection[];     // 연도 · 월 · 일 · 요일 · 시간 · 분 · 초
    modalRef: React.RefObject<HTMLDivElement | null>;
    dragRef: React.RefObject<HTMLDivElement | null>;
    isDragging: boolean;
    onHeaderMouseDown: (e: React.MouseEvent) => void;
    onClose: (e: React.MouseEvent) => void;
    onApply: () => void;
    onCancel: () => void;
    trades?: TradeItem[];       // 칩 막대(거래 수)를 셀 거래
    timeKey?: string;           // '진입 시각' | '청산 시각'
}

// 조건 이름별로 시각에서 값 뽑기 (시각 문자열은 GMT)
const PART: Record<string, (d: Date) => number> = {
    '연도': d => d.getUTCFullYear(),
    '월': d => d.getUTCMonth() + 1,
    '일': d => d.getUTCDate(),
    '요일': d => d.getUTCDay(),
    '시간': d => d.getUTCHours(),
    '분': d => d.getUTCMinutes(),
    '초': d => d.getUTCSeconds(),
};

export function AdvancedTimeDialog(p: AdvancedTimeDialogProps) {
    const overlayRef = useRef<HTMLDivElement | null>(null);
    useLeave(overlayRef, 110);

    // 왼쪽: 연도 · 월 · 일 · 요일 · 시간 / 오른쪽: 분 · 초 (좁으면 한 줄로 이어짐)
    const left = p.sections.slice(0, 5);
    const right = p.sections.slice(5);

    const {trades, timeKey} = p;
    const counts = useMemo(() => {
        const out = new Map<string, Counts>();
        if (!trades || !timeKey) {
            return out;
        }
        Object.keys(PART).forEach(k => out.set(k, new Map()));
        for (const t of trades) {
            if (Number(t["거래 번호"]) === 0) {
                continue;
            }
            const str = String(t[timeKey] ?? '');
            const d = new Date(str.includes('T') ? str : `${str.replace(' ', 'T')}Z`);
            if (!str || isNaN(d.getTime())) {
                continue;
            }
            for (const [k, f] of Object.entries(PART)) {
                const m = out.get(k)!, v = f(d);
                m.set(v, (m.get(v) ?? 0) + 1);
            }
        }
        return out;
    }, [trades, timeKey]);

    return (
        <div ref={overlayRef} className="bb-cal-overlay">
            <div ref={p.modalRef} className="bb-cal bb-float tf-advm" role="dialog" aria-label={p.title}>
                <div
                    ref={p.dragRef}
                    className={`bb-cal-head${p.isDragging ? ' dragging' : ''}`}
                    onMouseDown={p.onHeaderMouseDown}
                >
                    <div className="bb-cal-title-row">
                        <h3 className="bb-cal-title">{p.title}</h3>
                        <button type="button" className="bb-cal-ib" aria-label="닫기" onClick={p.onClose}>
                            <X size={16} strokeWidth={1.75}/>
                        </button>
                    </div>
                </div>

                <div className="tf-advm-body">
                    <div className="tf-advm-col">{left.map(s => <Section key={s.label} s={s} counts={counts.get(s.label)}/>)}</div>
                    <div className="tf-advm-col">{right.map(s => <Section key={s.label} s={s} counts={counts.get(s.label)}/>)}</div>
                </div>

                <div className="bb-cal-foot">
                    <span className="tf-advm-hint">칩을 누른 채 끌면 여러 칩을 한 번에 바꿀 수 있습니다</span>
                    <button type="button" className="bb-cal-btn ghost" onClick={p.onCancel}><span>취소</span></button>
                    <button type="button" className="bb-cal-btn primary" onClick={p.onApply}><span>적용</span></button>
                </div>
            </div>
        </div>
    );
}
