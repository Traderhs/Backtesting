import {SymbolName} from '@/Components/Common/SymbolName';
import {memo, useEffect, useMemo} from 'react';
import {ChevronDown} from 'lucide-react';
import {useLogo} from '@/Contexts/LogoContext';
import {useTradeData} from '@/Components/TradeFilter';
import Dropdown from '@/Components/Shell/Dropdown';

// 백테스팅 설정의 심볼 하나
export interface SymbolConfig {
    "심볼 이름": string;
    [key: string]: unknown;
}

// 심볼 설정 → 차트 설정 (기존 사이드바 심볼 클릭과 같은 값)
export const symbolChartConfig = (sym: any) => ({
    symbol: sym["심볼 이름"],
    timeframe: sym["트레이딩 바 데이터"]["타임프레임"],
    priceStep: sym["거래소 정보"]["가격 최소 단위"],
    pricePrecision: sym["거래소 정보"]["가격 소수점 정밀도"],
});

export const SymbolLogo = memo(({name}: { name: string }) => {
    const {getLogoUrl} = useLogo();

    return (
        <img className="logo" src={getLogoUrl(name)} alt=""
             onError={(e) => {
                 (e.target as HTMLImageElement).src = "/Logos/USDT.png";
             }}/>
    );
});

/**
 * 거래 차트 심볼 선택: 차트 좌상단 심볼 이름 자리에 놓는 공용 드롭다운 (전략 에디터의 전략 선택과 같음)
 * - 머리: 로고 · 심볼 이름 · 필터 결과 거래 수 · 화살표 / 목록: 로고 · 이름 · 거래 수
 * - 선택 동작은 예전 탭과 같음: 차트 로딩 중엔 열리지 않음, 같은 심볼 재선택 무시
 * - 전환은 앱 공통 탭 전환 요청(backboard.selectTab)으로 보냄 (사이드바 심볼 클릭과 같은 경로)
 */
export function SymbolPicker({symbols, activeSymbol, busy}: {
    symbols: any[];
    activeSymbol: string;
    busy?: boolean;
}) {
    const {filteredTrades} = useTradeData();

    // 심볼별 거래 수 (현재 필터 결과 기준, 0번 행 제외)
    const countBySymbol = useMemo(() => {
        const m: Record<string, number> = {};

        for (const t of filteredTrades || []) {
            if (Number(t["거래 번호"]) === 0) {
                continue;
            }

            const s = String(t["심볼 이름"]);
            m[s] = (m[s] || 0) + 1;
        }

        return m;
    }, [filteredTrades]);

    const count = (name: string) => `${(countBySymbol[name] || 0).toLocaleString('en-US')}건`;
    const names: string[] = symbols.map((s: any) => s["심볼 이름"]);
    const listNames = names;

    // 목록 로고는 열기 전에 미리 받아 둠 (처음 열 때 기본 로고로 그렸다가 바뀌며 깜박이지 않게)
    //   그리면서 받는 경로라 화면 전체 로딩 표시는 켜지 않음. 이미 받았거나 받는 중이면 건너뜀
    const {getLogoUrl} = useLogo();
    const listKey = listNames.join(',');
    useEffect(() => {
        listKey.split(',').forEach(name => name && getLogoUrl(name));
    }, [listKey, getLogoUrl]);

    return (
        <Dropdown
            className="bb-sym-pick"
            triggerClassName="bb-sym-trigger"
            listClassName="bb-sym-list"
            ariaLabel="심볼 선택"
            value={activeSymbol}
            busy={busy}
            options={listNames.map(name => ({
                value: name,
                label: (
                    <>
                        <SymbolLogo name={name}/>
                        <span className="sym"><SymbolName symbol={name}/></span>
                        <span className="cnt bb-num">{count(name)}</span>
                    </>
                )
            }))}
            onChange={(name) => {
                const i = names.indexOf(name);
                if (busy || i < 0 || name === activeSymbol) {
                    return;
                }

                window.dispatchEvent(new CustomEvent('backboard.selectTab', {
                    detail: {tab: 'Chart', config: symbolChartConfig(symbols[i])}
                }));
            }}
            renderTrigger={(open) => (
                <>
                    <SymbolLogo name={activeSymbol}/>
                    <span className="sym"><SymbolName symbol={activeSymbol}/></span>
                    <span className="cnt bb-num">{count(activeSymbol)}</span>
                    <ChevronDown size={16} strokeWidth={1.75} className={`chev ${open ? 'up' : ''}`} aria-hidden="true"/>
                </>
            )}
        />
    );
}
