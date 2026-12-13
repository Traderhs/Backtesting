const fsPromises = require("fs").promises;
const path = require("path");
const zlib = require("zlib");
const axios = require('axios');

// =====================================================================================================================
// 로고 관련
// =====================================================================================================================

const manualSymbolIdMap = {
    'btc': 'bitcoin',
    'eth': 'ethereum',
    'usdt': 'tether',
    'bnb': 'binancecoin',
    'sol': 'solana',
    'usdc': 'usd-coin',
    'xrp': 'ripple',
    'doge': 'dogecoin',
    'ton': 'the-open-network',
    'ada': 'cardano',
    'shib': 'shiba-inu',
    'avax': 'avalanche-2',
    'trx': 'tron',
    'dot': 'polkadot',
    'link': 'chainlink',
    'wbtc': 'wrapped-bitcoin',
    'bch': 'bitcoin-cash',
    'near': 'near',
    'matic': 'matic-network',
    'ltc': 'litecoin',
    'icp': 'internet-computer',
    'uni': 'uniswap',
    'dai': 'dai',
    'leo': 'leo-token',
    'steth': 'staked-ether',
    'kas': 'kaspa',
    'etc': 'ethereum-classic',
    'op': 'optimism',
    'xlm': 'stellar',
    'okb': 'okb',
    'inj': 'injective-protocol',
    'fil': 'filecoin',
    'imx': 'immutable-x',
    'hbar': 'hedera-hashgraph',
    'cro': 'crypto-com-chain',
    'tao': 'bittensor',
    'apt': 'aptos',
    'vet': 'vechain',
    'ldo': 'lido-dao',
    'mkr': 'maker',
    'rndr': 'render-token',
    'grt': 'the-graph',
    'arb': 'arbitrum',
    'atom': 'cosmos',
    'mnt': 'mantle',
    'tia': 'celestia',
    'ethfi': 'ether-fi',
    'fet': 'fetch-ai',
    'sei': 'sei-network',
    'weth': 'weth',
    'stx': 'blockstack',
    'aave': 'aave',
    'theta': 'theta-token',
    'reth': 'rocket-pool-eth',
    'algo': 'algorand',
    'floki': 'floki',
    'sui': 'sui',
    'fdusd': 'first-digital-usd',
    'ftm': 'fantom',
    'ena': 'ethena',
    'axs': 'axie-infinity',
    'core': 'core-dao',
    'bonk': 'bonk',
    'snx': 'havven',
    'zeta': 'zetachain',
    'bgb': 'bitget-token',
    'agix': 'singularitynet',
    'xtz': 'tezos',
    'pyth': 'pyth-network',
    'beam': 'beam-2',
    'bsv': 'bitcoin-sv',
    'jup': 'jupiter-exchange-solana',
    'kava': 'kava',
    'chz': 'chiliz',
    'ordi': 'ordinals',
    'wld': 'worldcoin-wld',
    'wemix': 'wemix-token',
    'ocean': 'ocean-protocol',
    'hnt': 'helium',
    'gala': 'gala',
    'eos': 'eos',
    'mina': 'mina-protocol',
    'astr': 'astar',
    'rose': 'oasis-network',
    'pepe': 'pepe',
    'cfx': 'conflux-token',
    'xdc': 'xdce-network',
    'neo': 'neo',
    'flow': 'flow',
    'rune': 'thorchain',
    'kcs': 'kucoin-shares',
    'akt': 'akash-network',
    'sand': 'the-sandbox',
    'xec': 'ecash',
    'iota': 'iota',
    'blur': 'blur-token',
    'usdd': 'usdd',
    'gt': 'gatetoken',
    'ar': 'arweave',
    'osmo': 'osmosis',
    'mana': 'decentraland',
    'zec': 'zcash',
    'klay': 'klay-token',
    'egld': 'elrond-erd-2',
};

let binanceSymbolCache = null;
let coinGeckoListCache = null;
let lastCoinGeckoCall = 0;
const COINGECKO_RATE_LIMIT_MS = 2000;

