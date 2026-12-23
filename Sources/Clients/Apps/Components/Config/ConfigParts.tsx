import {SymbolName} from '@/Components/Common/SymbolName';
import {memo, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import type {KeyboardEvent, ReactNode, RefObject} from 'react';
import {PrismLight as SyntaxHighlighter} from 'react-syntax-highlighter';
import cpp from 'react-syntax-highlighter/dist/esm/languages/prism/cpp';
import {useLogo} from '@/Contexts/LogoContext';
import Dropdown from '@/Components/Shell/Dropdown';
import {useFloat} from '@/Components/Shell/useFloat';
import SlideMark from '@/Components/Shell/SlideMark';
import SwapFade from '@/Components/Shell/SwapFade';
import {ArrowRight, Check, ChevronDown, Copy, Download} from 'lucide-react';
import {formatDuration, parseDate} from '../Performance/Utils';

SyntaxHighlighter.registerLanguage('cpp', cpp);

/* =================================================================
   백테스팅 설정 · 오른쪽 상세 화면들
   - 엔진 설정 · 검사 · 심볼(바 데이터 · 거래소 정보 · 펀딩 · 레버리지) · 전략 · 지표
   - 값은 config.json 에 있는 그대로 (전체 자릿수). 복사는 앱 공통(ValueCopy)
   ================================================================= */

/* ---------- 데이터 ---------- */

export interface BarData {
    kind: string
    timeframe: string
    start: string
    end: string
    count: number
    missingCount: number
    missingTimes: string[]
    path: string
}

export interface Bracket {
    num: number
    minNotional: number
    maxNotional: number
    maxLeverage: number
    maintMarginRatio: number
    maintAmount: number
}

export interface Funding {
    path: string
    start: string
    end: string
    total: number
    positive: number
    negative: number
    average: number
    max: number
    min: number
}

export interface SymbolData {
    name: string
    bars: BarData[]
    exchange?: { path: string; fields: [string, unknown][] }
    leverage?: { path: string; brackets: Bracket[] }
    funding?: Funding
}

export interface SourceInfo {
    name: string
    className?: string
    headerPath?: string
    sourcePath?: string
}

export interface IndicatorData extends SourceInfo {
    timeframe: string
    dataPath?: string
    plot: [string, unknown][]
    plotted: boolean
}

/* ---------- 서식 ---------- */

// 부동소수 꼬리만 없애고 자릿수는 그대로 (0.1 + 0.2 → 0.3)
const exact = (v: number) => Number(v.toPrecision(12));
export const fmtNum = (v: number) => exact(v).toLocaleString('en-US', {maximumFractionDigits: 12});
export const fmtMoney = (v: number) => `$${fmtNum(v)}`;
export const fmtRate = (v: number) => `${fmtNum(v * 100)}%`;
export const fmtCount = (v: number) => v.toLocaleString('en-US');

// 타임프레임: 전략 에디터와 같은 한국어 단위 ('1m' → '1분', '1h' → '1시간', '1M' → '1개월'). 모르는 형식은 그대로
const TF_UNIT: Record<string, string> = {s: '초', m: '분', h: '시간', d: '일', w: '주', M: '개월', y: '년'};
export const fmtTf = (tf: string) => {
    const m = /^(\d+)\s*([smhdwMy])$/.exec(tf.trim());
    return m ? `${m[1]}${TF_UNIT[m[2]]}` : tf;
};
const TF_MS: Record<string, number> = {s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5};
const tfMs = (tf: string) => {
    const m = /^(\d+)\s*([smhdw])$/.exec(tf.trim());
    return m ? Number(m[1]) * TF_MS[m[2]] : 0;
};

// '$10,000.00' 처럼 문자열로 온 값의 끝자리 0 정리 (이전 엔진 카드와 같은 규칙)
const trimZeros = (s: string) => s.replace(/(\d)(\.\d*?)0+(?!\d)/g, (_m, a, b) => a + (b === '.' ? '' : b));

const ON = '활성화';
const OFF = '비활성화';
export const isOnOff = (v: unknown) => v === ON || v === OFF;

const fileName = (p?: string) => (p ? p.split(/[\\/]/).pop() ?? p : '');

// 화면에 보일 경로: 프로젝트 폴더 아래면 '…/' + 그 뒤 (줄인 경로임을 표시, 전체 경로는 툴팁 · 복사)
export const shortPath = (p: string, root?: string) => {
    if (!root) {
        return p;
    }
    const r = root.replace(/[\\/]+$/, '').toLowerCase();
    const n = p.replace(/\\/g, '/');
    return n.toLowerCase().startsWith(`${r.replace(/\\/g, '/')}/`) ? `…/${n.slice(r.length + 1)}` : p;
};

/* ---------- 공용 조각 ---------- */

const FolderIcon = () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>
    </svg>
);

const FileIcon = () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/>
        <path d="M14 2v4a2 2 0 0 0 2 2h4"/>
    </svg>
);

export const Chevron = ({open}: { open?: boolean }) => (
    <svg className={`cf-chev${open ? ' open' : ''}`} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="m6 9 6 6 6-6"/>
    </svg>
);

const SearchIcon = () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
        <circle cx="11" cy="11" r="7.5"/>
        <path d="m20.5 20.5-4.2-4.2"/>
    </svg>
);

