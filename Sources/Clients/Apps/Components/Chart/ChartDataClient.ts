import type {CandleData} from './CandleStickRenderer';

// 거래 차트 데이터 요청 (HTTP · 바이너리)
//   서버 형식: [uint32 헤더 길이][헤더 JSON][8바이트 정렬][Float64 블록들]
//   예전 WebSocket JSON 응답과 같은 모양({candleData, indicatorResults})으로 풀어서 돌려줌

export interface ChartIndicatorResult {
    indicatorName: string;
    data: { time: number; value: number | null }[];
    error?: string;
}

export interface ChartDataResponse {
    action: string;
    requestId?: number;
    fileRequestType?: string;
    symbol?: string;
    result?: string;
    resultVersion?: number;
    error?: string;
    atStart?: boolean;  // 전체 기간의 처음 · 끝까지 담았는지 (전략의 타임프레임이 아닌 봉만)
    atEnd?: boolean;
    candleData: CandleData[];
    indicatorResults: ChartIndicatorResult[];
}

export interface ChartMeta {
    from: number;       // 첫 봉 시각 (초)
    to: number;         // 마지막 파일 끝 시각 (초)
    fileCount: number;
}

const nullable = (v: number) => (Number.isNaN(v) ? null : v);

export function decodeChartData(buffer: ArrayBuffer): ChartDataResponse {
    const view = new DataView(buffer);
    const headerLength = view.getUint32(0, true);
    const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, headerLength)));

    const dataStart = Math.ceil((4 + headerLength) / 8) * 8;
    const f64 = new Float64Array(buffer, dataStart);
    let offset = 0;
    const take = (len: number) => {
        const block = f64.subarray(offset, offset + len);
        offset += len;

        return block;
    };

    const n: number = header.n || 0;
    const time = take(n), open = take(n), high = take(n), low = take(n), close = take(n), volume = take(n);

    const candleData: CandleData[] = new Array(n);
    for (let i = 0; i < n; i++) {
        candleData[i] = {
            time: time[i],
            open: nullable(open[i]),
            high: nullable(high[i]),
            low: nullable(low[i]),
            close: nullable(close[i]),
            volume: nullable(volume[i])
        } as unknown as CandleData;
    }

    const indicatorResults: ChartIndicatorResult[] = (header.indicators || []).map((ind: any) => {
        const m: number = ind.length || 0;
        const times = ind.aligned ? time : take(m);
        const values = take(m);

        const data = new Array(m);
        for (let i = 0; i < m; i++) {
            data[i] = {time: times[i], value: nullable(values[i])};
        }

        const out: ChartIndicatorResult = {indicatorName: ind.indicatorName, data};
        if (ind.error) {
            out.error = ind.error;
        }

        return out;
    });

    return {
        action: header.action,
        requestId: header.requestId,
        fileRequestType: header.fileRequestType,
        symbol: header.symbol,
        result: header.result,
        resultVersion: header.resultVersion,
        error: header.error,
        atStart: header.atStart,
        atEnd: header.atEnd,
        candleData,
        indicatorResults
    };
}

// 전체 기간의 처음 · 끝까지 받았으면 기간을 실제 첫 봉 · 마지막 봉의 시각으로 (상장 첫날은 첫 봉 시각이 타임프레임마다 다름)
export function withEnds(meta: ChartMeta | null, {atStart, atEnd}: ChartDataResponse, bars: CandleData[]): ChartMeta | null {
    return !meta || bars.length === 0 ? meta : {
        ...meta,
        from: atStart ? Number(bars[0].time) : meta.from,
        to: atEnd ? Number(bars[bars.length - 1].time) : meta.to
    };
}

export async function fetchChartData(payload: any, signal?: AbortSignal): Promise<ChartDataResponse> {
    const res = await fetch('/api/chart-data', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload),
        signal
    });

    if (!res.ok) {
        throw new Error(`차트 데이터 요청 실패 (${res.status})`);
    }

    return decodeChartData(await res.arrayBuffer());
}

export async function fetchChartMeta(symbol: string, timeframe: string, result: string, resultVersion: number): Promise<ChartMeta | null> {
    try {
        const qs = new URLSearchParams({symbol, timeframe, result, resultVersion: String(resultVersion)});
        const res = await fetch(`/api/chart-meta?${qs}`);
        if (!res.ok) {
            return null;
        }

        const json = await res.json();
        if (!json || json.error || typeof json.from !== 'number' || typeof json.to !== 'number') {
            return null;
        }

        return {from: json.from, to: json.to, fileCount: json.fileCount || 0};
    } catch {
        return null;
    }
}

// 정렬된 시각 배열에서 t 이하의 마지막 인덱스 (없으면 0)
export function lowerIndexByTime(data: { time: any }[], t: number): number {
    let lo = 0, hi = data.length - 1, ans = 0;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (Number(data[mid].time) <= t) {
            ans = mid;
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }

    return ans;
}

// 가장 가까운 시각의 인덱스
export function nearestIndexByTime(data: { time: any }[], t: number): number {
    if (data.length === 0) {
        return 0;
    }

    const i = lowerIndexByTime(data, t);
    if (i + 1 < data.length && Math.abs(Number(data[i + 1].time) - t) < Math.abs(Number(data[i].time) - t)) {
        return i + 1;
    }

    return i;
}
