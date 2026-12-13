// 셸 공통 메뉴 정의 (사이드바 · 상단바 · 상태바가 같은 이름을 쓰도록)

export const RESULT_TABS = ["Overview", "Performance", "Plot", "Chart", "TradeList", "Config", "Log"];

export const TAB_LABEL: Record<string, string> = {
    StrategyEditor: '전략 에디터',
    Overview: '오버뷰',
    Performance: '성과 지표',
    Plot: '성과 분석',
    Chart: '거래 차트',
    TradeList: '거래 내역',
    Config: '백테스팅 설정',
    Log: '백테스팅 로그'
};

export const TAB_GROUP: Record<string, string> = {
    StrategyEditor: '작업공간',
    Overview: '결과',
    Performance: '결과',
    Plot: '결과',
    Chart: '결과',
    TradeList: '결과',
    Config: '기록',
    Log: '기록'
};

// 성과 분석 구역 (한 페이지 안, 머리 탭은 해당 구역으로 이동)
export const PLOT_TYPES: { id: string, label: string }[] = [
    {id: 'equity-drawdown', label: '자산 · 드로우다운'},
    {id: 'side-pnl', label: '방향별 손익'},
    {id: 'profit-loss-comparison', label: '시점별 순손익'},
    {id: 'rolling', label: '롤링 성과'},
    {id: 'holding-time-pnl-distribution', label: '보유 시간 분포'},
    {id: 'symbol-performance', label: '심볼별 성과'}
];

// 필터 패널을 열 수 있는 화면 (거래 기반 결과 화면)
export const FILTER_TABS = ["Overview", "Performance", "Plot", "Chart", "TradeList"];

// yyyymmdd_hhmmss → yyyy-mm-dd hh:mm:ss
export const formatResultName = (name: string | null | undefined) => {
    if (!name) {
        return '';
    }

    const m = name.match(/^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})$/);
    return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}` : name;
};

// 거래 내역의 0번 행(초기 자금)은 거래 수에서 뺀다
export const tradeCount = (rows: { "거래 번호": number }[] | undefined) => {
    if (!rows || rows.length === 0) {
        return 0;
    }

    return rows.filter(r => Number(r["거래 번호"]) !== 0).length;
};

// 축약 전 전체 금액 → '+$1,018,442.17' (compactUsd 의 툴팁 · 복사용)
export const fullUsd = (v: number) => {
    const s = v < 0 ? '−' : v > 0 ? '+' : '';
    return `${s}$${Math.abs(v).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
};

// $1.2M · $12.3K 식 축약 (부호 포함)
export const compactUsd = (v: number) => {
    const a = Math.abs(v);
    const s = v < 0 ? '−' : v > 0 ? '+' : '';

    if (a >= 1e9) return `${s}$${(a / 1e9).toFixed(2)}B`;
    if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(a >= 1e8 ? 1 : 2)}M`;
    if (a >= 1e3) return `${s}$${(a / 1e3).toFixed(a >= 1e5 ? 0 : 1)}K`;

    return `${s}$${a.toFixed(0)}`;
};