// 카드 머리 오른쪽 파일 아이콘: 마우스를 올리면 전체 경로 툴팁, 그 위에서 Ctrl+C · 오른쪽 클릭으로 경로 복사
export function PathBox({path, file}: { path?: string; root?: string; file?: boolean }) {
    if (!path) {
        return null;
    }
    return (
        <span className="cf-path" data-tip={path} data-copy-whole={path} aria-label={path} role="img">
            {file ? <FileIcon/> : <FolderIcon/>}
        </span>
    );
}

export function Chip({children, tone, tip}: { children: ReactNode; tone?: 'gold' | 'ok' | 'mute'; tip?: string }) {
    return <span className={`cf-chip${tone ? ` ${tone}` : ''}`} data-tip={tip}><span>{children}</span></span>;
}

// 켜짐 · 꺼짐
export function OnOff({value}: { value: unknown }) {
    const yes = value === ON;
    return (
        <span className={`cf-onoff${yes ? ' on' : ''}`}>
            <i aria-hidden="true"/>
            <span>{yes ? ON : OFF}</span>
        </span>
    );
}

// 이름 · 값 한 줄
export function Row({label, children, tip, nofill}: { label: ReactNode; children: ReactNode; tip?: string; nofill?: boolean }) {
    return (
        <div className="cf-row" data-nofill={nofill ? '' : undefined}>
            <span className="cf-row-k">{label}</span>
            <span className="cf-row-v" data-tip={tip} data-copy="">{children}</span>
        </div>
    );
}

// 기간: 시작 → 종료 (기간 길이는 툴팁 아닌 옆에 흐리게)
export function Period({start, end, length = false}: { start: string; end: string; length?: boolean }) {
    return (
        <span className="cf-period num">
            <span>{start}</span>
            <span className="cf-period-e">
                <ArrowRight className="cf-arrow" size={12} strokeWidth={2} aria-hidden="true"/>
                <span>{end}</span>
            </span>
            {length && <em>{formatDuration(parseDate(start), parseDate(end))}</em>}
        </span>
    );
}

export function Card({title, sub, right, children, className}: {
    title: string;
    sub?: ReactNode;
    right?: ReactNode;
    children: ReactNode;
    className?: string
}) {
    return (
        <section className={`cf-card${className ? ` ${className}` : ''}`}>
            <header className="cf-card-h">
                {sub !== undefined
                    ? <div className="cf-card-t"><h3>{title}</h3><span className="cf-card-sub">{sub}</span></div>
                    : <h3>{title}</h3>}
                {right && <div className="cf-card-r">{right}</div>}
            </header>
            {children}
        </section>
    );
}

// 심볼 로고 (불러오기 전엔 빈 원)
export function SymbolLogo({symbol, size}: { symbol: string; size: number }) {
    const {getLogoUrl} = useLogo();
    const [url, setUrl] = useState<string | null>(null);

    useEffect(() => {
        setUrl(getLogoUrl(symbol));
    }, [getLogoUrl, symbol]);

    return url
        ? <img className="cf-logo" src={url} alt="" aria-hidden="true" style={{width: size, height: size}}/>
        : <span className="cf-logo ph" aria-hidden="true" style={{width: size, height: size}}/>;
}

// 목록 키보드 이동 (위 · 아래 · 처음 · 끝): 버튼들 사이에서 포커스와 선택을 함께 옮김
export const listKeys = (e: KeyboardEvent<HTMLElement>, select: (index: number) => void) => {
    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(e.key)) {
        return;
    }
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-nav]'));
    if (items.length === 0) {
        return;
    }
    e.preventDefault();
    const cur = items.findIndex(b => b.getAttribute('aria-current') === 'true');
    let next = cur;
    if (e.key === 'ArrowDown') {
        next = Math.min(items.length - 1, cur + 1);
    } else if (e.key === 'ArrowUp') {
        next = Math.max(0, cur - 1);
    } else if (e.key === 'Home') {
        next = 0;
    } else {
        next = items.length - 1;
    }
    items[next].focus();
    items[next].scrollIntoView({block: 'nearest'});
    select(Number(items[next].dataset.nav));
};

/* ---------- 엔진 설정 ---------- */

const PERIOD_KEY = '백테스팅 기간';
const TRIM_KEYS = ['초기 자금', '테이커 수수료율', '메이커 수수료율', '테이커 슬리피지율', '메이커 슬리피지율'];

// 엔진 설정 값 하나 (기간 · 켜짐/꺼짐 · 숫자 · 문자열)
function SettingValue({k, v}: { k: string; v: unknown }) {
    if (k === PERIOD_KEY && v && typeof v === 'object') {
        const p = v as Record<string, string>;
        return <Period start={p['시작']} end={p['종료']} length/>;
    }
    if (isOnOff(v)) {
        return <OnOff value={v}/>;
    }
    if (typeof v === 'number') {
        return <span className="num">{fmtNum(v)}</span>;
    }
    if (typeof v === 'string' && k === '프로젝트 폴더') {
        return <span className="cf-mono" data-tip={v}>{v}</span>;
    }
    if (typeof v === 'string') {
        return <span className="num">{TRIM_KEYS.includes(k) ? trimZeros(v) : v}</span>;
    }
    if (v && typeof v === 'object') {
        return <span className="cf-mono">{JSON.stringify(v)}</span>;
    }
    return <span>{String(v ?? '-')}</span>;
}

