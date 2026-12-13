import React, {useContext} from "react";
import {TradeFilterContext} from "./TradeFilterContext";
import {Info} from "lucide-react";
import {SwitchRow} from "@/Components/StrategyEditor/EditorUI";
import {tip} from "@/Components/Common/Tooltip";

// 자금 재계산 켜기/끄기 (사이드바 스위치와 필터 패널이 같은 규칙을 쓰도록 분리)
// 켤 때는 보유 심볼 수 필터를 비운다 (재계산 시 의미가 없음)
export const setRecalculateBalance = (
    setFilter: React.Dispatch<React.SetStateAction<any>>,
    next: boolean
) => {
    if (next) {
        setFilter((prevFilter: any) => ({
            ...prevFilter,
            recalculateBalance: next,
            heldSymbolsCountMin: undefined,
            heldSymbolsCountMax: undefined
        }));
    } else {
        setFilter((prevFilter: any) => ({
            ...prevFilter,
            recalculateBalance: next
        }));
    }
};

const RECALC_TIP = tip({
    t: '자금 재계산',
    d: '켜면 걸러진 거래만으로 자금 흐름을 처음부터 다시 계산합니다\n거래마다 진입 시점 자금 대비 손익 비율은 그대로 둡니다',
    fl: '대상',
    f: '거래 번호 · 수량 · 수수료 · 펀딩비 · 손익\n현재 자금 · 최고 자금 · 드로우다운 · 누적 손익',
    n: '자금 규모에 따라 베팅 비중이 바뀌는 전략은 실제 결과와 차이가 큽니다\n자금이 0 아래로 떨어지면 그 뒤 거래는 빠집니다\n켜져 있는 동안 보유 심볼 수 필터는 쓸 수 없습니다',
});

// 자금 재계산 켜기/끄기 줄 (필터 패널 맨 위)
const RecalculateBalanceButton: React.FC = () => {
    const context = useContext(TradeFilterContext);

    if (!context) {
        throw new Error("RecalculateBalanceButton must be used within a TradeFilterProvider");
    }

    const {setFilter, filter} = context;

    return (
        <div className="tf-recalc">
            <SwitchRow
                checked={Boolean(filter.recalculateBalance)}
                onChange={next => setRecalculateBalance(setFilter, next)}
                extra={
                    <span
                        className="tf-recalc-info"
                        data-tip={RECALC_TIP}
                        data-tip-align="start"
                    >
                        <Info size={14} strokeWidth={1.75} aria-label="자금 재계산 설명"/>
                    </span>
                }
            >
                자금 재계산
            </SwitchRow>
        </div>
    );
};

export default RecalculateBalanceButton;
