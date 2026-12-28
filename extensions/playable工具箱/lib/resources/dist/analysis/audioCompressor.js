"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ensureEngine = ensureEngine;
exports.isEngineReady = isEngineReady;
exports.probeAudio = probeAudio;
exports.buildArgs = buildArgs;
exports.previewCompress = previewCompress;
exports.confirmCompress = confirmCompress;
exports.compressWithDefault = compressWithDefault;
exports.getAudioPeaks = getAudioPeaks;
exports.defaultOptionsFor = defaultOptionsFor;
exports.measureCompressedSize = measureCompressedSize;
exports.batchEstimate = batchEstimate;
const fs_extra_1 = require("fs-extra");
const path_1 = require("path");
const MIME = {
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
};
// 试听用的大小上限，超过就不回传 dataURL（避免 IPC/内存浪费）
const PREVIEW_DATAURL_LIMIT = 4 * 1024 * 1024;
let coreMod = null;
let loadingPromise = null;
// ffmpeg 的 exec 是单实例串行的，用 promise 链排队
let jobQueue = Promise.resolve();
function coreFile(name) {
    // dist/analysis/xxx.js -> ../../node_modules/@ffmpeg/core/dist/umd/xxx
    return (0, path_1.join)(__dirname, '..', '..', 'node_modules', '@ffmpeg', 'core', 'dist', 'umd', name);
}
/**
 * 加载 ffmpeg 引擎（幂等）
 */
async function ensureEngine() {
    if (coreMod)
        return coreMod;
    if (loadingPromise)
        return loadingPromise;
    const jsPath = coreFile('ffmpeg-core.js');
    const wasmPath = coreFile('ffmpeg-core.wasm');
    if (!(0, fs_extra_1.existsSync)(jsPath) || !(0, fs_extra_1.existsSync)(wasmPath)) {
        throw new Error('未找到 @ffmpeg/core，请在 extensions/playable-toolbox/lib/resources 目录执行：npm install @ffmpeg/core@0.12.10');
    }
    console.log('[AudioCompressor] 加载 ffmpeg.wasm 引擎...');
    const t0 = Date.now();
    loadingPromise = (async () => {
        // 绝对路径 require，绕开包的 exports 白名单
        const createFFmpegCore = require(jsPath);
        const mod = await createFFmpegCore({
            wasmBinary: (0, fs_extra_1.readFileSync)(wasmPath),
            noInitialRun: true,
        });
        if (typeof mod.exec !== 'function' || !mod.FS) {
            throw new Error('ffmpeg.wasm 引擎接口异常：缺少 exec / FS');
        }
        coreMod = mod;
        console.log(`[AudioCompressor] ffmpeg.wasm 就绪，用时 ${Date.now() - t0}ms（wasm ${((0, fs_extra_1.statSync)(wasmPath).size / 1024 / 1024).toFixed(1)} MB）`);
        return mod;
    })();
    try {
        return await loadingPromise;
    }
    catch (e) {
        loadingPromise = null;
        throw e;
    }
}
function isEngineReady() {
    return !!coreMod;
}
// MEMFS 里的工作文件名：ffmpeg 靠后缀识别封装格式，输入输出都必须带真实扩展名
function fsInName(fullPath) {
    const ext = (0, path_1.extname)(fullPath).slice(1).toLowerCase();
    return '/in.' + (ext || 'bin');
}
function fsOutName(codec) {
    return '/out.' + codec;
}
function fsWrite(mod, file, buf) {
    mod.FS.writeFile(file, new Uint8Array(buf));
}
function fsRead(mod, file) {
    return Buffer.from(mod.FS.readFile(file));
}
function fsSafeUnlink(mod, file) {
    try {
        mod.FS.unlink(file);
    }
    catch (_a) {
        // 文件可能不存在，忽略
    }
}
/**
 * 跑一条命令（exec/ffprobe），自动排队并兼容 Asyncify 返回 Promise 的情况
 */
async function run(mod, kind, args) {
    const task = async () => {
        // 引擎能力预检：@ffmpeg/core 没有 ffprobe，避免 TypeError 直接炸栈
        if (kind === 'ffprobe' && typeof mod.ffprobe !== 'function') {
            throw new Error('当前 ffmpeg.wasm 引擎不含 ffprobe');
        }
        let output = '';
        mod.setLogger((m) => {
            if (m && typeof m.message === 'string')
                output += m.message + '\n';
        });
        const ret = kind === 'ffprobe' ? mod.ffprobe(...args) : mod.exec(...args);
        if (ret && typeof ret.then === 'function')
            await ret;
        return output;
    };
    const next = jobQueue.then(task, task);
    jobQueue = next.catch(() => undefined);
    return next;
}
/**
 * ffprobe 读取音频信息
 */
async function probeAudio(fullPath) {
    const mod = await ensureEngine();
    const buf = (0, fs_extra_1.readFileSync)(fullPath);
    // @ffmpeg/core 只带 ffmpeg 不带 ffprobe（mod.ffprobe 不存在）：
    // 没有探测能力时降级返回基础信息，码率/时长未知（0），
    // buildArgs 会用默认码率兑底，不影响压缩实测与转码
    if (typeof mod.ffprobe !== 'function') {
        return {
            codecName: (0, path_1.extname)(fullPath).slice(1).toLowerCase(),
            sampleRate: 0,
            channels: 0,
            duration: 0,
            bitRate: 0,
            size: buf.length,
        };
    }
    const inName = fsInName(fullPath);
    fsWrite(mod, inName, buf);
    let text = '';
    try {
        text = await run(mod, 'ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', inName]);
    }
    finally {
        fsSafeUnlink(mod, inName);
    }
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    let json = {};
    if (start >= 0 && end > start) {
        try {
            json = JSON.parse(text.slice(start, end + 1));
        }
        catch (e) {
            console.warn('[AudioCompressor] ffprobe 输出解析失败:', text.slice(0, 400));
        }
    }
    const stream = (json.streams || []).find((s) => s.codec_type === 'audio') || {};
    const info = {
        codecName: stream.codec_name || (0, path_1.extname)(fullPath).slice(1).toLowerCase(),
        sampleRate: Number(stream.sample_rate) || 0,
        channels: Number(stream.channels) || 0,
        duration: Number(stream.duration || (json.format && json.format.duration)) || 0,
        bitRate: Number((json.format && json.format.bit_rate) || stream.bit_rate) || 0,
        size: buf.length,
    };
    return info;
}
/**
 * 组装 ffmpeg 参数
 * @param sourceBitrateKbps 源文件码率，用户选「不改码率」时用它兜底，避免 ffmpeg 默认 128k 把体积反向推大
 * @param durationSeconds 源文件时长（秒），用于未指定截取终点时计算淡出起点
 */
function buildArgs(opts, inName = '/in.audio', sourceBitrateKbps = 0, durationSeconds = 0) {
    const codec = opts.codec || 'mp3';
    const args = ['-i', inName, '-vn', '-y'];
    // 截取区间：用 atrim 滤镜（精度到采样点，且重置时间戳便于 afade 计算）
    const ts = opts.trimStartSeconds && opts.trimStartSeconds > 0 ? opts.trimStartSeconds : 0;
    let te = opts.trimEndSeconds && opts.trimEndSeconds > 0 ? opts.trimEndSeconds : 0;
    if (opts.cutSeconds && opts.cutSeconds > 0 && !te)
        te = opts.cutSeconds; // 旧参数兼容：cut 即终点
    const filters = [];
    const atrim = [];
    if (ts > 0)
        atrim.push('start=' + ts.toFixed(3));
    if (te > 0)
        atrim.push('end=' + te.toFixed(3));
    if (atrim.length) {
        filters.push('atrim=' + atrim.join(':'));
        filters.push('asetpts=PTS-STARTPTS');
    }
    if (opts.channels) {
        args.push('-ac', String(opts.channels));
    }
    if (opts.sampleRate) {
        args.push('-ar', String(opts.sampleRate));
    }
    // 淡出：作用于截取段尾部（输出时间轴已从 0 开始）
    const segEnd = te > 0 ? te - ts : Math.max(0, durationSeconds - ts);
    if (opts.fadeOutSeconds && opts.fadeOutSeconds > 0 && segEnd > opts.fadeOutSeconds) {
        const st = (segEnd - opts.fadeOutSeconds).toFixed(3);
        filters.push(`afade=t=out:st=${st}:d=${opts.fadeOutSeconds}`);
    }
    if (filters.length) {
        args.push('-af', filters.join(','));
    }
    // 用户未指定码率时，按源文件码率（取整到 kbps，最低 16k）兑底
    const keepKbps = sourceBitrateKbps > 0 ? Math.max(16, Math.round(sourceBitrateKbps)) : 0;
    if (codec === 'wav') {
        args.push('-codec:a', 'pcm_s16le');
    }
    else if (codec === 'ogg') {
        args.push('-codec:a', 'libvorbis');
        args.push('-b:a', (opts.bitrateKbps || keepKbps || 96) + 'k');
    }
    else if (codec === 'm4a') {
        args.push('-codec:a', 'aac');
        args.push('-b:a', (opts.bitrateKbps || keepKbps || 96) + 'k');
    }
    else {
        args.push('-codec:a', 'libmp3lame');
        if (opts.bitrateKbps)
            args.push('-b:a', opts.bitrateKbps + 'k');
        else if (opts.vbrQuality !== undefined && opts.vbrQuality >= 0)
            args.push('-q:a', String(opts.vbrQuality));
        else
            args.push('-b:a', (keepKbps || 96) + 'k');
        args.push('-id3v2_version', '3');
    }
    args.push(fsOutName(codec));
    return args;
}
function dataUrl(codec, buf) {
    if (buf.length > PREVIEW_DATAURL_LIMIT)
        return '';
    return 'data:' + (MIME[codec] || 'application/octet-stream') + ';base64,' + buf.toString('base64');
}
// 预览结果缓存，确认替换时写回
const audioPreviewCache = new Map();
/**
 * 预览压缩：转码到内存并返回前后对比（不写文件）
 * @param quick 轻量模式：不写 previewCache（避免被“确认替换”误用）、不生成试听 dataURL，用于列表批量实测
 */
async function previewCompress(fullPath, opts, quick = false) {
    const mod = await ensureEngine();
    const info = await probeAudio(fullPath);
    const originalBuf = (0, fs_extra_1.readFileSync)(fullPath);
    const codec = opts.codec || 'mp3';
    const inName = fsInName(fullPath);
    const outName = fsOutName(codec);
    const args = buildArgs(Object.assign(Object.assign({}, opts), { codec }), inName, info.bitRate ? Math.round(info.bitRate / 1000) : 0, info.duration);
    fsWrite(mod, inName, originalBuf);
    fsSafeUnlink(mod, outName);
    const t0 = Date.now();
    let log = '';
    let output = Buffer.alloc(0);
    try {
        log = await run(mod, 'exec', args);
        if (!existsInFs(mod, outName)) {
            throw new Error('转码未产出文件，ffmpeg 日志:\n' + log.slice(-1200));
        }
        output = fsRead(mod, outName);
    }
    finally {
        fsSafeUnlink(mod, outName);
        fsSafeUnlink(mod, inName);
    }
    const durationMs = Date.now() - t0;
    if (!quick)
        audioPreviewCache.set(fullPath, { output, originalSize: originalBuf.length });
    const result = {
        ok: true,
        args,
        info,
        originalSize: originalBuf.length,
        compressedSize: output.length,
        saveSize: originalBuf.length - output.length,
        ratio: originalBuf.length > 0 ? Math.round((1 - output.length / originalBuf.length) * 100) : 0,
        durationMs,
        originalDataUrl: quick ? '' : dataUrl(info.codecName || codec, originalBuf),
        compressedDataUrl: quick ? '' : dataUrl(codec, output),
        mime: MIME[codec] || 'application/octet-stream',
    };
    console.log(`[AudioCompressor] 预览: ${(0, path_1.basename)(fullPath)} [${args.join(' ')}] ${(originalBuf.length / 1024).toFixed(1)} KB → ${(output.length / 1024).toFixed(1)} KB, 用时 ${durationMs}ms`);
    if (output.length >= originalBuf.length) {
        console.warn('[AudioCompressor] 转码后体积未减小，请调低码率/改单声道/剪短时长');
    }
    return result;
}
function existsInFs(mod, file) {
    try {
        mod.FS.stat(file);
        return true;
    }
    catch (_a) {
        return false;
    }
}
/**
 * 确认替换：把最近一次预览结果写回源文件，原件备份到 <项目>/playable-audio-backup/
 * （放在 assets 之外，Cocos 不会把它当资源导入）
 */
