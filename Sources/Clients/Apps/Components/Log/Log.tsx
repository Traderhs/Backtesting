import {SymbolName} from '@/Components/Common/SymbolName';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ArrowDownToLine, ArrowUpToLine, ChevronDown, ChevronUp, ListFilter, Search, X} from 'lucide-react';
import LoadingSpinner from '@/Components/Common/LoadingSpinner';
import {makeMatcher} from '@/Components/Common/LogLine';
import Dropdown from '@/Components/Shell/Dropdown';
import SlideMark from '@/Components/Shell/SlideMark';
import SwapFade from '@/Components/Shell/SwapFade';
import {SymbolLogo} from '@/Components/Shell/ScreenTabs';
import {useResults} from '@/Contexts/ResultsContext';
import LogView, {LINE_MASK, type LogViewHandle} from './LogView';
import './Log.css';

/* =================================================================
   백테스팅 로그
   - 서버가 로그 파일의 줄 위치를 색인하고, 화면에 보이는 줄만 받아 그림 (1분봉 로그는 1GB · 수백만 줄)
     → 나눠 보기(서브 섹션) 없이 처음부터 끝까지 한 번에 스크롤
   - 레벨 거르기 · 검색도 서버에서 (줄 번호 목록만 받음)
   - 줄 모양은 전략 에디터 로그와 같은 부품 (Common/LogLine), 목록 · 스크롤은 LogView
   ================================================================= */

const AHEAD = 60;            // 그린 줄 위아래로 이만큼은 미리 받아 둠
const CHUNK = 200;           // 모자라면 이만큼 더 받음
const CACHE_MAX = 30_000;

// 로그가 없는 레벨도 항상 보여 줌 (0)
const LEVELS = ['ALL', 'INFO', 'WARN', 'ERROR', 'BALANCE', 'DEBUG'] as const;
type Level = typeof LEVELS[number];

interface Meta {
    lines: number
    size: number
    counts: Record<string, number>
    symbols: { name: string; counts: Record<string, number> }[]
}

const api = (path: string, result: string, extra = '') => `/api/log/${path}?result=${encodeURIComponent(result)}${extra}`;

const fetchU32 = async (url: string, signal: AbortSignal) => {
    const r = await fetch(url, {signal});
    if (!r.ok) {
        throw new Error(`HTTP ${r.status}`);
    }
    return new Uint32Array(await r.arrayBuffer());
};

// 정렬된 배열에서 v 이상이 처음 나오는 자리
const lowerBound = (arr: ArrayLike<number>, v: number, mask = false) => {
    let lo = 0;
    let hi = arr.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const x = mask ? (arr[mid] & LINE_MASK) : arr[mid];
        if (x < v) {
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }
    return lo;
};

