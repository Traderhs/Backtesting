import {memo, useRef, useState} from "react"
import {
    AdvancedEntryTimeFilter,
    AdvancedExitTimeFilter,
    EntryDirectionFilter,
    EntryNameFilter,
    EntryTimeFilter,
    ExitNameFilter,
    ExitTimeFilter,
    HoldingTimeFilter,
    NumericFilters,
    RecalculateBalanceCheckbox,
    ResetAllFiltersButton,
    StrategyFilter,
    SymbolFilter,
    useTradeFilter,
} from "../TradeFilter";
import {Segmented} from "@/Components/StrategyEditor/EditorUI";
import SwapFade from "@/Components/Shell/SwapFade";
import {toTimeMs, useFilterActivity} from "../TradeFilter/FilterActivity";
import {AdvPreview, TimeDist} from "../TradeFilter/FilterUI";
import {tip} from "@/Components/Common/Tooltip";
import "@/Components/StrategyEditor/StrategyEditor.css";
import "../TradeFilter/TradeFilter.css";

type Tab = 'basic' | 'time' | 'numeric';

const TABS: { value: Tab; label: string }[] = [
    {value: 'basic', label: '기본 필터'},
    {value: 'time', label: '시간 필터'},
    {value: 'numeric', label: '수치 필터'},
];

// 고급 필터 버튼 요약: 한 종류면 그대로(요일 5 / 7), 여러 종류면 '조건 n개' + 툴팁에 종류별 개수
//   (요일 · 시간은 바로 위 막대에 이미 보이므로 버튼은 짧게)
const summary = (limits: { label: string; n: number; total: number }[]) => {
    const each = limits.map(l => `${l.label} ${l.n} / ${l.total}`);
    return limits.length > 1
        ? {summary: `조건 ${limits.length}개`, summaryTip: tip({t: '고급 필터', d: each.join('\n')})}
        : {summary: each[0] ?? '', summaryTip: undefined};
};

/**
 * 거래 필터 패널 안쪽
 * - 위: 자금 재계산 · 필터 종류 · 모든 필터 초기화 (늘 보임) / 아래: 고른 종류의 필터 (각자 스크롤 위치 유지)
 * - 탭 이름 옆 숫자 = 그 탭에서 지금 거르고 있는 필터 수
 * - 세 탭 모두 계속 그려 둠 (입력 중인 값 · 스크롤 위치가 탭을 오가도 남음)
 * - 목록 · 시각 · 수치마다 거래 수 분포를 함께 보여 줌 (필터 안쪽 금색 · 바깥 회색)
 */
const FilterSection = memo(({timeframe}: { timeframe?: string; variant?: string }) => {
    const [tab, setTab] = useState<Tab>('basic');
    const act = useFilterActivity();
    const {filter} = useTradeFilter();
    const panesRef = useRef<HTMLDivElement>(null);

    const pane = (t: Tab, children: React.ReactNode) => (
        <div className="tf-pane" role="tabpanel" aria-label={TABS.find(x => x.value === t)!.label}
             aria-hidden={tab !== t} inert={tab !== t}>
            {children}
        </div>
    );

    return (
        <div className="tf">
            <div className="tf-top">
                <RecalculateBalanceCheckbox/>
                <div className="tf-tabs">
                    <Segmented
                        value={tab}
                        onChange={setTab}
                        label="필터 종류"
                        options={TABS.map(t => ({
                            ...t,
                            badge: act.tabs[t.value] > 0
                                ? <i className="tf-badge num"
                                     aria-label={`${act.tabs[t.value]}개 적용 중`}>{act.tabs[t.value]}</i>
                                : undefined,
                        }))}
                    />
                    <ResetAllFiltersButton disabled={act.total === 0}/>
                </div>
            </div>

            <SwapFade value={tab} cover="var(--bb-side)"
                      box={() => panesRef.current?.querySelector<HTMLElement>('.tf-pane[aria-hidden="false"]')}/>
            <div ref={panesRef} className="tf-panes">
                {pane('basic', <>
                    <StrategyFilter counts={act.counts.strategies}/>
                    <SymbolFilter counts={act.counts.symbols}/>
                    <EntryNameFilter counts={act.counts.entryNames}/>
                    <ExitNameFilter counts={act.counts.exitNames}/>
                    <EntryDirectionFilter counts={act.counts.entryDirections}/>
                </>)}

                {pane('time', <>
                    <EntryTimeFilter
                        timeframe={timeframe}
                        active={act.time.entry}
                        chart={<TimeDist times={act.dist.entry.times} lo={toTimeMs(filter.entryTimeMin)}
                                         hi={toTimeMs(filter.entryTimeMax)} what="진입"/>}
                    >
                        <AdvPreview week={act.dist.entry.week} hour={act.dist.entry.hour}
                                    days={filter.entryDayOfWeeks} hours={filter.entryHours} what="진입">
                            <AdvancedEntryTimeFilter {...summary(act.advanced.entry)}/>
                        </AdvPreview>
                    </EntryTimeFilter>
                    <ExitTimeFilter
                        timeframe={timeframe}
                        active={act.time.exit}
                        chart={<TimeDist times={act.dist.exit.times} lo={toTimeMs(filter.exitTimeMin)}
                                         hi={toTimeMs(filter.exitTimeMax)} what="청산"/>}
                    >
                        <AdvPreview week={act.dist.exit.week} hour={act.dist.exit.hour}
                                    days={filter.exitDayOfWeeks} hours={filter.exitHours} what="청산">
                            <AdvancedExitTimeFilter {...summary(act.advanced.exit)}/>
                        </AdvPreview>
                    </ExitTimeFilter>
                    <HoldingTimeFilter active={act.time.holding}/>
                </>)}

                {pane('numeric', <NumericFilters/>)}
            </div>
        </div>
    );
});

export default FilterSection;