export interface CheckGroup {
    title: string
    rows: [string, unknown][]
}

const CheckRow = ({k, v}: { k: string; v: unknown }) => (
    <Row label={k}>{isOnOff(v) ? <OnOff value={v}/> : <span>{String(v)}</span>}</Row>
);

// 엔진: 왼쪽은 엔진 설정 한 상자(원본 순서), 오른쪽은 검사 상자들. 왼쪽 줄과 오른쪽 첫 상자 줄이 같은 높이에 놓임
// 나란한 상자 높이 맞춤: 가장 높은 상자에 맞춰, 짧은 상자는 줄(.cf-row)마다 정수 px 로 나눠 늘림 (바닥 빈칸 없음, 글자는 정수 위치)
//   한 열로 쌓였으면(위쪽 위치가 다르면) 맞추지 않음
const useEqualHeights = (ref: RefObject<HTMLElement | null>, itemSel: string, deps: unknown[]) => {
    useLayoutEffect(() => {
        const root = ref.current;
        if (!root) {
            return;
        }
        const fit = () => {
            const items = Array.from(root.querySelectorAll<HTMLElement>(itemSel));
            const rowsOf = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLElement>('.cf-row:not([data-nofill])'));
            items.forEach(it => rowsOf(it).forEach(r => r.style.height = ''));
            if (items.length < 2) {
                return;
            }
            const rects = items.map(it => it.getBoundingClientRect());
            if (rects.some(r => Math.abs(r.top - rects[0].top) > 1)) {
                return;
            }
            const H = Math.max(...rects.map(r => Math.round(r.height)));
            items.forEach((it, i) => {
                const extra = H - Math.round(rects[i].height);
                const rows = rowsOf(it);
                if (extra <= 0 || rows.length === 0) {
                    return;
                }
                const base = Math.floor(extra / rows.length);
                const rem = extra - base * rows.length;
                rows.forEach((r, j) => r.style.height = `${r.offsetHeight + base + (j < rem ? 1 : 0)}px`);
            });
        };
        fit();
        const ro = new ResizeObserver(fit);
        ro.observe(root);
        return () => ro.disconnect();
    }, deps); // eslint-disable-line react-hooks/exhaustive-deps
};

// 엔진 설정 안 범주 (원본 순서를 바꾸지 않고 이어진 줄을 묶기만 함. 모르는 항목은 앞 범주에 붙음)
const SECTIONS: { title: string; test: (k: string) => boolean }[] = [
    {title: '수수료', test: k => k.includes('수수료')},
    {title: '슬리피지', test: k => k.includes('슬리피지')},
];

const sectionize = (settings: [string, unknown][]) => {
    const out: { title: string; rows: [string, unknown][] }[] = [];
    for (const [k, v] of settings) {
        const title = SECTIONS.find(x => x.test(k))?.title;
        const last = out[out.length - 1];
        if (last && (!title || last.title === title)) {
            last.rows.push([k, v]);
        } else {
            out.push({title: title ?? '기본', rows: [[k, v]]});
        }
    }
    return out;
};

// 엔진: 왼쪽은 엔진 설정 한 상자(원본 순서, 범주 띠로 묶음), 오른쪽은 검사 상자들
export const EnginePage = memo(function EnginePage({settings, checks}: { settings: [string, unknown][]; checks: CheckGroup[] }) {
    const sections = useMemo(() => sectionize(settings), [settings]);
    const runRef = useRef<HTMLDivElement | null>(null);
    useEqualHeights(runRef, ':scope > *', [sections, checks]);
    return (
        <div className="cf-run" ref={runRef}>
            <Card title="엔진 설정">
                <div className="cf-rows">
                    {sections.map(sec => (
                        <div key={sec.title} className="cf-sec">
                            <div className="cf-sec-h"><span>{sec.title}</span></div>
                            {sec.rows.map(([k, v]) => (
                                <Row key={k} label={k}><SettingValue k={k} v={v}/></Row>
                            ))}
                        </div>
                    ))}
                </div>
            </Card>
            <div className="cf-stack">
                {checks.map(g => (
                    <Card key={g.title} title={g.title}
                          sub={<span className="num">{g.rows.filter(([, v]) => v === ON).length} / {g.rows.length}</span>}>
                        <div className="cf-rows">
                            {g.rows.map(([k, v]) => <CheckRow key={k} k={k} v={v}/>)}
                        </div>
                    </Card>
                ))}
            </div>
        </div>
    );
});

/* ---------- 심볼 ---------- */

// 바 데이터 표: 누락이 있는 줄은 구간 칩을 눌러 누락 시각을 펼침
function BarTable({bars, root}: { bars: BarData[]; root?: string }) {
    const [open, setOpen] = useState<Record<number, boolean>>({});

    return (
        <div className="cf-table-wrap">
            <table className="cf-table cf-bars">
                <thead>
                <tr>
                    <th><div className="cf-cell"><span>종류</span></div></th>
                    <th><div className="cf-cell"><span>타임프레임</span></div></th>
                    <th><div className="cf-cell"><span>데이터 기간</span></div></th>
                    <th className="r"><div className="cf-cell"><span>바 개수</span></div></th>
                    <th className="r"><div className="cf-cell"><span>누락</span></div></th>
                    <th><div className="cf-cell"><span>경로</span></div></th>
                </tr>
                </thead>
                <tbody>
                {bars.map((b, i) => {
                    const ranges = b.missingTimes.length;
                    const isOpen = !!open[i];
                    return (
                        <BarRows key={i} b={b} root={root} ranges={ranges} isOpen={isOpen}
                                 toggle={() => setOpen(o => ({...o, [i]: !o[i]}))}/>
                    );
                })}
                </tbody>
            </table>
        </div>
    );
}

