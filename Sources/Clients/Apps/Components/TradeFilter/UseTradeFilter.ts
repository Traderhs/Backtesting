import {useContext} from "react";
import {
    TradeDataContext,
    TradeDataContextType,
    TradeFilterContext,
    TradeFilterContextType,
    TradeFilterPanelContext,
    TradeFilterPanelContextType
} from "./TradeFilterContext";

export const useTradeFilter = (): TradeFilterContextType => {
    const context = useContext(TradeFilterContext);

    if (context === undefined) {
        throw new Error("useTradeFilter must be used within a TradeFilterProvider");
    }

    return context;
};

// 필터 결과만 (필터 입력이 바뀌어도 결과가 같으면 다시 그리지 않음)
export const useTradeData = (): TradeDataContextType => {
    const context = useContext(TradeDataContext);

    if (context === undefined) {
        throw new Error("useTradeData must be used within a TradeFilterProvider");
    }

    return context;
};

// 필터 패널 열림 상태만
export const useTradeFilterPanel = (): TradeFilterPanelContextType => {
    const context = useContext(TradeFilterPanelContext);

    if (context === undefined) {
        throw new Error("useTradeFilterPanel must be used within a TradeFilterProvider");
    }

    return context;
};
