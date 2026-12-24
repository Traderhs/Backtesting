const fsPromises = require("fs").promises;
const path = require("path");
const zlib = require("zlib");
const axios = require("axios");
const {readValues, getFileInfos} = require("./ParquetReader");

// =====================================================================================================================
// 거래 차트: 전략의 트레이딩 바와 다른 타임프레임의 봉 · 지표
//   가진 봉으로 만들 수 있으면 만들고, 없으면 바이낸스에서 받아 BackBoard 폴더에 저장 (엔진이 쓰는 Data 폴더에는 쓰지 않음)
// =====================================================================================================================

const KLINE_COLUMNS = ["Open", "High", "Low", "Close", "Volume"];

/*──────────────────────────── 타임프레임 ────────────────────────────*/

const DAY = 86400;
const UNIT_SECONDS = {m: 60, h: 3600, d: DAY, w: 7 * DAY};

/**
 * 봉 번호 ↔ 시작 시각 (초, UTC). 이웃한 봉은 번호가 1 차이
 * - 분 · 시간 · 일봉은 1970-01-01 00:00부터, 주봉은 월요일부터, 월 · 년봉은 달력대로
 * - next: 봉 시작 시각 → 그 봉이 마감하는 시각
 */
function parseTimeframe(name) {
    const match = /^([1-9]\d*)([mhdwMy])$/.exec(String(name));
    if (!match) {
        return null;
    }

    const count = Number(match[1]);
    const unit = match[2];

    if (unit === "M" || unit === "y") {
        const months = unit === "y" ? count * 12 : count;
        const index = (time) => {
            const date = new Date(time * 1000);

            return Math.floor((date.getUTCFullYear() * 12 + date.getUTCMonth()) / months);
        };
        const time = (i) => Date.UTC(Math.floor(i * months / 12), (i * months) % 12) / 1000;

        return {name, months, step: months * 31 * DAY, index, time, next: t => time(index(t) + 1)};
    }

    const step = count * UNIT_SECONDS[unit];
    const origin = unit === "w" ? 4 * DAY : 0;

    return {
        name, months: 0, step, origin,
        index: t => Math.floor((t - origin) / step),
        time: i => origin + i * step,
        next: t => t + step
    };
}

// fine 봉을 이어 붙이면 coarse 봉의 처음 · 끝과 늘 맞는지
//   이틀 이상 묶은 일봉은 재료로 쓰지 않음: 바이낸스 3일봉은 묶는 자리가 도중에 여러 번 바뀜
function fits(fine, coarse) {
    if (/^[1-9]\d*d$/.test(fine.name) && fine.step > DAY) {
        return false;
    }

    if (fine.months > 0) {
        return coarse.months > 0 && coarse.months % fine.months === 0;
    }

    if (coarse.months > 0) {
        return DAY % fine.step === 0;
    }

    return coarse.step % fine.step === 0 && (coarse.origin - fine.origin) % fine.step === 0;
}

// 월봉은 1M 대신 1mo 폴더 (폴더 이름은 대소문자를 가리지 않아 1분봉과 겹침)
const folderOf = (timeframe) => timeframe.name.replace(/M$/, "mo");
const timeframeOfFolder = (folder) => parseTimeframe(folder.replace(/mo$/, "M"));

/*──────────────────────────── 봉 묶기 ────────────────────────────*/

// 시간 순으로 들어오는 봉을 target 봉으로 묶어 bars에 쌓음
function createBundler(target, bars) {
    let bar = null;
    let end = -Infinity;

    return (time, open, high, low, close, volume) => {
        if (Number.isNaN(open) || Number.isNaN(high) || Number.isNaN(low) || Number.isNaN(close)) {
            return;
        }

        if (time >= end) {
            const index = target.index(time);
            end = target.time(index + 1);
            bar = {time: target.time(index), open, high, low, close, volume};
            bars.push(bar);
            return;
        }

        bar.high = Math.max(bar.high, high);
        bar.low = Math.min(bar.low, low);
        bar.close = close;
        bar.volume += volume;
    };
}

/*──────────────────────────── 가진 봉 ────────────────────────────*/