const Log: React.FC = () => {
    const {selectedResult} = useResults();
    const result = selectedResult || '';

    const [meta, setMeta] = useState<Meta | null>(null);
    const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
    const [level, setLevel] = useState<Level>('ALL');
    const [symbol, setSymbol] = useState('');   // '' = 전체 심볼
    const [view, setView] = useState<Uint32Array | null>(null);

    // 검색
    const [q, setQ] = useState('');
    const [query, setQuery] = useState('');
    const [only, setOnly] = useState(false);                    // 검색된 줄만 보기
    const [found, setFound] = useState<{ q: string; lines: Uint32Array } | null>(null);    // 검색된 줄 번호 (모든 레벨 · 심볼)
    const [hits, setHits] = useState<Int32Array | null>(null);  // 그중 지금 보기에 있는 위치 (오름차순)
    const [cur, setCur] = useState(0);
    const baseRef = useRef<number | null>(null);                // 결과가 아닌 줄을 눌렀을 때: 다음 이동의 기준

    const rootRef = useRef<HTMLDivElement | null>(null);
    const inputRef = useRef<HTMLInputElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const listRef = useRef<LogViewHandle | null>(null);
    const posRef = useRef<HTMLSpanElement | null>(null);
    const [H, setH] = useState(0);
    const [edge, setEdge] = useState({top: true, end: false});
    const [open, setOpen] = useState({key: 0, start: 0, sep: true, only: ''});  // 열어 둔 보기 (처음 보여 줄 줄 · 구분선 · 거른 검색어)
    const cardRef = useRef<HTMLElement | null>(null);

    // 줄 글자 저장소
    const cache = useRef(new Map<number, string>());
    const pending = useRef(new Map<number, Promise<void>>());
    const [, setVersion] = useState(0);
    const resultRef = useRef(result);
    resultRef.current = result;

    // 줄 번호들을 받아 저장 (이미 있거나 받는 중이면 그것을 기다림)
    const loadLines = useCallback((lines: number[]) => {
        const waits: Promise<void>[] = [];
        const need: number[] = [];
        for (const l of lines) {
            if (cache.current.has(l)) {
                continue;
            }
            const p = pending.current.get(l);
            if (p) {
                waits.push(p);
            } else {
                need.push(l);
            }
        }
        if (need.length) {
            const forResult = resultRef.current;
            const p = fetch('/api/log/lines', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({result: forResult, lines: need}),
            })
                .then(r => (r.ok ? r.json() : null))
                .then(j => {
                    if (j && forResult === resultRef.current) {
                        for (const [k, v] of Object.entries(j.lines as Record<string, string>)) {
                            cache.current.set(Number(k), v);
                        }
                        setVersion(v => v + 1);
                    }
                })
                .catch(() => undefined)
                .finally(() => need.forEach(l => pending.current.delete(l)));
            need.forEach(l => pending.current.set(l, p));
            waits.push(p);
        }
        return Promise.all(waits).then(() => undefined);
    }, []);

    // 보기 위치 [a, b) 의 줄
    const linesAt = (v: Uint32Array, a: number, b: number) => {
        const out: number[] = [];
        for (let i = Math.max(0, a); i < Math.min(v.length, b); i++) {
            out.push(v[i] & LINE_MASK);
        }
        return out;
    };

    const count = view?.length ?? 0;
    const viewRef = useRef(view);
    viewRef.current = view;
    /* ---------- 불러오기 ---------- */

    const keepLine = useRef<number | null>(null);  // 레벨 · 심볼 · 거르기를 바꿀 때 보던 줄

    // 결과가 바뀌면 처음부터
    useEffect(() => {
        cache.current.clear();
        pending.current.clear();
        setMeta(null);
        setView(null);
        keepLine.current = null;
        setFound(null);
        setHits(null);
        setOnly(false);
        setSymbol('');
        setQ('');
        setQuery('');
        setLevel('ALL');
        setStatus('loading');
        if (!result) {
            return;
        }
        const ac = new AbortController();
        fetch(api('meta', result), {signal: ac.signal})
            .then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
            .then((m: Meta) => setMeta(m))
            .catch(e => {
                if (e?.name !== 'AbortError') {
                    setStatus('error');
                }
            });
        return () => ac.abort();
    }, [result]);

    // 보기 목록 (레벨 · 심볼 · 검색된 줄만). 요약(meta)과 동시에 받음. 조건을 바꾸면 보던 줄 근처를 그대로 보여 줌
    const onlyQ = only ? query : '';
    useEffect(() => {
        if (!result) {
            return;
        }
        const ac = new AbortController();
        const extra = `&level=${level}&symbol=${encodeURIComponent(symbol)}&only=${encodeURIComponent(onlyQ)}`;
        fetchU32(api('view', result, extra), ac.signal)
            .then(async v => {
                const line = keepLine.current;
                const pos = line === null ? 0 : Math.min(Math.max(0, v.length - 1), lowerBound(v, line, true));
                await loadLines(linesAt(v, pos - AHEAD, pos + CHUNK));
                if (ac.signal.aborted) {
                    return;
                }
                keepLine.current = null;
                // 한 레벨만 볼 때는 줄 사이가 원래 떨어져 있으므로 구분선 없이
                setOpen(o => ({key: o.key + 1, start: pos, sep: level === 'ALL', only: onlyQ}));
                setView(v);
                setStatus('ready');
            })
            .catch(e => {
                if (e?.name !== 'AbortError') {
                    setStatus('error');
                }
            });
        return () => ac.abort();
    }, [result, level, symbol, onlyQ]); // eslint-disable-line react-hooks/exhaustive-deps

    // 조건을 바꾸기 전에 보던 줄을 기억 (지금 검색 결과가 화면에 있으면 그 줄)
    const keep = () => {
        if (view && view.length) {
            const top = listRef.current?.top() ?? 0;
            const at = curPos >= top && curPos < top + 60 ? curPos : top;
            keepLine.current = view[Math.min(view.length - 1, at)] & LINE_MASK;
        }
    };

    /* ---------- 목록 ---------- */

    // 그릴 줄 [a, b) 과 그 주변 중 아직 없는 줄을 받아 옴
    const load = useCallback((a: number, b: number) => {
        const v = viewRef.current;
        if (!v || v.length === 0) {
            return;
        }
        const c = cache.current;
        const missing = (from: number, to: number) => linesAt(v, from, to).some(l => !c.has(l) && !pending.current.has(l));
        const up = missing(a - AHEAD, a);
        const down = missing(b, b + AHEAD);
        if (up || down || missing(a, b)) {
            void loadLines(linesAt(v, up ? a - CHUNK : a, down ? b + CHUNK : b));
        }
        // 너무 많이 쌓이면 지금 위치에서 먼 줄부터 버림
        if (c.size > CACHE_MAX) {
            const lo = v[Math.max(0, a - 5000)] & LINE_MASK;
            const hi = v[Math.min(v.length - 1, b + 5000)] & LINE_MASK;
            for (const k of c.keys()) {
                if (k < lo || k > hi) {
                    c.delete(k);
                }
            }
        }
    }, [loadLines]);

    const textOf = useCallback((line: number) => cache.current.get(line), []);

    // 보이는 마지막 줄 / 전체 (스크롤할 때마다 바뀌므로 글자만 직접 고침)
    const onPos = useCallback((last: number, atTop: boolean, atEnd: boolean) => {
        const v = viewRef.current;
        if (posRef.current && v) {
            posRef.current.textContent = `${Math.min(v.length, last + 1).toLocaleString('en-US')} / ${v.length.toLocaleString('en-US')}`;
        }
        setEdge(e => (e.top === atTop && e.end === atEnd ? e : {top: atTop, end: atEnd}));
    }, []);

    /* ---------- 검색 ---------- */

    const applyQuery = (next: string) => {
        if (next === query) {
            return;
        }
        if (only) {
            keep();
        }
        setQuery(next);
    };

    // 입력 후 잠깐 멈추면 검색
    useEffect(() => {
        const t = window.setTimeout(() => applyQuery(q.trim()), q.trim() ? 220 : 0);
        return () => clearTimeout(t);
    }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        if (!query || !result) {
            setFound(null);
            return;
        }
        const ac = new AbortController();
        fetchU32(api('search', result, `&q=${encodeURIComponent(query)}`), ac.signal)
            .then(lines => setFound({q: query, lines}))
            .catch(e => {
                if (e?.name !== 'AbortError') {
                    setFound({q: query, lines: new Uint32Array(0)});
                }
            });
        return () => ac.abort();
    }, [query, result]);

    // 검색된 줄 번호 → 지금 보기에서의 위치 (둘 다 오름차순이라 한 번 훑기)
    useEffect(() => {
        baseRef.current = null;
        if (!query || !view || found?.q !== query || open.only !== onlyQ) {
            setHits(null);
            return;
        }
        const {lines} = found;
        const pos = new Int32Array(Math.min(lines.length, view.length));
        let k = 0;
        for (let i = 0, j = 0; i < lines.length && j < view.length;) {
            const v = view[j] & LINE_MASK;
            if (v === lines[i]) {
                pos[k++] = j;
                i++;
                j++;
            } else if (v < lines[i]) {
                j++;
            } else {
                i++;
            }
        }
        const out = pos.slice(0, k);
        setHits(out);
        // 지금 보는 위치 다음의 첫 결과로
        const at = out.length ? lowerBound(out, listRef.current?.top() ?? 0) % out.length : 0;
        setCur(at);
        if (out.length) {
            centerOn(out[at]);
        }
    }, [found, query, view, open, onlyQ]); // eslint-disable-line react-hooks/exhaustive-deps

    // 결과 줄을 화면 가운데로 (그 자리 줄을 먼저 받아 둔 뒤 옮겨 빈 줄이 비치지 않게)
    const centerOn = (pos: number) => {
        const v = viewRef.current;
        if (v) {
            void loadLines(linesAt(v, pos - AHEAD, pos + AHEAD)).then(() => {
                if (viewRef.current === v) {
                    listRef.current?.show(pos);
                }
            });
        }
    };

    const step = (d: number) => {
        if (!hits || hits.length === 0) {
            return;
        }
        let n = cur + d;
        if (baseRef.current !== null) {
            const k = lowerBound(hits, baseRef.current);
            n = d > 0 ? k : k - 1;
            baseRef.current = null;
        }
        n = (n + hits.length) % hits.length;
        setCur(n);
        centerOn(hits[n]);
    };

    // 줄을 누르면: 결과 줄이면 그 결과가 지금 위치, 아니면 다음 이동이 그 줄에서 시작 (화면은 움직이지 않음)
    const onPick = (i: number) => {
        if (!hits || hits.length === 0) {
            return;
        }
        const k = lowerBound(hits, i);
        if (hits[k] === i) {
            baseRef.current = null;
            setCur(k);
        } else {
            baseRef.current = i;
        }
    };

    const re = useMemo(() => makeMatcher(query), [query]);
    const curPos = hits && hits.length ? hits[cur] : -1;

    const isHit = useCallback((i: number) => {
        if (!hits) {
            return false;
        }
        return hits[lowerBound(hits, i)] === i;
    }, [hits]);

    // 스크롤바 옆 결과 표시 (픽셀마다 한 번)
    useEffect(() => {
        const cv = canvasRef.current;
        if (!cv) {
            return;
        }
        const dpr = window.devicePixelRatio || 1;
        const h = Math.max(0, H - 4);
        cv.width = Math.round(10 * dpr);
        cv.height = Math.round(h * dpr);
        cv.style.height = `${h}px`;
        const ctx = cv.getContext('2d');
        if (!ctx) {
            return;
        }
        ctx.clearRect(0, 0, cv.width, cv.height);
        if (!hits || hits.length === 0 || count === 0 || h <= 0) {
            return;
        }
        const px = Math.round(h * dpr);
        const mark = new Uint8Array(px);
        const at = (p: number) => Math.min(px - 1, Math.floor(((p + 0.5) / count) * px));
        for (let i = 0; i < hits.length; i++) {
            mark[at(hits[i])] = 1;
        }
        // 결과 위치: 스크롤바 오른쪽 가는 금색 눈금 (빽빽하면 띠처럼 보이지 않게 옅게)
        ctx.fillStyle = 'rgba(233, 184, 78, 0.38)';
        const mh = Math.max(2, Math.round(2 * dpr));
        for (let y = 0; y < px; y++) {
            if (mark[y]) {
                ctx.fillRect(Math.round(6 * dpr), Math.min(px - mh, y), Math.round(4 * dpr), mh);
            }
        }
        if (curPos >= 0) {
            ctx.fillStyle = '#f5c869';
            const y = Math.min(px - mh * 2, at(curPos));
            ctx.fillRect(0, y, Math.round(10 * dpr), mh * 2);
        }
    }, [hits, curPos, count, H]);

    // Ctrl+F: 이 화면이 보일 때만 검색칸으로
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && rootRef.current?.offsetParent) {
                e.preventDefault();
                inputRef.current?.focus();
                inputRef.current?.select();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    /* ---------- 화면 ---------- */

    if (!result) {
        return <div className="lg-root log-container">
            <div className="lg-empty"><span>선택한 백테스팅 결과가 없습니다</span></div>
        </div>;
    }
    if (status === 'error') {
        return <div className="lg-root log-container">
            <div className="lg-empty"><span>로그 파일을 불러올 수 없습니다</span></div>
        </div>;
    }
    if (!meta || !view) {
        return <div className="lg-root log-container"><LoadingSpinner/></div>;
    }

    const searching = !!query && !hits;
    const all = LEVELS.reduce((s, l) => s + (l === 'ALL' ? 0 : meta.counts[l] ?? 0), 0) + (meta.counts.OTHER ?? 0);
    const counts: Record<string, number> = meta.symbols.find(s => s.name === symbol)?.counts ?? {
        ...meta.counts,
        ALL: all
    };
    const num = (n: number) => n.toLocaleString('en-US');

    return (
        <div ref={rootRef} className="lg-root log-container">
            <div className="lg-page">
                <div className="lg-bar">
                    <nav className="lg-levels" role="tablist" aria-label="로그 레벨">
                        <SlideMark value={level} className="bb-subtab-mark"/>
                        {LEVELS.map(l => (
                            <button key={l} type="button" role="tab" aria-selected={level === l}
                                    className={`bb-subtab${level === l ? ' on' : ''}`} onClick={() => {
                                if (l !== level) {
                                    keep();
                                    setLevel(l);
                                }
                            }}>
                                <span>{l === 'ALL' ? '전체' : l}</span>
                                <span className="cnt num">{num(counts[l] ?? 0)}</span>
                            </button>
                        ))}
                    </nav>
                    {meta.symbols.length > 0 && (
                        <Dropdown className="lg-sym" triggerClassName="lg-sym-btn" listClassName="bb-sym-list"
                                  ariaLabel="심볼 거르기" value={symbol}
                                  options={[{name: '', counts: {ALL: all}}, ...meta.symbols].map(s => ({
                                      value: s.name,
                                      label: (
                                          <>
                                              {s.name ? <SymbolLogo name={s.name}/> : null}
                                              <span className="sym">{s.name ?
                                                  <SymbolName symbol={s.name}/> : '전체 심볼'}</span>
                                              <span className="cnt bb-num">{num(s.counts.ALL)}</span>
                                          </>
                                      ),
                                  }))}
                                  onChange={name => {
                                      if (name !== symbol) {
                                          keep();
                                          setSymbol(name);
                                      }
                                  }}
                                  renderTrigger={isOpen => (
                                      <>
                                          {symbol ? <SymbolLogo name={symbol}/> : null}
                                          <span className="sym">{symbol ?
                                              <SymbolName symbol={symbol}/> : '전체 심볼'}</span>
                                          <ChevronDown size={14} strokeWidth={2}
                                                       className={`chev ${isOpen ? 'up' : ''}`} aria-hidden="true"/>
                                      </>
                                  )}/>
                    )}
                    <label className="lg-search">
                        <Search size={14} strokeWidth={1.75} aria-hidden="true"/>
                        <input ref={inputRef} value={q} placeholder="로그 검색" spellCheck={false} aria-label="로그 검색"
                               onChange={e => setQ(e.target.value)}
                               onKeyDown={e => {
                                   if (e.key === 'Enter') {
                                       e.preventDefault();
                                       if (q.trim() !== query) {
                                           applyQuery(q.trim());
                                       } else {
                                           step(e.shiftKey ? -1 : 1);
                                       }
                                   } else if (e.key === 'Escape') {
                                       setQ('');
                                   }
                               }}/>
                        {query && (
                            <span className="lg-scount num">
                                {searching || !hits ? '검색 중' : hits.length ? `${num(cur + 1)} / ${num(hits.length)}` : '결과 없음'}
                            </span>
                        )}
                        <button type="button" className="bb-ib lg-sb" aria-label="이전 결과 (Shift+Enter)"
                                data-tip="이전 결과 (Shift+Enter)"
                                disabled={!hits || hits.length === 0} onClick={() => step(-1)}>
                            <ChevronUp size={15} strokeWidth={2}/>
                        </button>
                        <button type="button" className="bb-ib lg-sb" aria-label="다음 결과 (Enter)"
                                data-tip="다음 결과 (Enter)"
                                disabled={!hits || hits.length === 0} onClick={() => step(1)}>
                            <ChevronDown size={15} strokeWidth={2}/>
                        </button>
                        <button type="button" className={`bb-ib lg-sb${only ? ' on' : ''}`} aria-pressed={only}
                                aria-label="검색된 줄만 보기" data-tip="검색된 줄만 보기"
                                onClick={() => {
                                    if (query) {
                                        keep();
                                    }
                                    setOnly(!only);
                                }}>
                            <ListFilter size={14} strokeWidth={2}/>
                        </button>
                        <button type="button" className="bb-ib lg-sb" aria-label="검색 지우기 (Esc)" data-tip="검색 지우기 (Esc)"
                                disabled={!q} onClick={() => {
                            setQ('');
                            inputRef.current?.focus();
                        }}>
                            <X size={14} strokeWidth={2}/>
                        </button>
                    </label>
                </div>

                {/* 레벨 · 심볼을 바꿔 목록을 새로 그릴 때 (첫 보기 1은 로딩 막이 걷히며 나타나므로 제외) */}
                <SwapFade value={Math.max(1, open.key)} cover="var(--bb-card-face)"
                          box={() => cardRef.current?.querySelector<HTMLElement>('.lg-body')}/>
                <section ref={cardRef} className="lg-card">
                    {count === 0
                        ? <div className="lg-empty"><span>일치하는 로그가 없습니다</span></div>
                        : <LogView key={open.key} ref={listRef} view={view} sep={open.sep} start={open.start}
                                   textOf={textOf}
                                   load={load} re={re} isHit={isHit} cur={curPos} onPick={onPick} onStep={step}
                                   onPos={onPos} onResize={setH}/>}
                    <canvas ref={canvasRef} className="lg-marks" aria-hidden="true"/>
                    <footer className="lg-foot">
                        <span ref={posRef} className="num">{count === 0 ? '0 / 0' : undefined}</span>
                        <span className="lg-foot-act">
                            <button type="button" className="bb-ib" aria-label="맨 위로 (Home)" data-tip="맨 위로 (Home)"
                                    disabled={count === 0 || edge.top} onClick={() => listRef.current?.home()}>
                                <ArrowUpToLine size={15} strokeWidth={1.75}/>
                            </button>
                            <button type="button" className="bb-ib" aria-label="맨 아래로 (End)" data-tip="맨 아래로 (End)"
                                    disabled={count === 0 || edge.end} onClick={() => listRef.current?.end()}>
                                <ArrowDownToLine size={15} strokeWidth={1.75}/>
                            </button>
                        </span>
                    </footer>
                </section>
            </div>
        </div>
    );
};

export default Log;