const BINANCE_24HR_TICKER_URL = "https://api.binance.com/api/v3/ticker/24hr";
const COINGECKO_LIST_URL = "https://api.coingecko.com/api/v3/coins/list";
const USDT_LOGO_URLS = ["https://coin-images.coingecko.com/coins/images/325/small/Tether.png", "https://s2.coinmarketcap.com/static/img/coins/64x64/825.png", "https://assets.coingecko.com/coins/images/325/thumb/Tether-logo.png"];

async function rateLimitedCoinGeckoCall(url) {
    const now = Date.now();
    const timeSinceLastCall = now - lastCoinGeckoCall;

    if (timeSinceLastCall < COINGECKO_RATE_LIMIT_MS) {
        const waitTime = COINGECKO_RATE_LIMIT_MS - timeSinceLastCall;
        await new Promise(resolve => setTimeout(resolve, waitTime));
    }

    lastCoinGeckoCall = Date.now();

    if (!axios) {
        throw new Error('axios not available');
    }

    return axios.get(url, {timeout: 15000, validateStatus: (status) => status >= 200 && status < 400});
}

async function getBinanceSymbols() {
    if (binanceSymbolCache) {
        return binanceSymbolCache;
    }

    try {
        const response = await axios.get(BINANCE_24HR_TICKER_URL, {timeout: 10000});
        binanceSymbolCache = response.data;

        return binanceSymbolCache;
    } catch (error) {
        return null;
    }
}

async function isBinanceSymbol(symbol) {
    const binanceData = await getBinanceSymbols();
    if (!binanceData) {
        return false;
    }

    return binanceData.some(ticker => ticker.symbol === symbol.toUpperCase());
}

function extractBaseAsset(symbol) {
    const upperSymbol = symbol.toUpperCase();
    const quotePatterns = [/USDT$/, /USDC$/, /BUSD$/, /FDUSD$/, /TUSD$/, /BNB$/, /ETH$/, /BTC$/, /EUR$/, /GBP$/, /TRY$/, /RUB$/, /UAH$/, /BIDR$/, /BKRW$/, /DAI$/, /PAXG$/, /VAI$/];

    for (const pattern of quotePatterns) {
        if (pattern.test(upperSymbol)) {
            return upperSymbol.replace(pattern, '');
        }
    }
    return upperSymbol;
}

async function getCoinGeckoList() {
    if (coinGeckoListCache) {
        return coinGeckoListCache;
    }

    try {
        const response = await rateLimitedCoinGeckoCall(COINGECKO_LIST_URL);
        coinGeckoListCache = response.data;

        return coinGeckoListCache;
    } catch (error) {
        return null;
    }
}

async function findCoinGeckoId(symbolName) {
    const targetSymbol = symbolName.toLowerCase() === 'usdt' ? 'usdt' : symbolName.replace(/usdt$/i, "").toLowerCase();
    if (manualSymbolIdMap[targetSymbol]) {
        return manualSymbolIdMap[targetSymbol];
    }

    const coinList = await getCoinGeckoList();
    if (coinList) {
        const potentialMatches = coinList.filter(coin => coin.symbol === targetSymbol);
        if (potentialMatches.length > 0) {
            let coinEntry = potentialMatches.find(coin => coin.id === targetSymbol);
            if (!coinEntry) {
                coinEntry = potentialMatches[0];
            }

            return coinEntry.id;
        }
    }
    return null;
}