function BarRows({b, root, ranges, isOpen, toggle}: {
    b: BarData;
    root?: string;
    ranges: number;
    isOpen: boolean;
    toggle: () => void
}) {
    const miss = useFloat(isOpen, 200);

    return (
        <>
            <tr className={isOpen ? 'open' : undefined}>
                <td><div className="cf-cell" data-copy=""><span>{b.kind}</span></div></td>
                <td><div className="cf-cell"><Chip>{fmtTf(b.timeframe)}</Chip></div></td>
                <td><div className="cf-cell"><Period start={b.start} end={b.end}/></div></td>
                <td className="r"><div className="cf-cell"><span className="num">{fmtCount(b.count)}개</span></div></td>
                <td className="r"><div className="cf-cell">
                    {b.missingCount > 0 && ranges > 0 ? (
                        <button type="button" className="cf-miss-btn" aria-expanded={isOpen} onClick={toggle}
                                data-tip={isOpen ? '누락 구간 접기' : '누락 구간 보기'}>
                            <span className="num">{fmtCount(b.missingCount)}개</span>
                            <Chevron open={isOpen}/>
                        </button>
                    ) : b.missingCount > 0 ? (
                        <span className="num cf-miss">{fmtCount(b.missingCount)}개</span>
                    ) : <span className="num cf-dim">0개</span>}
                </div></td>
                <td className="cf-td-path"><div className="cf-cell"><span className="cf-mono cf-ltr-end" data-tip={b.path} data-copy={b.path}><bdi>{shortPath(b.path, root)}</bdi></span></div></td>
            </tr>
            {miss.shown && (
                <tr className="cf-miss-row">
                    <td colSpan={6}>
                        <div className={`cf-miss-box${miss.closing ? ' closing' : ''}`}>
                            <ol className="cf-miss-list">
                                {b.missingTimes.map((t, j) => <MissRange key={j} n={j + 1} t={t} tf={b.timeframe}/>)}
                            </ol>
                        </div>
                    </td>
                </tr>
            )}
        </>
    );
}

// 누락 구간 하나: 번호 · 시작 → 끝 · 그 구간에서 빠진 바 개수
function MissRange({n, t, tf}: { n: number; t: string; tf: string }) {
    const [a, b = a] = t.split(' - ').map(x => x.trim());
    const da = parseDate(a);
    const db = parseDate(b);
    const step = tfMs(tf);
    const bars = da && db && step > 0 ? Math.round((db.getTime() - da.getTime()) / step) + 1 : null;
    return (
        <li className="cf-miss-item">
            <span className="cf-miss-n num">{n}</span>
            <span className="cf-miss-t num" data-copy="">
                <span>{a}</span>
                {b !== a && <>
                    <ArrowRight className="cf-arrow" size={12} strokeWidth={2} aria-hidden="true"/>
                    <span>{b}</span>
                </>}
            </span>
            {bars !== null && <span className="cf-miss-c num">{fmtCount(bars)}개</span>}
        </li>
    );
}

// 거래소 정보 값: 이름으로 단위를 정함 (수수료율 → %, 명목 가치 → $, 나머지는 숫자 그대로)
const exchangeValue = (k: string, v: unknown) => {
    if (typeof v !== 'number') {
        return String(v ?? '-');
    }
    if (k.includes('수수료율') || k.includes('비율')) {
        return fmtRate(v);
    }
    if (k.includes('명목 가치')) {
        return fmtMoney(v);
    }
    return fmtNum(v);
};

interface FundingExtreme {
    rate: number
    time: string
    count: number
}

// 최고 · 최저 펀딩 비율이 나온 시각 (서버가 펀딩 파일에서 찾아 줌, 실패하면 시각 없이 값만)
const extremesCache = new Map<string, { max: FundingExtreme | null; min: FundingExtreme | null }>();
const useFundingExtremes = (path: string) => {
    const [v, setV] = useState(() => extremesCache.get(path) ?? null);
    useEffect(() => {
        if (!path || extremesCache.has(path)) {
            setV(extremesCache.get(path) ?? null);
            return;
        }
        const ac = new AbortController();
        fetch(`/api/funding-extremes?path=${encodeURIComponent(path)}`, {signal: ac.signal})
            .then(r => (r.ok ? r.json() : null))
            .then(j => {
                if (j) {
                    extremesCache.set(path, j);
                }
                setV(j);
            })
            .catch(() => undefined);
        return () => ac.abort();
    }, [path]);
    return v;
};

function Extreme({rate, at}: { rate: number; at?: FundingExtreme | null }) {
    const t = at && at.rate === rate ? at : null;
    return (
        <span className={`cf-ext${t ? ' two' : ''}`}>
            <span className="num">{fmtRate(rate)}</span>
            {t && (
                <span className="cf-ext-t num" data-tip={t.count > 1 ? `같은 값 ${fmtCount(t.count)}회 중 첫 시각` : undefined}>
                    <span>{t.time}</span>
                    {t.count > 1 && <em>외 {fmtCount(t.count - 1)}회</em>}
                </span>
            )}
        </span>
    );
}

