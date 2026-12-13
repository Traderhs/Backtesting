import {splitSymbol} from '@/Components/Common/SymbolName';
import React, {useLayoutEffect, useState} from 'react';
import {useLogo} from '@/Contexts/LogoContext';
import './LogLine.css';

/* 로그 한 줄 (전략 에디터 로그 · 백테스팅 로그가 같은 부품을 씀)
   - 시:분:초 · 레벨(점 + 글자) · 메시지 · 파일. 긴 메시지는 자르지 않고 다음 줄로 넘김
   - 메시지 안의 값은 종류마다 다르게 보임
       심볼       로고 + 흰 글자 칩          주문 이름    청록 칩          방향 [매수] · [매도]  초록 · 빨강 칩
       숫자 · 금액  바탕 없이 밝고 굵은 글자     시각 · 기간   회색 칩          경로       파랑 칩
       그 밖의 이름 (전략 · 지표)  금색 칩
     주문 이름은 전략이 마음대로 짓는 글자라 이름을 보고 방향을 짐작하지 않음. 방향 색은 엔진이 '방향' 이라고 적은 값에만
   - 넘치면 '(' 앞에서 먼저 줄을 바꾸고, 그래도 길면 ' | ' 항목 단위로
   - 검색어가 있으면 일치 부분을 <mark> 로 (영문 대소문자 무시) */

const DT = String.raw`\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}`;
// 대괄호 밖의 숫자: -$1,234.56 · 0.01% · 13x (글자나 시각의 일부는 제외)
const NUM = String.raw`(?<![\w.,:/$가-힣-])-?\$?\d+(?:,\d{3})*(?:\.\d+)?[%x]?(?![\w:/가-힣]|[.,]\d)`;
const TOKEN = new RegExp(String.raw`\[(${DT} - ${DT})\]|\[(${DT})\]|\[([^\]]+)\]|(${DT})|(${NUM})|( \| )|([()])`, 'g');

const SYMBOL = /^([A-Z0-9]{2,}(?:USDT|USDC|FDUSD|BUSD|TUSD|USD|BTC|ETH|BNB|EUR|GBP|TRY|KRW))( \d+[smhdwM])?$/;
const NUMBER = /^(?:-?\$?\d[\d,]*(?:\.\d+)?[%x]?|-?nan|-?inf|미추정)$/i;
const PATH = /^[A-Za-z]:[\\/]|^\.{0,2}[\\/]|[\\/][^\\/]*\.\w+$/;
const ORDER_TYPE = /(?:시장가|지정가|MIT|LIT|트레일링|진입 주문) $/;

type Kind = 'num' | 'symbol' | 'order' | 'liq' | 'buy' | 'sell' | 'path' | 'name' | 'dt' | 'bar' | 'open' | 'close' | 'text';

// 대괄호 값의 종류. before = 바로 앞 글자, afterSymbol = 맨 앞 심볼 바로 뒤인지
const kindOf = (text: string, before: string, afterSymbol: boolean): Kind => {
    // 엔진이 정한 이름 (OrderHandler 강제 청산)
    if (text === '강제 청산 (마진 부족)' || text === '강제 청산 (청산가)') {
        return 'liq';
    }
    // 주문 종류 바로 뒤는 무엇이 적혀 있든 주문 이름
    if (ORDER_TYPE.test(before)) {
        return 'order';
    }
    if (before.endsWith('방향 ') && (text === '매수' || text === '매도')) {
        return text === '매수' ? 'buy' : 'sell';
    }
    if (NUMBER.test(text) || /^\d+\/\d+$/.test(text)) {
        return 'num';
    }
    if (SYMBOL.test(text)) {
        return 'symbol';
    }
    if (PATH.test(text)) {
        return 'path';
    }
    return afterSymbol ? 'order' : 'name';
};

interface Token {
    kind: Kind
    text: string    // 화면에 보이는 글자
}