async function findLogoUrl(symbol) {
    const isBinance = await isBinanceSymbol(symbol);

    if (isBinance) {
        const baseAsset = extractBaseAsset(symbol);
        const reliableUrls = {
            'BTC': ['https://coin-images.coingecko.com/coins/images/1/small/bitcoin.png'],
            'ETH': ['https://coin-images.coingecko.com/coins/images/279/small/ethereum.png'],
            'BNB': ['https://coin-images.coingecko.com/coins/images/825/small/bnb-icon2_2x.png'],
            'SOL': ['https://coin-images.coingecko.com/coins/images/4128/small/solana.png'],
            'ADA': ['https://coin-images.coingecko.com/coins/images/975/small/cardano.png'],
            'DOGE': ['https://coin-images.coingecko.com/coins/images/5/small/dogecoin.png'],
            'XRP': ['https://coin-images.coingecko.com/coins/images/44/small/xrp-symbol-white-128.png'],
            'DOT': ['https://coin-images.coingecko.com/coins/images/12171/small/polkadot.png'],
            'AVAX': ['https://coin-images.coingecko.com/coins/images/12559/small/Avalanche_Circle_RedWhite_Trans.png'],
            'LINK': ['https://coin-images.coingecko.com/coins/images/877/small/chainlink-new-logo.png'],
            'LTC': ['https://coin-images.coingecko.com/coins/images/2/small/litecoin.png'],
            'TRX': ['https://coin-images.coingecko.com/coins/images/1094/small/tron-logo.png'],
            'ATOM': ['https://coin-images.coingecko.com/coins/images/1481/small/cosmos_hub.png'],
            'NEAR': ['https://coin-images.coingecko.com/coins/images/10365/small/near.jpg'],
            'ETC': ['https://coin-images.coingecko.com/coins/images/453/small/ethereum-classic-logo.png'],
            'FIL': ['https://coin-images.coingecko.com/coins/images/12817/small/filecoin.png'],
            'INJ': ['https://coin-images.coingecko.com/coins/images/12882/small/Secondary_Symbol.png'],
            'SUI': ['https://coin-images.coingecko.com/coins/images/26375/small/sui-ocean-square.png'],
            'APT': ['https://coin-images.coingecko.com/coins/images/26455/small/aptos_round.png'],
            'ARB': ['https://coin-images.coingecko.com/coins/images/16547/small/photo_2023-03-29_21.47.00.jpeg']
        };

        const logoPatterns = [];
        if (reliableUrls[baseAsset]) {
            logoPatterns.push(...reliableUrls[baseAsset]);
        }

        logoPatterns.push(`https://coin-images.coingecko.com/coins/images/1/small/${baseAsset.toLowerCase()}.png`, `https://bin.bnbstatic.com/image/coin/${baseAsset}.png`);

        try {
            for (const pattern of logoPatterns) {
                const headResponse = await axios.head(pattern, {
                    timeout: 5000, validateStatus: (status) => status >= 200 && status < 400
                });

                const contentType = headResponse.headers['content-type'];
                if (contentType && contentType.startsWith('image/')) {
                    return pattern;
                }
            }
        } catch (error) {
        }
    }

    const coinId = await findCoinGeckoId(symbol);
    if (!coinId) {
        return null;
    }

    try {
        const apiUrl = `https://api.coingecko.com/api/v3/coins/${coinId}`;
        const geckoResponse = await rateLimitedCoinGeckoCall(apiUrl);
        const imageUrl = geckoResponse.data?.image?.small || geckoResponse.data?.image?.thumb || geckoResponse.data?.image?.large;

        if (imageUrl) {
            return imageUrl;
        }
    } catch (error) {
    }

    return null;
}

async function downloadAndSaveImage(imageUrl, savePath) {
    try {
        const response = await axios({url: imageUrl, method: 'GET', responseType: 'stream', timeout: 15000});
        await fsPromises.mkdir(path.dirname(savePath), {recursive: true});
        const writer = require("fs").createWriteStream(savePath);
        response.data.pipe(writer);

        return new Promise((resolve, reject) => {
            writer.on('finish', () => resolve());
            writer.on('error', reject);
        });
    } catch (error) {
        throw error;
    }
}

async function initializeFallbackImage(iconDir) {
    const fallbackPath = path.join(iconDir, "USDT.png");
    try {
        await fsPromises.access(fallbackPath, require("fs").constants.F_OK);
        return;
    } catch (error) {
        // 무시
    }

    for (const url of USDT_LOGO_URLS) {
        try {
            await fsPromises.mkdir(path.dirname(fallbackPath), {recursive: true});
            await downloadAndSaveImage(url, fallbackPath);

            return;
        } catch (downloadError) {
        }
    }
}

// =====================================================================================================================
// 캔들 및 지표 데이터 로드
// =====================================================================================================================