function FundingBody({f}: { f: Funding }) {
    const ext = useFundingExtremes(f.path);
    // 펀딩 비율이 정확히 0인 회차도 있음 (양수 + 음수 < 합계) → 막대는 세 칸
    const zero = Math.max(0, f.total - f.positive - f.negative);
    const w = (n: number) => `${f.total > 0 ? (n / f.total) * 100 : 0}%`;
    return (
        <div className="cf-body">
            <div className="cf-rows">
                <Row label="데이터 기간"><Period start={f.start} end={f.end}/></Row>
                <Row label="합계 펀딩 횟수" nofill><span className="num">{fmtCount(f.total)}회</span></Row>
            </div>
            <div className="cf-fund">
                <div className="cf-fund-bar" aria-hidden="true">
                    {f.positive > 0 && <i className="up" style={{width: w(f.positive)}}/>}
                    {zero > 0 && <i className="zero" style={{width: w(zero)}}/>}
                    {f.negative > 0 && <i className="dn" style={{width: w(f.negative)}}/>}
                </div>
                <div className="cf-fund-l">
                    <span><i className="up">양수</i><span className="num">{fmtCount(f.positive)}회</span></span>
                    {zero > 0 && <span className="mid"><i className="zero">0</i><span className="num">{fmtCount(zero)}회</span></span>}
                    <span><i className="dn">음수</i><span className="num">{fmtCount(f.negative)}회</span></span>
                </div>
            </div>
            <div className="cf-rows">
                <Row label="평균 펀딩 비율"><span className="num">{fmtRate(f.average)}</span></Row>
                <Row label="최고 펀딩 비율"><Extreme rate={f.max} at={ext?.max}/></Row>
                <Row label="최저 펀딩 비율"><Extreme rate={f.min} at={ext?.min}/></Row>
            </div>
        </div>
    );
}

function LeverageTable({brackets}: { brackets: Bracket[] }) {
    const rows = brackets;
    return (
        <div className="cf-table-wrap">
            <table className="cf-table">
                <thead>
                <tr>
                    <th><div className="cf-cell"><span>구간</span></div></th>
                    <th><div className="cf-cell"><span>명목 가치</span></div></th>
                    <th className="r"><div className="cf-cell"><span>최대 레버리지</span></div></th>
                    <th className="r"><div className="cf-cell"><span>유지 마진율</span></div></th>
                    <th className="r"><div className="cf-cell"><span>유지 금액</span></div></th>
                </tr>
                </thead>
                <tbody>
                {rows.map(b => (
                    <tr key={b.num}>
                        <td><div className="cf-cell"><span className="num cf-dim">{b.num}</span></div></td>
                        <td><div className="cf-cell">
                            <span className="cf-range num">
                                <span>{fmtMoney(b.minNotional)}</span>
                                <i aria-hidden="true">~</i>
                                <span>{fmtMoney(b.maxNotional)}</span>
                            </span>
                        </div></td>
                        <td className="r"><div className="cf-cell"><span className="num">{b.maxLeverage}x</span></div></td>
                        <td className="r"><div className="cf-cell"><span className="num">{fmtRate(b.maintMarginRatio)}</span></div></td>
                        <td className="r"><div className="cf-cell"><span className="num">{fmtMoney(b.maintAmount)}</span></div></td>
                    </tr>
                ))}
                </tbody>
            </table>
        </div>
    );
}

export const SymbolPage = memo(function SymbolPage({s, symbols, onSelect, root}: {
    s: SymbolData;
    symbols: SymbolData[];
    onSelect: (name: string) => void;
    root?: string
}) {
    const brackets = s.leverage?.brackets ?? [];
    const symRef = useRef<HTMLDivElement | null>(null);
    useEqualHeights(symRef, '.cf-a-ex, .cf-a-fund', [s]);

    return (
        <>
            <header className="cf-head">
                <SymbolLogo symbol={s.name} size={36}/>
                <div className="cf-head-t">
                    <Dropdown
                        className="cf-sym-pick"
                        triggerClassName="cf-sym-trigger"
                        listClassName="bb-sym-list"
                        ariaLabel="심볼 선택"
                        value={s.name}
                        options={symbols.map(x => ({
                            value: x.name,
                            label: (
                                <>
                                    <SymbolLogo symbol={x.name} size={20}/>
                                    <span className="sym"><SymbolName symbol={x.name}/></span>
                                </>
                            ),
                        }))}
                        onChange={onSelect}
                        renderTrigger={() => (
                            <>
                                <h2><SymbolName symbol={s.name}/></h2>
                                <ChevronDown size={18} strokeWidth={1.75} className="chev" aria-hidden="true"/>
                            </>
                        )}
                    />
                </div>
            </header>
            <div className="cf-stack">
                {(s.exchange || brackets.length > 0 || s.funding) && (
                    <div className="cf-sym3" ref={symRef}>
                        {s.exchange && (
                            <Card title="거래소 정보" className="cf-a-ex" right={<PathBox path={s.exchange.path} root={root} file/>}>
                                <div className="cf-rows">
                                    {s.exchange.fields.map(([k, v]) => (
                                        <Row key={k} label={k}><span className="num">{exchangeValue(k, v)}</span></Row>
                                    ))}
                                </div>
                            </Card>
                        )}
                        {brackets.length > 0 && (
                            <Card title="레버리지 구간" className="cf-flush cf-lev cf-a-lev"
                                  right={<PathBox path={s.leverage?.path} root={root} file/>}>
                                <LeverageTable brackets={brackets}/>
                            </Card>
                        )}
                        {s.funding && (
                            <Card title="펀딩 비율" className="cf-a-fund" right={<PathBox path={s.funding.path} root={root} file/>}>
                                <FundingBody f={s.funding}/>
                            </Card>
                        )}
                    </div>
                )}

                <Card title="바 데이터" className="cf-flush">
                    <BarTable bars={s.bars} root={root}/>
                </Card>
            </div>
        </>
    );
});

