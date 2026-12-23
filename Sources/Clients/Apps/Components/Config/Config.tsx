import {memo, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import LoadingSpinner from '../Common/LoadingSpinner';
import NoDataMessage from '../Common/NoDataMessage';
import SlideMark from '../Shell/SlideMark';
import SwapFade from '../Shell/SwapFade';
import {
    BarData,
    Bracket,
    CheckGroup,
    CodePage,
    EnginePage,
    IndicatorData,
    SourceInfo,
    STRATEGY_KEY,
    SymbolData,
    SymbolPage
} from './ConfigParts';
import './Config.css';

/* =================================================================
   백테스팅 설정 (탭 3개)
   - 위 탭: 심볼 · 바 데이터(이름 드롭다운으로 심볼 전환) · 엔진(조건 + 검사) · 전략 · 지표(목록 | 코드 | 설정)
   ================================================================= */

type Raw = Record<string, unknown>;

interface Parsed {
    root?: string
    settings: [string, unknown][]
    checks: CheckGroup[]
    symbols: SymbolData[]
    strategy?: SourceInfo
    indicators: IndicatorData[]
}

const obj = (v: unknown): Raw | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? v as Raw : undefined);
const num = (v: unknown) => (typeof v === 'number' ? v : Number(v) || 0);
const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));

const toBar = (kind: string, v: unknown): BarData | null => {
    const b = obj(v);
    if (!b || Object.keys(b).length === 0) {
        return null;
    }
    const p = obj(b['데이터 기간']) ?? {};
    const m = obj(b['누락된 바']) ?? {};
    return {
        kind,
        timeframe: str(b['타임프레임']),
        start: str(p['시작']),
        end: str(p['종료']),
        count: num(b['바 개수']),
        missingCount: num(m['개수']),
        missingTimes: Array.isArray(m['시각']) ? (m['시각'] as unknown[]).map(str) : [],
        path: str(b['데이터 경로']),
    };
};

const toSymbol = (s: Raw): SymbolData => {
    const refs = Array.isArray(s['참조 바 데이터']) ? s['참조 바 데이터'] as unknown[] : [];
    const bars = [
        toBar('트레이딩', s['트레이딩 바 데이터']),
        toBar('돋보기', s['돋보기 바 데이터']),
        ...refs.map((r, i) => toBar(refs.length > 1 ? `참조 ${i + 1}` : '참조', r)),
        toBar('마크 가격', s['마크 가격 바 데이터']),
    ].filter((b): b is BarData => b !== null);

    const ex = obj(s['거래소 정보']);
    const lev = obj(s['레버리지 구간']);
    const fr = obj(s['펀딩 비율']);
    const frp = obj(fr?.['데이터 기간']) ?? {};
    const brackets = Array.isArray(lev?.['구간']) ? (lev['구간'] as Raw[]).map((b): Bracket => ({
        num: num(b['구간 번호']),
        minNotional: num(b['최소 명목 가치']),
        maxNotional: num(b['최대 명목 가치']),
        maxLeverage: num(b['최대 레버리지']),
        maintMarginRatio: num(b['유지 마진율']),
        maintAmount: num(b['유지 금액']),
    })) : [];

    return {
        name: str(s['심볼 이름']),
        bars,
        exchange: ex ? {
            path: str(ex['데이터 경로']),
            fields: Object.entries(ex).filter(([k]) => k !== '데이터 경로')
        } : undefined,
        leverage: lev ? {path: str(lev['데이터 경로']), brackets} : undefined,
        funding: fr ? {
            path: str(fr['데이터 경로']),
            start: str(frp['시작']),
            end: str(frp['종료']),
            total: num(fr['합계 펀딩 횟수']),
            positive: num(fr['양수 펀딩 횟수']),
            negative: num(fr['음수 펀딩 횟수']),
            average: num(fr['평균 펀딩 비율']),
            max: num(fr['최고 펀딩 비율']),
            min: num(fr['최저 펀딩 비율']),
        } : undefined,
    };
};

// '… 검사' 항목은 검사 화면으로. 묶음(객체)으로 온 검사는 그 이름으로 한 묶음
// 엔진 설정 원본 순서 그대로: 실행 조건은 왼쪽 한 상자, 검사는 '주문 검사'와 '바 데이터 중복 검사' 두 상자
//   바 데이터 중복 검사 = 심볼 간 검사 4개(트레이딩 · 돋보기 · 참조 · 마크 가격) + 마크 가격 · 목표 중복 검사(마크 가격 바로 아래)
const splitEngine = (eng: Raw) => {
    const settings: [string, unknown][] = [];
    const order: [string, unknown][] = [];
    const dup: [string, unknown][] = [];
    const extra: [string, unknown][] = [];
    for (const [k, v] of Object.entries(eng)) {
        const o = obj(v);
        if (k.endsWith('검사') && o) {
            dup.push(...Object.entries(o));
        } else if (k.endsWith('검사') && k.includes('중복')) {
            extra.push([k, v]);
        } else if (k.endsWith('검사')) {
            order.push([k, v]);
        } else {
            settings.push([k, v]);
        }
    }
    for (const e of extra) {
        const at = dup.findIndex(([k]) => k.startsWith('마크 가격'));
        dup.splice(at >= 0 ? at + 1 : dup.length, 0, e);
    }
    const checks: CheckGroup[] = [
        ...(order.length ? [{title: '주문 검사', rows: order}] : []),
        ...(dup.length ? [{title: '바 데이터 중복 검사', rows: dup}] : []),
    ];
    return {settings, checks};
};

