import type React from 'react';

// 거래 하나로 이동: 화면 어디서든 거래 번호만으로 거래 메뉴를 열거나 그 화면으로 바로 감 (받는 쪽: TradeMenu.tsx)

export type TradeTab = 'Chart' | 'TradeList';

// 이동할 거래 (시각은 차트 시각, 초)
export interface TradeSpot {
    no: number;
    symbol: string;
    entry: number;
    exit: number;
}

export interface TradeAsk {
    no: number;
    x: number;
    y: number;
    here?: TradeTab;        // 지금 있는 화면 (메뉴에서 뺌)
    tab?: TradeTab;         // 정해진 갈 곳 (메뉴 없이 바로)
    from?: HTMLElement;     // 키보드로 연 자리 (Esc 로 돌아감)
}

export const TRADE_EVENT = 'backboard.trade';

const ask = (detail: TradeAsk) => window.dispatchEvent(new CustomEvent(TRADE_EVENT, {detail}));

export const openTradeMenu = (no: number, x: number, y: number, here?: TradeTab, from?: HTMLElement) =>
    ask({no, x, y, here, from});

export const goTrade = (no: number, tab: TradeTab) => ask({no, x: 0, y: 0, tab});

/**
 * 차트에서 끌지 않고 눌렀을 때만 (끌어 옮긴 뒤 떼는 것은 클릭이 아님). 정리 함수를 돌려줌
 */
export const onStillClick = (el: HTMLElement, run: (e: MouseEvent) => void) => {
    let x = 0, y = 0;
    const onDown = (e: MouseEvent) => {
        x = e.clientX;
        y = e.clientY;
    };
    const onClick = (e: MouseEvent) => {
        if (e.button === 0 && Math.hypot(e.clientX - x, e.clientY - y) < 4 && e.target instanceof HTMLCanvasElement) {
            run(e);
        }
    };
    el.addEventListener('mousedown', onDown, true);
    el.addEventListener('click', onClick);

    return () => {
        el.removeEventListener('mousedown', onDown, true);
        el.removeEventListener('click', onClick);
    };
};

/**
 * 거래 하나를 뜻하는 값 · 줄에 다는 속성 (번호가 없으면 아무것도 달지 않음)
 * - 글자를 끌어 고른 직후의 클릭은 무시. 키보드는 Enter · 스페이스
 */
export const tradeLink = (no: number | undefined, className = '') => (no ? {
    className: `${className} bb-go`.trim(),
    role: 'button',
    tabIndex: 0,
    'data-tip': `거래 #${no.toLocaleString('en-US')} · 클릭해서 이동`,
    onClick: (e: React.MouseEvent) => {
        if (!window.getSelection()?.toString()) {
            openTradeMenu(no, e.clientX, e.clientY);
        }
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            const r = e.currentTarget.getBoundingClientRect();
            openTradeMenu(no, r.left, r.bottom + 6, undefined, e.currentTarget);
        }
    },
} : {className: className || undefined});
