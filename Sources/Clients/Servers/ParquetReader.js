const fsPromises = require("fs").promises;
const path = require("path");
const zlib = require("zlib");

// =====================================================================================================================
// 봉 · 지표 parquet 파일 읽기 (한 폴더에 <첫 봉 시각>_<마지막 봉 시각>.parquet 로 1만 행씩 나뉘어 있음)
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
const fileInfoCache = new Map();           // key: 폴더 → {mtimeMs, infos}

function toSeconds(v) {
    let t = Number(v);
    if (t > 1e10) {
        t = Math.floor(t / 1000);
    }

    return t;
}

async function openParquet(filePath) {
    const {parquetMetadata} = await loadHyparquet();
    const buf = await fsPromises.readFile(filePath);
    const file = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const metadata = parquetMetadata(file);

    return {file, metadata, rows: Number(metadata.num_rows)};
}

// 열 이름 → Float64Array (null · 문자열 'NaN' → NaN, 시각 열은 초 단위)
async function decodeColumns({file, metadata, rows}, columns, timeColumn) {
    const {parquetRead} = await loadHyparquet();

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

    return cols;
}

async function readColumns(filePath, columns, timeColumn) {
    const key = `${filePath}|${columns.join(",")}`;
    const cached = columnCache.get(key);
    if (cached) {
        columnCache.delete(key);
        columnCache.set(key, cached);

        return cached;
    }

    const parquet = await openParquet(filePath);
    const entry = {rows: parquet.rows, cols: await decodeColumns(parquet, columns, timeColumn)};
    columnCache.set(key, entry);
    while (columnCache.size > COLUMN_CACHE_MAX) {
        columnCache.delete(columnCache.keys().next().value);
    }

    return entry;
}

function clearParquetCaches() {
    columnCache.clear();
    fileInfoCache.clear();
}

function sortFileInfos(fileInfos) {
    return fileInfos.sort((a, b) => a.start - b.start || a.end - b.end || a.file.localeCompare(b.file));
}

// 폴더의 파일 목록 (시간 순). 봉을 새로 받으면 파일 이름이 바뀌므로 폴더 수정 시각이 같을 때만 지난 목록을 씀
async function getFileInfos(directory) {
    try {
        const cacheKey = path.resolve(directory);
        const {mtimeMs} = await fsPromises.stat(directory);
        const cached = fileInfoCache.get(cacheKey);
        if (cached?.mtimeMs === mtimeMs) {
            return cached.infos;
        }

        let files = await fsPromises.readdir(directory);
        const dirName = path.basename(directory);

        files = files.filter((file) => file.endsWith(".parquet") && file !== `${dirName}.parquet`);
        const infos = files.map(file => {
            const parts = file.slice(0, -8).split("_");
            return {file, start: Number(parts[0]), end: Number(parts[1])};
        }).filter(info => !isNaN(info.start) && !isNaN(info.end));
        sortFileInfos(infos);
        fileInfoCache.set(cacheKey, {mtimeMs, infos});

        return infos;
    } catch (err) {
        return null;
    }
}

/**
 * 파일 여러 개를 이어 읽을 때: 값 열만 읽고 보관하지 않음
 * - 봉이 빠짐없이 이어진 파일은 시각을 파일 이름과 봉 간격으로 앎 → 시각 열을 읽지 않음 (읽는 시간의 대부분이 시각 열)
 * - step: 봉 간격 (초). 달력대로 길이가 바뀌는 봉이면 0
 * - 돌려주는 times: 이어진 파일이면 null (i번째 시각 = info.start + i × step)
 */
async function readValues(directory, info, step, timeColumn, columns) {
    const parquet = await openParquet(path.join(directory, info.file));
    const contiguous = step > 0 && (info.end - info.start) / step + 1 === parquet.rows;
    const cols = await decodeColumns(parquet, contiguous ? columns : [timeColumn, ...columns], timeColumn);

    return {rows: parquet.rows, times: contiguous ? null : cols[timeColumn], values: columns.map(c => cols[c])};
}

module.exports = {readColumns, readValues, getFileInfos, clearParquetCaches};
