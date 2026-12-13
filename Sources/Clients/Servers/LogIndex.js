// 백테스팅 로그 색인 · 읽기 · 검색 (큰 로그도 브라우저로 통째로 보내지 않음)
//  - 색인: 줄마다 시작 바이트 위치 + 레벨을 한 번 훑어 기억 (파일 경로 · 수정 시각 · 크기가 같으면 다시 쓰지 않음)
//  - 읽기: 보이는 줄만 (연속 범위 또는 줄 번호 목록)
//  - 레벨 거르기 · 검색: 줄 번호 목록(Uint32)으로 돌려줌
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

// 레벨 코드 (색인의 levels 배열 값)
const LV = {OTHER: 0, INFO: 1, WARN: 2, ERROR: 3, BALANCE: 4, DEBUG: 5, SEP: 6};
const LV_NAME = ['OTHER', 'INFO', 'WARN', 'ERROR', 'BALANCE', 'DEBUG', 'SEP'];

const READ_SIZE = 16 * 1024 * 1024;
const MAX_INDEXES = 2;      // 열어 둔 로그 색인 (757만 줄 ≈ 70MB)
const MAX_SEARCHES = 8;

const indexes = new Map();  // key → Promise<Index>
const searches = new Map(); // key → Uint32Array

const remember = (map, key, value, max) => {
    map.delete(key);
    map.set(key, value);
    while (map.size > max) {
        map.delete(map.keys().next().value);
    }
};

// 줄 시작 바이트에서 레벨 판정: '[YYYY-MM-DD HH:MM:SS] [LEVEL] ...' 또는 '====' 구분선
const levelAt = (buf, s, e) => {
    if (buf[s] === 0x3D) { // '='
        return LV.SEP;
    }
    if (e - s > 24 && buf[s] === 0x5B && buf[s + 20] === 0x5D && buf[s + 22] === 0x5B) {
        switch (buf[s + 23]) {
            case 0x49: return LV.INFO;     // I
            case 0x57: return LV.WARN;     // W
            case 0x45: return LV.ERROR;    // E
            case 0x42: return LV.BALANCE;  // B
            case 0x44: return LV.DEBUG;    // D
        }
    }
    return LV.OTHER;
};

// 메시지 맨 앞의 심볼: '... | [BTCUSDT] ...' · '... | [BTCUSDT 1d] ...' → 심볼 번호 (없으면 0), '진행 시각: ...' 줄은 TIME
const TIME = 0xFFFF;
const TIME_HEAD = Buffer.from('진행 시각');
const SYMBOL = /^[A-Z0-9]{2,}(?:USDT|USDC|FDUSD|BUSD|TUSD|USD|BTC|ETH|BNB|EUR|GBP|TRY|KRW)$/;
const symbolAt = (buf, s, e, names) => {
    const lim = Math.min(e - 2, s + 160);
    let p = s + 30;
    while (p < lim && !(buf[p] === 0x7C && buf[p - 1] === 0x20 && buf[p + 1] === 0x20)) {
        p++;
    }
    p += 2;
    if (p >= e) {
        return 0;
    }
    if (buf[p] !== 0x5B) {
        for (let k = 0; k < TIME_HEAD.length; k++) {
            if (buf[p + k] !== TIME_HEAD[k]) {
                return 0;
            }
        }
        return TIME;
    }
    let k = p + 1;
    while (k < e && k - p < 26 && ((buf[k] >= 0x30 && buf[k] <= 0x39) || (buf[k] >= 0x41 && buf[k] <= 0x5A))) {
        k++;
    }
    if (buf[k] !== 0x5D && buf[k] !== 0x20) {
        return 0;
    }
    const name = buf.toString('latin1', p + 1, k);
    let id = names.get(name);
    if (id === undefined && SYMBOL.test(name) && names.size < TIME - 1) {
        id = names.size + 1;
        names.set(name, id);
    }
    return id ?? 0;
};