const parse = (raw: Raw): Parsed => {
    const eng = obj(raw['엔진 설정']) ?? {};
    const {settings, checks} = splitEngine(eng);
    const st = obj(raw['전략']);
    const inds = Array.isArray(raw['지표']) ? raw['지표'] as Raw[] : [];

    return {
        root: typeof eng['프로젝트 폴더'] === 'string' ? eng['프로젝트 폴더'] as string : undefined,
        settings,
        checks,
        symbols: (Array.isArray(raw['심볼']) ? raw['심볼'] as Raw[] : []).map(toSymbol),
        strategy: st ? {
            name: str(st['전략 이름']),
            className: str(st['전략 클래스 이름']) || undefined,
            headerPath: str(st['헤더 파일 경로']) || undefined,
            sourcePath: str(st['소스 파일 경로']) || undefined,
        } : undefined,
        indicators: inds.map(i => {
            const plot = obj(i['플롯']) ?? {};
            return {
                name: str(i['지표 이름']),
                className: str(i['지표 클래스 이름']) || undefined,
                timeframe: str(i['타임프레임']),
                dataPath: str(i['데이터 경로']) || undefined,
                headerPath: str(i['헤더 파일 경로']) || undefined,
                sourcePath: str(i['소스 파일 경로']) || undefined,
                plot: Object.entries(plot),
                plotted: plot['플롯 종류'] !== undefined && plot['플롯 종류'] !== '비활성화',
            };
        }),
    };
};

/* ---------- 탭 ---------- */

type Tab = 'symbol' | 'engine' | 'code';
const TABS: { id: Tab; label: string }[] = [
    {id: 'symbol', label: '심볼 · 바 데이터'},
    {id: 'engine', label: '엔진'},
    {id: 'code', label: '전략 · 지표'},
];

/* ---------- 화면 ---------- */

const Config = memo(({config: rawConfig}: { config: any }) => {
    const parsed = useMemo(() => {
        if (!rawConfig) {
            return null;
        }
        try {
            return parse(rawConfig as Raw);
        } catch (error) {
            console.error('Config 데이터 파싱 오류:', error);
            return undefined;
        }
    }, [rawConfig]);

    // 첫 진입 · 결과가 바뀔 때 최소 1초 로딩 (이전과 같음)
    const [shown, setShown] = useState(false);
    useEffect(() => {
        setShown(false);
        if (!rawConfig) {
            return;
        }
        const t = window.setTimeout(() => setShown(true), 1000);
        return () => clearTimeout(t);
    }, [rawConfig]);

    const [tab, setTab] = useState<Tab>('symbol');
    const [symName, setSymName] = useState('');
    const [codeSel, setCodeSel] = useState(STRATEGY_KEY);

    // 다른 탭 · 심볼을 고르면 맨 위부터
    const detailRef = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        detailRef.current?.scrollTo(0, 0);
    }, [tab, symName]);

    if (parsed === undefined) {
        return <NoDataMessage message="설정 파일을 읽을 수 없습니다" icon="error" description="결과 폴더의 설정 파일이 없거나 손상되었습니다"/>;
    }
    if (!parsed || !shown) {
        return <LoadingSpinner/>;
    }

    const symbol = parsed.symbols.find(x => x.name === symName) ?? parsed.symbols[0];
    return (<>
        <SwapFade value={tab} box={() => detailRef.current} head=".cf-tabs-top"/>
        <div ref={detailRef} className="cf-root">
            <div className={`cf-page${tab === 'code' ? ' tall' : ''}`}>
                <nav className="cf-tabs-top" role="tablist" aria-label="백테스팅 설정">
                    <SlideMark value={tab} className="bb-subtab-mark"/>
                    {TABS.map(t => (
                        <button key={t.id} type="button" role="tab" aria-selected={tab === t.id}
                                className={`bb-subtab${tab === t.id ? ' on' : ''}`} onClick={() => setTab(t.id)}>
                            <span>{t.label}</span>
                        </button>
                    ))}
                </nav>

                {tab === 'symbol' && (symbol
                    ? <SymbolPage key={symbol.name} s={symbol} symbols={parsed.symbols} onSelect={setSymName}
                                  root={parsed.root}/>
                    : <div className="cf-empty"><span>심볼이 없습니다</span></div>)}
                {tab === 'engine' && <EnginePage settings={parsed.settings} checks={parsed.checks}/>}
                {tab === 'code' &&
                    <CodePage strategy={parsed.strategy} items={parsed.indicators} sel={codeSel} onSel={setCodeSel}
                              root={parsed.root}/>}
            </div>
        </div>
    </>);
});

export default Config;