/* ---------- 코드 보기 ---------- */

// 소스 파일 내용 (한 번 읽은 파일은 다시 요청하지 않음)
const codeCache = new Map<string, Promise<string | null>>();
const loadCode = (path: string) => {
    let p = codeCache.get(path);
    if (!p) {
        p = fetch(`/api/get-source-code?filePath=${encodeURIComponent(path)}`)
            .then(async r => {
                const data = await r.json();
                if (!r.ok) {
                    console.error('소스 코드 로드 오류:', data.error);
                    return null;
                }
                return data.content as string;
            })
            .catch(err => {
                console.error('소스 코드 로드 오류:', err);
                codeCache.delete(path);
                return null;
            });
        codeCache.set(path, p);
        p.then(c => codeDone.set(path, c == null ? null : c.replace(/\r/g, '')));
    }
    return p;
};

// 이미 불러온 파일 (바로 그림: 전환할 때 빈 화면 한 번 거치지 않게)
const codeDone = new Map<string, string | null>();

// 편집기와 같은 색 (이전 화면의 색 그대로)
const CODE_THEME = {
    'code[class*="language-"]': {color: '#afb9c3', background: 'none', fontFamily: 'var(--bb-mono)', textShadow: 'none', whiteSpace: 'pre'},
    'pre[class*="language-"]': {color: '#afb9c3', background: 'none', fontFamily: 'var(--bb-mono)', textShadow: 'none', margin: 0},
    comment: {color: '#808080'}, prolog: {color: '#808080'}, doctype: {color: '#808080'}, cdata: {color: '#808080'},
    punctuation: {color: '#afb9c3'}, keyword: {color: '#c88cdc'}, operator: {color: '#afb9c3'},
    boolean: {color: '#96be78'}, number: {color: '#96be78'}, constant: {color: '#96be78'}, symbol: {color: '#96be78'},
    string: {color: '#96be78'}, char: {color: '#96be78'},
    builtin: {color: '#ffc86e'}, function: {color: '#ffc86e'}, 'class-name': {color: '#96be78'}, namespace: {color: '#96be78'},
    property: {color: '#ff9696'}, parameter: {color: '#61afe1'}, variable: {color: '#afb9c3'}, 'attr-name': {color: '#ffc86e'},
    tag: {color: '#ff9696'}, deleted: {color: '#ff5c7c'}, inserted: {color: '#96be78'}, url: {color: '#61afe1'},
    macro: {color: '#c88cdc'}, directive: {color: '#c88cdc'}, 'directive-hash': {color: '#c88cdc'},
};


// 파일 내용 불러오기 (path 가 바뀌면 다시). 새 파일이 올 때까지는 보던 코드를 그대로 둠 (깜빡임 없음)
function useCode(path?: string) {
    const [state, setState] = useState<{ path?: string; code: string | null }>(
        () => (path && codeDone.has(path) ? {path, code: codeDone.get(path)!} : {code: null}));
    const ready = !path || codeDone.has(path);
    // 이미 불러온 파일이면 같은 렌더에서 바로 바꿈
    if (ready && state.path !== path) {
        setState({path, code: path ? codeDone.get(path) ?? null : null});
    }
    useEffect(() => {
        let alive = true;
        if (!path || codeDone.has(path)) {
            return;
        }
        loadCode(path).then(() => {
            if (alive) {
                setState({path, code: codeDone.get(path) ?? null});
            }
        });
        return () => {
            alive = false;
        };
    }, [path]);
    // shownPath: 지금 그려진 코드의 파일 (새 파일을 불러오는 동안은 이전 파일)
    return {loading: state.path !== path, code: state.code, shownPath: state.path};
}

// 줄 번호는 코드 밖 별도 칸 (드래그 · Ctrl+A 선택과 복사에 섞이지 않음, 가로 스크롤해도 왼쪽에 고정)
const CodeBody = memo(function CodeBody({code}: { code: string }) {
    const text = code.replace(/\n$/, '');
    const lines = text.split('\n').length;
    return (
        <div className="cf-code-body">
            <div className="cf-gutter" aria-hidden="true">
                {Array.from({length: lines}, (_, i) => <span key={i}>{i + 1}</span>)}
            </div>
            <SyntaxHighlighter language="cpp" style={CODE_THEME}
                               customStyle={{margin: 0, padding: '12px 16px 16px 0', background: 'none', overflow: 'visible'}}>
                {text}
            </SyntaxHighlighter>
        </div>
    );
});

