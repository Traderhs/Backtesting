const fs = require("fs");
const fsPromises = fs.promises;
const path = require("path");
const {exec} = require("child_process");
const express = require("express");
const {Server: WebSocketServer} = require("ws");
const LogIndex = require("./LogIndex");
const net = require("net");
const {
    handleLoadChartData, handleLoadChartMeta, buildChartDataBinary, getChartMeta, initializeFallbackImage, findLogoUrl, downloadAndSaveImage
} = require("./ChartDataHandler");
const {
    startBacktestingEngine, runSingleBacktesting, stopSingleBacktesting, fetchOrUpdateBarData, stopBacktestingEngine
} = require("./BacktestingEngine");


// =====================================================================================================================
// 전역 변수
// =====================================================================================================================
const app = express();
let port = Number(process.env.BACKBOARD_PORT);
let cachedMsvcEnv = null; // MSVC 환경 변수 캐싱

// 연결된 WebSocket 클라이언트
const activeClients = new Set();

// 디버그 로그 설정
const DEBUG_LOGS = process.env.LAUNCH_DEBUG_LOGS === '0';
if (!DEBUG_LOGS) {
    console.log = () => {
    };
    console.error = () => {
    };
}

// =====================================================================================================================
// 유틸리티 함수
// =====================================================================================================================
function getCallerFileInfo() {
    try {
        const err = new Error();
        const stack = err.stack || '';
        const lines = stack.split('\n').map(l => l.trim());

        for (let i = 1; i < lines.length; i++) {
            const line = lines[i];
            if (!line || line.includes('getCallerFileInfo') || line.includes('broadcastLog') || line.includes('Object.<anonymous>')) {
                continue;
            }

            const m1 = line.match(/\(?([^\s)]+):(\d+):(\d+)\)?$/);
            if (m1) {
                let fp = m1[1];
                const ln = m1[2];

                fp = fp.split('?')[0];
                fp = fp.replace(/-([A-Za-z0-9]+)(?=\.js$)/, '');

                const parts = fp.split(/[\\/]/);
                return `${parts[parts.length - 1]}:${ln}`;
            }
        }
    } catch (e) {
        // 무시
    }

    return null;
}

function broadcastLog(level, message, timestamp = null, fileInfo = null) {
    if (message === undefined || message === null) {
        message = '';
    }

    if (typeof message !== 'string') {
        try {
            message = String(message);
        } catch (e) {
            message = '';
        }
    }

    if (!fileInfo) {
        const inferred = getCallerFileInfo();

        if (inferred) {
            fileInfo = inferred;
        }
    }

    if (level !== 'SEPARATOR') {
        if (!message.startsWith(' |')) {
            message = ' | ' + message;
        }
    }

    try {
        activeClients.forEach(client => {
            if (client.readyState === 1) {
                client.send(JSON.stringify({
                    action: "backtestingLog", level: level, message: message, timestamp: timestamp, fileInfo: fileInfo
                }));
            }
        });
    } catch (e) {
        // 무시
    }
}

function isPortAvailable(port) {
    return new Promise((resolve) => {
        const server = net.createServer();

        server.listen(port, () => {
            server.once('close', () => resolve(true));
            server.close();
        });

        server.on('error', () => resolve(false));
    });
}

async function findAvailablePort(startPort) {
    let currentPort = startPort;

    while (!(await isPortAvailable(currentPort))) {
        currentPort++;
    }

    return currentPort;
}

function toPosix(p) {
    if (!p || typeof p !== 'string') {
        return p;
    }

    return p.replace(/\\/g, '/');
}

// =====================================================================================================================
// 정적 파일 제공
// =====================================================================================================================
/*
 DEV vs EXE 규칙

 ○ 공통
  - 프로젝트 폴더: 사용자가 선택한 폴더
  - 동적 폴더: '프로젝트 폴더/Backboard'
  - 아이콘: '프로젝트 폴더/BackBoard/Icons'
  - 로고: '프로젝트 폴더/BackBoard/Logos'

 ○ DEV (개발)
  - Assets | index.html: '프로젝트 폴더/BackBoard/Assets' | '프로젝트 폴더/BackBoard/index.html'

 ○ EXE (배포)
  - Assets | index.html: 'resources/Assets' / 'resources/index.html'
*/

let projectDir = process.env.PROJECT_DIR

let dynamicDir;
let iconDir;
let logoDir;
let staticDir;

// ○ 공통 설정
dynamicDir = path.join(projectDir, 'BackBoard');
app.use('/BackBoard', express.static(dynamicDir));

iconDir = path.join(dynamicDir, 'Icons');
app.use('/Icons', express.static(iconDir));

logoDir = path.join(dynamicDir, 'Logos');
app.use('/Logos', express.static(logoDir));

// ○ 개별 설정
const isDev = process.env.NODE_ENV === 'development';

if (isDev) {
    // DEV: 정적 파일 경로 설정
    staticDir = path.join(projectDir, 'BackBoard');
    app.use(express.static(staticDir));
} else {
    // EXE: 정적 파일 경로 설정
    staticDir = process.resourcesPath;
    app.use(express.static(staticDir));
}

// EXE일 때 번들된 Icons/Logos를 project BackBoard로 복사
async function copyDirIfEmpty(srcDir, dstDir) {
    try {
        const srcStat = await fsPromises.stat(srcDir);

        if (!srcStat.isDirectory()) {
            return;
        }
    } catch (e) {
        return;
    }

    await fsPromises.mkdir(dstDir, {recursive: true});

    try {
        const dstFiles = await fsPromises.readdir(dstDir);

        // 이미 파일이 있으면 복사하지 않음
        if (dstFiles.length > 0) {
            return;
        }
    } catch (e) {
        // 무시
    }

    const entries = await fsPromises.readdir(srcDir, {withFileTypes: true});
    for (const entry of entries) {
        if (entry.isFile()) {
            await fsPromises.copyFile(path.join(srcDir, entry.name), path.join(dstDir, entry.name));
        }
    }
}

async function ensureBundledIconsLogosCopied() {
    if (!projectDir || !staticDir) {
        return;
    }

    try {
        await copyDirIfEmpty(path.join(staticDir, 'Icons'), iconDir);
        await copyDirIfEmpty(path.join(staticDir, 'Logos'), logoDir);
    } catch (e) {
        // 무시
    }
}

// =====================================================================================================================
// API: config 가져오기
// =====================================================================================================================
let config = null;

// 안전한 Results/BackBoard 경로 생성기
async function resolveResultBackboardPath(resultName, relativePath = '') {
    if (!projectDir) {
        throw new Error('프로젝트 폴더가 설정되지 않았습니다.');
    }

    if (!resultName || typeof resultName !== 'string') {
        throw new Error('resultName is required');
    }

    // resultName은 디렉터리 이름만 허용
    const safeResult = path.basename(resultName);
    if (safeResult !== resultName) {
        throw new Error('invalid result name');
    }

    // 우선순위: Results/<name>/<relativePath> → Results/<name>/BackBoard/<relativePath>
    const candidateRoot = path.resolve(projectDir, 'Results', safeResult, relativePath || '');
    const candidateBackboard = path.resolve(projectDir, 'Results', safeResult, 'BackBoard', relativePath || '');

    const projectRoot = path.resolve(projectDir);

    const isUnderProject = p => p.startsWith(projectRoot);
    if (!isUnderProject(candidateRoot) || !isUnderProject(candidateBackboard)) {
        throw new Error('result path outside project');
    }

    // 존재하는 경로를 우선 반환
    try {
        await fsPromises.access(candidateRoot, fs.constants.F_OK);

        return candidateRoot;
    } catch (e) {
        // candidateRoot 없음, 다음으로 candidateBackboard 확인
    }

    try {
        await fsPromises.access(candidateBackboard, fs.constants.F_OK);

        return candidateBackboard;
    } catch (e) {
        // 어느 쪽에도 없음 - 호출자가 처리하게 함
        throw new Error('result file not found');
    }
}

// Results 목록 조회
// 거래 차트: 심볼 캔들 데이터의 전체 기간
app.get('/api/chart-meta', async (req, res) => {
    try {
        const {symbol, timeframe, result} = req.query;
        const resultVersion = req.query.resultVersion === undefined ? undefined : Number(req.query.resultVersion);

        res.json(await getChartMeta({symbol, timeframe, result, resultVersion}));
    } catch (e) {
        res.status(500).json({error: e.message});
    }
});

