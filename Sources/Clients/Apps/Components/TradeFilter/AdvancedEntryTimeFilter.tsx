import React, {useCallback, useEffect, useMemo, useState} from "react";
import AdvancedEntryTimeFilterModal, {AdvancedEntryTimeFilterValues} from "./AdvancedEntryTimeFilterModal";
import {useTradeFilter} from "./index.ts";
import {AdvancedButton} from "./FilterUI";

// summary: 지금 고른 조건 요약 (예: 요일 5 / 7, 여러 종류면 '조건 3개' · 없으면 빈 글자), summaryTip: 종류별 개수 툴팁
const AdvancedEntryTimeFilter: React.FC<{ summary?: string, summaryTip?: string }> = ({summary = '', summaryTip}) => {
    const [isModalOpen, setModalOpen] = useState(false);
    const [values, setValues] = useState<AdvancedEntryTimeFilterValues>({});
    const [buttonPressed, setButtonPressed] = useState(false);
    const {allTrades, setOpenCalendar} = useTradeFilter();

    // 실제 거래(거래 번호 0 제외)가 존재하는지 여부 확인
    const hasValidTrades = useMemo(() => allTrades.some(trade => Number(trade["거래 번호"]) !== 0), [allTrades]);

    useEffect(() => {
        const handleCloseFilterCalendar = () => {
            setModalOpen(false);
        };

        window.addEventListener('closeFilterCalendar', handleCloseFilterCalendar);
        return () => {
            window.removeEventListener('closeFilterCalendar', handleCloseFilterCalendar);
        };
    }, []);

    const handleMouseDown = () => {
        setButtonPressed(true);
    };

    const handleMouseUp = useCallback(() => {
        if (buttonPressed) {
            if (isModalOpen) {
                setModalOpen(false);
            } else {
                setOpenCalendar(null);
                const closeChartCalendarEvent = new CustomEvent('closeChartCalendar');
                window.dispatchEvent(closeChartCalendarEvent);
                requestAnimationFrame(() => {
                    setModalOpen(true);
                });
            }
        }
        setButtonPressed(false);
    }, [buttonPressed, isModalOpen, setOpenCalendar]);

    // 키보드로 눌렀을 때 (마우스는 누름 · 뗌 처리 그대로)
    const handleToggle = () => {
        if (isModalOpen) {
            setModalOpen(false);
        } else {
            setOpenCalendar(null);
            window.dispatchEvent(new CustomEvent('closeChartCalendar'));
            requestAnimationFrame(() => setModalOpen(true));
        }
    };

    const handleMouseLeave = () => {
        setButtonPressed(false);
    };

    const handleClose = useCallback(() => {
        setModalOpen(false);
    }, []);

    // 실제 거래가 없으면 필터 UI를 렌더링하지 않음 (모든 훅 호출 이후)
    if (!hasValidTrades) {
        return null;
    }

    return (
        <>
            <AdvancedButton
                open={isModalOpen}
                summary={summary}
                tip={summaryTip}
                handlers={{
                    onMouseDown: handleMouseDown,
                    onMouseUp: handleMouseUp,
                    onMouseLeave: handleMouseLeave,
                    onToggle: handleToggle
                }}
            />
            <AdvancedEntryTimeFilterModal
                isOpen={isModalOpen}
                onClose={handleClose}
                values={values}
                setValues={setValues}
                tradeData={allTrades}
            />
        </>
    );
};

export default AdvancedEntryTimeFilter;