// 코드 칸: 누르면 포커스 → Ctrl+A 는 코드만 전체 선택 (줄 번호는 선택 · 복사에서 빠짐)
function CodeView({path, loading, code}: { path?: string; loading: boolean; code: string | null }) {
    // path = 지금 그려진 코드의 파일
    const scrollRef = useRef<HTMLDivElement>(null);

    // 다른 파일을 열면 맨 위에서 시작
    useLayoutEffect(() => {
        scrollRef.current?.scrollTo(0, 0);
    }, [path]);

    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') {
            const target = e.currentTarget.querySelector('code') ?? e.currentTarget;
            e.preventDefault();
            window.getSelection()?.selectAllChildren(target);
        }
    };

    return (<>
        <SwapFade value={path} box={() => scrollRef.current} cover="var(--bb-inp)"/>
        <div className="cf-code" ref={scrollRef} data-nocopy="" data-selcopy="" tabIndex={0} onKeyDown={onKeyDown}
             aria-label="코드 (Ctrl+A 로 코드 전체 선택)">
            {loading && code == null
                ? null /* 처음 불러오는 동안은 빈 배경 */
                : code == null
                    ? <div className="cf-code-msg"><span>코드를 찾을 수 없습니다</span></div>
                    : <CodeBody code={code}/>}
        </div>
    </>);
}

// 아이콘 버튼 (전체 복사 · 다운로드)
function IconBtn({label, onClick, disabled, children}: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
    return (
        <button type="button" className="cf-ib" onClick={onClick} disabled={disabled} aria-label={label} data-tip={label}>
            {children}
        </button>
    );
}