async function buildIndex(file, size) {
    const fd = await fsp.open(file, 'r');
    try {
        let cap = Math.max(1024, Math.ceil(size / 120));
        let offsets = new Float64Array(cap + 1);
        let levels = new Uint8Array(cap);
        let syms = new Uint16Array(cap);
        const names = new Map();    // 심볼 이름 → 번호 (1부터)
        let n = 0;
        let prevLevel = LV.INFO;
        let prevSym = 0;
        const push = (start, buf, s, e) => {
            const lv = levelAt(buf, s, e);
            if (n >= cap) {
                cap *= 2;
                const o = new Float64Array(cap + 1);
                o.set(offsets.subarray(0, n));
                offsets = o;
                const l = new Uint8Array(cap);
                l.set(levels.subarray(0, n));
                levels = l;
                const y = new Uint16Array(cap);
                y.set(syms.subarray(0, n));
                syms = y;
            }
            // 형식 밖의 줄(여러 줄 메시지의 이어짐)은 앞 줄 레벨 · 심볼을 따름
            const v = lv === LV.OTHER ? prevLevel : lv;
            if (lv !== LV.SEP) {
                prevLevel = v;
                if (lv !== LV.OTHER) {
                    prevSym = symbolAt(buf, s, e, names);
                }
                syms[n] = prevSym;
            }
            offsets[n] = start;
            levels[n] = v;
            n++;
        };

        const buf = Buffer.allocUnsafe(READ_SIZE);
        let pos = 0;        // 다음에 읽을 바이트 (보통 줄 시작)
        let inLine = false; // pos 가 아주 긴 줄의 중간인지 (그 줄은 이미 넣음)
        while (pos < size) {
            const {bytesRead} = await fd.read(buf, 0, Math.min(READ_SIZE, size - pos), pos);
            if (bytesRead <= 0) {
                break;
            }
            const eof = pos + bytesRead >= size;
            let s = 0;
            let nl = buf.indexOf(10, 0);
            if (nl >= bytesRead) {
                nl = -1;
            }
            if (inLine) {
                if (nl === -1) {
                    pos += bytesRead;
                    continue;
                }
                s = nl + 1;
                nl = buf.indexOf(10, s);
                if (nl >= bytesRead) {
                    nl = -1;
                }
                inLine = false;
            }
            while (nl !== -1) {
                push(pos + s, buf, s, nl);
                s = nl + 1;
                nl = buf.indexOf(10, s);
                if (nl >= bytesRead) {
                    nl = -1;
                }
            }
            if (s >= bytesRead) {
                pos += s;
            } else if (eof) {
                push(pos + s, buf, s, bytesRead);  // 줄바꿈 없이 끝나는 마지막 줄
                pos = size;
            } else if (s === 0) {
                // 조각 하나보다 긴 줄: 넣어 두고 줄바꿈까지 건너뜀
                push(pos, buf, 0, bytesRead);
                inLine = true;
                pos += bytesRead;
            } else {
                pos += s;   // 남은 반 줄은 다음 조각에서 처음부터
            }
        }
        offsets[n] = size;

        const counts = {};
        for (let i = 0; i < n; i++) {
            const name = LV_NAME[levels[i]];
            counts[name] = (counts[name] || 0) + 1;
        }
        return {
            file, size, lines: n, offsets: offsets.subarray(0, n + 1), levels: levels.subarray(0, n), syms: syms.subarray(0, n), names, counts,
            symbols: symbolCounts(levels, syms, n, names),
        };
    } finally {
        await fd.close();
    }
}

// 심볼별 줄 수 (레벨별 + 전체). 전체 · INFO 에는 함께 보여 줄 '진행 시각' 줄도 셈 (viewLines 와 같은 기준)
function symbolCounts(levels, syms, n, names) {
    const list = [...names.keys()].map(name => ({name, counts: {ALL: 0, INFO: 0, WARN: 0, ERROR: 0, BALANCE: 0, DEBUG: 0}}));
    const seenAll = new Int32Array(list.length + 1).fill(-1);
    const seenInfo = new Int32Array(list.length + 1).fill(-1);
    let time = -1;
    for (let i = 0; i < n; i++) {
        if (levels[i] === LV.SEP) {
            time = -1;
        } else if (syms[i] === TIME) {
            time = i;
        } else if (syms[i] !== 0) {
            const y = syms[i];
            const c = list[y - 1].counts;
            c.ALL++;
            c[LV_NAME[levels[i]]]++;
            if (time >= 0 && seenAll[y] !== time) {
                seenAll[y] = time;
                c.ALL++;
            }
            if (time >= 0 && levels[i] === LV.INFO && seenInfo[y] !== time) {
                seenInfo[y] = time;
                c.INFO++;
            }
        }
    }
    return list;
}

