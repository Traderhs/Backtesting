import React, {useLayoutEffect, useRef} from 'react';
import {Calendar as CalendarIcon, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Clock, X} from 'lucide-react';
import '@/Styles/calendar.css';
import {scrollListTo} from './scrollList';
import {useFloat} from './useFloat';
import {useLeave} from './useLeave';

/**
 * 앱 공통 날짜 · 시각 선택 창 (모양만 담당)
 * - 전략 에디터 · 거래 필터 · 거래 차트 달력이 모두 이 화면을 씀
 * - 입력 자동 포맷 · 검증 · 드래그 · 확인 동작은 각 달력의 기존 로직을 그대로 넘겨받음
 * - 기존 로직이 찾는 클래스 이름(date-input, time-input, time-options, time-option, close-button, calendar-day)은 유지
 */

type InputHandlers = {
    value: string;
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
    onBlur: () => void;
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
};

export interface CalendarPanelProps {
    title: string;
    context?: string;   // 제목 앞 흐린 이름 (상단 경로처럼 "진입 시각 / 시작")
    containerRef: React.RefObject<HTMLDivElement | null>;
    headerRef: React.RefObject<HTMLDivElement | null>;
    onHeaderMouseDown: (e: React.MouseEvent) => void;
    isDragging?: boolean;
    closeButtonProps: React.ButtonHTMLAttributes<HTMLButtonElement>;

    date: InputHandlers;

    // 시각: hidden(일봉 이상 · 숨김), disabled(일봉 이상 · 00:00:00 고정 표시), enabled
    timeMode: 'hidden' | 'disabled' | 'enabled';
    time: InputHandlers & {
        onClick: (e: React.MouseEvent) => void;
        onToggle: () => void;
        open: boolean;
        options: string[];
        selected: string;
        onSelect: (time: string) => void;
        dropdownRef: React.RefObject<HTMLDivElement | null>;
        optionsRef: React.RefObject<HTMLDivElement | null>;
    };

    monthLabel: string;
    onPrevYear: () => void;
    onPrevMonth: () => void;
    onNextMonth: () => void;
    onNextYear: () => void;

    weekDays: string[];
    days: React.ReactNode; // 각 달력이 만든 날짜 칸 (calendar-day)

    confirmLabel: string;
    confirmDisabled?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
}