function confirmCompress(fullPath) {
    const cached = audioPreviewCache.get(fullPath);
    if (!cached) {
        throw new Error('未找到预览结果，请先生成预览');
    }
    // 备份原件
    let backupPath = '';
    try {
        const projectRoot = findProjectRoot(fullPath);
        const backupDir = (0, path_1.join)(projectRoot, 'playable-audio-backup', (0, path_1.basename)((0, path_1.join)(fullPath, '..')));
        if (!(0, fs_extra_1.existsSync)(backupDir))
            (0, fs_extra_1.mkdirSync)(backupDir, { recursive: true });
        const ext = (0, path_1.extname)(fullPath);
        const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
        backupPath = (0, path_1.join)(backupDir, (0, path_1.basename)(fullPath, ext) + '.' + stamp + ext);
        (0, fs_extra_1.writeFileSync)(backupPath, (0, fs_extra_1.readFileSync)(fullPath));
    }
    catch (e) {
        console.warn('[AudioCompressor] 备份原件失败（继续替换）:', e);
        backupPath = '';
    }
    (0, fs_extra_1.writeFileSync)(fullPath, cached.output);
    audioPreviewCache.delete(fullPath);
    console.log(`[AudioCompressor] 已替换: ${fullPath} (${(cached.originalSize / 1024).toFixed(1)} KB → ${(cached.output.length / 1024).toFixed(1)} KB)${backupPath ? '，原件备份 → ' + backupPath : ''}`);
    return {
        ok: true,
        originalSize: cached.originalSize,
        compressedSize: cached.output.length,
        saveSize: cached.originalSize - cached.output.length,
        backupPath,
    };
}
/**
 * 一键批量压缩（默认策略）：探测音频 → 默认参数（降码率/单声道）→ 预览 → 确认后写回，无收益则跳过；原件自动备份到 playable-audio-backup/
 */
async function compressWithDefault(fullPath) {
    const info = await probeAudio(fullPath);
    const { opts } = defaultOptionsFor(info);
    console.log(`[AudioCompressor] 一键压缩开始: ${(0, path_1.basename)(fullPath)} (策略: ${JSON.stringify(opts)})`);
    const preview = await previewCompress(fullPath, opts, false);
    if (preview.saveSize <= 0) {
        audioPreviewCache.delete(fullPath);
        console.log(`[AudioCompressor] 一键压缩跳过（无收益）: ${(0, path_1.basename)(fullPath)}`);
        return {
            ok: false,
            skipped: true,
            msg: '压缩后体积未减小，已跳过',
            originalSize: preview.originalSize,
            compressedSize: preview.originalSize,
            saveSize: 0,
            backupPath: '',
        };
    }
    const result = confirmCompress(fullPath);
    console.log(`[AudioCompressor] 一键压缩完成: ${(0, path_1.basename)(fullPath)} 节省 ${(result.saveSize / 1024).toFixed(1)} KB`);
    return result;
}
/**
 * 从文件路径向上找项目根（含 package.json 且相邻有 assets 目录）
 */
function findProjectRoot(fullPath) {
    let dir = (0, path_1.join)(fullPath, '..');
    for (let i = 0; i < 12; i++) {
        if ((0, fs_extra_1.existsSync)((0, path_1.join)(dir, 'assets')))
            return dir;
        const parent = (0, path_1.join)(dir, '..');
        if (parent === dir)
            break;
        dir = parent;
    }
    return (0, path_1.join)(fullPath, '..');
}
/**
 * 提取波形峰值（转单声道 8kHz PCM 后分桶取最大值），供 UI 轨道绘制
 */
async function getAudioPeaks(fullPath, buckets = 240) {
    const mod = await ensureEngine();
    const buf = (0, fs_extra_1.readFileSync)(fullPath);
    const inName = fsInName(fullPath);
    const outName = '/peaks.wav';
    fsWrite(mod, inName, buf);
    fsSafeUnlink(mod, outName);
    try {
        await run(mod, 'exec', ['-i', inName, '-vn', '-y', '-ac', '1', '-ar', '8000', '-c:a', 'pcm_s16le', outName]);
        if (!existsInFs(mod, outName))
            throw new Error('波形提取未产出文件');
        const wav = fsRead(mod, outName);
        // 解析 RIFF 找 data 块
        let off = 12;
        let dataOff = -1;
        let dataLen = 0;
        while (off + 8 <= wav.length) {
            const id = wav.toString('ascii', off, off + 4);
            const size = wav.readUInt32LE(off + 4);
            if (id === 'data') {
                dataOff = off + 8;
                dataLen = size;
                break;
            }
            off += 8 + size + (size % 2);
        }
        if (dataOff < 0)
            throw new Error('WAV data 块未找到');
        const sampleRate = 8000;
        const samples = Math.floor(dataLen / 2);
        const duration = samples / sampleRate;
        const per = Math.max(1, Math.floor(samples / Math.max(8, buckets)));
        const peaks = [];
        let max = 1;
        for (let b = 0; b * per < samples; b++) {
            let p = 0;
            const end = Math.min(samples, (b + 1) * per);
            for (let i = b * per; i < end; i++) {
                const v = Math.abs(wav.readInt16LE(dataOff + i * 2));
                if (v > p)
                    p = v;
            }
            peaks.push(p);
            if (p > max)
                max = p;
        }
        console.log(`[AudioCompressor] 波形提取: ${(0, path_1.basename)(fullPath)} 时长 ${duration.toFixed(1)}s, ${peaks.length} 个峰值`);
        return { duration, peaks: peaks.map(p => max ? p / max : 0) };
    }
    finally {
        fsSafeUnlink(mod, outName);
        fsSafeUnlink(mod, inName);
    }
}
/**
 * 默认策略的目标码率（libmp3lame CBR 合法档位）
 * 关键：体积 = 总码率 × 时长，转单声道本身不省体积，必须同时降码率才有收益；
 * 单声道 48~80kbps 对试玩广告的听感足够（相当于立体声 96~128kbps）
 */
function targetKbpsOf(kbps) {
    if (kbps <= 40)
        return 0; // 已到底，码率没肉
    if (kbps <= 64)
        return 40;
    if (kbps <= 96)
        return 48;
    if (kbps <= 160)
        return 80;
    return 96;
}
/**
 * 默认压缩策略（列表批量实测用）：体积 = 码率 × 时长，所以只能从码率/声道下手，
 * 不自动剪时长（会改变内容）；源已经压到地板的文件强行转码只会变大，直接判定为无收益
 */
function defaultOptionsFor(info) {
    // 默认保持原格式（试玩渠道以 MP3 最稳），WAV 这类无压缩格式一律转 MP3
    const codec = (info.codecName === 'mp3' || info.codecName === 'ogg' || info.codecName === 'm4a') ? info.codecName : 'mp3';
    const kbps = info.bitRate ? Math.round(info.bitRate / 1000) : 0;
    if (info.codecName === 'wav' || info.codecName === 'pcm_s16le') {
        return { opts: { codec: 'mp3', bitrateKbps: 96, channels: 1 }, strategy: 'WAV → MP3 96k 单声道' };
    }
    const target = targetKbpsOf(kbps);
    if (!target) {
        return { opts: { codec, bitrateKbps: 0, channels: 1 }, strategy: '源码率 ' + (kbps || '?') + 'kbps 已接近下限，码率无收益（建议剪时长）' };
    }
    return { opts: { codec, bitrateKbps: target, channels: 1 }, strategy: '源码率 ' + kbps + 'kbps → ' + target + 'k 单声道' };
}
/**
 * 实测默认策略的压缩后体积（只到内存，不写文件、不进确认缓存）
 */
async function measureCompressedSize(fullPath, options) {
    const info = await probeAudio(fullPath);
    const dft = defaultOptionsFor(info);
    const opts = Object.assign(Object.assign({}, dft.opts), (options || {}));
    const r = await previewCompress(fullPath, opts, true);
    const result = {
        originalSize: r.originalSize,
        compressedSize: r.compressedSize,
        saveSize: r.saveSize,
        ratio: r.ratio,
        strategy: dft.strategy,
        info,
        durationMs: r.durationMs,
    };
    console.log(`[AudioCompressor] 默认策略实测 ${(0, path_1.basename)(fullPath)}（${dft.strategy}）: ${(r.originalSize / 1024).toFixed(1)} KB → ${(r.compressedSize / 1024).toFixed(1)} KB, 省 ${(r.saveSize / 1024).toFixed(1)} KB, ${r.durationMs}ms`);
    return result;
}
/**
 * 批量估算：对一组文件按同一组参数试转，返回各自可节省的体积（用于"一键优化"前的预览）
 */