// 거래 차트: 캔들 · 지표 데이터 (바이너리)
app.post('/api/chart-data', express.json({limit: '1mb'}), async (req, res) => {
    try {
        const buf = await buildChartDataBinary(req.body || {});

        res.set('Content-Type', 'application/octet-stream');
        res.set('Cache-Control', 'no-store');
        res.send(buf);
    } catch (e) {
        res.status(500).json({error: e.message});
    }
});

app.get('/api/results', async (req, res) => {
    try {
        if (!projectDir) {
            return res.json({results: []});
        }

        const resultsDir = path.join(projectDir, 'Results');
        const entries = await fsPromises.readdir(resultsDir, {withFileTypes: true}).catch(() => []);

        const required = ['Indicators', 'Sources', 'backtesting.log', 'config.json', 'trade_list.json'];

        const valid = [];
        const invalid = [];

        for (const e of entries) {
            if (!e.isDirectory()) {
                continue;
            }

            const name = e.name;
            const reasons = [];

            // 각 필수 항목이 Results/<name> or Results/<name>/BackBoard 에서 존재하는지 확인
            for (const rel of required) {
                try {
                    const p = await resolveResultBackboardPath(name, rel);
                    const st = await fsPromises.stat(p);

                    // Indicators / Sources 는 디렉터리여야 함
                    if ((rel === 'Indicators' || rel === 'Sources') && !st.isDirectory()) {
                        reasons.push(`${rel} is not a directory`);
                    }

                    // 나머지는 파일
                    if (!(rel === 'Indicators' || rel === 'Sources') && !st.isFile()) {
                        reasons.push(`${rel} is not a file`);
                    }
                } catch (err) {
                    reasons.push(`${rel} missing (${String(err && err.message)})`);
                }
            }

            try {
                const pRoot = path.join(resultsDir, name);
                const stRoot = await fsPromises.stat(pRoot);
                const mtime = stRoot && stRoot.mtime ? stRoot.mtime.getTime() : Date.now();

                if (reasons.length === 0) {
                    // YYMMDD_hhmmss 또는 YYYYMMDD_hhmmss만 허용
                    const ok = /^(?:\d{2}\d{2}\d{2}_\d{6}|\d{4}\d{2}\d{2}_\d{6})$/.test(name);
                    if (ok) {
                        valid.push({name, mtime});
                    }
                } else {
                    invalid.push({name, reasons});
                }
            } catch (err) {
                // 디렉터리 접근 불가
                invalid.push({name, reasons: [`cannot access result folder: ${String(err && err.message)}`]});
                return;
            }
        }

        // 파일명 기준 정렬(문자열 역순)
        valid.sort((a, b) => b.name.localeCompare(a.name));

        const includeDebug = req.query && (req.query.debug === '1' || req.query.debug === 'true');
        const payload = {results: valid};
        if (includeDebug) {
            payload.invalid = invalid;
        }

        return res.json(payload);
    } catch (err) {
        res.status(500).json({error: err.message});
    }
});

// Results 내부 파일 프록시
app.get('/api/results/:result/*', async (req, res) => {
    try {
        const resultName = req.params.result;
        const rel = req.params[0] || '';
        const filePath = await resolveResultBackboardPath(resultName, rel);

        await fsPromises.access(filePath, fs.constants.F_OK);

        return res.sendFile(filePath);
    } catch (err) {
        return res.status(404).json({error: 'not found', details: String(err && err.message)});
    }
});

// /api/config: 반드시 ?result=NAME
app.get('/api/config', async (req, res) => {
    const {result} = req.query || {};

    // 결과 기반 전용: result 파라미터가 반드시 필요합니다
    if (!result || typeof result !== 'string') {
        return res.status(400).json({error: 'result query parameter is required. BackBoard now loads only from Results/<name>/BackBoard.'});
    }

    try {
        const p = await resolveResultBackboardPath(result, 'config.json');
        const _raw = await fsPromises.readFile(p, {encoding: 'utf8'});
        let txt = String(_raw);

        if (txt && typeof txt.charCodeAt === 'function' && txt.charCodeAt(0) === 0xFEFF) {
            txt = txt.slice(1);
        }

        const json = JSON.parse(txt);

        return res.json(json);
    } catch (err) {
        return res.status(404).json({
            error: 'config.json not found for result', result: String(result), details: String(err && err.message)
        });
    }
});

// /api/funding-extremes?path=펀딩 비율 파일(.json): 최고 · 최저 펀딩 비율이 나온 시각 (config.json 에는 값만 있음)
//   시각은 UTC 'YYYY-MM-DD HH:MM:SS' (config.json 의 데이터 기간과 같은 형식), 같은 값이 여러 번이면 첫 시각과 횟수
const fundingExtremesCache = new Map();
app.get('/api/funding-extremes', async (req, res) => {
    const p = req.query && req.query.path;
    if (!p || typeof p !== 'string' || !/\.json$/i.test(p)) {
        return res.status(400).json({error: 'path (.json) query parameter is required'});
    }
    try {
        const stat = await fsPromises.stat(p);
        const key = `${path.resolve(p)}|${stat.mtimeMs}|${stat.size}`;
        if (!fundingExtremesCache.has(key)) {
            const rows = JSON.parse(String(await fsPromises.readFile(p, {encoding: 'utf8'})).replace(/^\uFEFF/, ''));
            const fmt = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
            let max = null;
            let min = null;
            for (const r of Array.isArray(rows) ? rows : []) {
                const rate = Number(r && r.fundingRate);
                const t = Number(r && r.fundingTime);
                if (!Number.isFinite(rate) || !Number.isFinite(t)) {
                    continue;
                }
                if (!max || rate > max.rate) {
                    max = {rate, time: t, count: 1};
                } else if (rate === max.rate) {
                    max.count++;
                }
                if (!min || rate < min.rate) {
                    min = {rate, time: t, count: 1};
                } else if (rate === min.rate) {
                    min.count++;
                }
            }
            const out = (x) => (x ? {rate: x.rate, time: fmt(x.time), count: x.count} : null);
            fundingExtremesCache.clear();
            fundingExtremesCache.set(key, {max: out(max), min: out(min)});
        }
        return res.json(fundingExtremesCache.get(key));
    } catch (err) {
        return res.status(404).json({error: 'funding file not readable', details: String(err && err.message)});
    }
});

// /api/trade-list: Result 쿼리 우선 처리
app.get('/api/trade-list', async (req, res) => {
    const {result} = req.query || {};

    if (!result || typeof result !== 'string') {
        return res.status(400).json({error: 'result query parameter is required for /api/trade-list.'});
    }

    try {
        const tradeListPath = await resolveResultBackboardPath(result, 'trade_list.json');
        await fsPromises.access(tradeListPath, fs.constants.F_OK);

        const _rawFileContent = await fsPromises.readFile(tradeListPath, {encoding: 'utf8'});
        let fileContent = String(_rawFileContent);
        if (fileContent && typeof fileContent.charCodeAt === 'function' && fileContent.charCodeAt(0) === 0xFEFF) {
            fileContent = fileContent.slice(1);
        }

        const tradeData = JSON.parse(fileContent);

        res.set({'Cache-Control': 'no-cache, no-store, must-revalidate', 'Pragma': 'no-cache', 'Expires': '0'});
        res.json(tradeData);
    } catch (error) {
        res.status(404).json({
            error: 'trade_list.json 파일을 찾을 수 없습니다. (result-specific)',
            result: String(result),
            attemptedPath: toPosix(error && error.path ? error.path : ''),
            projectDir: toPosix(projectDir),
            cwd: toPosix(process.cwd()),
            details: String(error && error.message)
        });
    }
});

// =====================================================================================================================
// API: 정적 아이콘 제공
// =====================================================================================================================
app.get('/api/icon', async (req, res) => {
    const {name} = req.query;
    if (!name || typeof name !== 'string') {
        return res.status(400).send('name query parameter is required');
    }

    const safeName = path.basename(name);

    if (!iconDir) {
        return res.status(404).send('icon not found');
    }

    const filePath = path.join(iconDir, safeName);

    try {
        await fsPromises.access(filePath, fs.constants.F_OK);

        return res.sendFile(filePath);
    } catch (e) {
        return res.status(404).send('icon not found');
    }
});