// 열 단위 parquet 읽기 (hyparquet, ESM 전용이라 동적 import)
//   필요한 열만 읽어 Float64Array로 디코딩하고, 파일별 결과를 LRU로 캐시
let hyparquetPromise = null;
const loadHyparquet = () => hyparquetPromise ??= import("hyparquet");

// hyparquet 기본 지원은 SNAPPY 뿐이라 엔진이 쓰는 나머지 압축은 Node 내장 zlib 으로 풂
const toBytes = (buf) => new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
const PARQUET_COMPRESSORS = {
    BROTLI: (input) => toBytes(zlib.brotliDecompressSync(input)),
    GZIP: (input) => toBytes(zlib.gunzipSync(input)),
    ...(typeof zlib.zstdDecompressSync === "function" ? {ZSTD: (input) => toBytes(zlib.zstdDecompressSync(input))} : {})
};

const COLUMN_CACHE_MAX = 160;              // 1분봉 파일 하나(1만 행 × 6열) ≈ 0.5MB → 최대 ≈ 80MB
const columnCache = new Map();             // key: `${filePath}|${columns}` → {rows, cols}
const fileInfoCache = {};

function toSeconds(v) {
    let t = Number(v);
    if (t > 1e10) {
        t = Math.floor(t / 1000);
    }

    return t;
}

// 열 이름 → Float64Array (null · 문자열 'NaN' → NaN, 시각 열은 초 단위)
async function readColumns(filePath, columns, timeColumn) {
    const key = `${filePath}|${columns.join(",")}`;
    const cached = columnCache.get(key);
    if (cached) {
        columnCache.delete(key);
        columnCache.set(key, cached);

        return cached;
    }

    const {parquetRead, parquetMetadata} = await loadHyparquet();
    const buf = await fsPromises.readFile(filePath);
    const file = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const metadata = parquetMetadata(file);
    const rows = Number(metadata.num_rows);

    const available = new Set(metadata.schema.map(s => s.name));
    const missing = columns.filter(c => !available.has(c));
    if (missing.length > 0) {
        throw new Error(`열 없음: ${missing.join(", ")}`);
    }

    const cols = {};
    columns.forEach(c => {
        cols[c] = new Float64Array(rows).fill(NaN);
    });

    await parquetRead({
        file, metadata, columns, utf8: false, compressors: PARQUET_COMPRESSORS,
        onChunk: ({columnName, columnData, rowStart}) => {
            const out = cols[columnName];
            if (!out) {
                return;
            }

            const isTime = columnName === timeColumn;
            for (let i = 0; i < columnData.length; i++) {
                const v = columnData[i];
                if (v === null || v === undefined) {
                    continue;
                }

                out[rowStart + i] = isTime ? toSeconds(v) : (typeof v === "string" ? parseFloat(v) : Number(v));
            }
        }
    });

    const entry = {rows, cols};
    columnCache.set(key, entry);
    while (columnCache.size > COLUMN_CACHE_MAX) {
        columnCache.delete(columnCache.keys().next().value);
    }

    return entry;
}

async function clearChartDataCaches() {
    columnCache.clear();

    Object.keys(fileInfoCache).forEach(key => {
        delete fileInfoCache[key];
    });
}

function sortFileInfos(fileInfos) {
    return fileInfos.sort((a, b) => a.start - b.start || a.end - b.end || a.file.localeCompare(b.file));
}

function normalizeTimeSeries(data) {
    // 파일이 시간 순이라 대부분 이미 정렬 · 중복 없음 → 확인만 하고 통과
    let sorted = true;
    for (let i = 1; i < data.length; i++) {
        if (!(data[i].time > data[i - 1].time)) {
            sorted = false;
            break;
        }
    }

    if (sorted) {
        return data;
    }

    data.sort((a, b) => a.time - b.time);

    const deduped = [];
    let lastTime = null;

    data.forEach(item => {
        if (item.time === lastTime) {
            deduped[deduped.length - 1] = item;
        } else {
            deduped.push(item);
            lastTime = item.time;
        }
    });

    return deduped;
}

