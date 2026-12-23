import {symbolHtml} from '@/Components/Common/SymbolName';
import React, {memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from "react"
import {flushSync} from "react-dom";
import {useTradeData} from "@/Components/TradeFilter/UseTradeFilter.ts";
import NoTradesMessage from "@/Components/TradeFilter/NoTradesMessage";
import {commas, fmt, fullValue, lineText, lineTone, SECTIONS, TradeItem} from "./TradeListParts";
import {useLogo} from "@/Contexts/LogoContext";
import {goTrade} from '@/Components/Common/TradeLink';
import "./TradeList.css";

/* =================================================================
   거래 내역 (정렬 카드)
   - 거래 한 건 = 카드 한 장. 왼쪽 거래 정보 + 진입 · 청산 · 강제 청산 · 펀딩 · 손익 · 자금 · 누적 구역 (데이터 항목 순서)
   - 모든 카드가 같은 칸 배치 → 위아래로 비교 가능. 칸 너비는 실제 값 중 가장 긴 것을 재서 정하고 남는 폭은 비율로 나눔
   - 창이 좁으면 모든 카드가 같은 여러 줄 배치로 바뀜 (makeLayout 위 설명). 읽는 순서는 항상 데이터 순서
   - 카드 높이가 고정이라 위치를 계산으로 알 수 있음 → 화면 근처 카드만 그림 (전부 그리면 요소가 수만 개가 되어
     툴팁 하나 뜰 때도 문서 전체를 다시 배치함 — 실측 1천 건에서 요소 하나 넣을 때마다 약 50ms)
     스크롤 중에는 그려 둔 범위를 벗어날 때만 다시 그림 (위아래 여유 900px, 벗어나기 500px 전에 갱신)
   - 카드를 누르면 그 거래 표시 (같은 번호 카드 함께), Esc 해제
   ================================================================= */

interface TradeListProps {
    config: any;
    picked?: { no: number } | null;     // 다른 화면에서 고르고 넘어온 거래
    onArrive?: () => void;              // 그 거래로 옮겼음
}

// 카드 치수 (CSS 와 같음)
const PAD_Y = 12;
const PAD_X = 12;
const TITLE_H = 14;
const TITLE_RULE = 9;           // 제목 아래 여백 8 + 구분선 1
const TITLE_GAP = 8;
const LINE_H = 20;
const LINE_GAP = 4;
const KV_GAP = 16;              // 이름표와 값 사이 최소 간격
const LOGO_W = 24;              // 로고 16 + 간격 8
const BADGE_PAD = 16;           // 배지 좌우 여백
const BADGE_GAP = 6;            // 배지 안 방향 · 레버리지 사이
const ID_GAP = 8;               // 거래 정보 칸: 번호 · 전략, 보유 시간 이름표 · 값 사이
const BANKRUPT_H = 44;
const SEP_H = 1 + 4;            // 줄 사이 구분선 1 + 간격 4
const PAIR_GAP = 12;            // 펀딩 횟수와 금액 사이

const blockH = (lines: number, seps = 0) =>
    PAD_Y * 2 + TITLE_H + TITLE_RULE + TITLE_GAP + lines * LINE_H + (lines - 1) * LINE_GAP + seps * SEP_H;
const secH = (s: typeof SECTIONS[number]) => blockH(s.items.length, s.items.filter(it => it.sep).length);
const START_H = Math.max(...SECTIONS.filter(s => s.start).map(secH));
const AREA: Record<string, string> = {entry: 'en', exit: 'ex', liq: 'lq', fund: 'fd', pnl: 'pn', bal: 'bl', cum: 'cm'};

// 스크롤 영역 안쪽 폭 (스크롤바 · 오른쪽 여백 제외)
const innerWidth = (el: HTMLElement) => {
    const cs = getComputedStyle(el);
    return el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
};

// 카드 배치 (창 폭에 들어가는 것 중 앞의 것):
//  1) 한 줄: 거래 정보 | 진입 | 청산 | 강제 청산 | 펀딩 | 손익 | 자금 | 누적
//  2) 거래 정보도 첫 칸으로 함께 줄바꿈: 4칸 두 줄(빈 칸 없음) → 3칸 세 줄 → 2칸 네 줄 → 1칸 (그래도 좁으면 가로 스크롤)
//     (거래 정보를 세로로 걸친 4칸 두 줄은 아래 줄 끝이 비어 선이 끊겨 보여서 뺌)
// 어느 배치든 읽는 순서(왼쪽 → 오른쪽, 위 → 아래)는 데이터 항목 순서
const GO_W = 8 + 17;           // '거래 차트에서 보기' 버튼 (CSS .tl-go: 앞 여백 8 + 22 − 오른쪽으로 5 나감)
const ID_LINES = 3;             // 심볼 · 방향 배지 · 보유 시간
const ID_EXTRA = 4 + 8;         // 심볼 → 배지 사이 +4, 배지 → 보유 시간 사이 +8 (CSS .tl-dir · .tl-hold)
const STEPS: { k: number; span: boolean }[] = [
    {k: SECTIONS.length, span: true}, {k: 4, span: false}, {k: 3, span: false}, {k: 2, span: false},
    {k: 1, span: false},
];

interface Layout {
    multi: boolean;             // 여러 줄 배치
    cols: string;
    areas: string;
    rows: string;
    areasStart: string;
    min: number;
    height: number;
    rowOf: Record<string, number>;
    colOf: Record<string, number>;
    rowsStart: string;
    startHeight: number;
    fillers: { name: string; row: number; col: number }[];
    startRowOf: Record<string, number>;
}

const makeLayout = (k: number, span: boolean, id: number, sec: Record<string, number>): Layout => {
    // 칸 목록: span 이면 구역만 k개씩 (거래 정보는 맨 왼쪽 세로 칸), 아니면 거래 정보도 첫 칸으로 함께 흐름
    const cells = (span ? [] : [{id: 'id', h: blockH(ID_LINES) + ID_EXTRA, w: id}]).concat(
        SECTIONS.map(s => ({id: s.id, h: secH(s), w: sec[s.id] ?? 0})));
    const lines: typeof cells[] = [];
    for (let i = 0; i < cells.length; i += k) {
        lines.push(cells.slice(i, i + k));
    }
    const colW = Array.from({length: k}, (_, c) => Math.max(0, ...lines.map(l => (l[c] ? l[c].w : 0))));
    const rowH = lines.map((l, r) => Math.max(...l.map(x => x.h)) + (r > 0 ? 1 : 0));
    const rowOf: Record<string, number> = {};
    const colOf: Record<string, number> = {};
    lines.forEach((l, r) => l.forEach((x, c) => {
        rowOf[x.id] = r;
        colOf[x.id] = span ? c + 1 : c;
    }));
    const name = (x?: { id: string }) => (x ? (x.id === 'id' ? 'id' : AREA[x.id]) : '.');
    const area = (l: typeof cells) => `"${span ? 'id ' : ''}${Array.from({length: k}, (_, c) => name(l[c])).join(' ')}"`;
    // 빈 칸(마지막 줄 남는 자리)도 구분선을 이어 그리도록 채움 칸을 둠 (안 두면 선이 끊겨 ㄴ자로 빔)
    const fillers: { name: string; row: number; col: number }[] = [];
    const areaFilled = (l: typeof cells, r: number) => `"${span ? 'id ' : ''}${Array.from({length: k}, (_, c) => {
        if (l[c]) {
            return name(l[c]);
        }
        const n = `f${r}x${c}`;
        fillers.push({name: n, row: r, col: c});
        return n;
    }).join(' ')}"`;

    // 초기 자금 카드: 자금 · 누적만. 한 줄 배치면 같은 자리, 여러 줄이면 오른쪽 끝 칸들에 (칸이 모자라면 줄바꿈)
    const startSecs = SECTIONS.filter(s => s.start);
    const slots = span ? k : k - 1;
    let areasStart: string;
    let startRowH: number[];
    const startRowOf: Record<string, number> = {};
    if (lines.length === 1) {
        areasStart = area(lines[0]);
        startRowH = [START_H];
        startSecs.forEach(s => (startRowOf[s.id] = 0));
    } else if (k === 1) {
        // 한 칸: 거래 정보 아래로 차례대로
        areasStart = ['id', ...startSecs.map(s => AREA[s.id])].map(a => `"${a}"`).join(' ');
        startRowH = [blockH(1), ...startSecs.map(s => secH(s) + 1)];
        startSecs.forEach((s, i) => (startRowOf[s.id] = i + 1));
    } else {
        const sl: typeof startSecs[] = [];
        for (let i = 0; i < startSecs.length; i += slots) {
            sl.push(startSecs.slice(i, i + slots));
        }
        areasStart = sl.map(l => `"id ${Array.from({length: slots}, (_, c) => {
            const j = c - (slots - l.length);
            return j >= 0 ? AREA[l[j].id] : '.';
        }).join(' ')}"`).join(' ');
        startRowH = sl.map((l, r) => Math.max(...l.map(secH)) + (r > 0 ? 1 : 0));
        sl.forEach((l, r) => l.forEach(s => (startRowOf[s.id] = r)));
    }
    const idW = span ? id : 0;
    return {
        multi: lines.length > 1,
        cols: (span ? `${id}px ` : '') + colW.map(w => `minmax(${w}px, ${w}fr)`).join(' '),
        areas: lines.map(areaFilled).join(' '),
        fillers,
        rows: rowH.map(h => `${h}px`).join(' '),
        areasStart,
        min: idW + colW.reduce((a, b) => a + b, 0) + 2,
        height: rowH.reduce((a, b) => a + b, 0) + 2,
        rowOf,
        colOf,
        rowsStart: startRowH.map(h => `${h}px`).join(' '),
        startHeight: startRowH.reduce((a, b) => a + b, 0) + 2,
        startRowOf,
    };
};

const FALLBACK_LAYOUT = makeLayout(SECTIONS.length, true, 0, {});

const cardHeight = (layout: Layout, isStart: boolean) => (isStart ? layout.startHeight : layout.height);

const OVERSCAN = 900;            // 화면 위아래로 미리 그려 두는 폭
const MARGIN = 500;             // 그려 둔 범위 끝에서 이만큼 남으면 다시 그림
const JUMP_PAD = 200;           // 건너뛰는 중에 화면 위아래로 그리는 폭
const GAP = 8;                  // 카드 사이 (같은 거래의 이어진 카드는 0)

// ---------- 카드 안쪽 HTML ----------
// 카드 안 요소가 140개쯤이라 React 로 만들면 (특히 개발 모드) 한 장에 2~3ms → 스크롤바를 끌어 크게 건너뛸 때 버벅임.
// 안쪽은 문자열로 한 번 만들어 거래마다 기억해 두고 그대로 넣음 (겉 상자 · 선택 · 누르기만 React)

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const failedLogos = new Set<string>();      // 불러오기 실패한 로고 → 다음부터 빈 원

// 반올림해 보여 준 값만 전체 값 툴팁 (화면 값과 같으면 툴팁 없음 → 마우스를 올려도 같은 글자가 또 뜨지 않음)
const tipAttr = (row: TradeItem, key: string, config: any): string => {
    const full = fullValue(row, key, config);
    return full ? ` data-tip="${esc(full)}" data-full="${esc(full)}"` : '';
};

interface HtmlCtx {
    layout: Layout;
    config: any;
    initialBalance: number;
    getLogoUrl: (name: string) => string;
}

// 거래 차트에서 보기 (사이드바 거래 차트와 같은 아이콘)
const GO_BTN = '<button type="button" class="tl-go" aria-label="거래 차트에서 보기" data-tip="거래 차트에서 보기">'
    + '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<path d="M9 5v4"/><rect width="4" height="6" x="7" y="9" rx="1"/><path d="M9 15v2"/><path d="M17 3v2"/><rect width="4" height="8" x="15" y="5" rx="1"/><path d="M17 13v3"/><path d="M3 3v16a2 2 0 0 0 2 2h16"/></svg></button>';

const cardHtml = (row: TradeItem, firstOfTrade: boolean, c: HtmlCtx): string => {
    const {layout, config, initialBalance} = c;
    const no = Number(row["거래 번호"]);
    const isStart = no === 0;
    const sym = String(row["심볼 이름"] ?? '');
    const h: string[] = [];

    // 거래 정보 칸
    h.push('<div class="tl-id"><div class="tl-st tl-idt num"><b>#', esc(commas(no)), '</b>');
    if (!isStart) {
        h.push('<span>', esc(firstOfTrade ? String(row["전략 이름"]) : '이어서'), '</span>');
        if (firstOfTrade) {
            h.push(GO_BTN);
        }
    }
    h.push('</div><div class="tl-kv tl-symline">');
    if (isStart) {
        h.push('<span class="tl-logo ph start"></span><b>초기 자금</b>');
    } else {
        h.push(!sym || sym === '-' || failedLogos.has(sym)
            ? '<span class="tl-logo ph"></span>'
            : `<img class="tl-logo" src="${esc(c.getLogoUrl(sym))}" alt="" aria-hidden="true" data-sym="${esc(sym)}">`);
        h.push('<b>', symbolHtml(sym), '</b>');
    }
    h.push('</div>');
    if (!isStart) {
        h.push('<div class="tl-kv tl-dir"><span class="tl-badge ', lineTone(row, "진입 방향", initialBalance), '"><span>',
            esc(fmt(row, "진입 방향", config)), '</span><span class="lv"', tipAttr(row, "레버리지", config), '>', esc(fmt(row, "레버리지", config)), '</span></span></div>',
            '<div class="tl-kv tl-hold"><i>보유 시간</i><span class="v num">', esc(fmt(row, "보유 시간", config)), '</span></div>');
    }
    h.push('</div>');

    // 빈 칸 (일반 카드만)
    if (!isStart) {
        for (const f of layout.fillers) {
            h.push('<div class="tl-fill', f.row > 0 ? ' rn' : '', f.col === 0 ? ' c0' : '', '" style="grid-area:', f.name, '"></div>');
        }
    }

    // 구역들
    for (const s of SECTIONS) {
        const r = isStart ? layout.startRowOf[s.id] ?? 0 : layout.rowOf[s.id];
        h.push('<div class="tl-sec s-', s.id, r > 0 ? ' rn' : '', !isStart && layout.colOf[s.id] === 0 ? ' c0' : '', s.start ? ' keep' : '', '">');
        if (!isStart || s.start) {
            h.push('<div class="tl-st">', esc(s.title), '</div>');
            for (const it of s.items) {
                if (it.sep) {
                    h.push('<div class="tl-hr"></div>');
                }
                if (Array.isArray(it.key)) {
                    // 횟수 · 금액을 각자 칸에 오른쪽 맞춤 → 위아래 줄이 세로셈처럼 맞음
                    const [ck, ak] = it.key;
                    const at = lineTone(row, ak, initialBalance);
                    h.push('<div class="tl-kv"><i>', esc(it.label), '</i><span class="tl-pair"><span class="v num c">', esc(fmt(row, ck, config)),
                        '</span><span class="v num a', at ? ` ${at}` : '', '"', tipAttr(row, ak, config), '>', esc(fmt(row, ak, config)), '</span></span></div>');
                    continue;
                }
                const t = lineTone(row, it.key, initialBalance);
                h.push('<div class="tl-kv"><i>', esc(it.label), '</i><span class="v num', t ? ` ${t}` : '', it.strong ? ' strong' : '', '"',
                    tipAttr(row, it.key, config), '>', esc(lineText(row, it.key, config)), '</span></div>');
            }
        }
        h.push('</div>');
    }
    return h.join('');
};

interface CardProps {
    no: number;
    top: number;
    height: number;
    html: string;
    cls: string;
    onPick: (no: number) => void;
}

const Card = memo(({no, top, height, html, cls, onPick}: CardProps) => (
    <div className={cls} style={{top, height}} onClick={e => ((e.target as Element).closest('.tl-go') ? goTrade(no, 'Chart') : onPick(no))}
         dangerouslySetInnerHTML={{__html: html}}/>
));

export default function TradeList({config, picked, onArrive}: TradeListProps) {
    const {filteredTrades, allTrades, recalculateBalance, hasBankruptcy} = useTradeData()

    // 데이터 준비 (예전과 같음): 자금 재계산 중 파산이면 맨 끝에 파산 행
    //   결과가 나온 그 렌더에서 바로 (예전엔 두 프레임 뒤 + 목록을 흐리게 했다 되돌림)
    const trades = useMemo<TradeItem[]>(() => (
        recalculateBalance && hasBankruptcy
            ? [...filteredTrades, {"거래 번호": -1, __isBankruptRow: true}]
            : filteredTrades
    ), [filteredTrades, recalculateBalance, hasBankruptcy]);

    // 초기 자금 (0번 행의 현재 자금): 자금 색 기준
    const initialBalance = useMemo(() => {
        const start = trades.find(t => t["거래 번호"] === 0);
        return start ? Number(start["현재 자금"]) : 0;
    }, [trades]);

    // ---------- 칸 너비 ----------
    // 구역마다 가장 긴 이름표 · 값을 실제 글꼴로 한 번 잼 (숨은 탭에선 크기가 0이라 보일 때 잼)
    //   전체 거래 기준으로 재서 필터를 바꿔도 칸 너비가 흔들리지 않음 (걸러진 거래는 전체의 일부라 그 안에 들어감)
    //   자금 재계산 중에는 자금 값이 달라지므로 걸러진 거래로 잼
    const measureRows = recalculateBalance ? trades : allTrades;

    const rootRef = useRef<HTMLDivElement | null>(null);
    const measureRef = useRef<HTMLDivElement | null>(null);
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const [widths, setWidths] = useState<{
        id: number;
        sec: Record<string, number>;
        fc: number;
        fa: number
    } | null>(null);
    const [avail, setAvail] = useState(0);
    const [visibleTick, setVisibleTick] = useState(0);

    useEffect(() => {
        const el = rootRef.current;
        const sc = scrollRef.current;
        if (!el || !sc) {
            return;
        }
        let wasVisible = el.offsetParent !== null;
        const ro = new ResizeObserver(() => {
            const vis = el.offsetParent !== null;
            if (vis && !wasVisible) {
                setVisibleTick(t => t + 1);
            }
            wasVisible = vis;
            if (vis) {
                setAvail(innerWidth(sc));
            }
        });
        ro.observe(el);
        ro.observe(sc);
        return () => ro.disconnect();
    }, [trades.length > 0]);

    useLayoutEffect(() => {
        const box = measureRef.current;
        const trades = measureRows;
        if (!box || trades.length === 0 || box.offsetParent === null) {
            return;
        }

        // 항목마다 글자 수가 가장 긴 값 여러 개 (글자 수와 실제 폭이 다를 수 있어 넉넉히; 보유 시간은 한글 · 숫자가 섞여 더 많이) (행이 아주 많으면 고르게 뽑고 끝 300행은 전부)
        const n = trades.length;
        const step = n > 6000 ? Math.ceil(n / 4000) : 1;
        const idx: number[] = [];
        for (let i = 0; i < n; i += step) {
            idx.push(i);
        }
        for (let i = Math.max(0, n - 300); i < n; i++) {
            idx.push(i);
        }
        // 서식 처리는 비싸서 (날짜 등) 원값으로 후보를 먼저 추림: 정수 자릿수 상위 + 원값 글자 수 상위
        const rows = idx.filter(i => !trades[i].__isBankruptRow && trades[i]["거래 번호"] !== 0);
        const intDigits = (v: unknown) => {
            const n = typeof v === 'number' ? v : parseFloat(String(v));
            return isNaN(n) ? 0 : (n < 0 ? 1 : 0) + (Math.abs(n) >= 1 ? Math.floor(Math.log10(Math.abs(n))) + 1 : 1);
        };
        const rawLen = (v: unknown) => (v === undefined || v === null ? 0 : String(v).length);
        // 점수 상위 k 줄 (전체 정렬 없이: 상위 k 개만 들고 감, 같은 점수는 앞 줄 먼저)
        const topBy = (score: (i: number) => number, k: number) => {
            const top: number[] = [];
            const val: number[] = [];
            for (const i of rows) {
                const v = score(i);
                if (top.length === k && v <= val[k - 1]) {
                    continue;
                }
                let j = Math.min(top.length, k - 1);
                if (top.length < k) {
                    top.push(i);
                    val.push(v);
                }
                while (j > 0 && val[j - 1] < v) {
                    top[j] = top[j - 1];
                    val[j] = val[j - 1];
                    j--;
                }
                top[j] = i;
                val[j] = v;
            }
            return top;
        };
        const candidates = (keys: string[]) => {
            if (keys.length === 0) {
                return rows;
            }
            const set = new Set<number>([
                ...topBy(i => keys.reduce((a, k) => a + intDigits(trades[i][k]), 0), 20),
                ...topBy(i => keys.reduce((a, k) => a + rawLen(trades[i][k]), 0), 20),
            ]);
            return Array.from(set);
        };
        const longest = (get: (row: TradeItem) => string, keep = 12, keys: string[] = []) => {
            const out: string[] = [];
            for (const i of candidates(keys)) {
                const row = trades[i];
                const s = get(row);
                if (out.length < keep) {
                    out.push(s);
                    out.sort((a, b) => b.length - a.length);
                } else if (s.length > out[keep - 1].length) {
                    out[keep - 1] = s;
                    out.sort((a, b) => b.length - a.length);
                }
            }
            return out;
        };

        type Part = 'title' | 'label' | 'value' | 'line' | 'cnt' | 'amt';
        const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
        const html: string[] = [];
        const groups: { id: string; part: Part; from: number; to: number }[] = [];
        const add = (id: string, part: Part, cls: string, texts: string[]) => {
            const from = html.length;
            texts.forEach(t => html.push(`<span class="${cls}">${esc(t)}</span>`));
            groups.push({id, part, from, to: html.length});
        };

        // 거래 정보 칸
        add('id', 'line', 'm-idt num', longest(r => `#${commas(Number(r["거래 번호"]))}`, 12, ["거래 번호"]));
        add('id-strat', 'line', 'm-l', longest(r => String(r["전략 이름"])).concat(['이어서']));
        add('id-sym', 'line', 'm-sym', longest(r => String(r["심볼 이름"])).concat(['초기 자금']));
        add('id-badge', 'line', 'm-bd', longest(r => fmt(r, "진입 방향", config)));
        add('id-lev', 'line', 'm-bd', longest(r => fmt(r, "레버리지", config), 12, ["레버리지"]));
        add('id-hold', 'label', 'm-l', ['보유 시간']);
        add('id-hold', 'value', 'm-v num', longest(r => fmt(r, "보유 시간", config), 60));

        for (const s of SECTIONS) {
            add(s.id, 'title', 'm-t', [s.title]);
            add(s.id, 'label', 'm-l', s.items.map(it => it.label));
            for (const it of s.items) {
                if (Array.isArray(it.key)) {
                    const [ck, ak] = it.key;
                    add('pair', 'cnt', 'm-v num', longest(r => fmt(r, ck, config), 12, [ck]));
                    add('pair', 'amt', 'm-v num', longest(r => fmt(r, ak, config), 12, [ak]));
                    continue;
                }
                add(s.id, 'value', it.strong ? 'm-v m-strong num' : 'm-v num', longest(r => lineText(r, it.key, config), 12, [it.key]));
            }
        }
        // 초기 자금 카드 값도 포함
        const start = trades.find(t => t["거래 번호"] === 0);
        if (start) {
            for (const s of SECTIONS.filter(x => x.start)) {
                add(s.id, 'value', 'm-v num', s.items.filter(it => !Array.isArray(it.key)).map(it => lineText(start, it.key, config)));
            }
        }

        box.innerHTML = html.join('');
        const spans = Array.from(box.children) as HTMLElement[];
        const acc: Record<string, Record<Part, number>> = {};
        for (const g of groups) {
            const a = acc[g.id] ?? (acc[g.id] = {title: 0, label: 0, value: 0, line: 0, cnt: 0, amt: 0});
            for (let i = g.from; i < g.to; i++) {
                a[g.part] = Math.max(a[g.part], spans[i].getBoundingClientRect().width);
            }
        }
        box.innerHTML = '';

        const fc = Math.ceil(acc['pair']?.cnt ?? 0);
        const fa = Math.ceil(acc['pair']?.amt ?? 0);
        const sec: Record<string, number> = {};
        for (const s of SECTIONS) {
            const a = acc[s.id];
            const pair = s.items.some(it => Array.isArray(it.key)) ? a.label + KV_GAP + fc + PAIR_GAP + fa : 0;
            // 왼쪽 구분선 1px 포함
            sec[s.id] = Math.ceil(Math.max(a.title, a.label + KV_GAP + a.value, pair) + PAD_X * 2 + 1);
        }
        const id = Math.ceil(Math.max(
            acc['id'].line + ID_GAP + acc['id-strat'].line + GO_W,
            acc['id-sym'].line + LOGO_W,
            acc['id-badge'].line + BADGE_GAP + acc['id-lev'].line + BADGE_PAD,
            acc['id-hold'].label + ID_GAP + acc['id-hold'].value,
        ) + PAD_X * 2);

        setWidths({id, sec, fc, fa});
        if (scrollRef.current) {
            setAvail(innerWidth(scrollRef.current));
        }
    }, [measureRows, config, visibleTick]);

    // 창 폭에 맞는 배치: 들어가는 것 중 줄 수가 가장 적은 것 (다 안 들어가면 가장 좁은 것 + 가로 스크롤)
    const layout = useMemo(() => {
        if (!widths) {
            return null;
        }
        let pick: Layout | null = null;
        for (const st of STEPS) {
            pick = makeLayout(st.k, st.span, widths.id, widths.sec);
            if (pick.min <= avail) {
                break;
            }
        }
        return pick;
    }, [widths, avail]);

    const lay = layout ?? FALLBACK_LAYOUT;

    // ---------- 카드 위치 · 그릴 범위 ----------

    // 카드마다 위쪽 위치 (고정 높이 + 간격). 같은 거래의 이어진 카드는 붙임
    const geo = useMemo(() => {
        const n = trades.length;
        const tops = new Float64Array(n);
        const heights = new Float64Array(n);
        const first = new Uint8Array(n);
        const last = new Uint8Array(n);
        const no = (i: number) => Number(trades[i]["거래 번호"]);
        let y = 0;
        for (let i = 0; i < n; i++) {
            const row = trades[i];
            const prev = i > 0 ? trades[i - 1] : null;
            const next = i + 1 < n ? trades[i + 1] : null;
            first[i] = !prev || prev.__isBankruptRow || no(i - 1) !== no(i) ? 1 : 0;
            last[i] = !next || next.__isBankruptRow || row.__isBankruptRow || no(i + 1) !== no(i) ? 1 : 0;
            tops[i] = y;
            heights[i] = row.__isBankruptRow ? BANKRUPT_H : cardHeight(lay, no(i) === 0);
            y += heights[i] + (last[i] ? GAP : 0);
        }
        return {tops, heights, first, last, total: n > 0 ? y - GAP : 0};
    }, [trades, lay]);

    // y 위치에 걸친 첫 카드 번호
    const indexAt = useCallback((y: number) => {
        const {tops} = geo;
        let lo = 0, hi = tops.length - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (tops[mid] <= y) lo = mid; else hi = mid - 1;
        }
        return Math.max(0, lo);
    }, [geo]);

    // 그려 둔 범위 (px). 스크롤이 범위 끝 MARGIN 안쪽으로 들어오면 그 자리에서 바로 다시 그림 (빈 화면 없음)
    const [win, setWin] = useState({y0: 0, y1: 0});
    // 카드 자리 재사용: 화면을 벗어난 카드의 DOM 을 새로 들어오는 카드가 물려받음 (새로 만들지 않고 글자만 바꿈 → 스크롤바 끌기처럼 크게 건너뛸 때 빠름)
    const listShown = !!allTrades && allTrades.length > 0;
    const slotRef = useRef<Map<number, number>>(new Map());
    const {getLogoUrl} = useLogo();
    const htmlCtx = useMemo<HtmlCtx>(() => ({
        layout: lay,
        config,
        initialBalance,
        getLogoUrl
    }), [lay, config, initialBalance, getLogoUrl]);
    // 거래(행)마다 만든 안쪽 HTML (배치 · 설정 · 로고가 바뀌면 새로)
    const htmlCache = useMemo(() => new WeakMap<TradeItem, Map<number, string>>(), [htmlCtx]);

    // 로고를 못 불러오면 빈 원으로 (img 의 error 는 버블링이 안 돼 잡기 단계에서 받음)
    useEffect(() => {
        const sc = scrollRef.current;
        if (!sc) {
            return;
        }
        const onErr = (e: Event) => {
            const t = e.target;
            if (t instanceof HTMLImageElement && t.classList.contains('tl-logo')) {
                failedLogos.add(t.dataset.sym || '');
                const ph = document.createElement('span');
                ph.className = 'tl-logo ph';
                t.replaceWith(ph);
            }
        };
        sc.addEventListener('error', onErr, true);
        return () => sc.removeEventListener('error', onErr, true);
    }, [listShown]);
    const winRef = useRef(win);
    winRef.current = win;

    // 멀리 건너뛸 때(점프 · 스크롤바 끌기 · 처음)는 보이는 카드만 그리고, 움직임이 멈추면(120ms) 위아래 여유를 채움
    // → 끄는 동안엔 화면에 새로 들어오는 카드만 만들어 프레임마다 일이 적음
    const growRef = useRef<number | null>(null);
    const updateWindow = useCallback((force: boolean, inRender = false) => {
        const sc = scrollRef.current;
        if (!sc) {
            return;
        }
        const top = sc.scrollTop;
        const bottom = top + sc.clientHeight;
        const cur = winRef.current;
        const jumping = growRef.current !== null;
        const set = (w: { y0: number; y1: number }) => {
            winRef.current = w;
            if (inRender) {
                setWin(w);
            } else {
                flushSync(() => setWin(w));
            }
        };
        const grow = () => {
            if (growRef.current !== null) {
                clearTimeout(growRef.current);
            }
            growRef.current = window.setTimeout(() => {
                growRef.current = null;
                const s2 = scrollRef.current;
                if (!s2) {
                    return;
                }
                const t2 = s2.scrollTop;
                const w = {y0: Math.max(0, t2 - OVERSCAN), y1: t2 + s2.clientHeight + OVERSCAN};
                winRef.current = w;
                setWin(w);
            }, 120);
        };

        if (!force && !jumping && top - MARGIN >= cur.y0 && bottom + MARGIN <= cur.y1) {
            return;
        }
        const near = cur.y1 > cur.y0 && cur.y0 <= bottom && cur.y1 >= top;
        if (!force && !jumping && near) {
            set({y0: Math.max(0, top - OVERSCAN), y1: bottom + OVERSCAN});
            return;
        }
        // 건너뛰는 중: 화면이 아직 그려 둔 범위 안이면 그대로, 아니면 화면 + 조금만
        if (force || !(top >= cur.y0 && bottom <= cur.y1)) {
            set({y0: Math.max(0, top - JUMP_PAD), y1: bottom + JUMP_PAD});
        }
        grow();
    }, []);

    // 데이터 · 배치 · 창 크기가 바뀌면 범위 다시 계산
    useLayoutEffect(() => {
        updateWindow(true, true);
    }, [geo, avail, visibleTick, listShown, updateWindow]);

    useEffect(() => {
        const sc = scrollRef.current;
        if (!sc) {
            return;
        }
        const onScroll = () => updateWindow(false);
        const ro = new ResizeObserver(() => updateWindow(false));
        sc.addEventListener('scroll', onScroll, {passive: true});
        ro.observe(sc);
        return () => {
            sc.removeEventListener('scroll', onScroll);
            ro.disconnect();
        };
    }, [listShown, updateWindow]);

    // ---------- 선택 (같은 거래 번호 카드 함께) ----------

    const [selected, setSelected] = useState<number | null>(null);
    const onPick = useCallback((no: number) => setSelected(s => (s === no ? null : no)), []);

    // 필터 · 자금 재계산이 바뀌면 선택 해제 (예전과 같음)
    useEffect(() => {
        setSelected(null);
    }, [filteredTrades, recalculateBalance]);

    // 다른 화면에서 고르고 넘어온 거래: 칸 너비를 재서 배치가 정해지면 화면 가운데로 옮기고 고름
    const arrivedRef = useRef<{ no: number } | null>(null);
    const arriveNoRef = useRef<number | null>(null);
    useLayoutEffect(() => {
        const sc = scrollRef.current;
        if (!picked || arrivedRef.current === picked || !layout || !sc || sc.clientHeight === 0) {
            return;
        }
        arrivedRef.current = picked;
        const from = trades.findIndex(t => Number(t["거래 번호"]) === picked.no);
        if (from < 0) {
            return;
        }
        let to = from;
        while (!geo.last[to]) {
            to++;
        }
        const height = geo.tops[to] + geo.heights[to] - geo.tops[from];
        const list = sc.firstElementChild as HTMLElement;
        sc.scrollTop = list.offsetTop - sc.offsetTop + geo.tops[from] - Math.max(0, (sc.clientHeight - height) / 2);
        arriveNoRef.current = picked.no;
    }, [picked, layout, geo, trades, visibleTick]);
    // (위의 선택 해제보다 뒤에 돌아야 함: 필터가 바뀐 채 처음 넘어와도 선택이 남게)
    useEffect(() => {
        if (arriveNoRef.current !== null) {
            setSelected(arriveNoRef.current);
            arriveNoRef.current = null;
            onArrive?.();
        }
    }, [picked, layout, geo, trades, visibleTick, onArrive]);

    useEffect(() => {
        if (selected === null) {
            return;
        }
        const onKey = (e: KeyboardEvent) => {
            const root = rootRef.current;
            if (e.key !== 'Escape' || !root || root.offsetParent === null || e.defaultPrevented) {
                return;
            }
            const t = e.target;
            if (t instanceof Element && (t.closest('input, textarea, [contenteditable="true"]') || t.closest('.bb-pop'))) {
                return;
            }
            setSelected(null);
        };
        // 카드 밖을 누르면 해제 (스크롤바 누름은 제외)
        const onDown = (e: MouseEvent) => {
            const t = e.target;
            const sc = scrollRef.current;
            if (e.button !== 0 || !(t instanceof Element) || t.closest('.tl-card')) {
                return;
            }
            if (t === sc && (e.offsetX >= sc.clientWidth || e.offsetY >= sc.clientHeight)) {
                return;
            }
            setSelected(null);
        };
        document.addEventListener('keydown', onKey);
        document.addEventListener('mousedown', onDown);
        return () => {
            document.removeEventListener('keydown', onKey);
            document.removeEventListener('mousedown', onDown);
        };
    }, [selected !== null]);

    // ---------- 그리기 ----------

    if (!allTrades || allTrades.length === 0) {
        return <NoTradesMessage/>;
    }


    // 그릴 카드
    const cards: React.ReactNode[] = [];
    if (trades.length > 0 && win.y1 > win.y0) {
        const from = indexAt(win.y0);
        const to = Math.min(indexAt(win.y1), trades.length - 1);
        const prev = slotRef.current;
        const next = new Map<number, number>();
        const used = new Set<number>();
        for (let i = from; i <= to; i++) {
            const s = prev.get(i);
            if (s !== undefined) {
                next.set(i, s);
                used.add(s);
            }
        }
        const free: number[] = [];
        prev.forEach(s => {
            if (!used.has(s)) free.push(s);
        });
        let fresh = 0;
        for (let i = from; i <= to; i++) {
            if (!next.has(i)) {
                let s = free.pop();
                if (s === undefined) {
                    while (used.has(fresh)) fresh++;
                    s = fresh;
                }
                used.add(s);
                next.set(i, s);
            }
        }
        slotRef.current = next;
        for (let i = from; i <= to; i++) {
            const row = trades[i];
            const top = geo.tops[i];
            if (row.__isBankruptRow) {
                cards.push(
                    <div key="bankrupt" className="tl-bankrupt" style={{top, height: BANKRUPT_H}}>
                        <span>파산으로 거래 종료</span>
                    </div>
                );
                continue;
            }
            const no = Number(row["거래 번호"]);
            const first = !!geo.first[i];
            let byRow = htmlCache.get(row);
            if (!byRow) {
                byRow = new Map();
                htmlCache.set(row, byRow);
            }
            const hk = first ? 1 : 0;
            let html = byRow.get(hk);
            if (html === undefined) {
                html = cardHtml(row, first, htmlCtx);
                byRow.set(hk, html);
            }
            let cls = lay.multi ? 'tl-card multi' : 'tl-card';
            if (no === 0) cls += ' start';
            if (!first) cls += ' cont';
            if (!geo.last[i]) cls += ' more';
            if (selected === no) cls += ' sel';
            cards.push(
                <Card key={next.get(i)} no={no} top={top} height={geo.heights[i]} html={html} cls={cls}
                      onPick={onPick}/>
            );
        }
    }

    const vars = layout ? {
        '--tl-cols': layout.cols,
        '--tl-min': `${layout.min}px`,
        '--tl-areas': layout.areas,
        '--tl-rows': layout.rows,
        '--tl-areas-s': layout.areasStart,
        '--tl-rows-s': layout.rowsStart,
        '--tl-fc': `${widths?.fc ?? 0}px`,
        '--tl-fa': `${widths?.fa ?? 0}px`,
    } as React.CSSProperties : undefined;

    return (
        <div className="tl-root" ref={rootRef}>
            <div className="tl-page">
                <div className="tl-scroll" ref={scrollRef}>
                    <div className="tl-list"
                         style={{...vars, height: geo.total, visibility: layout ? 'visible' : 'hidden'}}>
                        {cards}
                    </div>
                </div>

                <div className="tl-measure" ref={measureRef} aria-hidden="true"/>
            </div>
        </div>
    );
}
