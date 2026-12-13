import React, {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {TradeItem} from "./TradeFilterContext";
import {AdvancedTimeDialog, TimeSection} from "./AdvancedTimeView";
import {
    getDayOptions,
    getHourOptions,
    getMinuteSecondOptions,
    getMonthOptions,
    getYearOptions,
} from "./TimeFilterOptions";
import {useTradeFilter} from "./index.ts";
import {createPortal} from 'react-dom';

export interface AdvancedExitTimeFilterValues {
    exitYears?: number[];
    exitMonths?: number[];
    exitDays?: number[];
    exitDayOfWeeks?: number[];
    exitHours?: number[];
    exitMinutes?: number[];
    exitSeconds?: number[];
}

interface AdvancedExitTimeFilterModalProps {
    isOpen: boolean;
    onClose: () => void;
    values: AdvancedExitTimeFilterValues;
    setValues: (values: AdvancedExitTimeFilterValues) => void;
    tradeData: TradeItem[];
}

const AdvancedExitTimeFilterModal: React.FC<AdvancedExitTimeFilterModalProps> = ({
                                                                                     isOpen,
                                                                                     onClose,
                                                                                     values,
                                                                                     setValues,
                                                                                     tradeData,
                                                                                 }) => {
    const {filter, setFilter} = useTradeFilter();
    const [isDragging, setIsDragging] = useState(false);
    const [startDragPos, setStartDragPos] = useState({x: 0, y: 0, initialLeft: 0, initialTop: 0});

    const modalRef = useRef<HTMLDivElement>(null);
    const dragRef = useRef<HTMLDivElement>(null);

    // 최신 값들을 참조하기 위한 ref
    const latestValues = useRef(values);
    const latestFilter = useRef(filter);

    // 옵션들을 메모화하여 성능 최적화
    const timeOptions = useMemo(() => ({
        yearOptions: getYearOptions(tradeData, ["진입 시각", "청산 시각"]),
        monthOptions: getMonthOptions(),
        dayOptions: getDayOptions(),
        hourOptions: getHourOptions(),
        minuteSecondOptions: getMinuteSecondOptions(),
    }), [tradeData]);

    // 최신 값들 업데이트
    useEffect(() => {
        latestValues.current = values;
        latestFilter.current = filter;
    });

    // 모달 오픈 시 로컬 상태를 글로벌 필터 값으로 초기화
    useEffect(() => {
        if (isOpen) {
            setValues({
                exitYears: filter.exitYears,
                exitMonths: filter.exitMonths,
                exitDays: filter.exitDays,
                exitDayOfWeeks: filter.exitDayOfWeeks,
                exitHours: filter.exitHours,
                exitMinutes: filter.exitMinutes,
                exitSeconds: filter.exitSeconds,
            });
        }
    }, [isOpen, filter.exitYears, filter.exitMonths, filter.exitDays, filter.exitDayOfWeeks, filter.exitHours, filter.exitMinutes, filter.exitSeconds, setValues]);

    // 모달 중앙 정렬 최적화
    const centerModal = useCallback(() => {
        if (!modalRef.current || !isOpen) return;

        requestAnimationFrame(() => {
            if (!modalRef.current) return;

            const modalWidth = modalRef.current.offsetWidth;
            const modalHeight = modalRef.current.offsetHeight;
            const overlayEl = modalRef.current.parentElement as HTMLElement;
            const overlayWidth = overlayEl ? overlayEl.clientWidth : window.innerWidth;
            const overlayHeight = overlayEl ? overlayEl.clientHeight : window.innerHeight;

            const centerLeft = Math.max(0, (overlayWidth - modalWidth) / 2);
            const centerTop = Math.max(0, (overlayHeight - modalHeight) / 2);

            modalRef.current.style.position = 'absolute';
            modalRef.current.style.left = `${centerLeft}px`;
            modalRef.current.style.top = `${centerTop}px`;
        });
    }, [isOpen]);

    // 윈도우 리사이즈 시 모달 위치 중앙으로 재조정
    useEffect(() => {
        if (!isOpen) return;

        window.addEventListener('resize', centerModal);
        centerModal(); // 초기 중앙 정렬

        return () => {
            window.removeEventListener('resize', centerModal);
        };
    }, [isOpen, centerModal]);

    // 안정적인 함수들 생성
    const handleApply = useCallback(() => {
        setFilter(prev => ({
            ...prev,
            exitYears: latestValues.current.exitYears || [],
            exitMonths: latestValues.current.exitMonths || [],
            exitDays: latestValues.current.exitDays || [],
            exitDayOfWeeks: latestValues.current.exitDayOfWeeks || [],
            exitHours: latestValues.current.exitHours || [],
            exitMinutes: latestValues.current.exitMinutes || [],
            exitSeconds: latestValues.current.exitSeconds || [],
        }));
        onClose();
    }, [setFilter, onClose]);

    const handleCancel = useCallback(() => {
        setValues({
            exitYears: latestFilter.current.exitYears,
            exitMonths: latestFilter.current.exitMonths,
            exitDays: latestFilter.current.exitDays,
            exitDayOfWeeks: latestFilter.current.exitDayOfWeeks,
            exitHours: latestFilter.current.exitHours,
            exitMinutes: latestFilter.current.exitMinutes,
            exitSeconds: latestFilter.current.exitSeconds,
        });
        onClose();
    }, [setValues, onClose]);

    // ESC 키 및 Enter 키 처리
    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                handleCancel();
            } else if (event.key === 'Enter') {
                handleApply();
            }
        };

        if (isOpen) {
            document.addEventListener('keydown', handleKeyDown);
        }
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [isOpen, handleCancel, handleApply]);

    // 모달 외부 클릭 감지
    const isMouseDownOutside = useRef(false);
    useEffect(() => {
        const handleMouseDownOutside = (event: MouseEvent) => {
            isMouseDownOutside.current = modalRef.current ? !modalRef.current.contains(event.target as Node) : false;
        };

        const handleMouseUpOutside = (event: MouseEvent) => {
            if (isMouseDownOutside.current && modalRef.current && !modalRef.current.contains(event.target as Node)) {
                handleCancel();
            }
            isMouseDownOutside.current = false; // 상태 초기화
        };

        if (isOpen) {
            document.addEventListener('mousedown', handleMouseDownOutside);
            document.addEventListener('mouseup', handleMouseUpOutside);
        }
        return () => {
            document.removeEventListener('mousedown', handleMouseDownOutside);
            document.removeEventListener('mouseup', handleMouseUpOutside);
        };
    }, [isOpen, handleCancel]);

    // 드래그 기능 구현
    useEffect(() => {
        const handleMouseMove = (e: MouseEvent) => {
            if (isDragging) {
                const deltaX = e.clientX - startDragPos.x;
                const deltaY = e.clientY - startDragPos.y;

                if (modalRef.current) {
                    const modalWidth = modalRef.current.offsetWidth;
                    const modalHeight = modalRef.current.offsetHeight;
                    const overlayEl = modalRef.current.parentElement as HTMLElement;
                    const overlayWidth = overlayEl ? overlayEl.clientWidth : window.innerWidth;
                    const overlayHeight = overlayEl ? overlayEl.clientHeight : window.innerHeight;

                    let newLeft = startDragPos.initialLeft + deltaX;
                    let newTop = startDragPos.initialTop + deltaY;

                    newLeft = Math.max(0, Math.min(newLeft, overlayWidth - modalWidth));
                    newTop = Math.max(0, Math.min(newTop, overlayHeight - modalHeight));

                    modalRef.current.style.position = 'absolute';
                    modalRef.current.style.left = `${newLeft}px`;
                    modalRef.current.style.top = `${newTop}px`;
                }
            }
        };

        const handleMouseUp = () => {
            setIsDragging(false);
            if (dragRef.current) {
                dragRef.current.style.cursor = 'grab';
            }
        };

        if (isDragging) {
            document.addEventListener('mousemove', handleMouseMove);
            document.addEventListener('mouseup', handleMouseUp);
            if (dragRef.current) {
                dragRef.current.style.cursor = 'grabbing';
            }
        }

        return () => {
            document.removeEventListener('mousemove', handleMouseMove);
            document.removeEventListener('mouseup', handleMouseUp);
        };
    }, [isDragging, startDragPos]);

    // 조건부 리턴문을 모든 훅 호출 이후로 이동
    if (!isOpen) return null;
    if (tradeData.length === 0) {
        console.error("tradeData가 비어있습니다.");
        return null;
    }

    if (timeOptions.yearOptions.length === 0) {
        console.error("유효한 연도 데이터가 없습니다.");
        return null;
    }

    // 조건 하나의 값 바꾸기 (창 안에서만, '적용'을 눌러야 필터에 반영)
    const section = (
        label: string,
        options: number[],
        key: keyof AdvancedExitTimeFilterValues,
        text: (v: number) => string,
        cols?: number
    ): TimeSection => ({
        label,
        options,
        selected: values[key] || [],
        text,
        cols,
        onChange: next => setValues({...values, [key]: next}),
    });

    const pad = (v: number) => String(v).padStart(2, '0');
    // 요일: 월요일부터 (0 = 일요일)
    const dayOfWeekLabels = ['일', '월', '화', '수', '목', '금', '토'];

    const sections = [
        section("연도", timeOptions.yearOptions, "exitYears", String, 4),
        section("월", timeOptions.monthOptions, "exitMonths", v => `${v}월`, 6),
        section("일", timeOptions.dayOptions, "exitDays", String, 8),
        section("요일", [1, 2, 3, 4, 5, 6, 0], "exitDayOfWeeks", v => dayOfWeekLabels[v], 7),
        section("시간", timeOptions.hourOptions, "exitHours", pad, 8),
        section("분", timeOptions.minuteSecondOptions, "exitMinutes", pad, 10),
        section("초", timeOptions.minuteSecondOptions, "exitSeconds", pad, 10),
    ];

    // 드래그 시작 핸들러
    const handleMouseDown = (e: React.MouseEvent) => {
        const target = e.target as HTMLElement;
        if (target.closest('button') || target.closest('input')) {
            return;
        }

        if (dragRef.current) {
            setIsDragging(true);
            setStartDragPos({
                x: e.clientX,
                y: e.clientY,
                initialLeft: modalRef.current?.offsetLeft || 0,
                initialTop: modalRef.current?.offsetTop || 0
            });
        }
    };

    // X 버튼 클릭 핸들러
    const handleCloseButtonClick = (e: React.MouseEvent) => {
        e.stopPropagation();
        handleCancel();
    };

    const modalElement = (
        <AdvancedTimeDialog
            title="청산 시각 고급 필터"
            sections={sections}
            modalRef={modalRef}
            dragRef={dragRef}
            isDragging={isDragging}
            onHeaderMouseDown={handleMouseDown}
            onClose={handleCloseButtonClick}
            onApply={handleApply}
            onCancel={handleCancel}
            trades={tradeData}
            timeKey="청산 시각"
        />
    );

    return createPortal(modalElement, document.body);
};

export default AdvancedExitTimeFilterModal;
