import {useMemo} from 'react';
import {Filter, X} from 'lucide-react';
import FilterSection from '@/Components/Sidebar/FilterSection';
import {ResetAllFiltersButton, useTradeData} from '@/Components/TradeFilter';
import {useFilterActivity} from '@/Components/TradeFilter/FilterActivity';
import {tip} from '@/Components/Common/Tooltip';
import {compactUsd, fullUsd, tradeCount} from './nav';

const MDD_TIP = tip({
    t: 'MDD',
    d: '직전 고점 대비 자금이 가장 크게 줄어든 비율\n성과 지표 화면의 MDD 와 같은 값',
    f: '최대(1 − 현재 자금 ÷ 직전 고점 자금)',
    n: '자금 재계산을 끄면 원래 백테스팅의 자금 흐름 기준',
});

// 오른쪽 거래 필터 패널: 머리(이름 · 초기화 · 닫기) + 필터(FilterSection) + 꼬리(결과 건수 · 순손익 · MDD)
export default function FilterPanel({timeframe, hidden, onClose}: { timeframe?: string, hidden?: boolean, onClose: () => void }) {
    const {allTrades, filteredTrades} = useTradeData();

    const {total: activeCount} = useFilterActivity();

    const shown = tradeCount(filteredTrades);
    const total = tradeCount(allTrades);

    const net = useMemo(() => (filteredTrades || []).reduce((a, t) =>
        Number(t["거래 번호"]) === 0 ? a : a + (Number(t["순손익"]) || 0), 0), [filteredTrades]);

    // MDD: 성과 지표와 같은 정의 (마지막 거래 줄의 최고 드로우다운)
    const last = filteredTrades && filteredTrades.length > 1 ? filteredTrades[filteredTrades.length - 1] : null;
    const mdd = last ? Number(last["최고 드로우다운"]) || 0 : NaN;

    return (
        <aside className="bb bb-fpanel" aria-label="거래 필터" hidden={hidden} style={hidden ? {display: 'none'} : undefined}>
            <div className="bb-fpanel-head">
                <Filter size={15} color="#e9b84e"/>
                <h2>거래 필터</h2>
                <span className="bb-sp"/>
                <ResetAllFiltersButton disabled={activeCount === 0}/>
                <button type="button" className="bb-ib" aria-label="필터 패널 닫기" data-tip="닫기" onClick={onClose}>
                    <X size={15}/>
                </button>
            </div>

            <div className="bb-fpanel-body">
                <FilterSection timeframe={timeframe} variant="panel"/>
            </div>

            {/* 결과 요약은 여기 한 곳에만 (상단바에는 거르는 중 표시 점만) — 결과 · 순손익(가운데) · MDD */}
            <div className="bb-fpanel-foot tf-foot">
                <div className="tf-stat">
                    <span className="k">결과</span>
                    <span className="v bb-num">
                        <b>{shown.toLocaleString('en-US')}</b>
                        {shown < total && ` / ${total.toLocaleString('en-US')}`}
                        건
                    </span>
                </div>
                <div className="tf-stat c">
                    <span className="k">순손익</span>
                    <b className={`v bb-num ${net > 0 ? 'bb-up' : net < 0 ? 'bb-dn' : ''}`}
                       data-full={fullUsd(net)} data-tip={fullUsd(net) !== compactUsd(net) ? fullUsd(net) : undefined}>{compactUsd(net)}</b>
                </div>
                <div className="tf-stat r">
                    <span className="k" data-tip={MDD_TIP}>MDD</span>
                    <b className={`v bb-num ${!isFinite(mdd) ? '' : mdd > 0 ? 'bb-dn' : 'bb-up'}`}>{isFinite(mdd) ? `${mdd.toFixed(2)}%` : '-'}</b>
                </div>
            </div>
            {/* 화면 전환으로 패널이 들어오고 빠질 때 덮는 바탕색 덮개 (App 의 전환 루프가 씀) */}
            <div className="bb-xfade" aria-hidden="true"/>
        </aside>
    );
}
