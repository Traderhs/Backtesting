import './SymbolName.css';

/**
 * 심볼 이름 표기 (앱 공통): 기초 자산은 그 자리 글자 그대로, 뒤의 페어는 흐리게 (BTC + USDT)
 */

const QUOTE = /(?:USDT|USDC|FDUSD|BUSD|TUSD|USD|BTC|ETH|BNB|SOL|KRW|JPY|EUR|GBP|TRY)$/;

// 이름을 기초 자산 · 페어로 나눔. 페어를 모르면 페어는 빈 글자
export const splitSymbol = (symbol: string): [string, string] => {
    const m = symbol.match(QUOTE);
    return m && m.index ? [symbol.slice(0, m.index), m[0]] : [symbol, ''];
};

// parts: 사용자가 추가한 페어처럼 따로 나눠 둔 이름
export function SymbolName({symbol, parts}: { symbol: string; parts?: [string, string] }) {
    const [base, quote] = parts ?? splitSymbol(symbol);
    return <>{base}{quote && <span className="bb-quote">{quote}</span>}</>;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// 글자로 HTML을 만드는 곳(거래 내역 카드 · 차트 툴팁)용
export const symbolHtml = (symbol: string) => {
    const [base, quote] = splitSymbol(symbol);
    return esc(base) + (quote ? `<span class="bb-quote">${esc(quote)}</span>` : '');
};
