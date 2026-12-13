import React, {useEffect, useMemo, useState} from "react";
import {useTradeFilter} from "./index.ts";
import FilterCalendar from "./FilterCalendar";
import {RESET_ENTRY_TIME_FILTER} from "./FilterResetEvent";
import {GroupHead, TimeRangeBox} from "./FilterUI";

interface EntryTimeFilterProps {
    timeframe?: string;
    active?: boolean;       // 데이터 범위보다 좁게 거르는 중 (머리 초기화 버튼 표시)
    children?: React.ReactNode;     // 고급 필터 (미리보기 + 버튼)
    chart?: React.ReactNode;        // 시각 분포 막대 (시작 · 종료 위)
}

const EntryTimeFilter: React.FC<EntryTimeFilterProps> = ({timeframe = "1h", active = false, children, chart}) => {
    const {filter, setFilter, openCalendar, setOpenCalendar, allTrades} = useTradeFilter();
    const [isEntryTimeMinOpen, setEntryTimeMinOpen] = useState(false);
    const [isEntryTimeMaxOpen, setEntryTimeMaxOpen] = useState(false);
    const [buttonPressed, setButtonPressed] = useState<string | null>(null);

    // 실제 거래(거래 번호 0 제외)가 존재하는지 여부 확인
    const hasValidTrades = useMemo(() => allTrades.some(trade => Number(trade["거래 번호"]) !== 0), [allTrades]);

    // 진입 시각 관련 모든 필터 초기화 함수
    const resetFilter = () => {
        // 거래 번호 0번을 제외한 실제 거래 데이터만 필터링
        const validTrades = allTrades.filter(trade => {
            const tradeNumber = Number(trade["거래 번호"]);
            return tradeNumber !== 0 && trade["진입 시각"];
        });

        if (validTrades.length === 0) {
            // 거래가 없는 경우에는 아무것도 하지 않음 (TradeFilterProvider가 이미 처리)
            return;
        }

        // 전체 데이터에서 실제 최소/최대 진입 시각 찾기 (GMT 기준으로 처리)
        const entryTimes = validTrades.map(trade => String(trade["진입 시각"])).filter(time => time && time !== "-");

        if (entryTimes.length === 0) {
            return;
        }

        // 전체 데이터를 순회하면서 실제 최소/최대값 찾기
        let minEntryTimeStr = entryTimes[0];
        let maxEntryTimeStr = entryTimes[0];
        for (const time of entryTimes) {
            if (time < minEntryTimeStr) minEntryTimeStr = time;
            if (time > maxEntryTimeStr) maxEntryTimeStr = time;
        }

        // ISO 문자열이면 그대로 사용하고, 아니면 GMT로 파싱
        const startTime = minEntryTimeStr.includes('T')
            ? minEntryTimeStr
            : new Date(minEntryTimeStr + 'Z').toISOString(); // Z를 추가하여 GMT로 파싱
        const endTime = maxEntryTimeStr.includes('T')
            ? maxEntryTimeStr
            : new Date(maxEntryTimeStr + 'Z').toISOString(); // Z를 추가하여 GMT로 파싱

        // 고급 필터 계산 - 모든 데이터 선택
        // 연도 범위를 결정하기 위한 최소/최대 연도 찾기
        let minYear = Number.MAX_SAFE_INTEGER;
        let maxYear = Number.MIN_SAFE_INTEGER;

        validTrades.forEach(trade => {
            const entryTimeStr = String(trade["진입 시각"]);
            const entryDate = new Date(entryTimeStr.includes('T') ? entryTimeStr : entryTimeStr + 'Z');
            const year = entryDate.getUTCFullYear();

            minYear = Math.min(minYear, year);
            maxYear = Math.max(maxYear, year);
        });

        // 연도는 첫 거래부터 마지막 거래까지의 범위로 설정(중간 빈 연도 포함)
        const yearsArray = minYear !== Number.MAX_SAFE_INTEGER ?
            Array.from({length: maxYear - minYear + 1}, (_, i) => minYear + i) : [];

        // 나머지는 모든 가능한 값 포함
        const monthsArray = Array.from({length: 12}, (_, i) => i + 1); // 1-12월
        const daysArray = Array.from({length: 31}, (_, i) => i + 1); // 1-31일
        const dayOfWeeksArray = Array.from({length: 7}, (_, i) => i); // 0(일)-6(토)
        const hoursArray = Array.from({length: 24}, (_, i) => i); // 0-23시
        const minutesArray = Array.from({length: 60}, (_, i) => i); // 0-59분
        const secondsArray = Array.from({length: 60}, (_, i) => i); // 0-59초

        // 모든 진입 시각 관련 필터 초기화
        setFilter(prev => ({
            ...prev,
            entryTimeMin: startTime,
            entryTimeMax: endTime,
            entryYears: yearsArray,
            entryMonths: monthsArray,
            entryDays: daysArray,
            entryDayOfWeeks: dayOfWeeksArray,
            entryHours: hoursArray,
            entryMinutes: minutesArray,
            entrySeconds: secondsArray
        }));
    };

    // 컴포넌트 마운트 시 기본값 설정
    useEffect(() => {
        // 이미 필터 값이 설정되어 있으면 무시
        if (filter.entryTimeMin || filter.entryTimeMax) {
            return;
        }

        resetFilter();
    }, [allTrades, filter.entryTimeMin, filter.entryTimeMax, setFilter]);

    // 전역 달력 상태와 동기화
    useEffect(() => {
        if (openCalendar !== 'entryTimeMin' && isEntryTimeMinOpen) {
            setEntryTimeMinOpen(false);
        }
        if (openCalendar !== 'entryTimeMax' && isEntryTimeMaxOpen) {
            setEntryTimeMaxOpen(false);
        }
    }, [openCalendar, isEntryTimeMinOpen, isEntryTimeMaxOpen]);

    // 외부에서 resetFilter를 호출할 수 있도록 이벤트 리스너 등록
    useEffect(() => {
        const handleResetEvent = () => {
            resetFilter();
        };

        // 이벤트 리스너 등록
        document.addEventListener(RESET_ENTRY_TIME_FILTER, handleResetEvent);

        // 클린업 함수
        return () => {
            document.removeEventListener(RESET_ENTRY_TIME_FILTER, handleResetEvent);
        };
    }, [resetFilter]);

    const formatDate = (dateStr: string | undefined) => {
        if (!dateStr) return "";
        const date = new Date(dateStr);
        // GMT 기준으로 포맷팅
        const year = date.getUTCFullYear();
        const month = String(date.getUTCMonth() + 1).padStart(2, '0');
        const day = String(date.getUTCDate()).padStart(2, '0');
        const hours = String(date.getUTCHours()).padStart(2, '0');
        const minutes = String(date.getUTCMinutes()).padStart(2, '0');
        const seconds = String(date.getUTCSeconds()).padStart(2, '0');
        return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
    };

    const handleEntryTimeMinSelected = (date: Date, time: string) => {
        // GMT 기준으로 정확한 ISO string 생성
        const [hours, minutes] = time.split(':').map(Number);
        const utcDate = new Date(Date.UTC(
            date.getUTCFullYear(),
            date.getUTCMonth(),
            date.getUTCDate(),
            hours,
            minutes,
            0,
            0
        ));
        const isoString = utcDate.toISOString();
        setFilter(prev => ({
            ...prev,
            entryTimeMin: isoString
        }));
        setEntryTimeMinOpen(false);
        setOpenCalendar(null);
    };

    const handleEntryTimeMaxSelected = (date: Date, time: string) => {
        // GMT 기준으로 정확한 ISO string 생성
        const [hours, minutes] = time.split(':').map(Number);
        const utcDate = new Date(Date.UTC(
            date.getUTCFullYear(),
            date.getUTCMonth(),
            date.getUTCDate(),
            hours,
            minutes,
            0,
            0
        ));
        const isoString = utcDate.toISOString();
        setFilter(prev => ({
            ...prev,
            entryTimeMax: isoString
        }));
        setEntryTimeMaxOpen(false);
        setOpenCalendar(null);
    };

    const handleEntryTimeMinMouseDown = () => {
        setButtonPressed('entryTimeMin');
    };

    const handleEntryTimeMinMouseUp = () => {
        if (buttonPressed === 'entryTimeMin') {
            // 이미 열려있으면 닫고, 닫혀있으면 엽니다
            if (isEntryTimeMinOpen) {
                setEntryTimeMinOpen(false);
                setOpenCalendar(null);
            } else {
                setOpenCalendar('entryTimeMin');
                setEntryTimeMinOpen(true);
            }
        }
        setButtonPressed(null);
    };

    const handleEntryTimeMinMouseLeave = () => {
        setButtonPressed(null);
    };

    const handleEntryTimeMaxMouseDown = () => {
        setButtonPressed('entryTimeMax');
    };

    const handleEntryTimeMaxMouseUp = () => {
        if (buttonPressed === 'entryTimeMax') {
            // 이미 열려있으면 닫고, 닫혀있으면 엽니다
            if (isEntryTimeMaxOpen) {
                setEntryTimeMaxOpen(false);
                setOpenCalendar(null);
            } else {
                setOpenCalendar('entryTimeMax');
                setEntryTimeMaxOpen(true);
            }
        }
        setButtonPressed(null);
    };

    const handleEntryTimeMaxMouseLeave = () => {
        setButtonPressed(null);
    };

    // 키보드로 눌렀을 때 (마우스는 누름 · 뗌 처리 그대로)
    const toggleEntryTimeMin = () => {
        if (isEntryTimeMinOpen) {
            setEntryTimeMinOpen(false);
            setOpenCalendar(null);
        } else {
            setOpenCalendar('entryTimeMin');
            setEntryTimeMinOpen(true);
        }
    };

    const handleEntryTimeMinClose = () => {
        setEntryTimeMinOpen(false);
        setOpenCalendar(null);
    };

    // 키보드로 눌렀을 때 (마우스는 누름 · 뗌 처리 그대로)
    const toggleEntryTimeMax = () => {
        if (isEntryTimeMaxOpen) {
            setEntryTimeMaxOpen(false);
            setOpenCalendar(null);
        } else {
            setOpenCalendar('entryTimeMax');
            setEntryTimeMaxOpen(true);
        }
    };

    const handleEntryTimeMaxClose = () => {
        setEntryTimeMaxOpen(false);
        setOpenCalendar(null);
    };

    const getLastSelectedDate = (dateStr: string | undefined) => {
        if (!dateStr) return null;
        // GMT 기준으로 날짜 파싱 (시간대 차이 방지)
        const date = new Date(dateStr);
        return new Date(Date.UTC(
            date.getUTCFullYear(),
            date.getUTCMonth(),
            date.getUTCDate()
        ));
    };

    const getLastSelectedTime = (dateStr: string | undefined) => {
        if (!dateStr) return "00:00";
        const date = new Date(dateStr);
        return `${date.getUTCHours().toString().padStart(2, '0')}:${date.getUTCMinutes().toString().padStart(2, '0')}`;
    };

    // 실제 거래가 없으면 필터 UI를 렌더링하지 않음 (모든 훅 호출 이후)
    if (!hasValidTrades) {
        return null;
    }

    return (
        <section className="tf-group">
            <GroupHead title="진입 시각" active={active} onReset={resetFilter}/>
            <div className="tf-time">
                {chart}
                <TimeRangeBox
                    start={{
                        label: '시작',
                        value: formatDate(filter.entryTimeMin),
                        open: isEntryTimeMinOpen,
                        press: {
                            onMouseDown: handleEntryTimeMinMouseDown,
                            onMouseUp: handleEntryTimeMinMouseUp,
                            onMouseLeave: handleEntryTimeMinMouseLeave,
                            onToggle: toggleEntryTimeMin,
                        },
                    }}
                    end={{
                        label: '종료',
                        value: formatDate(filter.entryTimeMax),
                        open: isEntryTimeMaxOpen,
                        press: {
                            onMouseDown: handleEntryTimeMaxMouseDown,
                            onMouseUp: handleEntryTimeMaxMouseUp,
                            onMouseLeave: handleEntryTimeMaxMouseLeave,
                            onToggle: toggleEntryTimeMax,
                        },
                    }}
                />
                {children}
            </div>

            {/* 캘린더 컴포넌트 */}
            {isEntryTimeMinOpen && (
                <FilterCalendar
                    context="진입 시각"
                    title="시작"
                    timeframe={timeframe}
                    onClose={handleEntryTimeMinClose}
                    onDateTimeSelected={handleEntryTimeMinSelected}
                    lastSelectedDate={getLastSelectedDate(filter.entryTimeMin)}
                    lastSelectedTime={getLastSelectedTime(filter.entryTimeMin)}
                />
            )}
            {isEntryTimeMaxOpen && (
                <FilterCalendar
                    context="진입 시각"
                    title="종료"
                    timeframe={timeframe}
                    onClose={handleEntryTimeMaxClose}
                    onDateTimeSelected={handleEntryTimeMaxSelected}
                    lastSelectedDate={getLastSelectedDate(filter.entryTimeMax)}
                    lastSelectedTime={getLastSelectedTime(filter.entryTimeMax)}
                />
            )}
        </section>
    );
};

export default EntryTimeFilter;
