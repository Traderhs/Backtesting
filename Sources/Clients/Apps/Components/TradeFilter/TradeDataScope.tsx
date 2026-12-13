import React, {useDeferredValue} from "react";
import {TradeDataContext} from "./TradeFilterContext";
import {useTradeData} from "./UseTradeFilter";

/**
 * 화면 하나의 필터 결과 범위
 * - 보이는 화면: 결과를 바로 받음 (클릭한 그 프레임에 같이 그림)
 * - 숨은 화면: 결과를 한 박자 늦게 받음 (React useDeferredValue) → 클릭한 프레임엔 보이는 것만 그리고,
 *   숨은 화면은 그다음 쉬는 틈에 끊어서 다시 그림. 그 화면으로 넘어올 때쯤엔 이미 새 결과
 */
export default function TradeDataScope({deferred, children}: { deferred: boolean; children: React.ReactNode }) {
    const data = useTradeData();
    const late = useDeferredValue(data);

    return (
        <TradeDataContext.Provider value={deferred ? late : data}>
            {children}
        </TradeDataContext.Provider>
    );
}