async function getFileInfos(directory) {
    const cacheKey = path.resolve(directory);
    if (fileInfoCache[cacheKey]) {
        return fileInfoCache[cacheKey];
    }

    try {
        let files = await fsPromises.readdir(directory);
        const dirName = path.basename(directory);

        files = files.filter((file) => file.endsWith(".parquet") && file !== `${dirName}.parquet`);
        const fileInfos = files.map(file => {
            const parts = file.slice(0, -8).split("_");
            return {file, start: Number(parts[0]), end: Number(parts[1])};
        }).filter(info => !isNaN(info.start) && !isNaN(info.end));
        sortFileInfos(fileInfos);
        fileInfoCache[cacheKey] = fileInfos;

        return fileInfos;
    } catch (err) {
        return null;
    }
}

// 기준 시각이 든 파일 (없으면 그 이전의 마지막 파일, 그것도 없으면 첫 파일)
function anchorFileIndex(fileInfos, referenceTime) {
    const inside = fileInfos.findIndex(info => referenceTime >= info.start && referenceTime <= info.end);
    if (inside >= 0) {
        return inside;
    }

    for (let i = fileInfos.length - 1; i >= 0; i--) {
        if (fileInfos[i].end <= referenceTime) {
            return i;
        }
    }

    return 0;
}

const CANDLE_COLUMNS = ["Open Time", "Open", "High", "Low", "Close", "Volume"];

async function getCandleDataByFiles(directory, fileRequest) {
    const {type, count, referenceTime} = fileRequest;

    const fileInfos = await getFileInfos(directory);
    if (!fileInfos) {
        return [];
    }

    let filesToReadInfo = [];
    if (type === "initial") {
        filesToReadInfo = fileInfos.slice(0, count);
    } else if (type === "newer" && referenceTime) {
        const relevantFiles = fileInfos.filter(info => info.start > referenceTime);

        filesToReadInfo = relevantFiles.slice(0, count);
    } else if (type === "older" && referenceTime) {
        const relevantFiles = fileInfos.filter(info => info.end < referenceTime);

        filesToReadInfo = relevantFiles.slice(Math.max(0, relevantFiles.length - count));
    } else if (type === "around" && referenceTime) {
        // 기준 시각이 든 파일 + 앞뒤 파일 (어디로 이동해도 양쪽으로 바로 스크롤 가능)
        const anchor = anchorFileIndex(fileInfos, referenceTime);
        const before = Math.max(0, Number(fileRequest.before ?? 2));
        const after = Math.max(0, Number(fileRequest.after ?? 2));

        filesToReadInfo = fileInfos.slice(Math.max(0, anchor - before), anchor + after + 1);
    } else if (type === "date" && referenceTime) {
        const anchor = anchorFileIndex(fileInfos, referenceTime);
        const startIndex = Math.max(0, anchor - (count - 1));

        filesToReadInfo = fileInfos.slice(startIndex, anchor + 1);
    }

    if (filesToReadInfo.length === 0) {
        return [];
    }

    const allResults = [];
    for (const info of filesToReadInfo) {
        const filePath = path.join(directory, info.file);

        try {
            const {rows, cols} = await readColumns(filePath, CANDLE_COLUMNS, "Open Time");
            const t = cols["Open Time"], o = cols["Open"], h = cols["High"], l = cols["Low"], c = cols["Close"], v = cols["Volume"];
            const num = x => Number.isNaN(x) ? null : x;

            for (let i = 0; i < rows; i++) {
                const time = t[i];
                if (Number.isNaN(time)) {
                    continue;
                }

                if (type === "newer" && referenceTime && time <= referenceTime) {
                    continue;
                }

                if (type === "older" && referenceTime && time >= referenceTime) {
                    continue;
                }

                allResults.push({time, open: num(o[i]), high: num(h[i]), low: num(l[i]), close: num(c[i]), volume: num(v[i])});
            }
        } catch (err) {
        }
    }

    return normalizeTimeSeries(allResults);
}