// =====================================================================================================================
// API: 로고 가져오기
// =====================================================================================================================
app.get('/api/get-logo', async (req, res) => {
    const {symbol} = req.query;
    if (!symbol) {
        return res.status(400).send('Symbol query parameter is required.');
    }

    const safeSymbolName = symbol.replace(/[^a-zA-Z0-9]/g, '_');

    if (!logoDir) {
        return res.status(404).send('icon not found');
    }

    const filePath = path.join(logoDir, `${safeSymbolName}.png`);

    try {
        await fsPromises.access(filePath, fs.constants.F_OK);

        const origin = (req.protocol && req.get('host')) ? `${req.protocol}://${req.get('host')}` : `http://localhost:${port}`;
        return res.json({logoUrl: `${origin}${isDev ? '/Logos' : '/BackBoard/Logos'}/${safeSymbolName}.png`});
    } catch (e) {
        // 파일이 없으면 다운로드 시도
        try {
            const imageUrl = await findLogoUrl(symbol);
            if (!imageUrl) {
                const origin = (req.protocol && req.get('host')) ? `${req.protocol}://${req.get('host')}` : `http://localhost:${port}`;
                return res.json({logoUrl: `${origin}${isDev ? '/Logos' : '/BackBoard/Logos'}/USDT.png`});
            }

            await fsPromises.mkdir(path.dirname(filePath), {recursive: true});
            await downloadAndSaveImage(imageUrl, filePath);

            // 다운로드 후 존재 확인
            await fsPromises.access(filePath, fs.constants.F_OK);

            const origin = (req.protocol && req.get('host')) ? `${req.protocol}://${req.get('host')}` : `http://localhost:${port}`;
            return res.json({logoUrl: `${origin}${isDev ? '/Logos' : '/BackBoard/Logos'}/${safeSymbolName}.png`});
        } catch (err) {
            // 실패 시 폴백 반환
            const origin = (req.protocol && req.get('host')) ? `${req.protocol}://${req.get('host')}` : `http://localhost:${port}`;
            return res.json({logoUrl: `${origin}${isDev ? '/Logos' : '/BackBoard/Logos'}/USDT.png`});
        }
    }
});

// =====================================================================================================================
// API: 사용 가능한 심볼 목록
// =====================================================================================================================
app.get('/api/symbols', async (req, res) => {
    try {
        // 디렉터리에 있는 데이터로 심볼 목록 추출
        const continuousPath = path.join(projectDir, 'Data', 'Continuous Klines');
        let symbols = [];

        try {
            const dirents = await fsPromises.readdir(continuousPath, {withFileTypes: true});
            const dirs = dirents.filter(d => d.isDirectory()).map(d => d.name.toUpperCase());
            symbols = symbols.concat(dirs);
        } catch (e) {
            // 디렉터리가 없거나 접근 불가 시 무시
        }

        // config에 명시된 심볼도 합침
        if (config && Array.isArray(config['심볼'])) {
            const cfg = config['심볼'].map((s) => (s['심볼 이름'])).filter(Boolean).map(String).map(s => s.toUpperCase());
            symbols = Array.from(new Set([...symbols, ...cfg]));
        }

        // 기본으로 포함할 인기 심볼 (빠른 검색용)
        const popularSymbols = ['BTC', 'ETH', 'BNB', 'SOL', 'XRP', 'ADA', 'DOGE', 'DOT', 'LTC', 'LINK', 'TRX', 'NEAR', 'AVAX', 'ATOM'];

        // 쿼리 파라미터로 추가 소스 지정 가능: include=popular,web
        const includes = (req.query.include || '').toString().split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

        if (includes.includes('popular')) {
            symbols = Array.from(new Set([...symbols, ...popularSymbols]));
        }

        // 웹(거래소)에서 가져오기 (옵션): Binance 공용 API 사용, 실패 시 무시
        if (includes.includes('web') || includes.includes('exchange')) {
            // 간단 캐시(10분)
            const now = Date.now();
            if (!global.__symbol_cache) {
                global.__symbol_cache = {ts: 0, symbols: []};
            }

            if (now - global.__symbol_cache.ts > 10 * 60 * 1000) {
                try {
                    const controller = new AbortController();
                    const timeout = setTimeout(() => controller.abort(), 3000);

                    const resp = await fetch('https://api.binance.com/api/v3/ticker/price', {signal: controller.signal});
                    clearTimeout(timeout);

                    if (resp.ok) {
                        const data = await resp.json();

                        // 모든 알려진 페어를 제거하여 베이스 심볼만 추출
                        const knownPairs = ['USDT', 'USDC', 'BUSD', 'BTC', 'ETH', 'BNB', 'USD', 'EUR', 'GBP', 'JPY', 'KRW', 'SOL', 'DOGE'];
                        const baseSymbols = new Set();

                        data.forEach(p => {
                            const symbol = (p.symbol || '').toUpperCase();
                            if (!symbol) {
                                return;
                            }

                            // 각 페어로 끝나는지 확인하고 베이스 심볼 추출
                            for (const pair of knownPairs) {
                                if (symbol.endsWith(pair) && symbol !== pair) {
                                    const base = symbol.slice(0, -pair.length);

                                    if (base && base.length >= 2) {
                                        baseSymbols.add(base);
                                        break;
                                    }
                                }
                            }
                        });

                        global.__symbol_cache = {ts: Date.now(), symbols: Array.from(baseSymbols)};
                    }
                } catch (e) {
                    // 네트워크 문제, 무시
                }
            }

            if (global.__symbol_cache && Array.isArray(global.__symbol_cache.symbols)) {
                symbols = Array.from(new Set([...symbols, ...global.__symbol_cache.symbols]));
            }
        }

        // 디렉터리에서 가져온 심볼도 베이스 심볼로 변환
        const knownPairs = ['USDT', 'USDC', 'BUSD', 'BTC', 'ETH', 'BNB', 'USD', 'EUR', 'GBP', 'JPY', 'KRW', 'SOL', 'DOGE'];
        const baseSymbols = new Set();

        symbols.forEach(symbol => {
            let isBase = true;

            for (const pair of knownPairs) {
                if (symbol.endsWith(pair) && symbol !== pair) {
                    const base = symbol.slice(0, -pair.length);

                    if (base && base.length >= 2) {
                        baseSymbols.add(base);
                        isBase = false;
                        break;
                    }
                }
            }

            // 페어로 끝나지 않는 경우 (이미 베이스 심볼) 또는 페어 자체인 경우
            if (isBase && symbol.length >= 2) {
                baseSymbols.add(symbol);
            }
        });

        symbols = Array.from(baseSymbols);

        // 정렬 및 반환
        symbols = Array.from(new Set(symbols)).sort();

        res.json({symbols});
    } catch (err) {
        res.status(500).json({symbols: []});
    }
});

// =====================================================================================================================
// API: 소스 코드 가져오기
// =====================================================================================================================
app.get("/api/get-source-code", async (req, res) => {
    try {
        const {filePath} = req.query;
        if (!filePath) {
            return res.status(400).json({error: "파일 경로가 제공되지 않았습니다."});
        }

        try {
            await fsPromises.access(filePath, fs.constants.F_OK);
            const fileContent = await fsPromises.readFile(filePath, {encoding: 'utf8'});

            res.set({
                'Cache-Control': 'no-cache, no-store, must-revalidate',
                'Pragma': 'no-cache',
                'Expires': '0',
                'ETag': `"${Date.now()}-${Math.random()}"`
            });

            res.json({content: fileContent});
        } catch (error) {
            res.status(404).json({
                error: `파일을 찾을 수 없거나 읽을 수 없습니다: ${toPosix(filePath)}`, details: error.message
            });
        }
    } catch (error) {
        res.status(500).json({
            error: "서버 오류가 발생했습니다.", details: error.message
        });
    }
});

// =====================================================================================================================
// API: 백테스팅 로그
// =====================================================================================================================
// 백테스팅 로그 보기: 서버가 줄 위치를 색인하고 화면에 보이는 줄만 보냄 (1분봉 로그는 1GB · 수백만 줄)
//  /api/log/meta    ?result          → {lines, size, counts, symbols: [{name, counts}]}
//  /api/log/view    ?result&level&symbol&only(검색어) → Uint32 줄 번호 (구분선 제외, 앞이 구분선이면 최상위 비트)
//  /api/log/search  ?result&q        → Uint32 줄 번호 (모든 레벨, 화면에 보이는 글자에서만, 영문 대소문자 무시)
//  /api/log/lines   POST {result, lines:[줄 번호…]} → {lines: {번호: 글자}}
const logFileOf = (result) => resolveResultBackboardPath(String(result || ''), 'backtesting.log');
const sendU32 = (res, arr) => {
    res.set({'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Count': String(arr.length)});
    res.end(Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength));
};

app.get('/api/log/meta', async (req, res) => {
    try {
        const idx = await LogIndex.getIndex(await logFileOf(req.query.result));
        res.set('Cache-Control', 'no-store');
        return res.json({lines: idx.lines, size: idx.size, counts: idx.counts, symbols: idx.symbols});
    } catch (err) {
        return res.status(404).json({error: 'log not found', details: String(err && err.message)});
    }
});

