import {FilterX} from 'lucide-react';
import NoDataMessage from '@/Components/Common/NoDataMessage';
import ResetIcon from '@/Components/Common/ResetIcon';
import {useTradeData} from './UseTradeFilter';
import {resetAllFilters} from './FilterResetEvent';

// 거래가 없을 때의 빈 화면: 필터가 모두 걸러 낸 것인지, 결과 자체에 거래가 없는 것인지 나눠 안내
export default function NoTradesMessage() {
    const {allTrades} = useTradeData();
    const hasTrades = (allTrades?.length ?? 0) > 1;   // 0번 줄(초기 자금) 말고 거래가 있음

    if (hasTrades) {
        return (
            <NoDataMessage
                message="조건에 맞는 거래가 없습니다"
                description="필터 조건을 바꾸거나 초기화하면 다시 표시됩니다"
                icon={<FilterX size={20} strokeWidth={1.75}/>}
                action={
                    <button type="button" className="bb-btn" onClick={resetAllFilters}>
                        <ResetIcon size={14}/>
                        <span>필터 초기화</span>
                    </button>
                }
            />
        );
    }

    return <NoDataMessage message="거래 내역이 존재하지 않습니다" description="이 백테스팅 결과에는 체결된 거래가 없습니다"/>;
}