async function getIndicatorDataByTimeRange(directory, timeRange, symbol) {
    if (!timeRange || !timeRange.from || !timeRange.to) {
        return [];
    }

    const fileInfos = await getFileInfos(directory);
    if (!fileInfos) {
        return [];
    }

    const overlappingFiles = fileInfos.filter(info => info.start <= timeRange.to && info.end >= timeRange.from);
    if (overlappingFiles.length === 0) {
        return [];
    }

    const allResults = [];
    for (const info of overlappingFiles) {
        const filePath = path.join(directory, info.file);
        try {
            const {rows, cols} = await readColumns(filePath, ["time", symbol], "time");
            const t = cols["time"], v = cols[symbol];

            for (let i = 0; i < rows; i++) {
                const time = t[i];
                if (time >= timeRange.from && time <= timeRange.to) {
                    const value = v[i];
                    allResults.push({time, value: Number.isNaN(value) ? null : value});
                }
            }
        } catch (err) {
        }
    }

    return normalizeTimeSeries(allResults);
}

// 심볼 캔들 데이터의 전체 기간 (타임슬라이더가 전체 기간을 가리키도록)
async function handleLoadChartMeta(ws, msg) {
    const {symbol, result, resultVersion} = msg;
    const reply = (extra) => ws.send(JSON.stringify({
        action: "loadChartMetaResponse", requestId: msg.requestId, symbol, result, resultVersion, ...extra
    }));

    const rp = await loadPathsForResult(result, resultVersion);
    if (!rp || !rp.dataPaths || !rp.dataPaths[symbol]) {
        reply({error: "캔들 데이터 경로 없음"});
        return;
    }

    const fileInfos = await getFileInfos(rp.dataPaths[symbol]);
    if (!fileInfos || fileInfos.length === 0) {
        reply({error: "캔들 데이터 파일 없음"});
        return;
    }

    reply({
        from: toSeconds(fileInfos[0].start),
        to: toSeconds(fileInfos[fileInfos.length - 1].end),
        fileCount: fileInfos.length
    });
}

// Result 기반의 경로 로딩 캐시
const resultConfigCache = {}; // { [resultName]: { ts: number, resultVersion?: number, cfgPath: string, configMtimeMs: number, configSize: number, dataPaths: {}, indicatorPaths: {} } }
const RESULT_CACHE_TTL = 60 * 1000; // 1분

async function loadPathsForResult(resultName, resultVersion) {
    if (!resultName || typeof resultName !== 'string') {
        return null;
    }

    const safeName = path.basename(resultName);
    if (safeName !== resultName) {
        return null;
    }

    const projectDir = process.env.PROJECT_DIR || process.cwd();
    const candidateA = path.join(projectDir, 'Results', safeName, 'config.json');
    const candidateB = path.join(projectDir, 'Results', safeName, 'BackBoard', 'config.json');

    let cfgPath = null;
    try {
        await fsPromises.access(candidateA, require('fs').constants.F_OK);
        cfgPath = candidateA;
    } catch (e) {
        try {
            await fsPromises.access(candidateB, require('fs').constants.F_OK);
            cfgPath = candidateB;
        } catch (e2) {
            return null;
        }
    }

    try {
        const now = Date.now();
        const cfgStat = await fsPromises.stat(cfgPath);
        const cached = resultConfigCache[resultName];
        const configChanged = cached && (
            cached.resultVersion !== resultVersion ||
            cached.cfgPath !== cfgPath ||
            cached.configMtimeMs !== cfgStat.mtimeMs ||
            cached.configSize !== cfgStat.size
        );
        if (
            cached &&
            cached.resultVersion === resultVersion &&
            cached.cfgPath === cfgPath &&
            cached.configMtimeMs === cfgStat.mtimeMs &&
            cached.configSize === cfgStat.size &&
            (now - cached.ts) < RESULT_CACHE_TTL
        ) {
            return cached;
        }

        if (configChanged) {
            await clearChartDataCaches();
        }

        const _raw = await fsPromises.readFile(cfgPath, 'utf8');
        let txt = String(_raw);
        if (txt && typeof txt.charCodeAt === 'function' && txt.charCodeAt(0) === 0xFEFF) {
            txt = txt.slice(1);
        }

        const json = JSON.parse(txt);

        const dataPaths = {};
        if (Array.isArray(json['심볼'])) {
            json['심볼'].forEach((symbol) => {
                try {
                    if (symbol['트레이딩 바 데이터'] && symbol['트레이딩 바 데이터']['데이터 경로']) {
                        const name = symbol['심볼 이름'];
                        const rawPath = String(symbol['트레이딩 바 데이터']['데이터 경로']);
                        const posixPath = rawPath.replace(/\\/g, '/');

                        dataPaths[name] = posixPath.replace(/\/[^\/]*$/, '');
                    }
                } catch (_) {
                    // 무시
                }
            });
        }

        const indicatorPaths = {};
        if (Array.isArray(json['지표'])) {
            json['지표'].forEach((indicator) => {
                try {
                    const name = indicator['지표 이름'];
                    const p = indicator['데이터 경로'];
                    if (p) {
                        const pos = String(p).replace(/\\/g, '/');

                        indicatorPaths[name] = pos.replace(/\/[^\/]*$/, '');
                    }
                } catch (_) {
                    // 무시
                }
            });
        }

        const entry = {
            ts: Date.now(),
            resultVersion,
            cfgPath,
            configMtimeMs: cfgStat.mtimeMs,
            configSize: cfgStat.size,
            dataPaths,
            indicatorPaths
        };
        resultConfigCache[resultName] = entry;

        return entry;
    } catch (err) {
        return null;
    }
}