async function getIndex(file) {
    const st = await fsp.stat(file);
    const key = `${path.resolve(file)}|${st.mtimeMs}|${st.size}`;
    let p = indexes.get(key);
    if (!p) {
        p = buildIndex(file, st.size);
        p.catch(() => indexes.delete(key));
    }
    remember(indexes, key, p, MAX_INDEXES);
    const idx = await p;
    idx.key = key;
    return idx;
}

const decodeLine = (buf, s, e) => {
    if (e > s && buf[e - 1] === 10) {
        e--;
    }
    if (e > s && buf[e - 1] === 13) {
        e--;
    }
    return buf.toString('utf8', s, e);
};

// 줄 [from, from + count) 읽기
async function readRange(idx, from, count) {
    from = Math.max(0, Math.min(idx.lines, from | 0));
    const to = Math.max(from, Math.min(idx.lines, from + (count | 0)));
    if (to <= from) {
        return [];
    }
    const a = idx.offsets[from];
    const b = idx.offsets[to];
    const buf = Buffer.allocUnsafe(b - a);
    const fd = await fsp.open(idx.file, 'r');
    try {
        await fd.read(buf, 0, b - a, a);
    } finally {
        await fd.close();
    }
    const out = new Array(to - from);
    for (let i = from; i < to; i++) {
        out[i - from] = decodeLine(buf, idx.offsets[i] - a, idx.offsets[i + 1] - a);
    }
    return out;
}

// 줄 번호 목록 읽기 (붙어 있는 줄은 한 번에)
async function readList(idx, list) {
    const nums = list.map(x => x | 0).filter(x => x >= 0 && x < idx.lines);
    const out = {};
    const fd = await fsp.open(idx.file, 'r');
    try {
        let i = 0;
        while (i < nums.length) {
            let j = i;
            while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) {
                j++;
            }
            const a = idx.offsets[nums[i]];
            const b = idx.offsets[nums[j] + 1];
            const buf = Buffer.allocUnsafe(b - a);
            await fd.read(buf, 0, b - a, a);
            for (let k = i; k <= j; k++) {
                out[nums[k]] = decodeLine(buf, idx.offsets[nums[k]] - a, idx.offsets[nums[k] + 1] - a);
            }
            i = j + 1;
        }
    } finally {
        await fd.close();
    }
    return out;
}

// 보기 목록: 조건에 맞는 줄 번호. 구분선(====) 줄은 빼고, 앞 줄과의 사이에 구분선이 있었으면 최상위 비트로 표시
//  - level  레벨 하나 (없으면 전체)
//  - symbol 그 심볼의 줄만
//  - hits   검색된 줄만 (searchLines 결과)
//  심볼 · 검색으로 걸러도 언제 일인지 알 수 있게, 남은 줄이 속한 봉의 '진행 시각' 줄은 함께 둠 (전체 · INFO 일 때)
const SEP_FLAG = 0x80000000;
function viewLines(idx, {level, symbol, hits, hitKey} = {}) {
    const lv = level && level !== 'ALL' ? LV[String(level).toUpperCase()] : null;
    const sym = symbol ? idx.names.get(symbol) ?? -1 : 0;
    const key = `${idx.key}|V|${lv ?? 'ALL'}|${sym}|${hits ? hitKey : ''}`;
    const old = searches.get(key);
    if (old) {
        return old;
    }
    const L = idx.levels;
    const Y = idx.syms;
    const context = (sym !== 0 || hits) && (lv === null || lv === LV.INFO);
    let out = new Uint32Array(hits ? Math.max(1024, hits.length * 2) : idx.lines);
    let n = 0;
    let time = -1;
    let sep = false;
    let h = 0;
    for (let i = 0; i < idx.lines; i++) {
        if (L[i] === LV.SEP) {
            time = -1;
            sep = true;
            continue;
        }
        let hit = true;
        if (hits) {
            hit = hits[h] === i;
            if (hit) {
                h++;
            }
        }
        if (Y[i] === TIME) {
            time = i;
        }
        if (!hit || (lv !== null && L[i] !== lv) || (sym !== 0 && Y[i] !== sym)) {
            continue;
        }
        if (context && time >= 0 && time !== i) {
            out[n++] = ((sep ? SEP_FLAG : 0) | time) >>> 0;
            sep = false;
        }
        time = -1;
        out[n++] = ((sep ? SEP_FLAG : 0) | i) >>> 0;
        sep = false;
    }
    out = out.slice(0, n);
    remember(searches, key, out, MAX_SEARCHES);
    return out;
}