async function batchEstimate(files, opts) {
    const rows = [];
    for (const f of files) {
        try {
            const r = await previewCompress(f.fullPath, opts);
            rows.push({ file: f.fullPath, originalSize: r.originalSize, compressedSize: r.compressedSize, saveSize: r.saveSize });
            audioPreviewCache.delete(f.fullPath);
        }
        catch (e) {
            console.warn('[AudioCompressor] 批量估算跳过:', f.fullPath, e);
        }
    }
    return rows;
}
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiYXVkaW9Db21wcmVzc29yLmpzIiwic291cmNlUm9vdCI6IiIsInNvdXJjZXMiOlsiLi4vLi4vc291cmNlL2FuYWx5c2lzL2F1ZGlvQ29tcHJlc3Nvci50cyJdLCJuYW1lcyI6W10sIm1hcHBpbmdzIjoiOztBQXNGQSxvQ0ErQkM7QUFFRCxzQ0FFQztBQWlERCxnQ0ErQkM7QUFPRCw4QkF5REM7QUFjRCwwQ0E2Q0M7QUFlRCwwQ0E4QkM7QUFLRCxrREFxQkM7QUFtQkQsc0NBNENDO0FBbUJELDhDQWFDO0FBZUQsc0RBZ0JDO0FBS0Qsc0NBWUM7QUExaEJELHVDQUF3RjtBQUN4RiwrQkFBK0M7QUE2RC9DLE1BQU0sSUFBSSxHQUEyQjtJQUNqQyxHQUFHLEVBQUUsWUFBWTtJQUNqQixHQUFHLEVBQUUsV0FBVztJQUNoQixHQUFHLEVBQUUsV0FBVztJQUNoQixHQUFHLEVBQUUsV0FBVztJQUNoQixHQUFHLEVBQUUsV0FBVztDQUNuQixDQUFDO0FBRUYsdUNBQXVDO0FBQ3ZDLE1BQU0scUJBQXFCLEdBQUcsQ0FBQyxHQUFHLElBQUksR0FBRyxJQUFJLENBQUM7QUFFOUMsSUFBSSxPQUFPLEdBQVEsSUFBSSxDQUFDO0FBQ3hCLElBQUksY0FBYyxHQUF3QixJQUFJLENBQUM7QUFDL0Msc0NBQXNDO0FBQ3RDLElBQUksUUFBUSxHQUFpQixPQUFPLENBQUMsT0FBTyxFQUFFLENBQUM7QUFFL0MsU0FBUyxRQUFRLENBQUMsSUFBWTtJQUMxQix1RUFBdUU7SUFDdkUsT0FBTyxJQUFBLFdBQUksRUFBQyxTQUFTLEVBQUUsSUFBSSxFQUFFLElBQUksRUFBRSxjQUFjLEVBQUUsU0FBUyxFQUFFLE1BQU0sRUFBRSxNQUFNLEVBQUUsS0FBSyxFQUFFLElBQUksQ0FBQyxDQUFDO0FBQy9GLENBQUM7QUFFRDs7R0FFRztBQUNJLEtBQUssVUFBVSxZQUFZO0lBQzlCLElBQUksT0FBTztRQUFFLE9BQU8sT0FBTyxDQUFDO0lBQzVCLElBQUksY0FBYztRQUFFLE9BQU8sY0FBYyxDQUFDO0lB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bnQiOlsiaW1wb3J0IHsgcmVhZEZpbGVTeW5jLCB3cml0ZUZpbGVTeW5jLCBleGlzdHNTeW5jLCBta2RpclN5bmMsIHN0YXRTeW5jIH0gZnJvbSAnZnMtZXh0cmEnO1xyXG5pbXBvcnQgeyBqb2luLCBiYXNlbmFtZSwgZXh0bmFtZSB9IGZyb20gJ3BhdGgnO1xyXG5cclxuLyoqXHJcbiAqIOmfs+mikeWOi+e8qeaooeWdl++8iOWfuuS6jiBmZm1wZWcud2Fzbe+8jOe6r+acrOWcsOaWh+S7tu+8jOS4jeiBlOe9keOAgeS4jemcgOimgeacrOacuuWuieijhSBmZm1wZWfvvIlcclxuICpcclxuICog5byV5pOO5Yqg6L295pa55byP77yaQGZmbXBlZy9jb3JlIOeahCBVTUQg6YeMIEVOVklST05NRU5UX0lTX05PREUg6KKr5YaZ5q275Li6IGZhbHNl77yMXHJcbiAqIOS9huWug+aUr+aMgSBNb2R1bGUud2FzbUJpbmFyeSDigJTigJQg5omA5Lul55u05o6l55SoIGZzIOivu+WHuiB3YXNtIOWtl+iKguWWgui/m+WOu++8jFxyXG4gKiDnu5XlvIDlrpjmlrnpgqPlpZcgV29ya2VyICsgYmxvYiBVUkwgKyBDRE4g55qE5Yqg6L296Lev5b6E77yIRWxlY3Ryb24g6Z2i5p2/6YeM6YKj5aWX5pu05a655piT6Lip5Z2R77yJ44CCXHJcbiAqIOazqOaEjyBleGVjL2ZmcHJvYmUg5pivIHJlc3Qg5Y+C5pWw562+5ZCN77yM5b+F6aG75bGV5byA5Lyg5Y+C77yabW9kLmV4ZWMoLi4uYXJncylcclxuICpcclxuICogLSBlbnN1cmVFbmdpbmU6ICAgICAg5oeS5Yqg6L295bm257yT5a2YIGZmbXBlZyBjb3Jl77yI57qmIDgwbXPvvIlcclxuICogLSBwcm9iZUF1ZGlvOiAgICAgICAgZmZwcm9iZSDor7vnoIHnjocv6YeH5qC3546HL+WjsOmBky/ml7bplb9cclxuICogLSBwcmV2aWV3Q29tcHJlc3M6ICAg5oyJ5Y+C5pWw6L2s56CB5Yiw5YaF5a2Y77yM6L+U5Zue5YmN5ZCO5a+55q+U77yI5LiN5YaZ5paH5Lu277yJXHJcbiAqIC0gY29uZmlybUNvbXByZXNzOiAgIOaKiuacgOi/keS4gOasoemihOiniOe7k+aenOWGmeWbnua6kOaWh+S7tu+8jOWOn+S7tuWkh+S7veWIsOmhueebriBhc3NldHMg5LmL5aSWXHJcbiAqL1xyXG5cclxuZXhwb3J0IHR5cGUgQXVkaW9Db2RlYyA9ICdtcDMnIHwgJ3dhdicgfCAnb2dnJyB8ICdtNGEnO1xyXG5cclxuZXhwb3J0IGludGVyZmFjZSBBdWRpb0luZm8ge1xyXG4gICAgY29kZWNOYW1lOiBzdHJpbmc7XHJcbiAgICBzYW1wbGVSYXRlOiBudW1iZXI7XHJcbiAgICBjaGFubmVsczogbnVtYmVyO1xyXG4gICAgZHVyYXRpb246IG51bWJlcjsgICAgICAgLy8g56eSXHJcbiAgICBiaXRSYXRlOiBudW1iZXI7ICAgICAgICAvLyBicHNcclxuICAgIHNpemU6IG51bWJlcjsgICAgICAgICAgIC8vIOWtl+iKglxyXG59XHJcblxyXG5leHBvcnQgaW50ZXJmYWNlIEF1ZGlvQ29tcHJlc3NPcHRpb25zIHtcclxuICAgIGNvZGVjOiBBdWRpb0NvZGVjO1xyXG4gICAgYml0cmF0ZUticHM/OiBudW1iZXI7ICAgLy8g5LiOIHZiclF1YWxpdHkg5LqM6YCJ5LiA77yIbXAzL29nZy9tNGHvvIlcclxuICAgIHZiclF1YWxpdHk/OiBudW1iZXI7ICAgIC8vIG1wMyDkuJPnlKggLXE6Ye+8jDAo5pyA5aW9KSB+IDkuNSjmnIDlt64pXHJcbiAgICBjaGFubmVscz86IG51bWJlcjsgICAgICAvLyAxID0g5Y2V5aOw6YGTXHJcbiAgICBzYW1wbGVSYXRlPzogbnVtYmVyO1xyXG4gICAgY3V0U2Vjb25kcz86IG51bWJlcjsgICAgLy8g5Y+q5L+d55WZ5YmNIE4g56eS77yIMC/kuI3kvKAgPSDkuI3liarvvIzlhbzlrrnml6flj4LmlbDvvIlcclxuICAgIHRyaW1TdGFydFNlY29uZHM/OiBudW1iZXI7IC8vIOaIquWPlui1t+eCue+8iOenku+8jDAgPSDku47lpLTvvIlcclxuICAgIHRyaW1FbmRTZWNvbmRzPzogbnVtYmVyOyAgIC8vIOaIquWPlue7iOeCue+8iOenku+8jDAgPSDliLDnu5PlsL7vvIlcclxuICAgIGZhZGVPdXRTZWNvbmRzPzogbnVtYmVyOy8vIOe7k+Wwvua3oeWHuuaXtumVv++8jOS9nOeUqOS6juaIquWPluauteWwvumDqFxyXG59XHJcblxyXG5leHBvcnQgaW50ZXJmYWNlIEF1ZGlvUHJldmlld1Jlc3VsdCB7XHJcbiAgICBvazogYm9vbGVhbjtcclxuICAgIGFyZ3M6IHN0cmluZ1tdO1xyXG4gICAgaW5mbzogQXVkaW9JbmZvO1xyXG4gICAgb3JpZ2luYWxTaXplOiBudW1iZXI7XHJcbiAgICBjb21wcmVzc2VkU2l6ZTogbnVtYmVyO1xyXG4gICAgc2F2ZVNpemU6IG51bWJlcjtcclxuICAgIHJhdGlvOiBudW1iZXI7XHJcbiAgICBkdXJhdGlvbk1zOiBudW1iZXI7XHJcbiAgICBvcmlnaW5hbERhdGFVcmw6IHN0cmluZztcclxuICAgIGNvbXByZXNzZWREYXRhVXJsOiBzdHJpbmc7XHJcbiAgICBtaW1lOiBzdHJpbmc7XHJcbn1cclxuXHJcbmV4cG9ydCBpbnRlcmZhY2UgQXVkaW9Db25maXJtUmVzdWx0IHtcclxuICAgIG9rOiBib29sZWFuO1xyXG4gICAgb3JpZ2luYWxTaXplOiBudW1iZXI7XHJcbiAgICBjb21wcmVzc2VkU2l6ZTogbnVtYmVyO1xyXG4gICAgc2F2ZVNpemU6IG51bWJlcjtcclxuICAgIGJhY2t1cFBhdGg6IHN0cmluZztcclxufVxyXG5cclxuY29uc3QgTUlNRTogUmVjb3JkPHN0cmluZywgc3RyaW5nPiA9IHtcclxuICAgIG1wMzogJ2F1ZGlvL21wZWcnLFxyXG4gICAgd2F2OiAnYXVkaW8vd2F2JyxcclxuICAgIG9nZzogJ2F1ZGlvL29nZycsXHJcbiAgICBtNGE6ICdhdWRpby9tcDQnLFxyXG4gICAgYWFjOiAnYXVkaW8vYWFjJyxcclxufTtcclxuXHJcbi8vIOivleWQrOeUqOeahOWkp+Wwj+S4iumZkO+8jOi2hei/h+WwseS4jeWbnuS8oCBkYXRhVVJM77yI6YG/5YWNIElQQy/lhoXlrZjmtarotLnvvIlcclxuY29uc3QgUFJFVklFV19EQVRBVVJMX0xJTUlUID0gNCAqIDEwMjQgKiAxMDI0O1xyXG5cclxubGV0IGNvcmVNb2Q6IGFueSA9IG51bGw7XHJcbmxldCBsb2FkaW5nUHJvbWlzZTogUHJvbWlzZTxhbnk+IHwgbnVsbCA9IG51bGw7XHJcbi8vIGZmbXBlZyDnmoQgZXhlYyDmmK/ljZXlrp7kvovkuLLooYznmoTvvIznlKggcHJvbWlzZSDpk77mjpLpmJ9cclxubGV0IGpvYlF1ZXVlOiBQcm9taXNlPGFueT4gPSBQcm9taXNlLnJlc29sdmUoKTtcclxuXHJcbmZ1bmN0aW9uIGNvcmVGaWxlKG5hbWU6IHN0cmluZyk6IHN0cmluZyB7XHJcbiAgICAvLyBkaXN0L2FuYWx5c2lzL3h4eC5qcyAtPiAuLi8uLi9ub2RlX21vZHVsZXMvQGZmbXBlZy9jb3JlL2Rpc3QvdW1kL3h4eFxyXG4gICAgcmV0dXJuIGpvaW4oX19kaXJuYW1lLCAnLi4nLCAnLi4nLCAnbm9kZV9tb2R1bGVzJywgJ0BmZm1wZWcnLCAnY29yZScsICdkaXN0JywgJ3VtZCcsIG5hbWUpO1xyXG59XHJcblxyXG4vKipcclxuICog5Yqg6L29IGZmbXBlZyDlvJXmk47vvIjluYLnrYnvvIlcclxuICovXHJcbmV4cG9ydCBhc3luYyBmdW5jdGlvbiBlbnN1cmVFbmdpbmUoKTogUHJvbWlzZTxhbnk+IHtcclxuICAgIGlmIChjb3JlTW9kKSByZXR1cm4gY29yZU1vZDtcclxuICAgIGlmIChsb2FkaW5nUHJvbWlzZSkgcmV0dXJuIGxvYWRpbmdQcm9taXNlO1xyXG5cclxuICAgIGNvbnN0IGpzUGF0aCA9IGNvcmVGaWxlKCdmZm1wZWctY29yZS5qcycpO1xyXG4gICAgY29uc3Qgd2FzbVBhdGggPSBjb3JlRmlsZSgnZmZtcGVnLWNvcmUud2FzbScpO1xyXG4gICAgaWYgKCFleGlzdHNTeW5jKGpzUGF0aCkgfHwgIWV4aXN0c1N5bmMod2FzbVBhdGgpKSB7XHJcbiAgICAgICAgdGhyb3cgbmV3IEVycm9yKCfmnKrmib7liLAgQGZmbXBlZy9jb3Jl77yM6K+35ZyoIGV4dGVuc2lvbnMvcGxheWFibGUtcmVzb3VyY2VzIOebruW9leaJp+ihjCBucG0gaW5zdGFsbCcpO1xyXG4gICAgfVxyXG4gICAgY29uc29sZS5sb2coJ1tBdWRpb0NvbXByZXNzb3JdIOWKoOi9vSBmZm1wZWcud2FzbSDlvJXmk44uLi4nKTtcclxuICAgIGNvbnN0IHQwID0gRGF0ZS5ub3coKTtcclxuICAgIGxvYWRpbmdQcm9taXNlID0gKGFzeW5jICgpID0+IHtcclxuICAgICAgICAvLyDnu53lr7not6/lvoQgcmVxdWlyZe+8jOe7leW8gOWMheeahCBleHBvcnRzIOeZveWQjeWNlVxyXG4gICAgICAgIGNvbnN0IGNyZWF0ZUZGbXBlZ0NvcmUgPSByZXF1aXJlKGpzUGF0aCk7XHJcbiAgICAgICAgY29uc3QgbW9kID0gYXdhaXQgY3JlYXRlRkZtcGVnQ29yZSh7XHJcbiAgICAgICAgICAgIHdhc21CaW5hcnk6IHJlYWRGaWxlU3luYyh3YXNtUGF0aCksXHJcbiAgICAgICAgICAgIG5vSW5pdGlhbFJ1bjogdHJ1ZSxcclxuICAgICAgICB9KTtcclxuICAgICAgICBpZiAodHlwZW9mIG1vZC5leGVjICE9PSAnZnVuY3Rpb24nIHx8ICFtb2QuRlMpIHtcclxuICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKCdmZm1wZWcud2FzbSDlvJXmk47mjqXlj6PlvILluLjvvJrnvLrlsJEgZXhlYyAvIEZTJyk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvcmVNb2QgPSBtb2Q7XHJcbiAgICAgICAgY29uc29sZS5sb2coYFtBdWRpb0NvbXByZXNzb3JdIGZmbXBlZy53YXNtIOWwsee7qu+8jOeUqOaXtiAke0RhdGUubm93KCkgLSB0MH1tc++8iHdhc20gJHsoc3RhdFN5bmMod2FzbVBhdGgpLnNpemUgLyAxMDI0IC8gMTAyNCkudG9GaXhlZCgxKX0gTULvvIlgKTtcclxuICAgICAgICByZXR1cm4gbW9kO1xyXG4gICAgfSkoKTtcclxuICAgIHRyeSB7XHJcbiAgICAgICAgcmV0dXJuIGF3YWl0IGxvYWRpbmdQcm9taXNlO1xyXG4gICAgfSBjYXRjaCAoZSkge1xyXG4gICAgICAgIGxvYWRpbmdQcm9taXNlID0gbnVsbDtcclxuICAgICAgICB0aHJvdyBlO1xyXG4gICAgfVxyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gaXNFbmdpbmVSZWFkeSgpOiBib29sZWFuIHtcclxuICAgIHJldHVybiAhIWNvcmVNb2Q7XHJcbn1cclxuXHJcbi8vIE1FTUZTIOmHjOeahOW3peS9nOaWh+S7tuWQje+8mmZmbXBlZyDpnaDlkI7nvIDor4bliKvlsIHoo4XmoLzlvI/vvIzovpPlhaXovpPlh7rpg73lv4XpobvluKbnnJ/lrp7mianlsZXlkI1cclxuZnVuY3Rpb24gZnNJbk5hbWUoZnVsbFBhdGg6IHN0cmluZyk6IHN0cmluZyB7XHJcbiAgICBjb25zdCBleHQgPSBleHRuYW1lKGZ1bGxQYXRoKS5zbGljZSgxKS50b0xvd2VyQ2FzZSgpO1xyXG4gICAgcmV0dXJuICcvaW4uJyArIChleHQgfHwgJ2JpbicpO1xyXG59XHJcblxyXG5mdW5jdGlvbiBmc091dE5hbWUoY29kZWM6IHN0cmluZyk6IHN0cmluZyB7XHJcbiAgICByZXR1cm4gJy9vdXQuJyArIGNvZGVjO1xyXG59XHJcblxyXG5mdW5jdGlvbiBmc1dyaXRlKG1vZDogYW55LCBmaWxlOiBzdHJpbmcsIGJ1ZjogQnVmZmVyKSB7XHJcbiAgICBtb2QuRlMud3JpdGVGaWxlKGZpbGUsIG5ldyBVaW50OEFycmF5KGJ1ZikpO1xyXG59XHJcblxyXG5mdW5jdGlvbiBmc1JlYWQobW9kOiBhbnksIGZpbGU6IHN0cmluZyk6IEJ1ZmZlciB7XHJcbiAgICByZXR1cm4gQnVmZmVyLmZyb20obW9kLkZTLnJlYWRGaWxlKGZpbGUpKTtcclxufVxyXG5cclxuZnVuY3Rpb24gZnNTYWZlVW5saW5rKG1vZDogYW55LCBmaWxlOiBzdHJpbmcpIHtcclxuICAgIHRyeSB7XHJcbiAgICAgICAgbW9kLkZTLnVubGluayhmaWxlKTtcclxuICAgIH0gY2F0Y2gge1xyXG4gICAgICAgIC8vIOaWh+S7tuWPr+iDveS4jeWtmOWcqO+8jOW/veeVpVxyXG4gICAgfVxyXG59XHJcblxyXG4vKipcclxuICog6LeR5LiA5p2h5ZG95Luk77yIZXhlYy9mZnByb2Jl77yJ77yM6Ieq5Yqo5o6S6Zif5bm25YW85a65IEFzeW5jaWZ5IOi/lOWbniBQcm9taXNlIOeahOaDheWGtVxyXG4gKi9cclxuYXN5bmMgZnVuY3Rpb24gcnVuKG1vZDogYW55LCBraW5kOiAnZXhlYycgfCAnZmZwcm9iZScsIGFyZ3M6IHN0cmluZ1tdKTogUHJvbWlzZTxzdHJpbmc+IHtcclxuICAgIGNvbnN0IHRhc2sgPSBhc3luYyAoKSA9PiB7XHJcbiAgICAgICAgbGV0IG91dHB1dCA9ICcnO1xyXG4gICAgICAgIG1vZC5zZXRMb2dnZXIoKG06IGFueSkgPT4ge1xyXG4gICAgICAgICAgICBpZiAobSAmJiB0eXBlb2YgbS5tZXNzYWdlID09PSAnc3RyaW5nJykgb3V0cHV0ICs9IG0ubWVzc2FnZSArICdcXG4nO1xyXG4gICAgICAgIH0pO1xyXG4gICAgICAgIGNvbnN0IHJldCA9IGtpbmQgPT09ICdmZnByb2JlJyA/IG1vZC5mZnByb2JlKC4uLmFyZ3MpIDogbW9kLmV4ZWMoLi4uYXJncyk7XHJcbiAgICAgICAgaWYgKHJldCAmJiB0eXBlb2YgcmV0LnRoZW4gPT09ICdmdW5jdGlvbicpIGF3YWl0IHJldDtcclxuICAgICAgICByZXR1cm4gb3V0cHV0O1xyXG4gICAgfTtcclxuICAgIGNvbnN0IG5leHQgPSBqb2JRdWV1ZS50aGVuKHRhc2ssIHRhc2spO1xyXG4gICAgam9iUXVldWUgPSBuZXh0LmNhdGNoKCgpID0+IHVuZGVmaW5lZCk7XHJcbiAgICByZXR1cm4gbmV4dDtcclxufVxyXG5cclxuLyoqXHJcbiAqIGZmcHJvYmUg6K+75Y+W6Z+z6aKR5L+h5oGvXHJcbiAqL1xyXG5leHBvcnQgYXN5bmMgZnVuY3Rpb24gcHJvYmVBdWRpbyhmdWxsUGF0aDogc3RyaW5nKTogUHJvbWlzZTxBdWRpb0luZm8+IHtcclxuICAgIGNvbnN0IG1vZCA9IGF3YWl0IGVuc3VyZUVuZ2luZSgpO1xyXG4gICAgY29uc3QgYnVmID0gcmVhZEZpbGVTeW5jKGZ1bGxQYXRoKTtcclxuICAgIGNvbnN0IGluTmFtZSA9IGZzSW5OYW1lKGZ1bGxQYXRoKTtcclxuICAgIGZzV3JpdGUobW9kLCBpbk5hbWUsIGJ1Zik7XHJcbiAgICBsZXQgdGV4dCA9ICcnO1xyXG4gICAgdHJ5IHtcclxuICAgICAgICB0ZXh0ID0gYXdhaXQgcnVuKG1vZCwgJ2ZmcHJvYmUnLCBbJy12JywgJ2Vycm9yJywgJy1wcmludF9mb3JtYXQnLCAnanNvbicsICctc2hvd19mb3JtYXQnLCAnLXNob3dfc3RyZWFtcycsIGluTmFtZV0pO1xyXG4gICAgfSBmaW5hbGx5IHtcclxuICAgICAgICBmc1NhZmVVbmxpbmsobW9kLCBpbk5hbWUpO1xyXG4gICAgfVxyXG4gICAgY29uc3Qgc3RhcnQgPSB0ZXh0LmluZGV4T2YoJ3snKTtcclxuICAgIGNvbnN0IGVuZCA9IHRleHQubGFzdEluZGV4T2YoJ30nKTtcclxuICAgIGxldCBqc29uOiBhbnkgPSB7fTtcclxuICAgIGlmIChzdGFydCA+PSAwICYmIGVuZCA+IHN0YXJ0KSB7XHJcbiAgICAgICAgdHJ5IHtcclxuICAgICAgICAgICAganNvbiA9IEpTT04ucGFyc2UodGV4dC5zbGljZShzdGFydCwgZW5kICsgMSkpO1xyXG4gICAgICAgIH0gY2F0Y2ggKGUpIHtcclxuICAgICAgICAgICAgY29uc29sZS53YXJuKCdbQXVkaW9Db21wcmVzc29yXSBmZnByb2JlIOi+k+WHuuino+aekOWksei0pTonLCB0ZXh0LnNsaWNlKDAsIDQwMCkpO1xyXG4gICAgICAgIH1cclxuICAgIH1cclxuICAgIGNvbnN0IHN0cmVhbSA9IChqc29uLnN0cmVhbXMgfHwgW10pLmZpbmQoKHM6IGFueSkgPT4gcy5jb2RlY190eXBlID09PSAnYXVkaW8nKSB8fCB7fTtcclxuICAgIGNvbnN0IGluZm86IEF1ZGlvSW5mbyA9IHtcclxuICAgICAgICBjb2RlY05hbWU6IHN0cmVhbS5jb2RlY19uYW1lIHx8IGV4dG5hbWUoZnVsbFBhdGgpLnNsaWNlKDEpLnRvTG93ZXJDYXNlKCksXHJcbiAgICAgICAgc2FtcGxlUmF0ZTogTnVtYmVyKHN0cmVhbS5zYW1wbGVfcmF0ZSkgfHwgMCxcclxuICAgICAgICBjaGFubmVsczogTnVtYmVyKHN0cmVhbS5jaGFubmVscykgfHwgMCxcclxuICAgICAgICBkdXJhdGlvbjogTnVtYmVyKHN0cmVhbS5kdXJhdGlvbiB8fCAoanNvbi5mb3JtYXQgJiYganNvbi5mb3JtYXQuZHVyYXRpb24pKSB8fCAwLFxyXG4gICAgICAgIGJpdFJhdGU6IE51bWJlcigoanNvbi5mb3JtYXQgJiYganNvbi5mb3JtYXQuYml0X3JhdGUpIHx8IHN0cmVhbS5iaXRfcmF0ZSkgfHwgMCxcclxuICAgICAgICBzaXplOiBidWYubGVuZ3RoLFxyXG4gICAgfTtcclxuICAgIHJldHVybiBpbmZvO1xyXG59XHJcblxyXG4vKipcclxuICog57uE6KOFIGZmbXBlZyDlj4LmlbBcclxuICogQHBhcmFtIHNvdXJjZUJpdHJhdGVLYnBzIOa6kOaWh+S7tueggeeOh++8jOeUqOaIt+mAieOAjOS4jeaUueeggeeOh+OAjeaXtueUqOWug+WFnOW6le+8jOmBv+WFjSBmZm1wZWcg6buY6K6kIDEyOGsg5oqK5L2T56ev5Y+N5ZCR5o6o5aSnXHJcbiAqIEBwYXJhbSBkdXJhdGlvblNlY29uZHMg5rqQ5paH5Lu25pe26ZW/77yI56eS77yJ77yM55So5LqO5pyq5oyH5a6a5oiq5Y+W57uI54K55pe26K6h566X5reh5Ye66LW354K5XHJcbiAqL1xyXG5leHBvcnQgZnVuY3Rpb24gYnVpbGRBcmdzKG9wdHM6IEF1ZGlvQ29tcHJlc3NPcHRpb25zLCBpbk5hbWU6IHN0cmluZyA9ICcvaW4uYXVkaW8nLCBzb3VyY2VCaXRyYXRlS2JwczogbnVtYmVyID0gMCwgZHVyYXRpb25TZWNvbmRzOiBudW1iZXIgPSAwKTogc3RyaW5nW10ge1xyXG4gICAgY29uc3QgY29kZWMgPSBvcHRzLmNvZGVjIHx8ICdtcDMnO1xyXG4gICAgY29uc3QgYXJncyA9IFsnLWknLCBpbk5hbWUsICctdm4nLCAnLXknXTtcclxuXHJcbiAgICAvLyDmiKrlj5bljLrpl7TvvJrnlKggYXRyaW0g5ruk6ZWc77yI57K+5bqm5Yiw6YeH5qC354K577yM5LiU6YeN572u5pe26Ze05oiz5L6/5LqOIGFmYWRlIOiuoeeul++8iVxyXG4gICAgY29uc3QgdHMgPSBvcHRzLnRyaW1TdGFydFNlY29uZHMgJiYgb3B0cy50cmltU3RhcnRTZWNvbmRzID4gMCA/IG9wdHMudHJpbVN0YXJ0U2Vjb25kcyA6IDA7XHJcbiAgICBsZXQgdGUgPSBvcHRzLnRyaW1FbmRTZWNvbmRzICYmIG9wdHMudHJpbUVuZFNlY29uZHMgPiAwID8gb3B0cy50cmltRW5kU2Vjb25kcyA6IDA7XHJcbiAgICBpZiAob3B0cy5jdXRTZWNvbmRzICYmIG9wdHMuY3V0U2Vjb25kcyA+IDAgJiYgIXRlKSB0ZSA9IG9wdHMuY3V0U2Vjb25kczsgLy8g5pen5Y+C5pWw5YW85a6577yaY3V0IOWNs+e7iOeCuVxyXG4gICAgY29uc3QgZmlsdGVyczogc3RyaW5nW10gPSBbXTtcclxuICAgIGNvbnN0IGF0cmltOiBzdHJpbmdbXSA9IFtdO1xyXG4gICAgaWYgKHRzID4gMCkgYXRyaW0ucHVzaCgnc3RhcnQ9JyArIHRzLnRvRml4ZWQoMykpO1xyXG4gICAgaWYgKHRlID4gMCkgYXRyaW0ucHVzaCgnZW5kPScgKyB0ZS50b0ZpeGVkKDMpKTtcclxuICAgIGlmIChhdHJpbS5sZW5ndGgpIHtcclxuICAgICAgICBmaWx0ZXJzLnB1c2goJ2F0cmltPScgKyBhdHJpbS5qb2luKCc6JykpO1xyXG4gICAgICAgIGZpbHRlcnMucHVzaCgnYXNldHB0cz1QVFMtU1RBUlRQVFMnKTtcclxuICAgIH1cclxuXHJcbiAgICBpZiAob3B0cy5jaGFubmVscykge1xyXG4gICAgICAgIGFyZ3MucHVzaCgnLWFjJywgU3RyaW5nKG9wdHMuY2hhbm5lbHMpKTtcclxuICAgIH1cclxuICAgIGlmIChvcHRzLnNhbXBsZVJhdGUpIHtcclxuICAgICAgICBhcmdzLnB1c2goJy1hcicsIFN0cmluZyhvcHRzLnNhbXBsZVJhdGUpKTtcclxuICAgIH1cclxuXHJcbiAgICAvLyDmt6Hlh7rvvJrkvZznlKjkuo7miKrlj5bmrrXlsL7pg6jvvIjovpPlh7rml7bpl7TovbTlt7Lku44gMCDlvIDlp4vvvIlcclxuICAgIGNvbnN0IHNlZ0VuZCA9IHRlID4gMCA/IHRlIC0gdHMgOiBNYXRoLm1heCgwLCBkdXJhdGlvblNlY29uZHMgLSB0cyk7XHJcbiAgICBpZiAob3B0cy5mYWRlT3V0U2Vjb25kcyAmJiBvcHRzLmZhZGVPdXRTZWNvbmRzID4gMCAmJiBzZWdFbmQgPiBvcHRzLmZhZGVPdXRTZWNvbmRzKSB7XHJcbiAgICAgICAgY29uc3Qgc3QgPSAoc2VnRW5kIC0gb3B0cy5mYWRlT3V0U2Vjb25kcykudG9GaXhlZCgzKTtcclxuICAgICAgICBmaWx0ZXJzLnB1c2goYGFmYWRlPXQ9b3V0OnN0PSR7c3R9OmQ9JHtvcHRzLmZhZGVPdXRTZWNvbmRzfWApO1xyXG4gICAgfVxyXG4gICAgaWYgKGZpbHRlcnMubGVuZ3RoKSB7XHJcbiAgICAgICAgYXJncy5wdXNoKCctYWYnLCBmaWx0ZXJzLmpvaW4oJywnKSk7XHJcbiAgICB9XHJcblxyXG4gICAgLy8g55So5oi35pyq5oyH5a6a56CB546H5pe277yM5oyJ5rqQ5paH5Lu256CB546H77yI5Y+W5pW05YiwIGticHPvvIzmnIDkvY4gMTZr77yJ5YWR5bqVXHJcbiAgICBjb25zdCBrZWVwS2JwcyA9IHNvdXJjZUJpdHJhdGVLYnBzID4gMCA/IE1hdGgubWF4KDE2LCBNYXRoLnJvdW5kKHNvdXJjZUJpdHJhdGVLYnBzKSkgOiAwO1xyXG5cclxuICAgIGlmIChjb2RlYyA9PT0gJ3dhdicpIHtcclxuICAgICAgICBhcmdzLnB1c2goJy1jb2RlYzphJywgJ3BjbV9zMTZsZScpO1xyXG4gICAgfVxyXG4gICAgZWxzZSBpZiAoY29kZWMgPT09ICdvZ2cnKSB7XHJcbiAgICAgICAgYXJncy5wdXNoKCctY29kZWM6YScsICdsaWJ2b3JiaXMnKTtcclxuICAgICAgICBhcmdzLnB1c2goJy1iOmEnLCAob3B0cy5iaXRyYXRlS2JwcyB8fCBrZWVwS2JwcyB8fCA5NikgKyAnaycpO1xyXG4gICAgfVxyXG4gICAgZWxzZSBpZiAoY29kZWMgPT09ICdtNGEnKSB7XHJcbiAgICAgICAgYXJncy5wdXNoKCctY29kZWM6YScsICdhYWMnKTtcclxuICAgICAgICBhcmdzLnB1c2goJy1iOmEnLCAob3B0cy5iaXRyYXRlS2JwcyB8fCBrZWVwS2JwcyB8fCA5NikgKyAnaycpO1xyXG4gICAgfVxyXG4gICAgZWxzZSB7XHJcbiAgICAgICAgYXJncy5wdXNoKCctY29kZWM6YScsICdsaWJtcDNsYW1lJyk7XHJcbiAgICAgICAgaWYgKG9wdHMuYml0cmF0ZUticHMpIGFyZ3MucHVzaCgnLWI6YScsIG9wdHMuYml0cmF0ZUticHMgKyAnaycpO1xyXG4gICAgICAgIGVsc2UgaWYgKG9wdHMudmJyUXVhbGl0eSAhPT0gdW5kZWZpbmVkICYmIG9wdHMudmJyUXVhbGl0eSA+PSAwKSBhcmdzLnB1c2goJy1xOmEnLCBTdHJpbmcob3B0cy52YnJRdWFsaXR5KSk7XHJcbiAgICAgICAgZWxzZSBhcmdzLnB1c2goJy1iOmEnLCAoa2VlcEticHMgfHwgOTYpICsgJ2snKTtcclxuICAgICAgICBhcmdzLnB1c2goJy1pZDN2Ml92ZXJzaW9uJywgJzMnKTtcclxuICAgIH1cclxuICAgIGFyZ3MucHVzaChmc091dE5hbWUoY29kZWMpKTtcclxuICAgIHJldHVybiBhcmdzO1xyXG59XHJcblxyXG5mdW5jdGlvbiBkYXRhVXJsKGNvZGVjOiBzdHJpbmcsIGJ1ZjogQnVmZmVyKTogc3RyaW5nIHtcclxuICAgIGlmIChidWYubGVuZ3RoID4gUFJFVklFV19EQVRBVVJMX0xJTUlUKSByZXR1cm4gJyc7XHJcbiAgICByZXR1cm4gJ2RhdGE6JyArIChNSU1FW2NvZGVjXSB8fCAnYXBwbGljYXRpb24vb2N0ZXQtc3RyZWFtJykgKyAnO2Jhc2U2NCwnICsgYnVmLnRvU3RyaW5nKCdiYXNlNjQnKTtcclxufVxyXG5cclxuLy8g6aKE6KeI57uT5p6c57yT5a2Y77yM56Gu6K6k5pu/5o2i5pe25YaZ5ZueXHJcbmNvbnN0IGF1ZGlvUHJldmlld0NhY2hlID0gbmV3IE1hcDxzdHJpbmcsIHsgb3V0cHV0OiBCdWZmZXI7IG9yaWdpbmFsU2l6ZTogbnVtYmVyIH0+KCk7XHJcblxyXG4vKipcclxuICog6aKE6KeI5Y6L57yp77ya6L2s56CB5Yiw5YaF5a2Y5bm26L+U5Zue5YmN5ZCO5a+55q+U77yI5LiN5YaZ5paH5Lu277yJXHJcbiAqIEBwYXJhbSBxdWljayDovbvph4/mqKHlvI/vvJrkuI3lhpkgcHJldmlld0NhY2hl77yI6YG/5YWN6KKr4oCc56Gu6K6k5pu/5o2i4oCd6K+v55So77yJ44CB5LiN55Sf5oiQ6K+V5ZCsIGRhdGFVUkzvvIznlKjkuo7liJfooajmibnph4/lrp7mtYtcclxuICovXHJcbmV4cG9ydCBhc3luYyBmdW5jdGlvbiBwcmV2aWV3Q29tcHJlc3MoZnVsbFBhdGg6IHN0cmluZywgb3B0czogQXVkaW9Db21wcmVzc09wdGlvbnMsIHF1aWNrOiBib29sZWFuID0gZmFsc2UpOiBQcm9taXNlPEF1ZGlvUHJldmlld1Jlc3VsdD4ge1xyXG4gICAgY29uc3QgbW9kID0gYXdhaXQgZW5zdXJlRW5naW5lKCk7XHJcbiAgICBjb25zdCBpbmZvID0gYXdhaXQgcHJvYmVBdWRpbyhmdWxsUGF0aCk7XHJcbiAgICBjb25zdCBvcmlnaW5hbEJ1ZiA9IHJlYWRGaWxlU3luYyhmdWxsUGF0aCk7XHJcbiAgICBjb25zdCBjb2RlYyA9IG9wdHMuY29kZWMgfHwgJ21wMyc7XHJcbiAgICBjb25zdCBpbk5hbWUgPSBmc0luTmFtZShmdWxsUGF0aCk7XHJcbiAgICBjb25zdCBvdXROYW1lID0gZnNPdXROYW1lKGNvZGVjKTtcclxuICAgIGNvbnN0IGFyZ3MgPSBidWlsZEFyZ3MoeyAuLi5vcHRzLCBjb2RlYyB9LCBpbk5hbWUsIGluZm8uYml0UmF0ZSA/IE1hdGgucm91bmQoaW5mby5iaXRSYXRlIC8gMTAwMCkgOiAwLCBpbmZvLmR1cmF0aW9uKTtcclxuXHJcbiAgICBmc1dyaXRlKG1vZCwgaW5OYW1lLCBvcmlnaW5hbEJ1Zik7XHJcbiAgICBmc1NhZmVVbmxpbmsobW9kLCBvdXROYW1lKTtcclxuICAgIGNvbnN0IHQwID0gRGF0ZS5ub3coKTtcclxuICAgIGxldCBsb2cgPSAnJztcclxuICAgIGxldCBvdXRwdXQ6IEJ1ZmZlciA9IEJ1ZmZlci5hbGxvYygwKTtcclxuICAgIHRyeSB7XHJcbiAgICAgICAgbG9nID0gYXdhaXQgcnVuKG1vZCwgJ2V4ZWMnLCBhcmdzKTtcclxuICAgICAgICBpZiAoIWV4aXN0c0luRnMobW9kLCBvdXROYW1lKSkge1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ+i9rOeggeacquS6p+WHuuaWh+S7tu+8jGZmbXBlZyDml6Xlv5c6XFxuJyArIGxvZy5zbGljZSgtMTIwMCkpO1xyXG4gICAgICAgIH1cclxuICAgICAgICBvdXRwdXQgPSBmc1JlYWQobW9kLCBvdXROYW1lKTtcclxuICAgIH0gZmluYWxseSB7XHJcbiAgICAgICAgZnNTYWZlVW5saW5rKG1vZCwgb3V0TmFtZSk7XHJcbiAgICAgICAgZnNTYWZlVW5saW5rKG1vZCwgaW5OYW1lKTtcclxuICAgIH1cclxuICAgIGNvbnN0IGR1cmF0aW9uTXMgPSBEYXRlLm5vdygpIC0gdDA7XHJcblxyXG4gICAgaWYgKCFxdWljaykgYXVkaW9QcmV2aWV3Q2FjaGUuc2V0KGZ1bGxQYXRoLCB7IG91dHB1dCwgb3JpZ2luYWxTaXplOiBvcmlnaW5hbEJ1Zi5sZW5ndGggfSk7XHJcbiAgICBjb25zdCByZXN1bHQ6IEF1ZGlvUHJldmlld1Jlc3VsdCA9IHtcclxuICAgICAgICBvazogdHJ1ZSxcclxuICAgICAgICBhcmdzLFxyXG4gICAgICAgIGluZm8sXHJcbiAgICAgICAgb3JpZ2luYWxTaXplOiBvcmlnaW5hbEJ1Zi5sZW5ndGgsXHJcbiAgICAgICAgY29tcHJlc3NlZFNpemU6IG91dHB1dC5sZW5ndGgsXHJcbiAgICAgICAgc2F2ZVNpemU6IG9yaWdpbmFsQnVmLmxlbmd0aCAtIG91dHB1dC5sZW5ndGgsXHJcbiAgICAgICAgcmF0aW86IG9yaWdpbmFsQnVmLmxlbmd0aCA+IDAgPyBNYXRoLnJvdW5kKCgxIC0gb3V0cHV0Lmxlbmd0aCAvIG9yaWdpbmFsQnVmLmxlbmd0aCkgKiAxMDApIDogMCxcclxuICAgICAgICBkdXJhdGlvbk1zLFxyXG4gICAgICAgIG9yaWdpbmFsRGF0YVVybDogcXVpY2sgPyAnJyA6IGRhdGFVcmwoaW5mby5jb2RlY05hbWUgfHwgY29kZWMsIG9yaWdpbmFsQnVmKSxcclxuICAgICAgICBjb21wcmVzc2VkRGF0YVVybDogcXVpY2sgPyAnJyA6IGRhdGFVcmwoY29kZWMsIG91dHB1dCksXHJcbiAgICAgICAgbWltZTogTUlNRVtjb2RlY10gfHwgJ2FwcGxpY2F0aW9uL29jdGV0LXN0cmVhbScsXHJcbiAgICB9O1xyXG4gICAgY29uc29sZS5sb2coYFtBdWRpb0NvbXByZXNzb3JdIOmihOiniDogJHtiYXNlbmFtZShmdWxsUGF0aCl9IFske2FyZ3Muam9pbignICcpfV0gJHsob3JpZ2luYWxCdWYubGVuZ3RoIC8gMTAyNCkudG9GaXhlZCgxKX0gS0Ig4oaSICR7KG91dHB1dC5sZW5ndGggLyAxMDI0KS50b0ZpeGVkKDEpfSBLQiwg55So5pe2ICR7ZHVyYXRpb25Nc31tc2ApO1xyXG4gICAgaWYgKG91dHB1dC5sZW5ndGggPj0gb3JpZ2luYWxCdWYubGVuZ3RoKSB7XHJcbiAgICAgICAgY29uc29sZS53YXJuKCdbQXVkaW9Db21wcmVzc29yXSDovaznoIHlkI7kvZPnp6/mnKrlh4/lsI/vvIzor7fosIPkvY7noIHnjocv5pS55Y2V5aOw6YGTL+WJquefreaXtumVvycpO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIHJlc3VsdDtcclxufVxyXG5cclxuZnVuY3Rpb24gZXhpc3RzSW5Gcyhtb2Q6IGFueSwgZmlsZTogc3RyaW5nKTogYm9vbGVhbiB7XHJcbiAgICB0cnkge1xyXG4gICAgICAgIG1vZC5GUy5zdGF0KGZpbGUpO1xyXG4gICAgICAgIHJldHVybiB0cnVlO1xyXG4gICAgfSBjYXRjaCB7XHJcbiAgICAgICAgcmV0dXJuIGZhbHNlO1xyXG4gICAgfVxyXG59XHJcblxyXG4vKipcclxuICog56Gu6K6k5pu/5o2i77ya5oqK5pyA6L+R5LiA5qyh6aKE6KeI57uT5p6c5YaZ5Zue5rqQ5paH5Lu277yM5Y6f5Lu25aSH5Lu95YiwIDzpobnnm64+L3BsYXlhYmxlLWF1ZGlvLWJhY2t1cC9cclxuICog77yI5pS+5ZyoIGFzc2V0cyDkuYvlpJbvvIxDb2NvcyDkuI3kvJrmiorlroPlvZPotYTmupDlr7zlhaXvvIlcclxuICovXHJcbmV4cG9ydCBmdW5jdGlvbiBjb25maXJtQ29tcHJlc3MoZnVsbFBhdGg6IHN0cmluZyk6IEF1ZGlvQ29uZmlybVJlc3VsdCB7XHJcbiAgICBjb25zdCBjYWNoZWQgPSBhdWRpb1ByZXZpZXdDYWNoZS5nZXQoZnVsbFBhdGgpO1xyXG4gICAgaWYgKCFjYWNoZWQpIHtcclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ+acquaJvuWIsOmihOiniOe7k+aenO+8jOivt+WFiOeUn+aIkOmihOiniCcpO1xyXG4gICAgfVxyXG4gICAgLy8g5aSH5Lu95Y6f5Lu2XHJcbiAgICBsZXQgYmFja3VwUGF0aCA9ICcnO1xyXG4gICAgdHJ5IHtcclxuICAgICAgICBjb25zdCBwcm9qZWN0Um9vdCA9IGZpbmRQcm9qZWN0Um9vdChmdWxsUGF0aCk7XHJcbiAgICAgICAgY29uc3QgYmFja3VwRGlyID0gam9pbihwcm9qZWN0Um9vdCwgJ3BsYXlhYmxlLWF1ZGlvLWJhY2t1cCcsIGJhc2VuYW1lKGpvaW4oZnVsbFBhdGgsICcuLicpKSk7XHJcbiAgICAgICAgaWYgKCFleGlzdHNTeW5jKGJhY2t1cERpcikpIG1rZGlyU3luYyhiYWNrdXBEaXIsIHsgcmVjdXJzaXZlOiB0cnVlIH0pO1xyXG4gICAgICAgIGNvbnN0IGV4dCA9IGV4dG5hbWUoZnVsbFBhdGgpO1xyXG4gICAgICAgIGNvbnN0IHN0YW1wID0gbmV3IERhdGUoKS50b0lTT1N0cmluZygpLnJlcGxhY2UoL1stOlRdL2csICcnKS5zbGljZSgwLCAxNCk7XHJcbiAgICAgICAgYmFja3VwUGF0aCA9IGpvaW4oYmFja3VwRGlyLCBiYXNlbmFtZShmdWxsUGF0aCwgZXh0KSArICcuJyArIHN0YW1wICsgZXh0KTtcclxuICAgICAgICB3cml0ZUZpbGVTeW5jKGJhY2t1cFBhdGgsIHJlYWRGaWxlU3luYyhmdWxsUGF0aCkpO1xyXG4gICAgfSBjYXRjaCAoZSkge1xyXG4gICAgICAgIGNvbnNvbGUud2FybignW0F1ZGlvQ29tcHJlc3Nvcl0g5aSH5Lu95Y6f5Lu25aSx6LSl77yI57un57ut5pu/5o2i77yJOicsIGUpO1xyXG4gICAgICAgIGJhY2t1cFBhdGggPSAnJztcclxuICAgIH1cclxuXHJcbiAgICB3cml0ZUZpbGVTeW5jKGZ1bGxQYXRoLCBjYWNoZWQub3V0cHV0KTtcclxuICAgIGF1ZGlvUHJldmlld0NhY2hlLmRlbGV0ZShmdWxsUGF0aCk7XHJcbiAgICBjb25zb2xlLmxvZyhgW0F1ZGlvQ29tcHJlc3Nvcl0g5bey5pu/5o2iOiAke2Z1bGxQYXRofSAoJHsoY2FjaGVkLm9yaWdpbmFsU2l6ZSAvIDEwMjQpLnRvRml4ZWQoMSl9IEtCIOKGkiAkeyhjYWNoZWQub3V0cHV0Lmxlbmd0aCAvIDEwMjQpLnRvRml4ZWQoMSl9IEtCKSR7YmFja3VwUGF0aCA/ICfvvIzljp/ku7blpIfku70g4oaSICcgKyBiYWNrdXBQYXRoIDogJyd9YCk7XHJcbiAgICByZXR1cm4ge1xyXG4gICAgICAgIG9rOiB0cnVlLFxyXG4gICAgICAgIG9yaWdpbmFsU2l6ZTogY2FjaGVkLm9yaWdpbmFsU2l6ZSxcclxuICAgICAgICBjb21wcmVzc2VkU2l6ZTogY2FjaGVkLm91dHB1dC5sZW5ndGgsXHJcbiAgICAgICAgc2F2ZVNpemU6IGNhY2hlZC5vcmlnaW5hbFNpemUgLSBjYWNoZWQub3V0cHV0Lmxlbmd0aCxcclxuICAgICAgICBiYWNrdXBQYXRoLFxyXG4gICAgfTtcclxufVxyXG5cclxuLyoqXHJcbiAqIOS4gOmUruaJuemHj+WOi+e8qe+8iOm7mOiupOetlueVpe+8ie+8muaOoua1i+mfs+mikSDihpIg6buY6K6k5Y+C5pWw77yI6ZmN56CB546HL+WNleWjsOmBk++8ieKGkiDpooTop4gg4oaSIOehruiupOWQjuWGmeWbnu+8jOaXoOaUtuebiuWImei3s+i/h++8m+WOn+S7tuiHquWKqOWkh+S7veWIsCBwbGF5YWJsZS1hdWRpby1iYWNrdXAvXHJcbiAqL1xyXG5leHBvcnQgYXN5bmMgZnVuY3Rpb24gY29tcHJlc3NXaXRoRGVmYXVsdChmdWxsUGF0aDogc3RyaW5nKTogUHJvbWlzZTxBdWRpb0NvbmZpcm1SZXN1bHQgJiB7IHNraXBwZWQ/OiBib29sZWFuOyBtc2c/OiBzdHJpbmcgfT4ge1xyXG4gICAgY29uc3QgaW5mbyA9IGF3YWl0IHByb2JlQXVkaW8oZnVsbFBhdGgpO1xyXG4gICAgY29uc3QgeyBvcHRzIH0gPSBkZWZhdWx0T3B0aW9uc0ZvcihpbmZvKTtcclxuICAgIGNvbnNvbGUubG9nKGBbQXVkaW9Db21wcmVzc29yXSDkuIDplK7ljovnvKnlvIDlp4s6ICR7YmFzZW5hbWUoZnVsbFBhdGgpfSAo562W55WlOiAke0pTT04uc3RyaW5naWZ5KG9wdHMpfSlgKTtcclxuICAgIGNvbnN0IHByZXZpZXcgPSBhd2FpdCBwcmV2aWV3Q29tcHJlc3MoZnVsbFBhdGgsIG9wdHMsIGZhbHNlKTtcclxuICAgIGlmIChwcmV2aWV3LnNhdmVTaXplIDw9IDApIHtcclxuICAgICAgICBhdWRpb1ByZXZpZXdDYWNoZS5kZWxldGUoZnVsbFBhdGgpO1xyXG4gICAgICAgIGNvbnNvbGUubG9nKGBbQXVkaW9Db21wcmVzc29yXSDkuIDplK7ljovnvKnot7Pov4fvvIjml6DmlLbnm4rvvIk6ICR7YmFzZW5hbWUoZnVsbFBhdGgpfWApO1xyXG4gICAgICAgIHJldHVybiB7XHJcbiAgICAgICAgICAgIG9rOiBmYWxzZSxcclxuICAgICAgICAgICAgc2tpcHBlZDogdHJ1ZSxcclxuICAgICAgICAgICAgbXNnOiAn5Y6L57yp5ZCO5L2T56ev5pyq5YeP5bCP77yM5bey6Lez6L+HJyxcclxuICAgICAgICAgICAgb3JpZ2luYWxTaXplOiBwcmV2aWV3Lm9yaWdpbmFsU2l6ZSxcclxuICAgICAgICAgICAgY29tcHJlc3NlZFNpemU6IHByZXZpZXcub3JpZ2luYWxTaXplLFxyXG4gICAgICAgICAgICBzYXZlU2l6ZTogMCxcclxuICAgICAgICAgICAgYmFja3VwUGF0aDogJycsXHJcbiAgICAgICAgfTtcclxuICAgIH1cclxuICAgIGNvbnN0IHJlc3VsdCA9IGNvbmZpcm1Db21wcmVzcyhmdWxsUGF0aCk7XHJcbiAgICBjb25zb2xlLmxvZyhgW0F1ZGlvQ29tcHJlc3Nvcl0g5LiA6ZSu5Y6L57yp5a6M5oiQOiAke2Jhc2VuYW1lKGZ1bGxQYXRoKX0g6IqC55yBICR7KHJlc3VsdC5zYXZlU2l6ZSAvIDEwMjQpLnRvRml4ZWQoMSl9IEtCYCk7XHJcbiAgICByZXR1cm4gcmVzdWx0O1xyXG59XHJcblxyXG4vKipcclxuICog5LuO5paH5Lu26Lev5b6E5ZCR5LiK5om+6aG555uu5qC577yI5ZCrIHBhY2thZ2UuanNvbiDkuJTnm7jpgrvmnIkgYXNzZXRzIOebruW9le+8iVxyXG4gKi9cclxuZnVuY3Rpb24gZmluZFByb2plY3RSb290KGZ1bGxQYXRoOiBzdHJpbmcpOiBzdHJpbmcge1xyXG4gICAgbGV0IGRpciA9IGpvaW4oZnVsbFBhdGgsICcuLicpO1xyXG4gICAgZm9yIChsZXQgaSA9IDA7IGkgPCAxMjsgaSsrKSB7XHJcbiAgICAgICAgaWYgKGV4aXN0c1N5bmMoam9pbihkaXIsICdhc3NldHMnKSkpIHJldHVybiBkaXI7XHJcbiAgICAgICAgY29uc3QgcGFyZW50ID0gam9pbihkaXIsICcuLicpO1xyXG4gICAgICAgIGlmIChwYXJlbnQgPT09IGRpcikgYnJlYWs7XHJcbiAgICAgICAgZGlyID0gcGFyZW50O1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIGpvaW4oZnVsbFBhdGgsICcuLicpO1xyXG59XHJcblxyXG4vKipcclxuICog5o+Q5Y+W5rOi5b2i5bOw5YC877yI6L2s5Y2V5aOw6YGTIDhrSHogUENNIOWQjuWIhuahtuWPluacgOWkp+WAvO+8ie+8jOS+myBVSSDovajpgZPnu5jliLZcclxuICovXHJcbmV4cG9ydCBhc3luYyBmdW5jdGlvbiBnZXRBdWRpb1BlYWtzKGZ1bGxQYXRoOiBzdHJpbmcsIGJ1Y2tldHM6IG51bWJlciA9IDI0MCk6IFByb21pc2U8eyBkdXJhdGlvbjogbnVtYmVyOyBwZWFrczogbnVtYmVyW10gfT4ge1xyXG4gICAgY29uc3QgbW9kID0gYXdhaXQgZW5zdXJlRW5naW5lKCk7XHJcbiAgICBjb25zdCBidWYgPSByZWFkRmlsZVN5bmMoZnVsbFBhdGgpO1xyXG4gICAgY29uc3QgaW5OYW1lID0gZnNJbk5hbWUoZnVsbFBhdGgpO1xyXG4gICAgY29uc3Qgb3V0TmFtZSA9ICcvcGVha3Mud2F2JztcclxuICAgIGZzV3JpdGUobW9kLCBpbk5hbWUsIGJ1Zik7XHJcbiAgICBmc1NhZmVVbmxpbmsobW9kLCBvdXROYW1lKTtcclxuICAgIHRyeSB7XHJcbiAgICAgICAgYXdhaXQgcnVuKG1vZCwgJ2V4ZWMnLCBbJy1pJywgaW5OYW1lLCAnLXZuJywgJy15JywgJy1hYycsICcxJywgJy1hcicsICc4MDAwJywgJy1jOmEnLCAncGNtX3MxNmxlJywgb3V0TmFtZV0pO1xyXG4gICAgICAgIGlmICghZXhpc3RzSW5Gcyhtb2QsIG91dE5hbWUpKSB0aHJvdyBuZXcgRXJyb3IoJ+azouW9ouaPkOWPluacquS6p+WHuuaWh+S7ticpO1xyXG4gICAgICAgIGNvbnN0IHdhdiA9IGZzUmVhZChtb2QsIG91dE5hbWUpO1xyXG4gICAgICAgIC8vIOino+aekCBSSUZGIOaJviBkYXRhIOWdl1xyXG4gICAgICAgIGxldCBvZmYgPSAxMjtcclxuICAgICAgICBsZXQgZGF0YU9mZiA9IC0xO1xyXG4gICAgICAgIGxldCBkYXRhTGVuID0gMDtcclxuICAgICAgICB3aGlsZSAob2ZmICsgOCA8PSB3YXYubGVuZ3RoKSB7XHJcbiAgICAgICAgICAgIGNvbnN0IGlkID0gd2F2LnRvU3RyaW5nKCdhc2NpaScsIG9mZiwgb2ZmICsgNCk7XHJcbiAgICAgICAgICAgIGNvbnN0IHNpemUgPSB3YXYucmVhZFVJbnQzMkxFKG9mZiArIDQpO1xyXG4gICAgICAgICAgICBpZiAoaWQgPT09ICdkYXRhJykgeyBkYXRhT2ZmID0gb2ZmICsgODsgZGF0YUxlbiA9IHNpemU7IGJyZWFrOyB9XHJcbiAgICAgICAgICAgIG9mZiArPSA4ICsgc2l6ZSArIChzaXplICUgMik7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGlmIChkYXRhT2ZmIDwgMCkgdGhyb3cgbmV3IEVycm9yKCdXQVYgZGF0YSDlnZfmnKrmib7liLAnKTtcclxuICAgICAgICBjb25zdCBzYW1wbGVSYXRlID0gODAwMDtcclxuICAgICAgICBjb25zdCBzYW1wbGVzID0gTWF0aC5mbG9vcihkYXRhTGVuIC8gMik7XHJcbiAgICAgICAgY29uc3QgZHVyYXRpb24gPSBzYW1wbGVzIC8gc2FtcGxlUmF0ZTtcclxuICAgICAgICBjb25zdCBwZXIgPSBNYXRoLm1heCgxLCBNYXRoLmZsb29yKHNhbXBsZXMgLyBNYXRoLm1heCg4LCBidWNrZXRzKSkpO1xyXG4gICAgICAgIGNvbnN0IHBlYWtzOiBudW1iZXJbXSA9IFtdO1xyXG4gICAgICAgIGxldCBtYXggPSAxO1xyXG4gICAgICAgIGZvciAobGV0IGIgPSAwOyBiICogcGVyIDwgc2FtcGxlczsgYisrKSB7XHJcbiAgICAgICAgICAgIGxldCBwID0gMDtcclxuICAgICAgICAgICAgY29uc3QgZW5kID0gTWF0aC5taW4oc2FtcGxlcywgKGIgKyAxKSAqIHBlcik7XHJcbiAgICAgICAgICAgIGZvciAobGV0IGkgPSBiICogcGVyOyBpIDwgZW5kOyBpKyspIHtcclxuICAgICAgICAgICAgICAgIGNvbnN0IHYgPSBNYXRoLmFicyh3YXYucmVhZEludDE2TEUoZGF0YU9mZiArIGkgKiAyKSk7XHJcbiAgICAgICAgICAgICAgICBpZiAodiA+IHApIHAgPSB2O1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIHBlYWtzLnB1c2gocCk7XHJcbiAgICAgICAgICAgIGlmIChwID4gbWF4KSBtYXggPSBwO1xyXG4gICAgICAgIH1cclxuICAgICAgICBjb25zb2xlLmxvZyhgW0F1ZGlvQ29tcHJlc3Nvcl0g5rOi5b2i5o+Q5Y+WOiAke2Jhc2VuYW1lKGZ1bGxQYXRoKX0g5pe26ZW/ICR7ZHVyYXRpb24udG9GaXhlZCgxKX1zLCAke3BlYWtzLmxlbmd0aH0g5Liq5bOw5YC8YCk7XHJcbiAgICAgICAgcmV0dXJuIHsgZHVyYXRpb24sIHBlYWtzOiBwZWFrcy5tYXAocCA9PiBtYXggPyBwIC8gbWF4IDogMCkgfTtcclxuICAgIH0gZmluYWxseSB7XHJcbiAgICAgICAgZnNTYWZlVW5saW5rKG1vZCwgb3V0TmFtZSk7XHJcbiAgICAgICAgZnNTYWZlVW5saW5rKG1vZCwgaW5OYW1lKTtcclxuICAgIH1cclxufVxyXG5cclxuLyoqXHJcbiAqIOm7mOiupOetlueVpeeahOebruagh+eggeeOh++8iGxpYm1wM2xhbWUgQ0JSIOWQiOazleaho+S9je+8iVxyXG4gKiDlhbPplK7vvJrkvZPnp68gPSDmgLvnoIHnjocgw5cg5pe26ZW/77yM6L2s5Y2V5aOw6YGT5pys6Lqr5LiN55yB5L2T56ev77yM5b+F6aG75ZCM5pe26ZmN56CB546H5omN5pyJ5pS255uK77ybXHJcbiAqIOWNleWjsOmBkyA0OH44MGticHMg5a+56K+V546p5bm/5ZGK55qE5ZCs5oSf6Laz5aSf77yI55u45b2T5LqO56uL5L2T5aOwIDk2fjEyOGticHPvvIlcclxuICovXHJcbmZ1bmN0aW9uIHRhcmdldEticHNPZihrYnBzOiBudW1iZXIpOiBudW1iZXIge1xyXG4gICAgaWYgKGticHMgPD0gNDApIHJldHVybiAwOyAgICAgICAgLy8g5bey5Yiw5bqV77yM56CB546H5rKh6IKJXHJcbiAgICBpZiAoa2JwcyA8PSA2NCkgcmV0dXJuIDQwO1xyXG4gICAgaWYgKGticHMgPD0gOTYpIHJldHVybiA0ODtcclxuICAgIGlmIChrYnBzIDw9IDE2MCkgcmV0dXJuIDgwO1xyXG4gICAgcmV0dXJuIDk2O1xyXG59XHJcblxyXG4vKipcclxuICog6buY6K6k5Y6L57yp562W55Wl77yI5YiX6KGo5om56YeP5a6e5rWL55So77yJ77ya5L2T56evID0g56CB546HIMOXIOaXtumVv++8jOaJgOS7peWPquiDveS7jueggeeOhy/lo7DpgZPkuIvmiYvvvIxcclxuICog5LiN6Ieq5Yqo5Ymq5pe26ZW/77yI5Lya5pS55Y+Y5YaF5a6577yJ77yb5rqQ5bey57uP5Y6L5Yiw5Zyw5p2/55qE5paH5Lu25by66KGM6L2s56CB5Y+q5Lya5Y+Y5aSn77yM55u05o6l5Yik5a6a5Li65peg5pS255uKXHJcbiAqL1xyXG5leHBvcnQgZnVuY3Rpb24gZGVmYXVsdE9wdGlvbnNGb3IoaW5mbzogQXVkaW9JbmZvKTogeyBvcHRzOiBBdWRpb0NvbXByZXNzT3B0aW9uczsgc3RyYXRlZ3k6IHN0cmluZyB9IHtcclxuICAgIC8vIOm7mOiupOS/neaMgeWOn+agvOW8j++8iOivleeOqea4oOmBk+S7pSBNUDMg5pyA56iz77yJ77yMV0FWIOi/meexu+aXoOWOi+e8qeagvOW8j+S4gOW+i+i9rCBNUDNcclxuICAgIGNvbnN0IGNvZGVjOiBBdWRpb0NvZGVjID0gKGluZm8uY29kZWNOYW1lID09PSAnbXAzJyB8fCBpbmZvLmNvZGVjTmFtZSA9PT0gJ29nZycgfHwgaW5mby5jb2RlY05hbWUgPT09ICdtNGEnKSA/IGluZm8uY29kZWNOYW1lIGFzIEF1ZGlvQ29kZWMgOiAnbXAzJztcclxuICAgIGNvbnN0IGticHMgPSBpbmZvLmJpdFJhdGUgPyBNYXRoLnJvdW5kKGluZm8uYml0UmF0ZSAvIDEwMDApIDogMDtcclxuXHJcbiAgICBpZiAoaW5mby5jb2RlY05hbWUgPT09ICd3YXYnIHx8IGluZm8uY29kZWNOYW1lID09PSAncGNtX3MxNmxlJykge1xyXG4gICAgICAgIHJldHVybiB7IG9wdHM6IHsgY29kZWM6ICdtcDMnLCBiaXRyYXRlS2JwczogOTYsIGNoYW5uZWxzOiAxIH0sIHN0cmF0ZWd5OiAnV0FWIOKGkiBNUDMgOTZrIOWNleWjsOmBkycgfTtcclxuICAgIH1cclxuICAgIGNvbnN0IHRhcmdldCA9IHRhcmdldEticHNPZihrYnBzKTtcclxuICAgIGlmICghdGFyZ2V0KSB7XHJcbiAgICAgICAgcmV0dXJuIHsgb3B0czogeyBjb2RlYywgYml0cmF0ZUticHM6IDAsIGNoYW5uZWxzOiAxIH0sIHN0cmF0ZWd5OiAn5rqQ56CB546HICcgKyAoa2JwcyB8fCAnPycpICsgJ2ticHMg5bey5o6l6L+R5LiL6ZmQ77yM56CB546H5peg5pS255uK77yI5bu66K6u5Ymq5pe26ZW/77yJJyB9O1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIHsgb3B0czogeyBjb2RlYywgYml0cmF0ZUticHM6IHRhcmdldCwgY2hhbm5lbHM6IDEgfSwgc3RyYXRlZ3k6ICfmupDnoIHnjocgJyArIGticHMgKyAna2JwcyDihpIgJyArIHRhcmdldCArICdrIOWNleWjsOmBkycgfTtcclxufVxyXG5cclxuZXhwb3J0IGludGVyZmFjZSBBdWRpb01lYXN1cmVSZXN1bHQge1xyXG4gICAgb3JpZ2luYWxTaXplOiBudW1iZXI7XHJcbiAgICBjb21wcmVzc2VkU2l6ZTogbnVtYmVyO1xyXG4gICAgc2F2ZVNpemU6IG51bWJlcjtcclxuICAgIHJhdGlvOiBudW1iZXI7XHJcbiAgICBzdHJhdGVneTogc3RyaW5nO1xyXG4gICAgaW5mbzogQXVkaW9JbmZvO1xyXG4gICAgZHVyYXRpb25NczogbnVtYmVyO1xyXG59XHJcblxyXG4vKipcclxuICog5a6e5rWL6buY6K6k562W55Wl55qE5Y6L57yp5ZCO5L2T56ev77yI5Y+q5Yiw5YaF5a2Y77yM5LiN5YaZ5paH5Lu244CB5LiN6L+b56Gu6K6k57yT5a2Y77yJXHJcbiAqL1xyXG5leHBvcnQgYXN5bmMgZnVuY3Rpb24gbWVhc3VyZUNvbXByZXNzZWRTaXplKGZ1bGxQYXRoOiBzdHJpbmcsIG9wdGlvbnM/OiBBdWRpb0NvbXByZXNzT3B0aW9ucyk6IFByb21pc2U8QXVkaW9NZWFzdXJlUmVzdWx0PiB7XHJcbiAgICBjb25zdCBpbmZvID0gYXdhaXQgcHJvYmVBdWRpbyhmdWxsUGF0aCk7XHJcbiAgICBjb25zdCBkZnQgPSBkZWZhdWx0T3B0aW9uc0ZvcihpbmZvKTtcclxuICAgIGNvbnN0IG9wdHMgPSB7IC4uLmRmdC5vcHRzLCAuLi4ob3B0aW9ucyB8fCB7fSkgfTtcclxuICAgIGNvbnN0IHIgPSBhd2FpdCBwcmV2aWV3Q29tcHJlc3MoZnVsbFBhdGgsIG9wdHMsIHRydWUpO1xyXG4gICAgY29uc3QgcmVzdWx0OiBBdWRpb01lYXN1cmVSZXN1bHQgPSB7XHJcbiAgICAgICAgb3JpZ2luYWxTaXplOiByLm9yaWdpbmFsU2l6ZSxcclxuICAgICAgICBjb21wcmVzc2VkU2l6ZTogci5jb21wcmVzc2VkU2l6ZSxcclxuICAgICAgICBzYXZlU2l6ZTogci5zYXZlU2l6ZSxcclxuICAgICAgICByYXRpbzogci5yYXRpbyxcclxuICAgICAgICBzdHJhdGVneTogZGZ0LnN0cmF0ZWd5LFxyXG4gICAgICAgIGluZm8sXHJcbiAgICAgICAgZHVyYXRpb25Nczogci5kdXJhdGlvbk1zLFxyXG4gICAgfTtcclxuICAgIGNvbnNvbGUubG9nKGBbQXVkaW9Db21wcmVzc29yXSDpu5jorqTnrZbnlaXlrp7mtYsgJHtiYXNlbmFtZShmdWxsUGF0aCl977yIJHtkZnQuc3RyYXRlZ3l977yJOiAkeyhyLm9yaWdpbmFsU2l6ZSAvIDEwMjQpLnRvRml4ZWQoMSl9IEtCIOKGkiAkeyhyLmNvbXByZXNzZWRTaXplIC8gMTAyNCkudG9GaXhlZCgxKX0gS0IsIOecgSAkeyhyLnNhdmVTaXplIC8gMTAyNCkudG9GaXhlZCgxKX0gS0IsICR7ci5kdXJhdGlvbk1zfW1zYCk7XHJcbiAgICByZXR1cm4gcmVzdWx0O1xyXG59XHJcblxyXG4vKipcclxuICog5om56YeP5Lyw566X77ya5a+55LiA57uE5paH5Lu25oyJ5ZCM5LiA57uE5Y+C5pWw6K+V6L2s77yM6L+U5Zue5ZCE6Ieq5Y+v6IqC55yB55qE5L2T56ev77yI55So5LqOXCLkuIDplK7kvJjljJZcIuWJjeeahOmihOiniO+8iVxyXG4gKi9cclxuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIGJhdGNoRXN0aW1hdGUoZmlsZXM6IHsgZnVsbFBhdGg6IHN0cmluZzsgc2l6ZTogbnVtYmVyIH1bXSwgb3B0czogQXVkaW9Db21wcmVzc09wdGlvbnMpOiBQcm9taXNlPHsgZmlsZTogc3RyaW5nOyBvcmlnaW5hbFNpemU6IG51bWJlcjsgY29tcHJlc3NlZFNpemU6IG51bWJlcjsgc2F2ZVNpemU6IG51bWJlciB9W10+IHtcclxuICAgIGNvbnN0IHJvd3MgPSBbXTtcclxuICAgIGZvciAoY29uc3QgZiBvZiBmaWxlcykge1xyXG4gICAgICAgIHRyeSB7XHJcbiAgICAgICAgICAgIGNvbnN0IHIgPSBhd2FpdCBwcmV2aWV3Q29tcHJlc3MoZi5mdWxsUGF0aCwgb3B0cyk7XHJcbiAgICAgICAgICAgIHJvd3MucHVzaCh7IGZpbGU6IGYuZnVsbFBhdGgsIG9yaWdpbmFsU2l6ZTogci5vcmlnaW5hbFNpemUsIGNvbXByZXNzZWRTaXplOiByLmNvbXByZXNzZWRTaXplLCBzYXZlU2l6ZTogci5zYXZlU2l6ZSB9KTtcclxuICAgICAgICAgICAgYXVkaW9QcmV2aWV3Q2FjaGUuZGVsZXRlKGYuZnVsbFBhdGgpO1xyXG4gICAgICAgIH0gY2F0Y2ggKGUpIHtcclxuICAgICAgICAgICAgY29uc29sZS53YXJuKCdbQXVkaW9Db21wcmVzc29yXSDmibnph4/kvLDnrpfot7Pov4c6JywgZi5mdWxsUGF0aCwgZSk7XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG4gICAgcmV0dXJuIHJvd3M7XHJcbn1cclxuIl19