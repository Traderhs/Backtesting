import {formatDuration} from '@/Components/Performance/Utils';
import {Deal, fmtMoney, fmtMoneyShort, fmtNum, fmtPct} from './PlotParts';

/* =================================================================
   롤링 성과 · 심볼별 성과가 함께 쓰는 지표 정의
   - 롤링: 직전 N건으로 계산 / 심볼별: 그 심볼의 처음부터 지금까지로 계산 (식은 같음)
   - 순서는 성과 지표 화면 카드 순서: 펀딩 → 수수료 → 손익 합계 → 평균 손익 → 승률 · 손익비 → 거래 → 시장 참여 → 보유 시간
   - 모두 거래 번호 단위 합계(Acc)로 구함 → 추가 · 제거가 O(1) 이라 거래가 많아도 가벼움
   ================================================================= */

export interface Acc {
    n: number;          // 거래 수
    wins: number;       // 순손익 0 이상
    sumWin: number;     // 수익 거래 순손익 합
    sumLoss: number;    // 손실 거래 순손익 합 (절댓값)
    sumPnl: number;
    sumRate: number;    // 개별 순손익률 합
    sumTot: number;     // 전체 순손익률 합
    liq: number;
    fee: number;
    fundN: number;
    fundSum: number;
    hold: number;       // 보유 시간 합 (초, 거래별 단순 합)
}

export const emptyAcc = (): Acc => ({n: 0, wins: 0, sumWin: 0, sumLoss: 0, sumPnl: 0, sumRate: 0, sumTot: 0, liq: 0, fee: 0, fundN: 0, fundSum: 0, hold: 0});

// s = 1: 더하기, s = -1: 빼기 (롤링 창에서 나가는 거래)
export const accAdd = (a: Acc, d: Deal, s = 1) => {
    a.n += s;
    if (d.pnl >= 0) {
        a.wins += s;
        a.sumWin += s * d.pnl;
    } else {
        a.sumLoss -= s * d.pnl;
    }
    a.sumPnl += s * d.pnl;
    a.sumRate += s * d.rate;
    a.sumTot += s * d.totRate;
    a.liq += s * d.liq;
    a.fee += s * d.fee;
    a.fundN += s * d.fundN;
    a.fundSum += s * d.fundSum;
    a.hold += s * d.holdSec;
};

type Kind = 'money' | 'pct' | 'ratio' | 'count' | 'dur';

export interface MetricDef {
    kind: Kind;
    value: (a: Acc) => number | null;   // null: 정의되지 않음 (그리지 않음)
    signed?: boolean;                   // + · − 의미가 있는 값 (0선 표시)
    additive?: boolean;                 // 거래 수에 비례하는 합계 · 횟수 (롤링 기준선은 N건당으로 환산)
}

export const METRICS: Record<string, MetricDef> = {
    '펀딩 횟수': {kind: 'count', value: a => a.fundN, additive: true},
    '펀딩비 합계': {kind: 'money', value: a => a.fundSum, signed: true, additive: true},
    '수수료 합계': {kind: 'money', value: a => a.fee, additive: true},
    '순손익 합계': {kind: 'money', value: a => a.sumPnl, signed: true, additive: true},
    '평균 순손익': {kind: 'money', value: a => (a.n ? a.sumPnl / a.n : null), signed: true},
    '평균 개별 순손익률': {kind: 'pct', value: a => (a.n ? a.sumRate / a.n : null), signed: true},
    '평균 전체 순손익률': {kind: 'pct', value: a => (a.n ? a.sumTot / a.n : null), signed: true},
    '승률': {kind: 'pct', value: a => (a.n ? (a.wins / a.n) * 100 : null)},
    // 손실 거래가 없으면 ∞ → 그리지 않음, 수익 거래가 없으면 0
    '손익비': {
        kind: 'ratio',
        value: a => {
            const losses = a.n - a.wins;
            if (!losses) {
                return null;
            }
            return a.wins ? (a.sumWin / a.wins) / (a.sumLoss / losses) : 0;
        },
    },
    '수익 팩터': {kind: 'ratio', value: a => (a.sumLoss > 0 ? a.sumWin / a.sumLoss : null)},
    '진입 횟수': {kind: 'count', value: a => a.n},
    '강제 청산 횟수': {kind: 'count', value: a => a.liq, additive: true},
    '평균 보유 시간': {kind: 'dur', value: a => (a.n ? a.hold / a.n : null)},
};

// 롤링 성과: 직전 N건이 늘 N건이라 진입 횟수는 뺌
export const ROLL_METRICS = ['펀딩 횟수', '펀딩비 합계', '수수료 합계', '순손익 합계', '평균 순손익', '평균 개별 순손익률',
    '평균 전체 순손익률', '승률', '손익비', '수익 팩터', '강제 청산 횟수', '평균 보유 시간'];

const dur = (s: number) => (s > 0 ? formatDuration(new Date(0), new Date(s * 1000)) : '0초');

// 값 표시 (툴팁 · 범례)
export const metricFormat = (m: string) => {
    switch (METRICS[m]?.kind) {
        case 'money':
            return (v: number) => fmtMoney(v, !!METRICS[m].signed);
        case 'pct':
            return (v: number) => fmtPct(v, !!METRICS[m].signed);
        case 'ratio':
            return (v: number) => fmtNum(v);
        case 'count':
            // 롤링 기준선(N건당 환산)은 소수가 나옴 → 소수 한 자리
            return (v: number) => `${v.toLocaleString('en-US', {maximumFractionDigits: Number.isInteger(v) ? 0 : 1})}회`;
        case 'dur':
            return dur;
        default:
            return (v: number) => fmtNum(v);
    }
};

// 축 눈금 (금액은 짧게)
export const metricAxisFormat = (m: string) => {
    switch (METRICS[m]?.kind) {
        case 'money':
            return (v: number) => fmtMoneyShort(v);
        case 'pct':
            return (v: number) => fmtPct(v, false, Math.abs(v) >= 100 ? 0 : 1);
        default:
            return metricFormat(m);
    }
};