/**
 * 심볼 폴더에 있는 봉 (타임프레임마다 폴더 하나)
 * - from · until: 빠짐없이 가진 기간. 상장 직후라 첫 봉 시각이 타임프레임마다 다름 → 첫 트레이딩 바 안에서 시작하면 처음부터 가진 것으로 봄
 */
async function listSources(directory, period) {
    const root = path.dirname(directory);
    const sources = [];

    for (const folder of await fsPromises.readdir(root)) {
        const timeframe = timeframeOfFolder(folder);
        const infos = timeframe && await getFileInfos(path.join(root, folder));
        if (!infos || infos.length === 0) {
            continue;
        }

        sources.push({
            timeframe, infos, directory: path.join(root, folder),
            from: infos[0].start < period.firstClose ? -Infinity : infos[0].start,
            until: Math.min(
                timeframe.next(infos[infos.length - 1].end),
                timeframe.time(timeframe.index(period.until))
            )
        });
    }

    // 긴 봉부터: 같은 기간을 만들 때 읽는 양이 가장 적음
    return sources.sort((a, b) => b.timeframe.step - a.timeframe.step);
}

async function readSource(source, from, until, add) {
    const step = source.timeframe.months > 0 ? 0 : source.timeframe.step;

    for (const info of source.infos) {
        if (info.end < from || info.start >= until) {
            continue;
        }

        const {rows, times, values: [open, high, low, close, volume]} =
            await readValues(source.directory, info, step, "Open Time", KLINE_COLUMNS);

        for (let i = 0; i < rows; i++) {
            const time = times ? times[i] : info.start + i * step;
            if (time >= from && time < until) {
                add(time, open[i], high[i], low[i], close[i], volume[i]);
            }
        }
    }
}

/*──────────────────────────── 바이낸스에서 받기 ────────────────────────────*/

const KLINES_URL = "https://fapi.binance.com/fapi/v1/continuousKlines";
const NATIVE_TIMEFRAMES = ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "8h", "12h", "1d", "1w", "1M"].map(parseTimeframe);

const REQUEST_BARS = 499;           // 요청 하나에 받는 봉 (500개부터 무게가 2에서 5로 뜀)
const MAX_PARALLEL = 6;
const WEIGHT_SHARE = 1200;          // 1분 한도 2,400의 절반까지만: 나머지는 엔진이 봉을 받을 몫
const SAVED_BARS = 10000;           // 저장 파일 하나의 봉 수
const SETTLE_SECONDS = 60;          // 마감하고 이만큼 지난 봉만 저장 (마감 직후에는 값이 바뀔 수 있음)

let resumeAt = 0;                   // 한도에 가까워지면 이 시각까지 새 요청을 멈춤
let running = 0;
const waiting = [];

async function withSlot(job) {
    if (running >= MAX_PARALLEL) {
        await new Promise(resolve => waiting.push(resolve));
    }
    running++;

    try {
        return await job();
    } finally {
        running--;
        waiting.shift()?.();
    }
}