// ---------- 검색 ----------
// 파일 한 구간 [start, end) 를 훑어 일치가 든 줄마다 일치 위치(바이트) 하나씩 돌려줌 (latin1 = 바이트 그대로)
//  - 화면에 보이는 칸(시:분:초 · 레벨 · 파일 · 메시지) 안의 일치만 침. 줄 앞의 날짜는 화면에 없으므로 제외
//  - 한 줄에서 찾으면 그 줄 끝으로 건너뜀
//  - 작업 스레드에서도 그대로 돌도록 바깥 변수를 쓰지 않음
function scanRange(fs, file, start, end, src) {
    const CH = 16 * 1024 * 1024;
    const re = new RegExp(src, 'g');
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.allocUnsafe(CH);
    let out = new Float64Array(1024);
    let n = 0;
    try {
        let pos = start;
        while (pos < end) {
            const len = fs.readSync(fd, buf, 0, Math.min(CH, end - pos), pos);
            if (len <= 0) {
                break;
            }
            // 조각 끝이 줄 중간이면 마지막 줄바꿈까지만 보고 나머지는 다음 조각에서
            let lim = len;
            if (pos + len < end) {
                const nl = buf.lastIndexOf(10, len - 1);
                lim = nl > 0 ? nl + 1 : len;
            }
            const text = buf.toString('latin1', 0, lim);
            re.lastIndex = 0;
            let m;
            while ((m = re.exec(text)) !== null) {
                const a = m.index;
                const b = a + m[0].length;
                const ls = text.lastIndexOf('\n', a - 1) + 1;
                // '[YYYY-MM-DD HH:MM:SS] [LEVEL] [file:line] | message'
                if (text[ls] === '[' && text[ls + 11] === ' ' && text[ls + 20] === ']' && text[ls + 22] === '[') {
                    const lv = text.indexOf(']', ls + 23);
                    const fe = text.indexOf(']', lv + 3);
                    const msg = text.startsWith(' | ', fe + 1) ? fe + 4 : fe + 1;
                    if (a < msg) {
                        const cell = a < ls + 12 ? -1 : a < ls + 20 ? ls + 20 : a < ls + 23 ? -1 : a < lv ? lv : a < lv + 3 ? -1 : a < fe ? fe : -1;
                        if (b > cell) {
                            // 칸에 걸치지 않는 다음 자리부터 다시
                            re.lastIndex = a < ls + 12 ? ls + 12 : a < ls + 23 ? ls + 23 : a < lv + 3 ? lv + 3 : msg;
                            continue;
                        }
                    }
                }
                if (n >= out.length) {
                    const o = new Float64Array(out.length * 2);
                    o.set(out);
                    out = o;
                }
                out[n++] = pos + a;
                const nl = text.indexOf('\n', a);
                if (nl < 0) {
                    break;
                }
                re.lastIndex = nl + 1;
            }
            pos += lim;
        }
    } finally {
        fs.closeSync(fd);
    }
    return out.slice(0, n);
}

const WORKER_SRC = `
const {parentPort, workerData} = require('worker_threads');
const fs = require('fs');
${scanRange.toString()}
const d = workerData;
const r = scanRange(fs, d.file, d.start, d.end, d.src);
parentPort.postMessage(r, [r.buffer]);
`;

const PAR_MIN = 64 * 1024 * 1024;  // 이보다 작은 로그는 한 스레드로
const PAR_MAX = Math.max(1, Math.min(8, (require('os').cpus() || []).length - 1));