app.get('/api/log/view', async (req, res) => {
    try {
        const idx = await LogIndex.getIndex(await logFileOf(req.query.result));
        // only: 이 검색어가 든 줄만
        const only = String(req.query.only || '');
        let closed = false;
        res.on('close', () => { closed = !res.writableEnded; });
        const hits = only ? await LogIndex.searchLines(idx, only, () => closed) : null;
        if (closed || (only && !hits)) {
            return;
        }
        return sendU32(res, LogIndex.viewLines(idx, {
            level: req.query.level, symbol: String(req.query.symbol || ''), hits, hitKey: LogIndex.searchKey(only),
        }));
    } catch (err) {
        return res.status(404).json({error: 'log not found', details: String(err && err.message)});
    }
});

app.get('/api/log/search', async (req, res) => {
    try {
        const q = String(req.query.q || '');
        if (!q) {
            return sendU32(res, new Uint32Array(0));
        }
        const idx = await LogIndex.getIndex(await logFileOf(req.query.result));
        let closed = false;
        res.on('close', () => { closed = !res.writableEnded; });
        const out = await LogIndex.searchLines(idx, q, () => closed);
        if (!out || closed) {
            return;
        }
        return sendU32(res, out);
    } catch (err) {
        return res.status(404).json({error: 'log not found', details: String(err && err.message)});
    }
});

app.post('/api/log/lines', express.json({limit: '1mb'}), async (req, res) => {
    try {
        const {result, lines} = req.body || {};
        const list = Array.isArray(lines) ? lines.slice(0, 2000).map(Number).filter(Number.isFinite).sort((a, b) => a - b) : [];
        const idx = await LogIndex.getIndex(await logFileOf(result));
        res.set('Cache-Control', 'no-store');
        return res.json({lines: await LogIndex.readList(idx, list)});
    } catch (err) {
        return res.status(404).json({error: 'log not found', details: String(err && err.message)});
    }
});

