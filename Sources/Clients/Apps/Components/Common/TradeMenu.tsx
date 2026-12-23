import {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {CandlestickChart, Table2} from 'lucide-react';
import {useTradeData} from '@/Components/TradeFilter';
import {TRADE_EVENT, type TradeAsk, type TradeSpot, type TradeTab} from './TradeLink';
import './TradeMenu.css';

/**
 * 거래 메뉴 (앱에 하나만 둠)
 * - 거래 하나를 뜻하는 것(값 · 줄 · 점 · 선)을 누르면 [거래 차트에서 보기 · 거래 내역에서 보기]
 * - 지금 있는 화면은 빼고 보임. 갈 곳이 정해져 있으면(tab) 메뉴 없이 바로 이동
 * - 심볼 · 진입 · 청산 시각은 거래 번호로 여기서 찾음 → 부르는 쪽은 번호만 알면 됨
 */

const EDGE = 8;
const ITEMS: { tab: TradeTab; label: string; Icon: typeof Table2 }[] = [
    {tab: 'Chart', label: '거래 차트에서 보기', Icon: CandlestickChart},
    {tab: 'TradeList', label: '거래 내역에서 보기', Icon: Table2},
];

// 'YYYY-MM-DD HH:MM:SS' → 차트 시각 (초, 적힌 시각 그대로)
const chartTime = (s: unknown) => Date.parse(`${String(s).slice(0, 19).replace(' ', 'T')}Z`) / 1000;

export default function TradeMenuLayer() {
    const {filteredTrades} = useTradeData();
    const [menu, setMenu] = useState<(TradeAsk & { spot: TradeSpot }) | null>(null);
    const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
    const boxRef = useRef<HTMLDivElement | null>(null);

    // 거래 번호 → 심볼 · 진입 · 마지막 청산 (분할 청산 줄은 합침)
    const find = useCallback((no: number): TradeSpot | null => {
        const rows = filteredTrades.filter(t => Number(t["거래 번호"]) === no);
        if (no <= 0 || rows.length === 0) {
            return null;
        }

        return {
            no,
            symbol: String(rows[0]["심볼 이름"]),
            entry: Math.min(...rows.map(t => chartTime(t["진입 시각"]))),
            exit: Math.max(...rows.map(t => chartTime(t["청산 시각"]))),
        };
    }, [filteredTrades]);

    const go = (tab: TradeTab, trade: TradeSpot) => {
        setMenu(null);
        window.dispatchEvent(new CustomEvent('backboard.selectTab', {detail: {tab, config: {trade}}}));
    };

    useEffect(() => {
        const onAsk = (e: Event) => {
            const ask = (e as CustomEvent<TradeAsk>).detail;
            const spot = find(ask.no);
            if (!spot) {
                return;
            }
            if (ask.tab) {
                go(ask.tab, spot);
                return;
            }
            setPos(null);
            setMenu({...ask, spot});
        };
        window.addEventListener(TRADE_EVENT, onAsk);

        return () => window.removeEventListener(TRADE_EVENT, onAsk);
    }, [find]);

    // 열려 있는 동안: 밖을 누르거나 Esc · 스크롤 · 창 크기 변경 · 포커스 이탈이면 닫힘, 위아래 키로 항목 이동
    useEffect(() => {
        if (!menu) {
            return;
        }

        const close = () => setMenu(null);
        const onDown = (e: MouseEvent) => {
            if (!(e.target instanceof Node) || !boxRef.current?.contains(e.target)) {
                close();
            }
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                close();
                menu.from?.focus();
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const items = [...boxRef.current?.querySelectorAll('button') ?? []];
                const at = items.indexOf(document.activeElement as HTMLButtonElement);
                const step = e.key === 'ArrowDown' ? 1 : -1;
                items[at < 0 ? 0 : (at + step + items.length) % items.length]?.focus();
            }
        };
        document.documentElement.dataset.tradeMenu = '';
        document.addEventListener('mousedown', onDown, true);
        document.addEventListener('keydown', onKey, true);
        window.addEventListener('wheel', close, {capture: true, passive: true});
        window.addEventListener('scroll', close, true);
        window.addEventListener('resize', close);
        window.addEventListener('blur', close);

        return () => {
            delete document.documentElement.dataset.tradeMenu;
            document.removeEventListener('mousedown', onDown, true);
            document.removeEventListener('keydown', onKey, true);
            window.removeEventListener('wheel', close, true);
            window.removeEventListener('scroll', close, true);
            window.removeEventListener('resize', close);
            window.removeEventListener('blur', close);
        };
    }, [menu]);

    // 창 밖으로 나가면 커서 반대쪽으로. 키보드로 열었으면 첫 항목부터
    useLayoutEffect(() => {
        const el = boxRef.current;
        if (!menu || !el) {
            return;
        }

        const r = el.getBoundingClientRect();
        setPos({
            left: menu.x + r.width > window.innerWidth - EDGE ? Math.max(EDGE, menu.x - r.width) : menu.x,
            top: menu.y + r.height > window.innerHeight - EDGE ? Math.max(EDGE, menu.y - r.height) : menu.y,
        });
    }, [menu]);
    const placed = pos !== null;
    useEffect(() => {
        if (placed && menu?.from) {
            boxRef.current?.querySelector('button')?.focus();
        }
    }, [placed, menu]);

    return menu && createPortal(
        <div
            ref={boxRef}
            className="bb bb-pop bb-cmenu bb-tmenu"
            role="menu"
            style={{left: pos?.left ?? menu.x, top: pos?.top ?? menu.y, visibility: pos ? 'visible' : 'hidden'}}
            onContextMenu={e => e.preventDefault()}
        >
            <div className="bb-tmenu-h bb-num">
                <b>거래 #{menu.no.toLocaleString('en-US')}</b>
                <span>{menu.spot.symbol}</span>
            </div>
            {ITEMS.filter(i => i.tab !== menu.here).map(({tab, label, Icon}) => (
                <button key={tab} type="button" role="menuitem" className="bb-opt" onClick={() => go(tab, menu.spot)}>
                    <Icon size={16} strokeWidth={1.75} aria-hidden="true"/>
                    <span className="nm">{label}</span>
                </button>
            ))}
        </div>,
        document.body,
    );
}