// 파일을 줄 경계에서 여러 구간으로 나눠 작업 스레드들이 함께 훑음
async function scanFile(idx, src, isAborted) {
    const parts = idx.size >= PAR_MIN ? PAR_MAX : 1;
    if (parts <= 1) {
        return [scanRange(fs, idx.file, 0, idx.size, src)];
    }
    const {Worker} = require('worker_threads');
    const bounds = [0];
    for (let k = 1; k < parts; k++) {
        // 크기 k/parts 지점 이후 첫 줄 시작
        const want = (idx.size * k) / parts;
        let lo = 0;
        let hi = idx.lines;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (idx.offsets[mid] < want) {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }
        bounds.push(Math.max(bounds[bounds.length - 1], idx.offsets[lo]));
    }
    bounds.push(idx.size);
    const workers = [];
    const jobs = [];
    for (let k = 0; k < parts; k++) {
        if (bounds[k + 1] <= bounds[k]) {
            continue;
        }
        const w = new Worker(WORKER_SRC, {
            eval: true,
            workerData: {file: idx.file, start: bounds[k], end: bounds[k + 1], src},
        });
        workers.push(w);
        jobs.push(new Promise((resolve, reject) => {
            w.once('message', resolve);
            w.once('error', reject);
        }));
    }
    // 요청이 끊기면 바로 멈춤
    const timer = setInterval(() => {
        if (isAborted && isAborted()) {
            workers.forEach(w => w.terminate());
        }
    }, 30);
    try {
        return await Promise.all(jobs);
    } catch (e) {
        if (isAborted && isAborted()) {
            return null;
        }
        throw e;
    } finally {
        clearInterval(timer);
        workers.forEach(w => w.terminate());
    }
}

// 검색: 글자가 든 줄 번호 (모든 레벨, 영문 대소문자 무시, 구분선 줄 제외). 검색어별로 기억해 둠
//  화면에는 대괄호가 없으므로 글자 사이의 대괄호는 있어도 일치로 침 ('BTCUSDT 매도 진입' = '[BTCUSDT] [매도 진입]')
const searchKey = (q) => q.replace(/[[\]]/g, '').toLowerCase();
async function searchLines(idx, q, isAborted) {
    const word = searchKey(q);
    if (!word) {
        return new Uint32Array(0);
    }
    const akey = `${idx.key}|S|${word}`;
    let all = searches.get(akey);
    if (!all) {
        const src = [...word].map(c => {
            if (/[a-z]/.test(c)) {
                return `[${c}${c.toUpperCase()}]`;
            }
            const bytes = [...Buffer.from(c, 'utf8')].map(b => `\\x${b.toString(16).padStart(2, '0')}`).join('');
            return c === '→' ? `(?:${bytes}|-)` : bytes;    // 기간의 ' - ' 는 화면에서 ' → '
        }).join('[\\[\\]]*');
        const parts = await scanFile(idx, src, isAborted);
        if (!parts) {
            return null;
        }
        // 일치 위치 → 줄 번호 (둘 다 오름차순이라 한 번 훑기)
        let total = 0;
        parts.forEach(p => { total += p.length; });
        const lines = new Uint32Array(total);
        let n = 0;
        let k = 0;
        for (const p of parts) {
            for (let i = 0; i < p.length; i++) {
                const at = p[i];
                // at 이 든 줄: offsets[k] <= at < offsets[k+1] — 멀리 떨어졌으면 이분 탐색
                if (idx.offsets[k + 1] <= at) {
                    let lo = k + 1;
                    let hi = idx.lines - 1;
                    while (lo < hi) {
                        const mid = (lo + hi + 1) >> 1;
                        if (idx.offsets[mid] <= at) {
                            lo = mid;
                        } else {
                            hi = mid - 1;
                        }
                    }
                    k = lo;
                }
                if (idx.levels[k] !== LV.SEP && (n === 0 || lines[n - 1] !== k)) {
                    lines[n++] = k;
                }
            }
        }
        all = lines.slice(0, n);
        remember(searches, akey, all, MAX_SEARCHES);
    }
    return all;
}

module.exports = {getIndex, readRange, readList, viewLines, searchLines, searchKey};