// 헤더 · 소스 탭 + 경로 · 전체 복사 · 다운로드 + 코드 (항상 칸 높이를 다 차지)
function CodeCard({info}: { info: SourceInfo }) {
    const files = [
        {key: 'h', label: '헤더', path: info.headerPath},
        {key: 's', label: '소스', path: info.sourcePath},
    ].filter(f => f.path);
    const [tab, setTab] = useState(files[0]?.key ?? 'h');
    const id = `${info.name}\u0000${info.headerPath ?? ''}\u0000${info.sourcePath ?? ''}`;
    const [seen, setSeen] = useState(id);
    if (seen !== id) {
        setSeen(id);
        setTab(files[0]?.key ?? 'h');
    }
    const cur = files.find(f => f.key === tab) ?? files[0];
    const {loading, code, shownPath} = useCode(cur?.path);

    const [copied, setCopied] = useState(false);
    useEffect(() => {
        if (!copied) {
            return;
        }
        const t = window.setTimeout(() => setCopied(false), 1500);
        return () => clearTimeout(t);
    }, [copied]);

    const copyAll = () => {
        if (code == null) {
            return;
        }
        navigator.clipboard.writeText(code).then(() => setCopied(true)).catch(err => console.error('코드 복사 실패:', err));
    };

    const download = () => {
        if (code == null || !cur?.path) {
            return;
        }
        const url = URL.createObjectURL(new Blob([code], {type: 'text/plain;charset=utf-8'}));
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName(cur.path);
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    return (
        <section className="cf-card cf-code-card">
            <div className="cf-tabs" role="tablist">
                <SlideMark value={cur?.key ?? ''} className="cf-tabs-mark"/>
                {files.map(f => (
                    <button key={f.key} type="button" role="tab" aria-selected={cur?.key === f.key}
                            className={cur?.key === f.key ? 'on' : undefined} onClick={() => setTab(f.key)}>
                        <span>{f.label}</span>
                        <span className="cf-tab-f">{fileName(f.path)}</span>
                    </button>
                ))}
                <div className="cf-tabs-act">
                    <IconBtn label={copied ? '복사됨' : '전체 복사'} onClick={copyAll} disabled={code == null || loading}>
                        {copied ? <Check size={16} strokeWidth={2}/> : <Copy size={16} strokeWidth={1.75}/>}
                    </IconBtn>
                    <IconBtn label="다운로드" onClick={download} disabled={code == null || loading}>
                        <Download size={16} strokeWidth={1.75}/>
                    </IconBtn>
                </div>
            </div>
            {cur ? <CodeView path={shownPath} loading={loading} code={code}/> : <div className="cf-code-msg"><span>소스 파일 경로가 없습니다</span></div>}
        </section>
    );
}

/* ---------- 전략 · 지표 ---------- */

const COLOR = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

function PlotValue({v}: { v: unknown }) {
    if (typeof v === 'string' && COLOR.test(v)) {
        return (
            <span className="cf-color">
                <i aria-hidden="true" style={{background: v}}/>
                <span className="cf-mono">{v.toUpperCase()}</span>
            </span>
        );
    }
    if (isOnOff(v)) {
        return <OnOff value={v}/>;
    }
    if (typeof v === 'number') {
        return <span className="num">{fmtNum(v)}</span>;
    }
    return <span>{String(v ?? '-')}</span>;
}

// 파일 경로 행: 앞쪽 말줄임(파일 이름이 보이게), 전체 경로는 툴팁
function PathRow({label, path, root}: { label: string; path?: string; root?: string }) {
    return (
        <Row label={label}>
            {path ? <span className="cf-mono cf-ltr-end" data-tip={path} data-copy={path}><bdi>{shortPath(path, root)}</bdi></span> : <span>-</span>}
        </Row>
    );
}

// 목록 항목: 전략 하나 + 지표들 (전략이 맨 위)
export const STRATEGY_KEY = '\u0000strategy';

// 왼쪽 목록 | 가운데 코드(높이 전체) | 오른쪽 설정 · 플롯
export const CodePage = memo(function CodePage({strategy, items, sel, onSel, root}: {
    strategy?: SourceInfo;
    items: IndicatorData[];
    sel: string;
    onSel: (key: string) => void;
    root?: string
}) {
    const [q, setQ] = useState('');
    const plotted = items.filter(i => i.plotted).length;

    const t = q.trim().toLowerCase();
    const match = (name: string, cls?: string, ...tf: string[]) => !t || `${name} ${cls ?? ''} ${tf.join(' ')}`.toLowerCase().includes(t);
    const showStrategy = !!strategy && match(strategy.name, strategy.className, '전략');
    const shown = useMemo(() => items.filter(i => match(i.name, i.className, i.timeframe, fmtTf(i.timeframe))), [items, t]); // eslint-disable-line react-hooks/exhaustive-deps

    const keys = [...(showStrategy ? [STRATEGY_KEY] : []), ...shown.map(i => i.name)];
    const isStrategy = sel === STRATEGY_KEY && !!strategy;
    const ind = isStrategy ? undefined : items.find(i => i.name === sel) ?? (strategy ? undefined : items[0]);
    const curKey = isStrategy || (!ind && strategy) ? STRATEGY_KEY : ind?.name ?? '';
    const focusKey = keys.includes(curKey) ? curKey : keys[0];
    const info = ind ?? strategy;

    const item = (key: string, i: number, body: ReactNode) => (
        <button key={key} type="button" data-nav={i} aria-current={key === curKey}
                className={`cf-nav-it${key === curKey ? ' on' : ''}`} onClick={() => onSel(key)}
                tabIndex={key === focusKey ? 0 : -1}>
            {body}
        </button>
    );

    return (
        <div className="cf-ind">
            <section className="cf-card cf-ind-list">
                <label className="cf-search">
                    <SearchIcon/>
                    <input value={q} onChange={e => setQ(e.target.value)} placeholder="이름 · 클래스 · 타임프레임" spellCheck={false}
                           aria-label="전략 · 지표 검색"/>
                </label>
                <div className="cf-ind-items" role="list" onKeyDown={e => listKeys(e, i => onSel(keys[i]))}>
                    <SlideMark value={`${curKey}|${keys.join()}`} className="cf-nav-mark"/>
                    {keys.length === 0 && <div className="cf-ind-none"><span>일치하는 항목이 없습니다</span></div>}
                    {showStrategy && strategy && <>
                        <div className="cf-nav-g"><span>전략</span></div>
                        {item(STRATEGY_KEY, 0, <>
                            <span className="cf-nav-n"><span>{strategy.name}</span></span>
                            <Chip tone="gold">전략</Chip>
                        </>)}
                    </>}
                    {shown.length > 0 && <div className="cf-nav-g"><span className="num">지표 {shown.length === items.length ? items.length : `${shown.length} / ${items.length}`}</span></div>}
                    {shown.map((it, i) => item(it.name, i + (showStrategy ? 1 : 0), <>
                        <span className="cf-nav-n"><span>{it.name}</span></span>
                        {it.plotted && <Chip tone="gold" tip="차트에 그림">플롯</Chip>}
                        <Chip>{fmtTf(it.timeframe)}</Chip>
                    </>))}
                </div>
            </section>

            {info ? <CodeCard info={info}/> : <section className="cf-card cf-code-card"/>}

            <div className="cf-side">
                {ind ? <>
                    <Card title="지표 설정">
                        <div className="cf-rows">
                            <Row label="지표 이름"><span>{ind.name}</span></Row>
                            <Row label="클래스 이름"><span className="cf-mono">{ind.className ?? '-'}</span></Row>
                            <Row label="타임프레임"><span className="num">{fmtTf(ind.timeframe)}</span></Row>
                            <PathRow label="데이터 파일" path={ind.dataPath} root={root}/>
                            <PathRow label="헤더 파일" path={ind.headerPath} root={root}/>
                            <PathRow label="소스 파일" path={ind.sourcePath} root={root}/>
                        </div>
                    </Card>
                    <Card title="플롯">
                        <div className="cf-rows">
                            {ind.plot.map(([k, v]) => (
                                <Row key={k} label={k}><PlotValue v={v}/></Row>
                            ))}
                        </div>
                    </Card>
                </> : strategy && (
                    <Card title="전략 설정">
                        <div className="cf-rows">
                            <Row label="전략 이름"><span>{strategy.name}</span></Row>
                            <Row label="클래스 이름"><span className="cf-mono">{strategy.className ?? '-'}</span></Row>
                            <Row label="사용 지표"><span className="num">{items.length}개</span></Row>
                            <Row label="차트에 그리는 지표"><span className="num">{plotted}개</span></Row>
                            <PathRow label="헤더 파일" path={strategy.headerPath} root={root}/>
                            <PathRow label="소스 파일" path={strategy.sourcePath} root={root}/>
                        </div>
                    </Card>
                )}
            </div>
        </div>
    );
});