async function requestKlines(symbol, timeframe, from, until) {
    const wait = resumeAt - Date.now();
    if (wait > 0) {
        await new Promise(resolve => setTimeout(resolve, wait));
    }

    const response = await axios.get(KLINES_URL, {
        params: {
            pair: symbol, contractType: "PERPETUAL", interval: timeframe.name,
            startTime: from * 1000, endTime: until * 1000 - 1, limit: REQUEST_BARS
        },
        timeout: 10000,
        validateStatus: () => true
    }).catch(() => {
        throw new Error("바이낸스에 연결하지 못해 시세를 받지 못했습니다. 인터넷 연결을 확인해 주세요.");
    });

    const nextMinute = (Math.floor(Date.now() / 60000) + 1) * 60000;
    if (response.status === 429 || response.status === 418) {
        resumeAt = Math.max(nextMinute, Date.now() + Number(response.headers["retry-after"] || 0) * 1000);
        throw new Error("바이낸스 요청 한도에 걸려 시세를 받지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
    }
    if (Number(response.headers["x-mbx-used-weight-1m"]) >= WEIGHT_SHARE) {
        resumeAt = nextMinute;
    }
    if (response.status !== 200 || !Array.isArray(response.data)) {
        throw new Error(`바이낸스가 ${symbol} ${timeframe.name} 시세를 주지 않았습니다. (${response.data?.msg ?? response.status})`);
    }

    // [시작 시각, 시가, 고가, 저가, 종가, 거래량, …]
    return response.data.map(row => [row[0] / 1000, ...row.slice(1, 6).map(Number)]);
}

async function downloadKlines(symbol, timeframe, from, until) {
    const jobs = [];
    for (let i = timeframe.index(from); timeframe.time(i) < until; i += REQUEST_BARS) {
        const end = Math.min(timeframe.time(i + REQUEST_BARS), until);
        jobs.push(withSlot(() => requestKlines(symbol, timeframe, timeframe.time(i), end)));
    }

    return (await Promise.all(jobs)).flat();
}

/*──────────────────────────── 받은 봉 저장 ────────────────────────────*/

const savedPath = (symbol, timeframe, block) => path.join(
    process.env.PROJECT_DIR || process.cwd(), "BackBoard", "Continuous Klines", symbol, folderOf(timeframe),
    `${timeframe.time(block * SAVED_BARS)}.gz`
);

// 파일 내용: [받은 기간의 처음, 끝, 봉마다 (시각, 시가, 고가, 저가, 종가, 거래량)…]
async function readSaved(file) {
    try {
        const raw = zlib.gunzipSync(await fsPromises.readFile(file));
        const numbers = new Float64Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
        const rows = [];
        for (let i = 2; i < numbers.length; i += 6) {
            rows.push(Array.from(numbers.subarray(i, i + 6)));
        }

        return {from: numbers[0], until: numbers[1], rows};
    } catch {
        return null;
    }
}

async function writeSaved(file, {from, until, rows}) {
    const numbers = new Float64Array(2 + rows.length * 6);
    numbers.set([from, until]);
    rows.forEach((row, i) => numbers.set(row, 2 + i * 6));

    // 쓰는 도중에 꺼져도 반쪽 파일이 남지 않게 다른 이름으로 쓴 뒤 바꿈
    await fsPromises.mkdir(path.dirname(file), {recursive: true});
    await fsPromises.writeFile(`${file}.tmp`, zlib.gzipSync(Buffer.from(numbers.buffer)));
    await fsPromises.rename(`${file}.tmp`, file);
}

// 저장한 봉에 없는 앞뒤만 받아 이어 붙임
async function loadKlines(symbol, timeframe, block, from, until) {
    const file = savedPath(symbol, timeframe, block);
    const saved = await readSaved(file);
    if (saved && saved.from <= from && saved.until >= until) {
        return saved.rows;
    }

    const span = {from: Math.min(from, saved?.from ?? from), until: Math.max(until, saved?.until ?? until)};
    const parts = saved
        ? await Promise.all([
            downloadKlines(symbol, timeframe, span.from, saved.from), saved.rows,
            downloadKlines(symbol, timeframe, saved.until, span.until)
        ])
        : [await downloadKlines(symbol, timeframe, span.from, span.until)];
    const rows = parts.flat();

    const settled = Math.min(span.until, timeframe.time(timeframe.index(Date.now() / 1000 - SETTLE_SECONDS)));
    if (settled > span.from) {
        await writeSaved(file, {from: span.from, until: settled, rows: rows.filter(row => row[0] < settled)});
    }

    return rows;
}

// 같은 파일을 두 요청이 동시에 받아 쓰지 않게 차례로
const fileJobs = new Map();

function loadInTurn(symbol, timeframe, block, from, until) {
    const key = `${symbol}|${timeframe.name}|${block}`;
    const job = Promise.resolve(fileJobs.get(key)).catch(() => null)
        .then(() => loadKlines(symbol, timeframe, block, from, until));

    fileJobs.set(key, job);
    const clear = () => {
        if (fileJobs.get(key) === job) {
            fileJobs.delete(key);
        }
    };
    job.then(clear, clear);

    return job;
}

async function readDownloaded(symbol, target, from, until, add) {
    const timeframe = NATIVE_TIMEFRAMES.filter(native => fits(native, target)).pop();
    const last = timeframe.index(until - 1);

    const jobs = [];
    for (let block = Math.floor(timeframe.index(from) / SAVED_BARS); block <= Math.floor(last / SAVED_BARS); block++) {
        jobs.push(loadInTurn(
            symbol, timeframe, block,
            Math.max(from, timeframe.time(block * SAVED_BARS)),
            Math.min(timeframe.time(last + 1), timeframe.time((block + 1) * SAVED_BARS))
        ));
    }

    for (const rows of await Promise.all(jobs)) {
        for (const row of rows) {
            if (row[0] >= from && row[0] < until) {
                add(...row);
            }
        }
    }
}

/*──────────────────────────── 봉 만들기 ────────────────────────────*/

/**
 * 한 심볼의 다른 타임프레임 봉
 * - directory: 트레이딩 바 폴더, trading · target: 타임프레임
 * - 기간은 트레이딩 바와 같음 (period: 첫 봉 시작 ~ 마지막 봉 마감)
 */
async function openBars(symbol, directory, tradingName, targetName) {
    const trading = parseTimeframe(tradingName);
    const target = parseTimeframe(targetName);
    const infos = await getFileInfos(directory);
    if (!trading || !target || !infos || infos.length === 0) {
        return null;
    }

    const period = {
        from: infos[0].start, firstClose: trading.next(infos[0].start), until: trading.next(infos[infos.length - 1].end)
    };

    return {symbol, trading, target, period, sources: await listSources(directory, period)};
}

// 봉 번호 first ~ last (둘 다 포함)
async function buildBars({symbol, target, period, sources}, first, last) {
    const usable = sources.filter(source => fits(source.timeframe, target));
    const until = Math.min(target.time(last + 1), period.until);
    const bars = [];
    const add = createBundler(target, bars);

    // 이 봉이 끊기는 곳 (온전히 만들 수 있는 마지막 봉의 다음 번호)
    const endOf = (source) => source.until >= period.until ? last + 1 : Math.min(last + 1, target.index(source.until));

    let at = first;
    while (at <= last) {
        const start = target.time(at);
        const source = usable.find(candidate => candidate.from <= start && endOf(candidate) > at);

        if (source) {
            const end = endOf(source);
            await readSource(source, start, Math.min(target.time(end), until), add);
            at = end;
        } else {
            // 가진 봉이 없음: 가진 봉이 시작하는 곳까지 받음
            const next = usable.map(({from}) => target.index(from - 1) + 1).filter(index => index > at);
            const end = Math.min(last + 1, ...next);
            await readDownloaded(symbol, target, start, Math.min(target.time(end), until), add);
            at = end;
        }
    }

    return bars;
}

/*──────────────────────────── 나눠 주기 ────────────────────────────*/

const BLOCK_BARS = 10000;           // 한 묶음의 최대 봉 수 (트레이딩 바 파일 하나와 같음)
const BLOCK_ROWS = 1000000;         // 한 묶음을 만들 때 읽는 최대 행 수

// 전체 기간을 나눈 묶음 (시간 순). 파일 목록과 같은 모양이라 앞뒤로 더 받는 방식도 같음
function listBlocks({trading, target, period}) {
    const rowSeconds = target.step > trading.step ? trading.step : UNIT_SECONDS.m;
    const size = Math.max(1, Math.min(BLOCK_BARS, Math.floor(BLOCK_ROWS * rowSeconds / target.step)));
    const first = target.index(period.from);
    const last = target.index(period.until - 1);

    const blocks = [];
    for (let block = Math.floor(first / size); block <= Math.floor(last / size); block++) {
        const from = Math.max(first, block * size);
        const to = Math.min(last, (block + 1) * size - 1);
        blocks.push({first: from, last: to, start: target.time(from), end: target.time(to)});
    }

    return blocks;
}

/**
 * 요청한 구간의 봉
 * - atStart · atEnd: 전체 기간의 처음 · 끝까지 담았는지 (상장 첫날은 첫 봉 시각이 타임프레임마다 달라 기간만으로는 알 수 없음)
 */
async function getBars(symbol, directory, tradingName, targetName, fileRequest) {
    const context = await openBars(symbol, directory, tradingName, targetName);
    if (!context) {
        return {data: []};
    }

    const {target, period} = context;
    const {type, count, referenceTime} = fileRequest;
    const blocks = listBlocks(context);

    if (type === "newer" || type === "older") {
        // 가까운 묶음부터. 비어 있으면(거래가 멈췄던 기간) 봉이 나올 때까지 더 감
        const next = type === "newer"
            ? blocks.filter(block => block.start > referenceTime)
            : blocks.filter(block => block.end < referenceTime).reverse();

        const found = [];
        let seen = 0;
        while (seen < next.length && found.length < count) {
            const {first, last} = next[seen++];
            const bars = await buildBars(context, first, last);
            if (bars.length > 0) {
                found.push(bars);
            }
        }

        return {
            data: (type === "newer" ? found : found.reverse()).flat(),
            atStart: type === "older" && seen === next.length,
            atEnd: type === "newer" && seen === next.length
        };
    }

    let from = 0;
    let to = Math.min(blocks.length, count) - 1;
    if (type === "around") {
        // 기준 시각의 양쪽으로 bars개까지 드는 묶음
        const center = target.index(Math.max(period.from, Math.min(period.until - 1, referenceTime)));
        from = blocks.findIndex(block => block.last >= center - fileRequest.bars);
        to = blocks.findLastIndex(block => block.first <= center + fileRequest.bars);
    }

    // 비어 있으면(거래가 멈췄던 기간) 봉이 나올 때까지 양쪽으로 넓힘
    let data = await buildBars(context, blocks[from].first, blocks[to].last);
    while (data.length === 0 && (from > 0 || to < blocks.length - 1)) {
        from = Math.max(0, from - 1);
        to = Math.min(blocks.length - 1, to + 1);
        data = await buildBars(context, blocks[from].first, blocks[to].last);
    }

    return {data, atStart: from === 0, atEnd: to === blocks.length - 1};
}

// 전체 기간 · 묶음 수
async function getBarsMeta(symbol, directory, tradingName, targetName) {
    const context = await openBars(symbol, directory, tradingName, targetName);
    if (!context) {
        return null;
    }

    const blocks = listBlocks(context);

    return {from: blocks[0].start, to: blocks[blocks.length - 1].end, fileCount: blocks.length};
}

/*──────────────────────────── 지표 ────────────────────────────*/

/**
 * 다른 타임프레임 봉에 얹는 지표: 다시 계산하지 않고, 그 봉이 마감할 때 전략이 알고 있던 값
 * - 그때까지 마감한 마지막 트레이딩 바의 값 (아직 마감하지 않은 트레이딩 바의 값은 쓰지 않음)
 */
async function getBarsIndicator(symbol, directory, tradingName, targetName, bars) {
    const trading = parseTimeframe(tradingName);
    const target = parseTimeframe(targetName);
    const infos = await getFileInfos(directory);
    if (!trading || !target || !infos || bars.length === 0) {
        return [];
    }

    const step = trading.months > 0 ? 0 : trading.step;
    const closes = bars.map(bar => target.next(bar.time));
    const from = bars[0].time - 2 * trading.step;
    const until = closes[closes.length - 1];

    const data = [];
    let known = null;
    for (const info of infos) {
        if (info.end < from || info.start >= until) {
            continue;
        }

        const {rows, times, values: [values]} = await readValues(directory, info, step, "time", [symbol]);
        for (let i = 0; i < rows; i++) {
            const time = times ? times[i] : info.start + i * step;
            if (time < from) {
                continue;
            }

            const close = trading.next(time);
            while (data.length < bars.length && closes[data.length] < close) {
                data.push({time: bars[data.length].time, value: known});
            }
            known = Number.isNaN(values[i]) ? null : values[i];
        }
    }

    while (data.length < bars.length) {
        data.push({time: bars[data.length].time, value: known});
    }

    return data;
}

module.exports = {getBars, getBarsMeta, getBarsIndicator};