async function collectChartData(msg) {
    const {symbol, indicators, fileRequest, result, resultVersion} = msg;

    // Result 기반 경로를 미리 캐시
    let resultPaths = null;
    if (result && typeof result === 'string') {
        resultPaths = await loadPathsForResult(result, resultVersion);
    }

    // 서버는 Result 기반 경로만 허용
    const rp = await loadPathsForResult(result, resultVersion);
    if (!rp || !rp.dataPaths || !rp.dataPaths[symbol]) {
        return {
            action: "loadChartDataResponse",
            requestId: msg.requestId,
            fileRequestType: fileRequest && fileRequest.type,
            symbol,
            result,
            resultVersion,
            error: `Results/${result}에 심볼 '${symbol}'의 캔들 데이터 경로가 없습니다. config.json을 확인하세요.`,
            candleData: [],
            indicatorResults: (indicators || []).map(name => ({
                indicatorName: name, error: 'no data (missing result path)', data: []
            }))
        };
    }

    const candleDirectory = rp.dataPaths[symbol];

    let candleDataPromise;
    if (!candleDirectory) {
        candleDataPromise = Promise.resolve({error: "캔들스틱 데이터 경로 없음", data: []});
    } else if (!fileRequest || !fileRequest.type) {
        candleDataPromise = Promise.resolve({error: "캔들스틱 요청 파라미터 오류 (fileRequest)", data: []});
    } else {
        candleDataPromise = getCandleDataByFiles(candleDirectory, fileRequest)
            .then(data => ({data}))
            .catch(err => ({
                error: `캔들스틱 데이터(file, ${fileRequest.type}) 처리 오류: ${err && err.message ? err.message : err}`, data: []
            }));
    }

    // 지표 경로는 Results/<result>/config.json에서 유도된 경로만 사용
    const indicatorPromises = indicators.map(async (indicatorName) => {
        if (!resultPaths || !resultPaths.indicatorPaths || !resultPaths.indicatorPaths[indicatorName]) {
            return {
                indicatorName,
                error: `Results/${result}에 지표 '${indicatorName}'의 데이터 경로가 없습니다. config.json을 확인하세요.`,
                data: []
            };
        }

        const indicatorDir = resultPaths.indicatorPaths[indicatorName];

        if (!fileRequest || !fileRequest.type) {
            return {indicatorName, error: "지표 요청 파라미터 오류 (fileRequest)", data: []};
        }

        try {
            let indicatorTimeRange = null;
            const candleResult = await candleDataPromise;
            if (candleResult.data && candleResult.data.length > 0) {
                indicatorTimeRange = {
                    from: candleResult.data[0].time, to: candleResult.data[candleResult.data.length - 1].time
                };
            }

            const data = await getIndicatorDataByTimeRange(indicatorDir, indicatorTimeRange, symbol);

            return {indicatorName, data};
        } catch (err) {
            return {indicatorName, error: `지표 데이터 처리 오류: ${err.message}`, data: []};
        }
    });

    try {
        const [candleResult, ...indicatorResults] = await Promise.all([candleDataPromise, ...indicatorPromises]);
        const filteredIndicatorResults = indicatorResults.map(indResult => ({
            ...indResult, data: indResult.data || []
        }));

        const response = {
            action: "loadChartDataResponse",
            requestId: msg.requestId,
            fileRequestType: fileRequest && fileRequest.type,
            symbol,
            result,
            resultVersion,
            candleData: candleResult.data || [],
            indicatorResults: filteredIndicatorResults,
        };

        return response;
    } catch (err) {
        return {
            action: "loadChartDataResponse",
            requestId: msg.requestId,
            fileRequestType: fileRequest && fileRequest.type,
            symbol,
            result,
            resultVersion,
            error: "통합 데이터 처리 중 전체 오류",
            candleData: [],
            indicatorResults: indicators.map(name => ({indicatorName: name, error: "전체 오류로 데이터 못 가져옴", data: []})),
        };
    }
}