app.head('/api/log', async (req, res) => {
    try {
        const {result} = req.query || {};

        if (!result || typeof result !== 'string') {
            return res.status(400).end('result query parameter is required for /api/log');
        }

        const p = await resolveResultBackboardPath(result, 'backtesting.log');

        try {
            await fsPromises.access(p, fs.constants.F_OK);
        } catch (e) {
            return res.status(404).end();
        }

        const stat = await fsPromises.stat(p);
        res.set({'Content-Length': stat.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache'});
        return res.status(200).end();
    } catch (err) {
        return res.status(500).end();
    }
});

app.get('/api/log', async (req, res) => {
    try {
        const {result} = req.query || {};

        if (!result || typeof result !== 'string') {
            return res.status(400).send('result query parameter is required for /api/log');
        }

        const p = await resolveResultBackboardPath(result, 'backtesting.log');

        try {
            await fsPromises.access(p, fs.constants.F_OK);
        } catch (e) {
            return res.status(404).send('log not found');
        }

        const stat = await fsPromises.stat(p);
        const range = req.headers.range;

        if (!range) {
            res.set({
                'Content-Type': 'text/plain; charset=utf-8',
                'Content-Length': stat.size,
                'Accept-Ranges': 'bytes',
                'Cache-Control': 'no-cache'
            });

            return fs.createReadStream(p).pipe(res);
        }

        const bytesPrefix = 'bytes=';
        if (!range.startsWith(bytesPrefix)) {
            return res.status(416).send('Invalid Range');
        }

        const rangeParts = range.substring(bytesPrefix.length).split('-');
        const start = parseInt(rangeParts[0], 10) || 0;
        const end = rangeParts[1] && rangeParts[1] !== '' ? parseInt(rangeParts[1], 10) : (stat.size - 1);

        if (isNaN(start) || isNaN(end) || start > end || start >= stat.size) {
            res.set('Content-Range', `bytes */${stat.size}`);
            return res.status(416).end();
        }

        const chunkSize = (end - start) + 1;
        const stream = fs.createReadStream(p, {start, end});

        res.status(206).set({
            'Content-Range': `bytes ${start}-${end}/${stat.size}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': chunkSize,
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-cache'
        });

        stream.pipe(res);

    } catch (err) {
        return res.status(500).send('internal error');
    }
});

// =====================================================================================================================
// API: 전략 목록 가져오기
// =====================================================================================================================
app.get('/api/strategies', async (req, res) => {
    try {
        const strategies = [];
        const seenNames = new Set();

        // editor.json에서 헤더 및 소스 폴더 읽기
        let headerFolders = [];
        let sourceFolders = [];

        try {
            const editorJson = JSON.parse(await fsPromises.readFile(path.join(dynamicDir, 'editor.json'), {encoding: 'utf8'}));

            const strategySection = editorJson['전략 설정'] || {};
            headerFolders = Array.isArray(strategySection['전략 헤더 폴더']) ? strategySection['전략 헤더 폴더'] : [];
            sourceFolders = Array.isArray(strategySection['전략 소스 폴더']) ? strategySection['전략 소스 폴더'] : [];
        } catch (e) {
            return;
        }

        // 기본 경로 추가
        const defaultHeaderPath = path.join(projectDir, 'Includes', 'Strategies');
        const defaultSourcePath = path.join(projectDir, 'Sources', 'Cores', 'Strategies');

        if (!headerFolders.includes(defaultHeaderPath)) {
            headerFolders.unshift(defaultHeaderPath);
        }

        if (!sourceFolders.includes(defaultSourcePath)) {
            sourceFolders.unshift(defaultSourcePath);
        }

        // 헤더 폴더에서 .hpp 파일 스캔
        const headerMap = new Map(); // name -> strategyHeaderPath
        for (const folder of headerFolders) {
            try {
                await fsPromises.access(folder, fs.constants.F_OK);
                const files = await fsPromises.readdir(folder);
                for (const file of files) {
                    if (file.endsWith('.hpp')) {
                        const baseName = path.basename(file, '.hpp');
                        if (!headerMap.has(baseName)) {
                            headerMap.set(baseName, path.join(folder, file));
                        }
                    }
                }
            } catch (e) {
                // 폴더 접근 실패 시 무시
            }
        }

        // 소스 폴더에서 .cpp 파일 스캔
        const sourceMap = new Map(); // name -> strategySourcePath
        for (const folder of sourceFolders) {
            try {
                await fsPromises.access(folder, fs.constants.F_OK);
                const files = await fsPromises.readdir(folder);

                for (const file of files) {
                    if (file.endsWith('.cpp')) {
                        const baseName = path.basename(file, '.cpp');

                        if (!sourceMap.has(baseName)) {
                            sourceMap.set(baseName, path.join(folder, file));
                        }
                    }
                }
            } catch (e) {
                // 폴더 접근 실패 시 무시
            }
        }

        // 소스가 있는 전략만 목록에 추가 (헤더는 선택사항)
        for (const [name, sourcePath] of sourceMap) {
            if (seenNames.has(name)) {
                continue;
            }

            seenNames.add(name);

            strategies.push({
                name,
                strategyHeaderPath: headerMap.has(name) ? toPosix(headerMap.get(name)) : null,
                strategySourcePath: toPosix(sourcePath),
            });
        }

        res.json({strategies});
    } catch (err) {
        res.json({strategies: [], error: err.message});
    }
});

// =====================================================================================================================
// API: 전략 빌드
// =====================================================================================================================
app.post('/api/strategy/build', express.json(), async (req, res) => {
    try {
        const {strategySourcePath, strategyHeaderPath, indicatorHeaderDirs, indicatorSourceDirs} = req.body;
        if (!strategySourcePath || typeof strategySourcePath !== 'string') {
            return res.json({
                success: false, error: 'sourcePath가 제공되지 않았거나 유효하지 않습니다.'
            });
        }

        // 헤더 파일이 제공되었으면 존재 확인
        if (strategyHeaderPath && typeof strategyHeaderPath === 'string') {
            try {
                await fsPromises.access(strategyHeaderPath, fs.constants.F_OK);
            } catch (e) {
                return res.json({
                    success: false, error: `헤더 파일을 찾을 수 없습니다: ${strategyHeaderPath}`
                });
            }
        }

        // 소스 파일 존재 확인
        try {
            await fsPromises.access(strategySourcePath, fs.constants.F_OK);
        } catch (e) {
            return res.json({
                success: false, error: `소스 파일을 찾을 수 없습니다: ${strategySourcePath}`
            });
        }

        // 파일명에서 전략 이름 추출
        const strategyName = path.basename(strategySourcePath, path.extname(strategySourcePath));

        // 빌드 출력 경로
        const buildDir = path.join(projectDir, 'Builds', 'Strategies', strategyName);
        const dllPath = path.join(buildDir, `${strategyName}.dll`);

        // 빌드 디렉터리 생성
        await fsPromises.mkdir(buildDir, {recursive: true});

        // 클래스명 추출: headerPath가 제공된 경우 직접 사용, 없으면 실패
        let className = null;
        let strategyHeaderDir = null;
        let strategyHeaderFilename = null;

        try {
            // 헤더 파일에서 클래스명 추출
            const headerContent = await fsPromises.readFile(strategyHeaderPath, {encoding: 'utf8'});
            const headerLines = headerContent.split(/\r?\n/);

            // 'class <Name> : public Strategy' 패턴 우선 검색 (매크로 및 final 키워드 고려)
            for (const line of headerLines) {
                // 예: class BACKTESTING_API TestStrategy final : public Strategy
                const inheritMatch = line.match(/class\s+(?:[A-Z0-9_]+\s+)?(\w+)\s*(?:final\s*)?:\s*public\s+Strategy/);
                if (inheritMatch) {
                    className = inheritMatch[1];
                    break;
                }
            }

            // 상속 명시가 없으면 일반 class 선언으로 시도
            if (!className) {
                for (const line of headerLines) {
                    const classMatch = line.match(/class\s+(?:[A-Z0-9_]+\s+)?(\w+)/);

                    if (classMatch) {
                        className = classMatch[1];
                        break;
                    }
                }
            }

            if (!className) {
                return res.json({
                    success: false, error: `헤더 파일에서 클래스명을 찾을 수 없습니다.`
                });
            }

            // 클래스명 유효성 검사
            if (!/^[A-Za-z_]\w*$/.test(className)) {
                return res.json({
                    success: false, error: `유효하지 않은 클래스명 ['${className}']이(가) 추출되었습니다.`
                });
            }

            // wrapper에서 include할 헤더 파일의 디렉터리와 파일명 분리
            strategyHeaderDir = path.dirname(strategyHeaderPath);
            strategyHeaderFilename = path.basename(strategyHeaderPath);

        } catch (e) {
            return res.json({
                success: false, error: `헤더 파일 읽기 또는 클래스명 추출이 실패했습니다. ${e.message}`
            });
        }

        // 래퍼 코드 생성
        const wrapperCode = `// 표준 라이브러리
#include <string>
             
// 파일 헤더
#include "${strategyHeaderFilename}"
             
// 내부 헤더
#include "Engines/Strategy.hpp"
            
#ifdef _WIN32
#define EXPORT_API __declspec(dllexport)
#else
#define EXPORT_API
#endif

extern "C" {
    EXPORT_API bool AddStrategyFromDll(const char* name) {
        try {
            std::string n = name ? name : std::string();
            Strategy::AddStrategy<${className}>(n);
            return true;
        } catch (...) {
            return false;
        }
    }
}`;

        // 래퍼 파일 생성 (내용이 변경된 경우에만 쓰기)
        const wrapperPath = path.join(buildDir, `${strategyName}_wrapper.cpp`);
        let writeWrapper = true;
        try {
            const currentWrapper = await fsPromises.readFile(wrapperPath, 'utf8');

            if (currentWrapper === wrapperCode) {
                writeWrapper = false;
            }
        } catch (e) {
        }

        if (writeWrapper) {
            await fsPromises.writeFile(wrapperPath, wrapperCode, 'utf8');
        }

        // 컴파일 명령 구성
        const mainIncludeDir = path.join(projectDir, 'Includes');

        // 소스 파일 수집
        const allSourceFiles = [];

        // [1] 전략 소스
        allSourceFiles.push(strategySourcePath);

        // [2] 래퍼 소스
        allSourceFiles.push(wrapperPath);

        // [3] 지표 소스들
        const collectSourcesRecursive = async (dir, list) => {
            try {
                const entries = await fsPromises.readdir(dir, {withFileTypes: true});

                for (const entry of entries) {
                    const fullPath = path.join(dir, entry.name);

                    if (entry.isDirectory()) {
                        await collectSourcesRecursive(fullPath, list);
                    } else if (entry.isFile() && fullPath.toLowerCase().endsWith('.cpp')) {
                        list.push(fullPath);
                    }
                }
            } catch (e) {
                // 무시
            }
        };

        if (Array.isArray(indicatorSourceDirs)) {
            for (const indicatorSourceDir of indicatorSourceDirs) {
                if (indicatorSourceDir && typeof indicatorSourceDir === 'string') {
                    const absDir = path.isAbsolute(indicatorSourceDir) ? indicatorSourceDir : path.join(projectDir, indicatorSourceDir);
                    await collectSourcesRecursive(absDir, allSourceFiles);
                }
            }
        }

        // nlohmann Include
        // EXE: resources/nlohmann (electron-builder 가 Bundles/nlohmann 을 복사)
        // DEV: 프로젝트 BackBoard/nlohmann 이 없으면 저장소의 Bundles/nlohmann 사용
        let nlohmannInclude = staticDir ? path.join(staticDir, 'nlohmann') : null;
        if (nlohmannInclude && isDev) {
            const bundled = path.join(__dirname, '..', 'Bundles', 'nlohmann');
            try {
                await fsPromises.access(path.join(nlohmannInclude, 'json.hpp'), fs.constants.F_OK);
            } catch (e) {
                nlohmannInclude = bundled;
            }
        }

        if (!nlohmannInclude) {
            broadcastLog("ERROR", "정적 리소스 폴더가 설정되어 있지 않습니다.");

            return res.json({
                success: false, error: '빌드 실패: 정적 리소스 폴더가 설정되어 있지 않습니다.'
            });
        }

        try {
            await fsPromises.access(path.join(nlohmannInclude, 'json.hpp'), fs.constants.F_OK);
        } catch (e) {
            broadcastLog("ERROR", `json.hpp가 없습니다. nlohmann 폴더를 확인해 주세요 (경로: ${path.join(nlohmannInclude, 'json.hpp')}).`);

            return res.json({
                success: false,
                error: `json.hpp가 없습니다. nlohmann 폴더를 확인해 주세요 (경로: ${path.join(nlohmannInclude, 'json.hpp')}).`
            });
        }

        // Include 경로 설정
        let includeFlags = `/I"${mainIncludeDir}" /I"${staticDir}"`;

        // <nlohmann/json.hpp> 가 staticDir 밖(DEV 의 Bundles)에 있으면 그 부모 폴더도 포함
        const nlohmannParent = path.dirname(nlohmannInclude);
        if (path.resolve(nlohmannParent) !== path.resolve(staticDir)) {
            includeFlags += ` /I"${nlohmannParent}"`;
        }

        // 전략 폴더 및 전략 폴더의 상위 경로를 Include에 추가
        includeFlags += ` /I"${strategyHeaderDir}"`;

        const strategyParentDir = path.dirname(strategyHeaderDir);
        if (strategyParentDir && strategyParentDir !== strategyHeaderDir) {
            includeFlags += ` /I"${strategyParentDir}"`;
        }

        // 지표 폴더 및 지표 폴더의 상위 경로를 Include에 추가
        if (Array.isArray(indicatorHeaderDirs)) {
            for (const indicatorHeaderDir of indicatorHeaderDirs) {
                if (indicatorHeaderDir && typeof indicatorHeaderDir === 'string') {
                    const absIndicatorDir = path.isAbsolute(indicatorHeaderDir) ? indicatorHeaderDir : path.join(projectDir, indicatorHeaderDir);
                    includeFlags += ` /I"${absIndicatorDir}"`;

                    const indicatorParentDir = path.dirname(indicatorHeaderDir);
                    if (indicatorParentDir && indicatorParentDir !== indicatorHeaderDir) {
                        includeFlags += ` /I"${indicatorParentDir}"`;
                    }
                }
            }
        }

        // 라이브러리 경로
        const libDir = path.join(staticDir, 'Cores');
        const libPath = path.join(libDir, 'BacktestingCore.lib');

        try {
            await fsPromises.access(libPath, fs.constants.F_OK);
        } catch (e) {
            return res.json({
                success: false, error: `BacktestingCore.lib를 찾을 수 없습니다.`
            });
        }

        // =============================================================================================================
        // 증분 빌드 판단
        // =============================================================================================================
        // - 엔진 헤더는 미리 컴파일된 헤더(PCH)로 한 번만 파싱하여 모든 소스가 공유
        // - 컴파일러가 소스마다 기록한 실제 포함 헤더 목록(/sourceDependencies)으로
        //   바뀐 헤더를 포함하는 소스만 다시 컴파일
        // - BacktestingCore.lib만 바뀌면 다시 컴파일하지 않고 링크만 수행
        // - /GL과 LTCG는 링크마다 전체 코드 생성을 다시 하게 만들어 사용하지 않음
        //   (/fp:strict에서 백테스팅 결과는 같음)

        // 절대 경로 기준 중복 소스 제거
        const uniqueSourceSet = new Set();
        const uniqueSources = [];
        for (const s of allSourceFiles) {
            try {
                const resolved = path.resolve(s);
                if (!uniqueSourceSet.has(resolved)) {
                    uniqueSourceSet.add(resolved);
                    uniqueSources.push(resolved);
                }
            } catch (e) {
                // 경로 해석 중 오류가 발생하면 원본 경로 사용
                if (!uniqueSourceSet.has(s)) {
                    uniqueSourceSet.add(s);
                    uniqueSources.push(s);
                }
            }
        }

        // 컴파일/링크 공통 플래그
        // (주의: 컴파일 시 /LD나 /link 옵션은 사용하지 않음 -> 링크 단계에서 수행)
        const commonFlags = `/O2 /Oi /Ot /arch:AVX2 /fp:strict /DNDEBUG /GS- /Gy /favor:AMD64 /MD /EHsc /std:c++20 /utf-8 /DSTRATEGY_BUILD /DINDICATOR_BUILD /nologo /MP /bigobj /Zc:inline`;

        // 미리 컴파일된 헤더 파일들 (빌드 폴더에 생성하고 Include 경로에 추가)
        const pchName = 'BackBoardPch';
        const pchHeaderPath = path.join(buildDir, `${pchName}.hpp`);
        const pchSourcePath = path.join(buildDir, `${pchName}.cpp`);
        const pchPath = path.join(buildDir, `${pchName}.pch`);
        const pchObjPath = path.join(buildDir, `${pchName}.obj`);
        const buildIncludeFlags = `${includeFlags} /I"${buildDir}"`;

        // 내용이 바뀐 경우에만 파일 쓰기 (수정 시각을 유지해야 다시 빌드하지 않음)
        const writeFileIfChanged = async (filePath, content) => {
            try {
                if (await fsPromises.readFile(filePath, 'utf8') === content) {
                    return;
                }
            } catch (e) {
            }

            await fsPromises.writeFile(filePath, content, 'utf8');
        };

        await writeFileIfChanged(pchHeaderPath, `// BackBoard 전략 빌드용 미리 컴파일된 헤더 (자동 생성)
#pragma once

#include "Engines/Strategy.hpp"
#include "Engines/Indicator.hpp"
`);
        await writeFileIfChanged(pchSourcePath, `#include "${pchName}.hpp"\n`);

        // 소스마다 포함 헤더 목록을 기록하는 폴더
        const dependencyDir = path.join(buildDir, 'Dependencies');
        await fsPromises.mkdir(dependencyDir, {recursive: true});

        // 빌드 설정이 바뀌었으면 전체 다시 빌드
        const buildStatePath = path.join(buildDir, 'BuildState.json');
        const buildSignature = JSON.stringify({version: 2, flags: commonFlags, includeFlags: buildIncludeFlags});

        let previousBuildState = null;
        try {
            previousBuildState = JSON.parse(await fsPromises.readFile(buildStatePath, 'utf8'));
        } catch (e) {
        }

        const fullRebuildRequired = !previousBuildState || previousBuildState.signature !== buildSignature;

        // 파일 수정 시각 (없으면 null, 같은 빌드 안에서는 캐시)
        const mtimeCache = new Map();
        const getMtime = async (filePath) => {
            if (mtimeCache.has(filePath)) {
                return mtimeCache.get(filePath);
            }

            let mtime = null;
            try {
                mtime = (await fsPromises.stat(filePath)).mtimeMs;
            } catch (e) {
            }

            mtimeCache.set(filePath, mtime);
            return mtime;
        };

        // 소스가 마지막 컴파일 때 포함한 헤더 중 targetMtime보다 최신인 헤더가 있는지 확인
        // (Visual Studio와 Windows SDK 헤더는 바뀌지 않으므로 제외)
        const isDependencyChanged = async (sourcePath, targetMtime) => {
            let includes;
            try {
                const dependencyPath = path.join(dependencyDir, `${path.basename(sourcePath)}.json`);
                includes = JSON.parse(await fsPromises.readFile(dependencyPath, 'utf8'))?.Data?.Includes;
            } catch (e) {
                return true;
            }

            if (!Array.isArray(includes)) {
                return true;
            }

            for (const include of includes) {
                const lowerInclude = include.toLowerCase();
                if (lowerInclude.includes('\\microsoft visual studio\\') || lowerInclude.includes('\\windows kits\\')) {
                    continue;
                }

                const includeMtime = await getMtime(include);
                if (includeMtime === null || includeMtime > targetMtime) {
                    return true;
                }
            }

            return false;
        };

        // 1. 미리 컴파일된 헤더: 없거나 포함한 엔진 헤더가 바뀌면 다시 만들고 모든 소스 다시 컴파일
        let pchNeedsBuild = fullRebuildRequired;
        if (!pchNeedsBuild) {
            const pchMtime = await getMtime(pchPath);

            pchNeedsBuild = pchMtime === null || (await getMtime(pchObjPath)) === null ||
                (await getMtime(pchHeaderPath)) > pchMtime || await isDependencyChanged(pchSourcePath, pchMtime);
        }

        // 2. 소스: OBJ가 없거나, 소스, 포함 헤더, 미리 컴파일된 헤더 중 하나가 OBJ보다 최신이면 다시 컴파일
        // (미리 컴파일된 헤더만 최신이면 이전 빌드에서 그 소스의 컴파일이 실패한 것이므로, 이전 OBJ를 링크하지 않음)
        let filesToCompile = [];
        const allObjFiles = [];

        for (const src of uniqueSources) {
            const objPath = path.join(buildDir, path.basename(src, path.extname(src)) + ".obj");
            allObjFiles.push(objPath);

            let needsCompile = pchNeedsBuild;
            if (!needsCompile) {
                const objMtime = await getMtime(objPath);
                const srcMtime = await getMtime(src);

                needsCompile = objMtime === null || srcMtime === null || srcMtime > objMtime ||
                    (await getMtime(pchPath)) > objMtime || await isDependencyChanged(src, objMtime);
            }

            if (needsCompile) {
                filesToCompile.push(src);
            }
        }

        allObjFiles.push(pchObjPath);

        // 3. 링크: 다시 컴파일한 소스가 있거나, DLL이 없거나, 라이브러리 또는 OBJ가 DLL보다 최신이면 링크
        let needsLink = pchNeedsBuild || filesToCompile.length > 0;
        if (!needsLink) {
            const dllMtime = await getMtime(dllPath);

            if (dllMtime === null || ((await getMtime(libPath)) ?? 0) > dllMtime) {
                needsLink = true;
            } else {
                for (const objPath of allObjFiles) {
                    const objMtime = await getMtime(objPath);

                    if (objMtime === null || objMtime > dllMtime) {
                        needsLink = true;
                        break;
                    }
                }
            }
        }

        if (!needsLink) {
            broadcastLog('INFO', `변경된 소스 코드가 없어 빌드를 건너뜁니다.`);
            return res.json({
                success: true, dll: dllPath, stdout: "Build skipped (Up-to-date)", stderr: ""
            });
        }

        // vcvarsall.bat 경로를 환경 변수 또는 자동 탐색으로 찾기
        let vcvarsPath = process.env.VCVARSALL_PATH;

        if (vcvarsPath) {
            // 경로 존재 확인
            try {
                await fsPromises.access(vcvarsPath, fs.constants.F_OK);
            } catch (e) {
                vcvarsPath = null;
            }
        }

        // vcvarsPath가 없으면 vswhere로 자동 탐색
        if (!vcvarsPath) {
            // vswhere 경로를 환경 변수에서 우선 읽기
            let vswherePath = process.env.VSWHERE_PATH;

            if (!vswherePath) {
                // 환경 변수에 없으면 기본 경로 시도
                const defaultVswherePath = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');

                try {
                    await fsPromises.access(defaultVswherePath, fs.constants.F_OK);
                    vswherePath = defaultVswherePath;
                } catch (e) {
                    broadcastLog('ERROR', `vswhere.exe를 찾을 수 없습니다. 환경 변수 VSWHERE_PATH를 설정해 주세요.`);
                }
            }

            if (vswherePath) {
                try {
                    // 우선 기본 명령으로 시도, 실패하거나 stdout이 비어있으면 prerelease 플래그로 재시도
                    const tryCmds = [`"${vswherePath}" -latest -property installationPath`, `"${vswherePath}" -latest -prerelease -property installationPath`];

                    let vsInstallPath = '';
                    let lastStderr = '';

                    for (const cmd of tryCmds) {
                        try {
                            const result = await new Promise((resolve, reject) => {
                                exec(cmd, {timeout: 5000}, (err, stdout, stderr) => {
                                    if (err) {
                                        reject({err, stderr});
                                    } else resolve({
                                        stdout: (stdout || '').trim(), stderr: stderr || ''
                                    });
                                });
                            });

                            if (result.stderr) {
                                lastStderr = result.stderr;
                            }

                            if (result.stdout) {
                                vsInstallPath = result.stdout;
                                break;
                            }
                        } catch (ex) {
                            if (ex && ex.stderr) lastStderr = ex.stderr;
                        }
                    }

                    if (vsInstallPath) {
                        vcvarsPath = path.join(vsInstallPath, 'VC', 'Auxiliary', 'Build', 'vcvarsall.bat');

                        // vcvarsall.bat 존재 확인
                        try {
                            await fsPromises.access(vcvarsPath, fs.constants.F_OK);
                        } catch (e) {
                            broadcastLog('ERROR', "Visual Studio 설치 경로에 vcvarsall.bat이 존재하지 않습니다.");
                            vcvarsPath = null;
                        }
                    }
                } catch (e) {
                    // 무시
                }
            }
        }

        if (!vcvarsPath) {
            const errorMsg = 'vcvarsall.bat을 찾을 수 없습니다. 다음 중 하나를 수행하세요:\n' + '1. 환경 변수 VCVARSALL_PATH에 vcvarsall.bat 전체 경로 설정\n' + '2. 환경 변수 VSWHERE_PATH에 vswhere.exe 전체 경로 설정\n' + '3. Visual Studio가 기본 경로에 설치되어 있는지 확인';

            broadcastLog('ERROR', errorMsg);
            broadcastLog('ERROR', `[${strategyName}] 전략의 빌드가 실패했습니다.`);

            return res.json({
                success: false, error: errorMsg
            });
        }

        // -------------------------------------------------------------------------------------------------------------
        // MSVC 환경 변수 캐싱
        // -------------------------------------------------------------------------------------------------------------
        let buildEnv = process.env;
        let useCachedEnv = false;

        try {
            if (!cachedMsvcEnv) {
                // 아직 캐시가 없으면 vcvarsall.bat 실행해서 가져옴
                broadcastLog('INFO', '빌드 속도 향상을 위해 MSVC 환경 변수 캐싱을 시작합니다.');

                const getEnvCmd = `"${vcvarsPath}" x64 > nul && set`;

                const envStdout = await new Promise((resolve, reject) => {
                    exec(getEnvCmd, {maxBuffer: 1024 * 1024 * 10, encoding: 'utf8'}, (err, stdout) => {
                        if (err) {
                            reject(err);
                        } else {
                            resolve(stdout);
                        }
                    });
                });

                const newEnv = {...process.env};
                envStdout.split(/[\r\n]+/).forEach(line => {
                    const idx = line.indexOf('=');

                    if (idx > 0) {
                        const key = line.substring(0, idx).trim();
                        const val = line.substring(idx + 1).trim();

                        // 빈 키나 이상한 값 제외
                        if (key && val) {
                            newEnv[key] = val;
                        }
                    }
                });

                cachedMsvcEnv = newEnv;
            }

            if (cachedMsvcEnv) {
                buildEnv = cachedMsvcEnv;
                useCachedEnv = true;
            }
        } catch (e) {
            broadcastLog('WARN', `MSVC 환경 변수 캐싱이 실패했습니다. ${e.message}`);
        }

        // 컴파일러 버전이 바뀌면 기존 PCH와 OBJ를 쓸 수 없으므로 전체 다시 빌드
        const compilerVersion = buildEnv.VCToolsVersion || '';
        if (!pchNeedsBuild && previousBuildState && previousBuildState.compilerVersion !== compilerVersion) {
            pchNeedsBuild = true;
            filesToCompile = [...uniqueSources];
        }

        // vcvarsPrefix: 캐시된 환경을 쓴다면 빈 문자열, 아니면 call vcvars...
        const vcvarsPrefix = useCachedEnv ? "" : `call "${vcvarsPath}" x64 && `;
        const dependencyFlag = `/sourceDependencies "${dependencyDir}"`;
        const buildSteps = [];

        // 명령줄 길이 제한(8,191자)을 넘지 않도록 인자는 응답 파일로 전달
        // (한글 경로도 읽을 수 있도록 BOM이 있는 UTF-16으로 저장)
        const writeResponseFile = async (fileName, args) => {
            const responsePath = path.join(buildDir, fileName);
            await fsPromises.writeFile(responsePath, Buffer.from('\ufeff' + args, 'utf16le'));

            return responsePath;
        };

        // 1. 미리 컴파일된 헤더 생성 (필요한 경우에만)
        if (pchNeedsBuild) {
            broadcastLog('INFO', `미리 컴파일된 헤더를 생성합니다.`);

            const responsePath = await writeResponseFile('Pch.rsp', `/c ${commonFlags} ${buildIncludeFlags} /Yc"${pchName}.hpp" /Fp"${pchPath}" /Fo"${pchObjPath}" ${dependencyFlag} "${pchSourcePath}"`);
            buildSteps.push(`cl @"${responsePath}"`);
        }

        // 2. 컴파일 명령 (필요한 경우에만)
        if (filesToCompile.length > 0) {
            broadcastLog('INFO', `${filesToCompile.length}개 파일의 컴파일을 시작합니다.`);

            const safeBuildDir = buildDir.replace(/\\/g, '/') + '/';
            const responsePath = await writeResponseFile('Compile.rsp', `/c ${commonFlags} /Yu"${pchName}.hpp" /FI"${pchName}.hpp" /Fp"${pchPath}" ${buildIncludeFlags} ${dependencyFlag} /Fo"${safeBuildDir}" ${filesToCompile.map(f => `"${f}"`).join(" ")}`);
            buildSteps.push(`cl @"${responsePath}"`);
        }

        // 3. 모든 OBJ 파일 링크 명령
        const linkResponsePath = await writeResponseFile('Link.rsp', `/nologo /DLL /OPT:REF /OPT:ICF /OUT:"${dllPath}" /LIBPATH:"${libDir}" BacktestingCore.lib ${allObjFiles.map(f => `"${f}"`).join(" ")}`);
        buildSteps.push(`link @"${linkResponsePath}"`);

        const compileCmd = vcvarsPrefix + buildSteps.join(" && ");

        // 빌드 실행
        const buildResult = await new Promise((resolve) => {
            /** @type {import('child_process').ExecOptionsWithStringEncoding} */
            const buildExecOptions = {cwd: buildDir, timeout: 300000, maxBuffer: 1024 * 1024 * 100, encoding: 'utf8'};

            // Process.env 타입과의 불일치로 인한 경고를 피하기 위해 명시적으로 캐스트하여 할당
            buildExecOptions.env = /** @type {NodeJS.ProcessEnv} */ (buildEnv);

            exec(compileCmd, buildExecOptions, (err, stdout, stderr) => {
                resolve({
                    success: !err,
                    stdout: stdout || '',
                    stderr: stderr || '',
                    error: err ? err.message : null,
                    code: err && err.code ? err.code : null,
                    signal: err && err.signal ? err.signal : null
                });
            });
        });

        // 오류 발생 시 로그
        if (!buildResult.success) {
            const allOutput = (buildResult.stdout || '') + '\n' + (buildResult.stderr || '');
            const lines = allOutput.split(/\r?\n/);

            for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed) {
                    continue;
                }

                // 파일명만 출력되는 라인(echo) 스킵 (예: Test.cpp)
                if (trimmed.endsWith('.cpp') && !trimmed.includes(':')) {
                    continue;
                }

                broadcastLog('ERROR', trimmed);
            }

            broadcastLog('ERROR', `[${strategyName}] 전략의 빌드가 실패했습니다.`);

            return res.json({
                success: false, error: 'Build Failed', stdout: buildResult.stdout, stderr: buildResult.stderr
            });
        }

        // DLL 파일 생성 확인
        try {
            await fsPromises.access(dllPath, fs.constants.F_OK);
        } catch (e) {
            return res.json({
                success: false, error: 'DLL 파일이 생성되지 않았습니다', stdout: buildResult.stdout, stderr: buildResult.stderr
            });
        }

        // 다음 빌드의 설정 비교를 위해 이번 빌드 설정 저장
        await fsPromises.writeFile(buildStatePath, JSON.stringify({signature: buildSignature, compilerVersion}), 'utf8');

        broadcastLog('INFO', `[${strategyName}] 전략의 빌드가 완료되었습니다.`);

        res.json({
            success: true, dll: dllPath, stdout: buildResult.stdout, stderr: buildResult.stderr
        });
    } catch (err) {
        broadcastLog('ERROR', `빌드 중 서버 API 오류가 발생했습니다. ${err.message}`);
        res.json({
            success: false, error: `서버 오류: ${err.message}`
        });
    }
});

// =====================================================================================================================
// 강제 종료 API
// =====================================================================================================================
app.get("/force-shutdown", (req, res) => {
    res.send("서버가 강제 종료됩니다.");
    stopBacktestingEngine();
    process.exit(0);
});

// =====================================================================================================================
// 모든 라우트 핸들러
// =====================================================================================================================
app.get("*", async (req, res) => {
    const indexPath = path.join(staticDir, "index.html");

    try {
        await fsPromises.access(indexPath, fs.constants.F_OK);
        return res.sendFile(indexPath);
    } catch (e) {
        return res.status(404).send('index.html not found');
    }
});

// =====================================================================================================================
// 서버 시작
// =====================================================================================================================
async function startServer() {
    const available = await isPortAvailable(port);
    if (!available) {
        port = await findAvailablePort(port);
    }

    broadcastLog("INFO", `포트 ${port}에서 서버를 실행합니다.`);

    return app.listen(port, () => {
        broadcastLog("INFO", `http://localhost:${port}에서 서버가 실행 중입니다.`);

        // Electron 환경에서는 브라우저를 열지 않음
        if (!(process.env.ELECTRON_RUN === 'true') && process.env.BACKBOARD_OPEN_BROWSER !== 'none') {
            exec(`start http://localhost:${port}`, (err) => {
                if (err) {
                    broadcastLog("ERROR", `브라우저를 여는 데 실패했습니다.: ${err.message}`);
                }
            });
        }
    });
}

// =====================================================================================================================
// WebSocket 설정
// =====================================================================================================================
function setupWebSocket(server) {
    const wss = new WebSocketServer({server});
    const {
        loadOrCreateEditorConfig,
        saveEditorConfig,
        configToWs,
        wsToConfig,
        getEditorConfig,
        setEditorConfig,
        isEditorConfigLoading,
        setEditorConfigLoading,
        validateProjectDirectoryConfig
    } = require("./BacktestingEngine");

    let shutdownTimer = null;
    const SHUTDOWN_DELAY = 500;

    function cancelShutdown() {
        if (shutdownTimer) {
            clearTimeout(shutdownTimer);
            shutdownTimer = null;
        }
    }

    function scheduleShutdown() {
        if (!shutdownTimer) {
            shutdownTimer = setTimeout(() => process.exit(), SHUTDOWN_DELAY);
        }
    }

    wss.on("connection", (ws) => {
        cancelShutdown();
        activeClients.add(ws);

        ws.on("close", () => {
            activeClients.delete(ws);
            if (wss.clients.size === 0) {
                scheduleShutdown();
            }
        });

        // 클라이언트 연결 시 editor.json 로드
        (async () => {
            if (!getEditorConfig() && !isEditorConfigLoading()) {
                setEditorConfigLoading(true);

                try {
                    const config = await loadOrCreateEditorConfig(activeClients, broadcastLog, projectDir);

                    if (config && !(await validateProjectDirectoryConfig(config, broadcastLog))) {
                        setEditorConfig(null);
                    } else {
                        setEditorConfig(config);

                        // 프로젝트 폴더가 설정되어 있으면 백테스팅 엔진을 그 프로젝트 디렉터리에서 실행
                        try {
                            const startDir = config && config.projectDirectory ? config.projectDirectory : projectDir;
                            startBacktestingEngine(activeClients, broadcastLog, startDir, staticDir);
                        } catch (e) {
                            broadcastLog("ERROR", `백테스팅 엔진 시작 실패: ${e.message}`);
                        }
                    }
                } catch (e) {
                    broadcastLog("ERROR", `editor.json 로드 실패: ${e.message}`);
                }

                setEditorConfigLoading(false);
            }
        })();

        // 메시지 핸들러
        ws.on("message", async (message) => {
            try {
                const msg = JSON.parse(message);

                switch (msg.action) {
                    case "loadChartData": {
                        await handleLoadChartData(ws, msg);
                        break;
                    }

                    case "loadChartMeta": {
                        await handleLoadChartMeta(ws, msg);
                        break;
                    }

                    case "runSingleBacktesting": {
                        runSingleBacktesting(ws, msg.backtestingStartTime, getEditorConfig(), msg.symbolConfigs, msg.barDataConfigs, msg.useBarMagnifier, msg.clearAndAddBarData, msg.fundingRatesDirectory, msg.strategyConfig, broadcastLog);
                        break;
                    }

                    case "stopSingleBacktesting": {
                        stopSingleBacktesting();
                        break;
                    }

                    case "fetchOrUpdateBarData": {
                        fetchOrUpdateBarData(ws, msg.operation, getEditorConfig(), msg.symbolConfigs, msg.barDataConfigs, msg.fundingRatesDirectory, broadcastLog);
                        break;
                    }

                    case "loadEditorConfig": {
                        if (!getEditorConfig() && !isEditorConfigLoading()) {
                            setEditorConfigLoading(true);

                            try {
                                const config = await loadOrCreateEditorConfig(activeClients, broadcastLog, projectDir);

                                if (config && !(await validateProjectDirectoryConfig(config, broadcastLog))) {
                                    setEditorConfig(null);
                                } else {
                                    setEditorConfig(config);
                                }
                            } catch (e) {
                                broadcastLog("ERROR", `editor.json 로드 실패: ${e.message}`);
                            }

                            setEditorConfigLoading(false);
                        }

                        ws.send(JSON.stringify({
                            action: "editorConfigLoaded", config: configToWs(getEditorConfig() || {
                                logPanelOpen: false,
                                logPanelHeight: 400,
                                projectDirectory: '',
                                useBarMagnifier: true,
                                symbolConfigs: [],
                                barDataConfigs: []
                            })
                        }));

                        break;
                    }

                    case "saveEditorConfig": {
                        const nextConfig = wsToConfig(msg.config);

                        // 클라이언트가 빈 문자열을 보냈는데 서버에는 값이 있다면 서버 값을 유지
                        const currentConfig = getEditorConfig();
                        if (currentConfig && currentConfig.lastDataUpdates && !nextConfig.lastDataUpdates) {
                            nextConfig.lastDataUpdates = currentConfig.lastDataUpdates;
                        }

                        const success = saveEditorConfig(nextConfig, broadcastLog, projectDir);

                        ws.send(JSON.stringify({
                            action: "editorConfigSaved", success: success
                        }));

                        if (success) {
                            setEditorConfig(nextConfig);
                        }

                        break;
                    }

                    default: {
                        ws.send(JSON.stringify({error: "알 수 없는 action"}));
                        break;
                    }
                }
            } catch (err) {
                ws.send(JSON.stringify({error: "메시지 처리 오류"}));
            }
        });
    });

    return wss;
}

// =====================================================================================================================
// 메인 실행
// =====================================================================================================================
async function main() {
    try {
        // 폴백 이미지 초기화
        await (async () => {
            try {
                // EXE일 경우 번들된 아이콘/로고를 프로젝트 폴더로 복사 (초기 실행, 파일 누락 등)
                if (!isDev) {
                    await ensureBundledIconsLogosCopied();
                }

                const fallbackPath = path.join(logoDir, 'USDT.png');
                await fsPromises.access(fallbackPath, fs.constants.F_OK);
                // 존재하면 아무것도 안함
            } catch (e) {
                // 존재하지 않으면 생성
                initializeFallbackImage(logoDir).catch(() => {
                });
            }
        })();

        // 서버 시작
        const server = await startServer();

        // WebSocket 설정
        setupWebSocket(server);
    } catch (err) {
        broadcastLog("ERROR", `서버를 시작하는 데 실패했습니다.: ${err}`);
        process.exit(1);
    }
}

// 실행
main().then();