export default function CalendarPanel(p: CalendarPanelProps) {
    const timeOff = p.timeMode === 'disabled';
    const timeListOpen = p.time.open && !timeOff && p.timeMode !== 'hidden';
    const timeList = useFloat(timeListOpen);
    const overlayRef = useRef<HTMLDivElement | null>(null);
    useLeave(overlayRef, 110);

    // 시각 목록을 열면 (입력칸 · 시계 버튼 어느 쪽이든) 선택된 시각을 가운데로 (앱 공통 드롭다운과 같은 동작)
    useLayoutEffect(() => {
        if (timeListOpen) {
            const box = p.time.optionsRef.current;
            scrollListTo(box, box?.querySelector<HTMLElement>('.time-option.selected') ?? null, 'center');
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [timeListOpen]);

    return (
        <div ref={overlayRef} className="bb-cal-overlay">
            <div ref={p.containerRef} className="bb-cal bb-float" role="dialog" aria-label={p.context ? `${p.context} ${p.title}` : p.title}>
                {/* 머리: 제목 · 닫기 (끌어서 이동) */}
                <div
                    ref={p.headerRef}
                    className={`bb-cal-head${p.isDragging ? ' dragging' : ''}`}
                    onMouseDown={p.onHeaderMouseDown}
                >
                    <div className="bb-cal-title-row">
                        <h3 className="bb-cal-title">
                            {p.context && <><span className="bb-cal-ctx">{p.context}</span><span className="bb-cal-ctx sep" aria-hidden="true">/</span></>}
                            {p.title}
                        </h3>
                        <button type="button" className="close-button bb-cal-ib" aria-label="닫기" {...p.closeButtonProps}>
                            <X size={16} strokeWidth={1.75}/>
                        </button>
                    </div>

                    {/* 날짜 · 시각 직접 입력 */}
                    <div className="bb-cal-fields">
                        <label className="bb-cal-field date">
                            <CalendarIcon size={16} strokeWidth={1.75} className="bb-cal-field-ic" aria-hidden="true"/>
                            <input
                                type="text"
                                className="date-input"
                                value={p.date.value}
                                onChange={p.date.onChange}
                                onBlur={p.date.onBlur}
                                onKeyDown={p.date.onKeyDown}
                                placeholder="YYYY-MM-DD"
                                spellCheck={false}
                                aria-label="날짜"
                            />
                        </label>

                        {p.timeMode !== 'hidden' && (
                            <div className={`bb-cal-time${timeOff ? ' disabled' : ''}`} ref={p.time.dropdownRef}>
                                <div className={`bb-cal-field time${p.time.open ? ' open' : ''}`}>
                                    <input
                                        type="text"
                                        className="time-input"
                                        value={p.time.value}
                                        onChange={p.time.onChange}
                                        onBlur={p.time.onBlur}
                                        onKeyDown={p.time.onKeyDown}
                                        onClick={p.time.onClick}
                                        placeholder="HH:MM"
                                        readOnly={timeOff}
                                        spellCheck={false}
                                        aria-label="시각"
                                    />
                                    <button
                                        type="button"
                                        className="bb-cal-time-btn"
                                        tabIndex={-1}
                                        disabled={timeOff}
                                        aria-label="시각 목록"
                                        onMouseDown={(e) => e.stopPropagation()}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            p.time.onToggle();
                                        }}
                                    >
                                        <Clock size={16} strokeWidth={1.75}/>
                                    </button>
                                </div>

                                {timeList.shown && (
                                    <div className={`time-options bb-pop bb-float bb-cal-times${timeList.closing ? ' closing' : ''}`} ref={p.time.optionsRef} role="listbox" aria-label="시각">
                                        {p.time.options.map(t => (
                                            <div
                                                key={t}
                                                role="option"
                                                aria-selected={t === p.time.selected}
                                                className={`time-option${t === p.time.selected ? ' selected' : ''}`}
                                                onMouseDown={(e) => e.preventDefault()}
                                                onClick={() => p.time.onSelect(t)}
                                            >
                                                {t}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </div>

                {/* 달 이동 */}
                <div className="bb-cal-nav">
                    <span className="bb-cal-month">{p.monthLabel}</span>
                    <div className="bb-cal-nav-btns">
                        <button type="button" className="bb-cal-ib" onClick={p.onPrevYear} aria-label="이전 해" data-tip="이전 해">
                            <ChevronsLeft size={16} strokeWidth={1.75}/>
                        </button>
                        <button type="button" className="bb-cal-ib" onClick={p.onPrevMonth} aria-label="이전 달" data-tip="이전 달">
                            <ChevronLeft size={16} strokeWidth={1.75}/>
                        </button>
                        <button type="button" className="bb-cal-ib" onClick={p.onNextMonth} aria-label="다음 달" data-tip="다음 달">
                            <ChevronRight size={16} strokeWidth={1.75}/>
                        </button>
                        <button type="button" className="bb-cal-ib" onClick={p.onNextYear} aria-label="다음 해" data-tip="다음 해">
                            <ChevronsRight size={16} strokeWidth={1.75}/>
                        </button>
                    </div>
                </div>

                {/* 날짜 칸 */}
                <div className="bb-cal-body">
                    <div className="bb-cal-weekdays" aria-hidden="true">
                        {p.weekDays.map((d, i) => (
                            <div key={d} className={`bb-cal-weekday${i === 0 ? ' sun' : ''}${i === 6 ? ' sat' : ''}`}>{d}</div>
                        ))}
                    </div>
                    <div className="bb-cal-days">{p.days}</div>
                </div>

                {/* 확인 · 취소 */}
                <div className="bb-cal-foot">
                    <button type="button" className="bb-cal-btn ghost" onClick={p.onCancel}><span>취소</span></button>
                    <button type="button" className="bb-cal-btn primary" onClick={p.onConfirm} disabled={p.confirmDisabled}>
                        <span>{p.confirmLabel}</span>
                    </button>
                </div>
            </div>
        </div>
    );
}