async function handleLoadChartData(ws, msg) {
    ws.send(JSON.stringify(await collectChartData(msg)));
}

// 바이너리 응답: [uint32 헤더 길이][헤더 JSON][8바이트 정렬][Float64 블록들]
//   블록 순서: 캔들 time · open · high · low · close · volume (각 n개)
//             → 지표마다 aligned면 값 n개, 아니면 time m개 + 값 m개. null은 NaN
//   JSON 대비 크기 1/3 안팎, 클라이언트 파싱 비용 없음
async function buildChartDataBinary(msg) {
    const response = await collectChartData(msg);
    const candles = response.candleData || [];
    const n = candles.length;

    const blocks = [];
    const pushBlock = (len, get) => {
        const arr = new Float64Array(len);
        for (let i = 0; i < len; i++) {
            const v = get(i);
            arr[i] = v === null || v === undefined ? NaN : v;
        }
        blocks.push(arr);
    };

    ["time", "open", "high", "low", "close", "volume"].forEach(k => pushBlock(n, i => candles[i][k]));

    const indicatorHeaders = (response.indicatorResults || []).map(ind => {
        const data = ind.data || [];
        const m = data.length;
        let aligned = m === n;
        for (let i = 0; aligned && i < m; i++) {
            if (data[i].time !== candles[i].time) {
                aligned = false;
            }
        }

        if (!aligned) {
            pushBlock(m, i => data[i].time);
        }
        pushBlock(m, i => data[i].value);

        return {indicatorName: ind.indicatorName, error: ind.error, length: m, aligned};
    });

    const header = Buffer.from(JSON.stringify({
        action: response.action,
        requestId: response.requestId,
        fileRequestType: response.fileRequestType,
        symbol: response.symbol,
        result: response.result,
        resultVersion: response.resultVersion,
        error: response.error,
        n,
        indicators: indicatorHeaders
    }), "utf8");

    const headerEnd = 4 + header.length;
    const dataStart = Math.ceil(headerEnd / 8) * 8;
    const total = dataStart + blocks.reduce((s, b) => s + b.byteLength, 0);

    const out = Buffer.alloc(total);
    out.writeUInt32LE(header.length, 0);
    header.copy(out, 4);

    let offset = dataStart;
    for (const b of blocks) {
        Buffer.from(b.buffer, b.byteOffset, b.byteLength).copy(out, offset);
        offset += b.byteLength;
    }

    return out;
}

// 전체 기간 (HTTP용)
async function getChartMeta(query) {
    let reply = null;
    await handleLoadChartMeta({send: s => reply = JSON.parse(s)}, query);

    return reply;
}

module.exports = {
    initializeFallbackImage, findLogoUrl, downloadAndSaveImage, handleLoadChartData, handleLoadChartMeta,
    buildChartDataBinary, getChartMeta
};