// 메시지 → 보이는 조각들
const tokenize = (raw: string): Token[] => {
    // 예전 한 줄 텍스트 형식의 구분자(' | ') 접두사는 열로 나뉜 지금 필요 없음
    const message = raw.replace(/^ ?\| ?/, '');
    const out: Token[] = [];
    let last = 0;
    for (const m of message.matchAll(TOKEN)) {
        const at = m.index ?? 0;
        if (at > last) {
            out.push({kind: 'text', text: message.slice(last, at)});
        }
        const before = message.slice(Math.max(0, at - 8), at);
        const [, range, bdt, value, dt, n, bar, paren] = m;
        if (value !== undefined) {
            const afterSymbol = out.length === 2 && out[0].kind === 'symbol' && !out[0].text.includes(' ') && out[1].text === ' ';
            out.push({kind: kindOf(value, before, afterSymbol), text: value});
        } else if (n !== undefined) {
            out.push({kind: 'num', text: n});
        } else if (bar !== undefined) {
            out.push({kind: 'bar', text: bar});
        } else if (paren !== undefined) {
            // 띄어 쓴 괄호만 묶음으로 봄 ('이(가)' 같은 조사는 그대로)
            const open = paren === '(' && (at === 0 || message[at - 1] === ' ');
            out.push({kind: open ? 'open' : paren === ')' ? 'close' : 'text', text: paren});
        } else {
            out.push({kind: 'dt', text: range ? range.replace(' - ', ' → ') : bdt ?? dt ?? ''});
        }
        last = at + m[0].length;
    }
    if (last < message.length) {
        out.push({kind: 'text', text: message.slice(last)});
    }
    return out;
};

// 검색어 → 정규식 (없으면 null). 대괄호는 화면에 없으므로 뺌
export const makeMatcher = (q: string) => {
    const word = q.replace(/[[\]]/g, '');
    return word ? new RegExp(word.replace(/[.*+?^${}()|\\]/g, '\\$&'), 'gi') : null;
};

type Range = [number, number];
const rangesOf = (text: string, re: RegExp | null): Range[] =>
    re ? [...text.matchAll(re)].map(m => [m.index ?? 0, (m.index ?? 0) + m[0].length]) : [];

// text(전체 글자에서 base 부터)의 일치 부분을 <mark> 로. 일치가 여러 조각에 걸쳐 있으면 조각마다 나눠 칠함
const paint = (text: string, base: number, ranges: Range[]): React.ReactNode => {
    const out: React.ReactNode[] = [];
    let last = 0;
    for (const [a, b] of ranges) {
        const s = Math.max(0, a - base);
        const e = Math.min(text.length, b - base);
        if (s < e) {
            if (s > last) {
                out.push(text.slice(last, s));
            }
            const part = text.slice(s, e);
            // 칩 사이의 공백만 남은 조각은 칠하지 않음
            out.push(part.trim() ? <mark key={s}>{part}</mark> : part);
            last = e;
        }
    }
    if (out.length === 0) {
        return text;
    }
    out.push(text.slice(last));
    return out;
};
const highlight = (text: string, re: RegExp | null) => paint(text, 0, rangesOf(text, re));

// 심볼 로고 (로그 칩 · 거래 필터 목록이 같이 씀)
export const SymbolLogo: React.FC<{ symbol: string; className?: string }> = ({symbol, className = 'se-log-logo'}) => {
    const {getLogoUrl} = useLogo();
    const [url, setUrl] = useState<string | null>(null);
    const [failed, setFailed] = useState(false);
    // 화면에 칠하기 전에 채움 (이미 받은 로고가 스크롤할 때 빈 원으로 비치지 않게)
    useLayoutEffect(() => {
        setUrl(getLogoUrl(symbol));
    }, [getLogoUrl, symbol]);
    return url && !failed
        ? <img className={className} src={url} alt="" aria-hidden="true" onError={() => setFailed(true)}/>
        : <span className={`${className} ph`} aria-hidden="true"/>;
};

// 심볼 칩 글자: 'BTC' + 흐린 'USDT' (+ ' 1d')
const symbolText = (text: string, at: number, ranges: Range[]) => {
    const [name, tf] = text.split(' ');
    const [base, quote] = splitSymbol(name);
    return (
        <>
            {paint(base, at, ranges)}
            {quote && <span className="bb-quote">{paint(quote, at + base.length, ranges)}</span>}
            {tf && paint(` ${tf}`, at + name.length, ranges)}
        </>
    );
};

// 줄바꿈 묶음: ' | ' 로 나뉜 항목들. 항목이 하나면 묶지 않음
interface Group {
    parts: React.ReactNode[]
    cur: React.ReactNode[]
}

const closeGroup = (g: Group, key: number): React.ReactNode[] =>
    g.parts.length === 0 ? g.cur : [...g.parts, <span key={key} className="se-log-part">{g.cur}</span>];

const renderMessage = (raw: string, re: RegExp | null) => {
    const tokens = tokenize(raw);
    const ranges = rangesOf(re ? tokens.map(t => t.text).join('') : '', re);
    // 괄호마다 묶음을 쌓음
    const stack: Group[] = [{parts: [], cur: []}];
    let base = 0;
    let key = 0;

    const endParen = () => {
        const g = stack.pop() as Group;
        stack[stack.length - 1].cur.push(<span key={key++} className="se-log-paren">{closeGroup(g, key++)}</span>);
    };

    tokens.forEach(({kind, text}, i) => {
        // 구분 기호 뒤 공백은 항목 사이 줄바꿈 자리라 따로 둠
        const at = base;
        const body = paint(kind === 'bar' ? ' |' : text, base, ranges);
        base += text.length;
        if (kind === 'open') {
            stack.push({parts: [], cur: []});
        }
        const g = stack[stack.length - 1];
        if (kind === 'text' || kind === 'open' || kind === 'close') {
            g.cur.push(<React.Fragment key={key++}>{body}</React.Fragment>);
        } else if (kind === 'num') {
            g.cur.push(<span key={key++} className={`se-log-num${text.startsWith('-$') ? ' neg' : ''}`}>{body}</span>);
        } else if (kind === 'bar') {
            // 구분 기호는 앞 항목 끝에 붙임
            g.cur.push(<span key={key++} className="se-log-bar">{body}</span>);
            g.parts.push(<span key={key++} className="se-log-part">{g.cur}</span>, ' ');
            g.cur = [];
        } else {
            g.cur.push(
                <span key={key++} className={`se-log-chip ${kind}${i === 0 ? ' lead' : ''}`}>
                    {kind === 'symbol' && <SymbolLogo symbol={text.split(' ')[0]}/>}
                    {kind === 'symbol' ? symbolText(text, at, ranges) : body}
                </span>,
            );
        }
        if (kind === 'close' && stack.length > 1) {
            endParen();
        }
    });
    while (stack.length > 1) {
        endParen();
    }
    return closeGroup(stack[0], key);
};

interface LogLineProps {
    level: string
    message: string
    timestamp?: string | null
    file?: string | null
    re?: RegExp | null
    className?: string
}

// 값이 그대로면 다시 그리지 않음
export const LogLine = React.memo(function LogLine({level, message, timestamp, file, re = null, className = ''}: LogLineProps) {
    const lv = level.toLowerCase();
    const ts = timestamp || '';
    const time = ts.includes(' ') ? ts.slice(ts.indexOf(' ') + 1) : ts;
    return (
        <div className={`se-log-row ${lv} ${className}`}>
            <span className="se-log-time num" data-tip={ts || undefined}>{highlight(time, re)}</span>
            <span className={`se-log-lv ${lv}`}>{level && <i aria-hidden="true"/>}{highlight(level, re)}</span>
            <span className="se-log-msg">{renderMessage(message, re)}</span>
            <span className="se-log-file">{highlight(file || '', re)}</span>
        </div>
    );
});
