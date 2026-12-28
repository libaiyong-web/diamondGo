"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.readImageResolution = readImageResolution;
exports.readImageThumbnail = readImageThumbnail;
exports.previewCompress = previewCompress;
exports.measureCompressedSize = measureCompressedSize;
exports.confirmCompressImage = confirmCompressImage;
exports.previewConvert = previewConvert;
exports.confirmConvertImage = confirmConvertImage;
exports.testCompressImage = testCompressImage;
exports.compressImageInPlace = compressImageInPlace;
exports.compressToDefault = compressToDefault;
const fs_extra_1 = require("fs-extra");
const path_1 = require("path");
/**
 * 图片压缩模块
 * - measureCompressedSize: 实测压缩（列表用，png/jpg 按转 WebP 口径）
 * - compressImageInPlace: 实际压缩并写回文件
 * - previewCompress / confirmCompressImage: 预览-确认两步式压缩（面板用的那套）
 *
 * 优先用 sharp（mozjpeg + libimagequant，效果对标 TinyPNG），不可用时回退 jpeg-js / upng-js
 */
// 已是压缩纹理格式，无需再压
const COMPRESSED_EXTS = ['astc', 'pvr', 'pkm', 'etc', 'etc2', 'ktx', 'ktx2'];
// 可实测压缩的格式（sharp 能读能写）
const TESTABLE_EXTS = ['jpg', 'jpeg', 'png', 'webp'];
// 可生成缩略图的格式
const THUMB_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'];
/** 文件头魔数判定，用于确认“目标文件真的是这个格式” */
function looksLike(ext, buf) {
    if (!buf || buf.length < 12)
        return false;
    if (ext === 'png')
        return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47;
    if (ext === 'jpg' || ext === 'jpeg')
        return buf[0] === 0xFF && buf[1] === 0xD8;
    if (ext === 'webp')
        return buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
    return false;
}
/**
 * 写入前置检查：目标文件必须与产物同类型、且内容确实是该格式。
 * 子资产（如 FBX 内嵌贴图）的 projectPath 会指向父资产，不拦住就会把 PNG 写进 .fbx 把模型毁掉
 */
function assertCompressibleImage(targetPath, ext) {
    if (!TESTABLE_EXTS.includes(ext)) {
        throw new Error('该格式暂不支持压缩: ' + ext);
    }
    const targetExt = (0, path_1.extname)(targetPath).slice(1).toLowerCase();
    if (targetExt !== ext) {
        throw new Error(`拒绝压缩：构建产物是 .${ext}，但映射到的源文件是 .${targetExt || '?'}（子资产/内嵌资源，如 FBX 内嵌贴图），替换它会破坏原资产`);
    }
    if (!looksLike(ext, (0, fs_extra_1.readFileSync)(targetPath))) {
        throw new Error(`拒绝压缩：目标文件内容不是 .${ext}，类型标记不可信: ${targetPath}`);
    }
}
function mimeOf(ext) {
    if (ext === 'jpg' || ext === 'jpeg')
        return 'image/jpeg';
    if (ext === 'webp')
        return 'image/webp';
    return 'image/png';
}
function loadLibs() {
    let jpeg = null;
    let UPNG = null;
    try {
        jpeg = require('jpeg-js');
    }
    catch (e) {
        console.warn('[ImageCompressor] jpeg-js 不可用:', e);
    }
    try {
        UPNG = require('upng-js');
    }
    catch (e) {
        console.warn('[ImageCompressor] upng-js 不可用:', e);
    }
    return { jpeg, UPNG };
}
// sharp（mozjpeg + libimagequant，压缩效果对标 TinyPNG），不可用时回退 jpeg-js/upng
let sharpLib;
function getSharp() {
    if (sharpLib !== undefined)
        return sharpLib;
    try {
        sharpLib = require('sharp');
        console.log('[ImageCompressor] sharp 引擎加载成功（mozjpeg 编码）');
    }
    catch (e) {
        console.warn('[ImageCompressor] sharp 不可用，回退到 jpeg-js/upng:', e);
        sharpLib = null;
    }
    return sharpLib;
}
/**
 * 用 sharp 编码，自动降质寻优：从指定质量开始逐级下调，直到体积小于原图
 */
async function sharpEncodeWithSearch(originalBuf, ext, newW, startQuality) {
    const sharp = getSharp();
    const isJpg = (ext === 'jpg' || ext === 'jpeg');
    const qualities = isJpg ? [startQuality, 65, 55, 45, 35, 25] : [startQuality, 70, 60, 45, 30];
    let best = null;
    for (const q of qualities) {
        let pipeline = sharp(originalBuf, { failOn: 'none' });
        if (newW)
            pipeline = pipeline.resize({ width: newW });
        // 输出格式跟源格式一致（.webp 压成 .webp），不偷换格式
        const output = isJpg
            ? await pipeline.jpeg({ quality: q, mozjpeg: true, chromaSubsampling: '4:2:0' }).toBuffer()
            : ext === 'webp'
                ? await pipeline.webp({ quality: q, effort: 6 }).toBuffer()
                : await pipeline.png({ quality: q, palette: true, colors: 256, effort: 10 }).toBuffer();
        if (!best || output.length < best.output.length)
            best = { output, quality: q };
        if (output.length < originalBuf.length)
            return best; // 已经比原图小，停止降质
    }
    return best;
}
/**
 * 读取图片分辨率（只解析文件头，不解码整图）
 * 支持 PNG/JPG/GIF/BMP/WebP
 */
function readImageResolution(fullPath, ext) {
    try {
        const buf = (0, fs_extra_1.readFileSync)(fullPath);
        let width = 0;
        let height = 0;
        if (ext === 'png' && buf.length >= 24 && buf.readUInt32BE(0) === 0x89504E47) {
            width = buf.readUInt32BE(16);
            height = buf.readUInt32BE(20);
        }
        else if ((ext === 'jpg' || ext === 'jpeg') && buf[0] === 0xFF && buf[1] === 0xD8) {
            let offset = 2;
            while (offset + 9 < buf.length) {
                if (buf[offset] !== 0xFF) {
                    offset++;
                    continue;
                }
                const marker = buf[offset + 1];
                // SOF0~SOF15 帧头（排除 DHT/JPG/DAC）
                if (marker >= 0xC0 && marker <= 0xCF && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC) {
                    height = buf.readUInt16BE(offset + 5);
                    width = buf.readUInt16BE(offset + 7);
                    break;
                }
                if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD9)) {
                    offset += 2;
                }
                else {
                    const segLen = buf.readUInt16BE(offset + 2);
                    offset += 2 + segLen;
                }
            }
        }
        else if (ext === 'gif' && buf.length >= 10) {
            width = buf.readUInt16LE(6);
            height = buf.readUInt16LE(8);
        }
        else if (ext === 'bmp' && buf.length >= 26) {
            width = buf.readInt32LE(18);
            height = Math.abs(buf.readInt32LE(22));
        }
        else if (ext === 'webp' && buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
            const fmt = buf.toString('ascii', 12, 16);
            if (fmt === 'VP8 ') {
                width = buf.readUInt16LE(26) & 0x3FFF;
                height = buf.readUInt16LE(28) & 0x3FFF;
            }
            else if (fmt === 'VP8L') {
                const b0 = buf[21], b1 = buf[22], b2 = buf[23], b3 = buf[24];
                width = 1 + (((b1 & 0x3F) << 8) | b0);
                height = 1 + (((b3 & 0x0F) << 10) | (b2 << 2) | ((b1 & 0xC0) >> 6));
            }
            else if (fmt === 'VP8X') {
                width = 1 + buf.readUIntLE(24, 3);
                height = 1 + buf.readUIntLE(27, 3);
            }
        }
        if (width > 0 && height > 0) {
            return { width, height };
        }
        return { width: 0, height: 0 };
    }
    catch (e) {
        console.warn('[ImageCompressor] 读取分辨率失败:', fullPath, e);
        return { width: 0, height: 0 };
    }
}
/**
 * 缩略图（列表预览用）：优先用 sharp 缩到 96px 再编码（字符串小、解码快），
 * 无 sharp 时回退为原图 base64（超过 1.5MB 直接跳过）
 */
async function readImageThumbnail(fullPath, ext, maxSize = 96) {
    if (!THUMB_EXTS.includes(ext))
        return '';
    try {
        const sharp = getSharp();
        if (sharp) {
            const buf = await sharp(fullPath, { failOn: 'none' })
                .rotate()
                .resize({ width: maxSize, height: maxSize, fit: 'inside', withoutEnlargement: true })
                .png({ quality: 70, effort: 4 })
                .toBuffer();
            return 'data:image/png;base64,' + buf.toString('base64');
        }
        const stat = (0, fs_extra_1.statSync)(fullPath);
        if (stat.size > 1.5 * 1024 * 1024)
            return '';
        const buf = (0, fs_extra_1.readFileSync)(fullPath);
        const mime = (ext === 'jpg' || ext === 'jpeg') ? 'image/jpeg' : 'image/' + ext;
        return 'data:' + mime + ';base64,' + buf.toString('base64');
    }
    catch (e) {
        console.warn('[ImageCompressor] 生成缩略图失败:', fullPath, e);
        return '';
    }
}
// 解码缓存（避免滑块调整时重复解码大图）: 路径|大小 -> { width, height, rgba }
const decodeCache = new Map();
// 预览压缩结果缓存: 路径 -> { output, originalSize, ext }（确认后校验类型再写回）
const previewCache = new Map();
// 转格式预览缓存: 旧路径 -> { output, originalSize, oldExt, newExt }（确认后写入新文件）
const convertCache = new Map();
/**
 * 解码图片为 RGBA（带缓存）
 */
function decodeToRgba(fullPath, ext) {
    const stat = (0, fs_extra_1.statSync)(fullPath);
    const key = fullPath + '|' + stat.size;
    if (decodeCache.has(key))
        return decodeCache.get(key);
    if (decodeCache.size > 10)
        decodeCache.clear();
    const input = (0, fs_extra_1.readFileSync)(fullPath);
    const { jpeg, UPNG } = loadLibs();
    let img;
    if (ext === 'jpg' || ext === 'jpeg') {
        if (!jpeg)
            throw new Error('jpeg-js 库缺失');
        const d = jpeg.decode(input, { useTArray: true, formatAsRGBA: true });
        img = { width: d.width, height: d.height, rgba: Buffer.from(d.data) };
    }
    else {
        if (!UPNG)
            throw new Error('upng-js 库缺失');
        const d = UPNG.decode(input);
        const rgba8 = UPNG.toRGBA8(d)[0];
        img = { width: d.width, height: d.height, rgba: Buffer.from(rgba8) };
    }
    decodeCache.set(key, img);
    return img;
}
/**
 * 最近邻缩放 RGBA
 */
function resizeRgba(src, srcW, srcH, dstW, dstH) {
    const out = Buffer.alloc(dstW * dstH * 4);
    for (let y = 0; y < dstH; y++) {
        const sy = Math.min(srcH - 1, Math.floor(y * srcH / dstH));
        for (let x = 0; x < dstW; x++) {
            const sx = Math.min(srcW - 1, Math.floor(x * srcW / dstW));
            const si = (sy * srcW + sx) * 4;
            const di = (y * dstW + x) * 4;
            out[di] = src[si];
            out[di + 1] = src[di + 1];
            out[di + 2] = src[di + 2];
            out[di + 3] = src[di + 3];
        }
    }
    return out;
}
/**
 * 预览压缩：按百分比缩放分辨率并重编码（sharp/mozjpeg 引擎 + 自动降质寻优），返回前后对比数据（不写文件）
 */
async function previewCompress(fullPath, ext, scalePercent, options) {
    const opts = options || {};
    // 先拦住子资产/格式不符的目标，避免预览成功但写回时毁掉别的资产
    assertCompressibleImage(fullPath, ext);
    const scale = Math.max(10, Math.min(100, scalePercent || 100)) / 100;
    console.log(`[ImageCompressor] 生成压缩预览: ${fullPath} 分辨率=${Math.round(scale * 100)}%`);
    const originalBuf = (0, fs_extra_1.readFileSync)(fullPath);
    let output, ow, oh, nw, nh, usedQuality;
    const sharp = getSharp();
    if (sharp) {
        const meta = await sharp(originalBuf, { failOn: 'none' }).metadata();
        ow = meta.width;
        oh = meta.height;
        nw = scale < 1 ? Math.max(1, Math.round(ow * scale)) : ow;
        nh = scale < 1 ? Math.max(1, Math.round(oh * scale)) : oh;
        const encoded = await sharpEncodeWithSearch(originalBuf, ext, scale < 1 ? nw : 0, opts.quality || 75);
        output = encoded.output;
        usedQuality = encoded.quality;
    }
    else {
        // 回退：jpeg-js/upng 方案
        const decoded = decodeToRgba(fullPath, ext);
        ow = decoded.width;
        oh = decoded.height;
        nw = Math.max(1, Math.round(ow * scale));
        nh = Math.max(1, Math.round(oh * scale));
        const rgba = scale === 1 ? decoded.rgba : resizeRgba(decoded.rgba, ow, oh, nw, nh);
        const { jpeg, UPNG } = loadLibs();
        if (ext === 'jpg' || ext === 'jpeg') {
            if (!jpeg)
                throw new Error('jpeg-js 库缺失');
            output = Buffer.from(jpeg.encode({ data: rgba, width: nw, height: nh }, opts.quality || 75).data);
        }
        else {
            if (!UPNG)
                throw new Error('upng-js 库缺失');
            output = Buffer.from(UPNG.encode([rgba], nw, nh, opts.pngColors || 256));
        }
        usedQuality = opts.quality || 75;
    }
    previewCache.set(fullPath, { output, originalSize: originalBuf.length, ext });
    const mime = mimeOf(ext);
    const result = {
        ok: true,
        engine: sharp ? 'mozjpeg' : 'fallback',
        quality: usedQuality,
        originalDataUrl: 'data:' + mime + ';base64,' + originalBuf.toString('base64'),
        compressedDataUrl: 'data:' + mime + ';base64,' + output.toString('base64'),
        originalSize: originalBuf.length,
        compressedSize: output.length,
        saveSize: originalBuf.length - output.length,
        originalWidth: ow,
        originalHeight: oh,
        newWidth: nw,
        newHeight: nh,
    };
    console.log(`[ImageCompressor] 预览生成完成(${result.engine} q=${usedQuality}): ${ow}x${oh} → ${nw}x${nh}, ${(originalBuf.length / 1024).toFixed(1)} KB → ${(output.length / 1024).toFixed(1)} KB`);
    return result;
}
async function measureCompressedSize(fullPath, ext, options) {
    const opts = options || {};
    const startQuality = opts.quality || 75;
    const originalBuf = (0, fs_extra_1.readFileSync)(fullPath);
    const originalSize = originalBuf.length;
    const targetExt = (0, path_1.extname)(fullPath).slice(1).toLowerCase();
    // 不可压缩（格式不支持 / 目标是子资产 / 内容与扩展名不符）→ 明确回报，不抛异常刷错误日志
    if (!TESTABLE_EXTS.includes(ext)) {
        return notSupported('暂不支持压缩的格式: ' + ext, originalSize);
    }
    if (targetExt !== ext) {
        return notSupported(`子资产/内嵌资源（构建产物 .${ext} 的源文件是 .${targetExt || '?'}），不能就地替换`, originalSize);
    }
    if (!looksLike(ext, originalBuf)) {
        return notSupported(`文件内容与 .${ext} 不符，已跳过`, originalSize);
    }
    let compressedSize = originalSize;
    let usedQuality = startQuality;
    let engine = 'none';
    const sharp = getSharp();
    if (sharp) {
        // 与一键压缩默认策略同口径：原格式重编码实测（png/jpg 用 mozjpeg/量化，webp 用 webp 编码）
        const encoded = await sharpEncodeWithSearch(originalBuf, ext, 0, startQuality);
        compressedSize = encoded.output.length;
        usedQuality = encoded.quality;
        engine = 'mozjpeg';
    }
    else {
        // 回退：用 jpeg-js/upng 实测（与 testCompressImage 同口径）
        try {
            const r = testCompressImage(fullPath, ext, opts);
            compressedSize = r.compressedSize;
            engine = 'fallback';
        }
        catch (e) {
            console.warn('[ImageCompressor] 实测压缩失败, 按原大小计:', fullPath, e);
        }
    }
    // 压后反而更大 = 实际不会替换（保持原图），可节省按 0 计
    if (compressedSize > originalSize)
        compressedSize = originalSize;
    // WebP 实测（与渠道包打包同口径：quality 80 / alpha 90）
    let webpSize = null;
    if (sharp) {
        try {
            webpSize = (await sharp(originalBuf).webp({ quality: 80, alphaQuality: 90 }).toBuffer()).length;
        }
        catch (e) {
            webpSize = null;
        }
    }
    const saveSize = originalSize - compressedSize;
    const ratio = originalSize > 0 ? Math.round(saveSize / originalSize * 100) : 0;
    return { ok: true, supported: true, engine, quality: usedQuality, originalSize, compressedSize, saveSize, ratio, webpSize };
}
function notSupported(reason, originalSize) {
    return { ok: true, supported: false, reason, engine: 'none', quality: 0, originalSize, compressedSize: originalSize, saveSize: 0, ratio: 0 };
}
/**
 * 确认压缩：将最近一次预览结果写回文件（用户确认后调用）
 */
function confirmCompressImage(fullPath) {
    const cached = previewCache.get(fullPath);
    if (!cached) {
        throw new Error('未找到预览压缩结果，请重新生成预览');
    }
    // 写入前的最后一道防线：目标扩展名、预览时的格式、输出内容魔数三者必须一致
    const targetExt = (0, path_1.extname)(fullPath).slice(1).toLowerCase();
    if (cached.ext && targetExt !== cached.ext) {
        throw new Error(`拒绝写入：预览时是 .${cached.ext}，目标文件却是 .${targetExt || '?'}（子资产映射错误？）: ${fullPath}`);
    }
    if (!looksLike(targetExt, cached.output)) {
        throw new Error(`拒绝写入：压缩结果与目标文件类型 .${targetExt || '?'} 不一致: ${fullPath}`);
    }
    (0, fs_extra_1.writeFileSync)(fullPath, cached.output);
    decodeCache.clear();
    previewCache.delete(fullPath);
    console.log(`[ImageCompressor] 已替换文件: ${fullPath} (${(cached.originalSize / 1024).toFixed(1)} KB → ${(cached.output.length / 1024).toFixed(1)} KB)`);
    return {
        ok: true,
        originalSize: cached.originalSize,
        compressedSize: cached.output.length,
        saveSize: cached.originalSize - cached.output.length,
    };
}
/** RGBA 透明通道合成到白底（PNG→JPG 用，JPG 不支持透明） */
function flattenAlpha(rgba, w, h) {
    const out = Buffer.from(rgba);
    for (let i = 0; i < w * h; i++) {
        const a = out[i * 4 + 3] / 255;
        if (a >= 1)
            continue;
        out[i * 4] = Math.round(out[i * 4] * a + 255 * (1 - a));
        out[i * 4 + 1] = Math.round(out[i * 4 + 1] * a + 255 * (1 - a));
        out[i * 4 + 2] = Math.round(out[i * 4 + 2] * a + 255 * (1 - a));
        out[i * 4 + 3] = 255;
    }
    return out;
}
/**
 * 转格式预览：PNG/JPG/WebP 互转（转 JPG 时透明区填白底；PNG→WebP 保留透明），返回前后对比数据（不写文件）
 */
async function previewConvert(fullPath, ext, targetExt, options) {
    const opts = options || {};
    assertCompressibleImage(fullPath, ext);
    const tgt = targetExt === 'jpeg' ? 'jpg' : targetExt;
    if (!['jpg', 'png', 'webp'].includes(tgt))
        throw new Error('仅支持 PNG/JPG/WebP 互转');
    const src = (ext === 'jpeg') ? 'jpg' : ext;
    if (src === tgt)
        throw new Error('目标格式与原格式相同，无需转换');
    const isToJpg = tgt === 'jpg';
    const quality = opts.quality || 80;
    const originalBuf = (0, fs_extra_1.readFileSync)(fullPath);
    console.log(`[ImageCompressor] 转格式预览: ${fullPath} .${src} → .${tgt}`);
    let output, ow = 0, oh = 0;
    const sharp = getSharp();
    if (sharp) {
        const meta = await sharp(originalBuf, { failOn: 'none' }).metadata();
        ow = meta.width || 0;
        oh = meta.height || 0;
        let pipeline = sharp(originalBuf, { failOn: 'none' });
        if (isToJpg) {
            // JPG 不支持透明：先平铺到白底再编码
            pipeline = pipeline.flatten({ background: { r: 255, g: 255, b: 255 } });
            output = await pipeline.jpeg({ quality, mozjpeg: true, chromaSubsampling: '4:2:0' }).toBuffer();
        }
        else if (tgt === 'webp') {
            // WebP 支持透明（保留 alpha），有损编码体积通常远小于 PNG
            output = await pipeline.webp({ quality, effort: 6 }).toBuffer();
        }
        else {
            output = await pipeline.png({ quality, palette: true, colors: 256, effort: 10 }).toBuffer();
        }
    }
    else {
        // 回退库只支持 jpg/png 解码与编码，WebP 必须走 sharp
        if (tgt === 'webp' || src === 'webp')
            throw new Error('WebP 转换依赖 sharp 引擎（当前环境不可用），请先安装 sharp 后重试');
        // 回退：jpeg-js / upng-js
        const decoded = decodeToRgba(fullPath, ext);
        ow = decoded.width;
        oh = decoded.height;
        const { jpeg, UPNG } = loadLibs();
        if (isToJpg) {
            if (!jpeg)
                throw new Error('jpeg-js 库缺失，无法转 JPG');
            const rgba = flattenAlpha(decoded.rgba, ow, oh);
            output = Buffer.from(jpeg.encode({ data: rgba, width: ow, height: oh }, quality).data);
        }
        else {
            if (!UPNG)
                throw new Error('upng-js 库缺失，无法转 PNG');
            output = Buffer.from(UPNG.encode([decoded.rgba], ow, oh, opts.pngColors || 256));
        }
    }
    convertCache.set(fullPath, { output, originalSize: originalBuf.length, oldExt: src, newExt: tgt });
    const result = {
        ok: true,
        engine: sharp ? 'convert' : 'convert-fallback',
        quality,
        originalDataUrl: 'data:' + mimeOf(src) + ';base64,' + originalBuf.toString('base64'),
        compressedDataUrl: 'data:' + mimeOf(tgt) + ';base64,' + output.toString('base64'),
        originalSize: originalBuf.length,
        compressedSize: output.length,
        saveSize: originalBuf.length - output.length,
        originalWidth: ow,
        originalHeight: oh,
        newWidth: ow,
        newHeight: oh,
    };
    console.log(`[ImageCompressor] 转格式预览完成: .${src} → .${tgt}, ${(originalBuf.length / 1024).toFixed(1)} KB → ${(output.length / 1024).toFixed(1)} KB`);
    return result;
}
/**
 * 转格式落盘共用动作：写新文件 + .meta 改名保留 uuid + 删除旧文件，返回新路径
 * （.meta 保留 uuid，Cocos 重新导入后场景/预制体引用不丢）
 */
function applyConvertToDisk(fullPath, output, newExt) {
    const dir = (0, path_1.dirname)(fullPath);
    const base = (0, path_1.basename)(fullPath, '.' + (0, path_1.basename)(fullPath).split('.').pop());
    const newPath = (0, path_1.join)(dir, base + '.' + newExt);
    if ((0, fs_extra_1.existsSync)(newPath)) {
        throw new Error(`目标文件已存在，不能覆盖: ${newPath}`);
    }
    // 1. 写入新文件
    (0, fs_extra_1.writeFileSync)(newPath, output);
    // 2. .meta 改名（保留 uuid，引用不丢）
    const oldMeta = fullPath + '.meta';
    const newMeta = newPath + '.meta';
    if ((0, fs_extra_1.existsSync)(oldMeta)) {
        (0, fs_extra_1.renameSync)(oldMeta, newMeta);
        console.log(`[ImageCompressor] .meta 已改名保留 uuid: ${(0, path_1.basename)(oldMeta)} → ${(0, path_1.basename)(newMeta)}`);
    }
    // 3. 删除旧文件
    if (newPath !== fullPath) {
        (0, fs_extra_1.unlinkSync)(fullPath);
    }
    return newPath;
}
/**
 * 确认转格式：写入新扩展名文件 + .meta 改名保留 uuid + 删除旧文件
 */
function confirmConvertImage(fullPath) {
    const cached = convertCache.get(fullPath);
    if (!cached) {
        throw new Error('未找到转格式预览结果，请先预览');
    }
    // 魔数防御：输出内容必须真的是目标格式
    if (!looksLike(cached.newExt, cached.output)) {
        throw new Error(`转格式输出与目标格式 .${cached.newExt} 不一致，已拒绝写入`);
    }
    const newPath = applyConvertToDisk(fullPath, cached.output, cached.newExt);
    convertCache.delete(fullPath);
    previewCache.delete(fullPath);
    decodeCache.clear();
    console.log(`[ImageCompressor] 转格式完成: ${(0, path_1.basename)(fullPath)} → ${(0, path_1.basename)(newPath)} (${(cached.originalSize / 1024).toFixed(1)} KB → ${(cached.output.length / 1024).toFixed(1)} KB)`);
    return {
        ok: true,
        newPath,
        originalSize: cached.originalSize,
        compressedSize: cached.output.length,
        saveSize: cached.originalSize - cached.output.length,
    };
}
/**
 * 实测压缩：压到内存，返回真实压缩后大小（不写文件）
 */
function testCompressImage(fullPath, ext, options) {
    const opts = options || {};
    const quality = opts.quality || 75;
    const pngColors = opts.pngColors || 256;
    if (!TESTABLE_EXTS.includes(ext)) {
        throw new Error('该格式暂不支持实测压缩: ' + ext);
    }
    const { jpeg, UPNG } = loadLibs();
    const input = (0, fs_extra_1.readFileSync)(fullPath);
    const originalSize = input.length;
    console.log(`[ImageCompressor] 实测压缩开始: ${fullPath} (${(originalSize / 1024).toFixed(1)} KB)`);
    let output;
    if (ext === 'jpg' || ext === 'jpeg') {
        if (!jpeg)
            throw new Error('jpeg-js 库缺失，无法压缩 JPG');
        const decoded = jpeg.decode(input, { useTArray: true, formatAsRGBA: true });
        output = Buffer.from(jpeg.encode(decoded, quality).data);
    }
    else {
        if (!UPNG)
            throw new Error('upng-js 库缺失，无法压缩 PNG');
        const img = UPNG.decode(input);
        const rgba = UPNG.toRGBA8(img)[0];
        output = Buffer.from(UPNG.encode([rgba], img.width, img.height, pngColors));
    }
    const compressedSize = output.length;
    const result = {
        ok: true,
        originalSize,
        compressedSize,
        saveSize: originalSize - compressedSize,
        ratio: originalSize > 0 ? Math.round((1 - compressedSize / originalSize) * 100) : 0,
    };
    console.log(`[ImageCompressor] 实测压缩完成: ${(originalSize / 1024).toFixed(1)} KB → ${(compressedSize / 1024).toFixed(1)} KB (节省 ${result.ratio}%)`);
    if (compressedSize >= originalSize) {
        console.warn('[ImageCompressor] 压缩后体积未减小，实际写回时会跳过');
    }
    return result;
}
/**
 * 实际压缩并写回文件（压缩后更大则跳过）
 */
function compressImageInPlace(fullPath, ext, options) {
    const result = testCompressImage(fullPath, ext, options);
    if (result.compressedSize >= result.originalSize) {
        return {
            ok: false,
            skipped: true,
            msg: '压缩后体积未减小，已跳过（原始 ' + (result.originalSize / 1024).toFixed(1) + ' KB）',
            originalSize: result.originalSize,
            compressedSize: result.originalSize,
            saveSize: 0,
        };
    }
    // 重新压缩并写回（复用实测逻辑，简单起见再压一次）
    const opts = options || {};
    const quality = opts.quality || 75;
    const pngColors = opts.pngColors || 256;
    const { jpeg, UPNG } = loadLibs();
    const input = (0, fs_extra_1.readFileSync)(fullPath);
    let output;
    if (ext === 'jpg' || ext === 'jpeg') {
        const decoded = jpeg.decode(input, { useTArray: true, formatAsRGBA: true });
        output = Buffer.from(jpeg.encode(decoded, quality).data);
    }
    else {
        const img = UPNG.decode(input);
        const rgba = UPNG.toRGBA8(img)[0];
        output = Buffer.from(UPNG.encode([rgba], img.width, img.height, pngColors));
    }
    (0, fs_extra_1.writeFileSync)(fullPath, output);
    console.log(`[ImageCompressor] 已写回压缩文件: ${fullPath} (${(result.originalSize / 1024).toFixed(1)} KB → ${(output.length / 1024).toFixed(1)} KB)`);
    return {
        ok: true,
        skipped: false,
        msg: '压缩完成，节省 ' + ((result.originalSize - output.length) / 1024).toFixed(1) + ' KB',
        originalSize: result.originalSize,
        compressedSize: output.length,
        saveSize: result.originalSize - output.length,
    };
}
/**
 * 一键批量压缩（默认策略）：png/jpg/webp 均按「原格式」重编码（mozjpeg/PNG 量化/webp，自动降质寻优），
 * 压后无收益则跳过不写文件。先压好源图，导出构建时 super-html 再统一转 WebP，两层压缩叠加包体更小。
 * 与预览压缩同一套编码逻辑，保证批量与单张效果一致；图片无自动备份，需用户自行提交版本库
 */
async function compressToDefault(fullPath, ext, options) {
    const opts = options || {};
    assertCompressibleImage(fullPath, ext);
    const originalBuf = (0, fs_extra_1.readFileSync)(fullPath);
    const originalSize = originalBuf.length;
    console.log(`[ImageCompressor] 一键压缩开始: ${fullPath} (${(originalSize / 1024).toFixed(1)} KB)`);
    let output;
    const sharp = getSharp();
    if (sharp) {
        const encoded = await sharpEncodeWithSearch(originalBuf, ext, 0, opts.quality || 75);
        output = encoded.output;
    }
    else {
        // 回退：jpeg-js/upng（不缩放，只重编码）
        const { jpeg, UPNG } = loadLibs();
        const decoded = decodeToRgba(fullPath, ext);
        if (ext === 'jpg' || ext === 'jpeg') {
            if (!jpeg)
                throw new Error('jpeg-js 库缺失，无法压缩 JPG');
            output = Buffer.from(jpeg.encode({ data: decoded.rgba, width: decoded.width, height: decoded.height }, opts.quality || 75).data);
        }
        else {
            if (!UPNG)
                throw new Error('upng-js 库缺失，无法压缩 PNG');
            output = Buffer.from(UPNG.encode([decoded.rgba], decoded.width, decoded.height, opts.pngColors || 256));
        }
    }
    // 压后没变小（或变大）就不写，避免白改文件时间戳/毁图
    if (output.length >= originalSize) {
        console.log(`[ImageCompressor] 一键压缩跳过（无收益）: ${fullPath} (${(originalSize / 1024).toFixed(1)} KB → ${(output.length / 1024).toFixed(1)} KB)`);
        return {
            ok: false,
            skipped: true,
            msg: '压缩后体积未减小，已跳过',
            originalSize,
            compressedSize: originalSize,
            saveSize: 0,
        };
    }
    // 写入前魔数防御：输出内容必须与目标格式一致
    if (!looksLike(ext, output)) {
        throw new Error(`拒绝写入：压缩结果与目标文件类型 .${ext} 不一致: ${fullPath}`);
    }
    (0, fs_extra_1.writeFileSync)(fullPath, output);
    decodeCache.clear();
    previewCache.delete(fullPath);
    console.log(`[ImageCompressor] 一键压缩完成: ${fullPath} (${(originalSize / 1024).toFixed(1)} KB → ${(output.length / 1024).toFixed(1)} KB)`);
    return {
        ok: true,
        skipped: false,
        msg: '压缩完成',
        originalSize,
        compressedSize: output.length,
        saveSize: originalSize - output.length,
    };
}
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiaW1hZ2VDb21wcmVzc29yLmpzIiwic291cmNlUm9vdCI6IiIsInNvdXJjZXMiOlsiLi4vLi4vc291cmNlL2FuYWx5c2lzL2ltYWdlQ29tcHJlc3Nvci50cyJdLCJuYW1lcyI6W10sIm1hcHBpbmdzIjoiOztBQStJQSxrREFpRUM7QUFNRCxnREFzQkM7QUEwREQsMENBd0RDO0FBa0JELHNEQTRDQztBQVNELG9EQXVCQztBQW1CRCx3Q0FnRUM7QUFnQ0Qsa0RBcUJDO0FBS0QsOENBb0NDO0FBS0Qsb0RBc0NDO0FBT0QsOENBc0RDO0FBcnRCRCx1Q0FBcUc7QUFDckcsK0JBQXdEO0FBRXhEOzs7Ozs7O0dBT0c7QUFFSCxnQkFBZ0I7QUFDaEIsTUFBTSxlQUFlLEdBQUcsQ0FBQyxNQUFNLEVBQUUsS0FBSyxFQUFFLEtBQUssRUFBRSxLQUFLLEVBQUUsTUFBTSxFQUFFLEtBQUssRUFBRSxNQUFNLENBQUMsQ0FBQztBQUM3RSx1QkFBdUI7QUFDdkIsTUFBTSxhQUFhLEdBQUcsQ0FBQyxLQUFLLEVBQUUsTUFBTSxFQUFFLEtBQUssRUFBRSxNQUFNLENBQUMsQ0FBQztBQUNyRCxZQUFZO0FBQ1osTUFBTSxVQUFVLEdBQUcsQ0FBQyxLQUFLLEVBQUUsTUFBTSxFQUFFLEtBQUssRUFBRSxNQUFNLEVBQUUsS0FBSyxFQUFFLEtBQUssQ0FBQyxDQUFDO0FBRWhFLGdDQUFnQztBQUNoQyxTQUFTLFNBQVMsQ0FBQyxHQUFXLEVBQUUsR0FBVztJQUN2QyxJQUFJLENBQUMsR0FBRyxJQUFJLEdBQUcsQ0FBQyxNQUFNLEdBQUcsRUFBRTtRQUFFLE9BQU8sS0FBSyxDQUFDO0lBQzFDLElBQUksR0FBRyxLQUFLLEtBQUs7UUFBRSxPQUFPLEdBQUcsQ0FBQyxDQUFDLENBQUMsS0FBSyxJQUFJLElBQUksR0FBRyxDQUFDLENBQUMsQ0FBQyxLQUFLLElBQUksSUFBSSxHQUFHLENBQUMsQ0FBQyxDQUFDLEtBQUssSUFBSSxJQUFJLEdBQUcsQ0FBQyxDQUFDLENBQUMsS0FBSyxJQUFJLENBQUM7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QUUsR0FBRyxHQUFHLENBQUMsRUFBRSxDQUFDLEVBQUUsRUFBRSxHQUFHLEdBQUcsQ0FBQyxFQUFFLENBQUMsQ0FBQztnQkFDN0QsS0FBSyxHQUFHLENBQUMsR0FBRyxDQUFDLENBQUMsQ0FBQyxFQUFFLEdBQUcsSUFBSSxDQUFDLElBQUksQ0FBQyxDQUFDLEdBQUcsRUFBRSxDQUFDLENBQUM7Z0JBQ3RDLE1BQU0sR0FBRyxDQUFDLEdBQUcsQ0FBQyxDQUFDLENBQUMsRUFBRSxHQUFHLElBQUksQ0FBQyxJQUFJLEVBQUUsQ0FBQyxHQUFHLENBQUMsRUFBRSxJQUFJLENBQUMsQ0FBQyxHQUFHLENBQUMsQ0FBQyxFQUFFLEdBQUcsSUFBSSxDQUFDLElBQUksQ0FBQyxDQUFDLENBQUMsQ0FBQztZQUN4RSxDQUFDO2lCQUNJLElBQUksR0FBRyxLQUFLLE1BQU0sRUFBRSxDQUFDO2dCQUN0QixLQUFLLEdBQUcsQ0FBQyxHQUFHLEdBQUcsQ0FBQyxVQUFVLENBQUMsRUFBRSxFQUFFLENBQUMsQ0FBQyxDQUFDO2dCQUNsQyxNQUFNLEdBQUcsQ0FBQyxHQUFHLEdBQUcsQ0FBQyxVQUFVLENBQUMsRUFBRSxFQUFFLENBQUMsQ0FBQyxDQUFDO1lBQ3ZDLENBQUM7UUFDTCxDQUFDO1FBQ0QsSUFBSSxLQUFLLEdBQUcsQ0FBQyxJQUFJLE1BQU0sR0FBRyxDQUFDLEVBQUUsQ0FBQztZQUMxQixPQUFPLEVBQUUsS0FBSyxFQUFFLE1BQU0sRUFBRSxDQUFDO1FBQzdCLENBQUM7UUFDRCxPQUFPLEVBQUUsS0FBSyxFQUFFLENBQUMsRUFBRSxNQUFNLEVBQUUsQ0FBQyxFQUFFLENBQUM7SUFDbkMsQ0FBQztJQUNELE9BQU8sQ0FBQyxFQUFFLENBQUM7UUFDUCxPQUFPLENBQUMsSUFBSSxDQUFDLDRCQUE0QixFQUFFLFFBQVEsRUFBRSxDQUFDLENBQUMsQ0FBQztRQUN4RCxPQUFPLEVBQUUsS0FBSyxFQUFFLENBQUMsRUFBRSxNQUFNLEVBQUUsQ0FBQyxFQUFFLENBQUM7SUFDbkMsQ0FBQztBQUNMLENBQUM7QUFFRDs7O0dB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QUFDMUMsU0FBUyxZQUFZLENBQUMsSUFBWSxFQUFFLENBQVMsRUFBRSxDQUFTO0lBQ3BELE1BQU0sR0FBRyxHQUFHLE1BQU0sQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDLENBQUM7SUFDOUIsS0FBSyxJQUFJLENBQUMsR0FBRyxDQUFDLEVBQUUsQ0FBQyxHQUFHLENBQUMsR0FBRyxDQUFDLEVBQUUsQ0FBQyxFQUFFLEVBQUUsQ0FBQztRQUM3QixNQUFNLENBQUMsR0FBRyxHQUFHLENBQUMsQ0FBQyxHQUFHLENBQUMsR0FBRyxDQUFDLENBQUMsR0FBRyxHQUFHLENBQUM7UUFDL0IsSUFBSSxDQUFDLElBQUksQ0FBQztZQUFFLFNBQVM7UUFDckIsR0FBRyxDQUFDLENBQUMsR0FBRyxDQUFDLENBQUMsR0FBRyxJQUFJLENBQUMsS0FBSyxDQUFDLEdBQUcsQ0FBQyxDQUFDLEdBQUcsQ0FBQyxDQUFDLEdBQUcsQ0FBQyxHQUFHLEdBQUcsR0FBRyxDQUFDLENBQUMsR0FBRyxDQUFDLENBQUMsQ0FBQyxDQUFDO1FBQ3hELEdBQUcsQ0FBQyxDQUFDLEdBQUcsQ0FBQyxHQUFHLENBQUMsQ0FBQyxHQUFHLElBQUksQ0FBQyxLQUFLLENBQUMsR0FBRyxDQUFDLENBQUMsR0FBRyxDQUFDLEdBQUcsQ0FBQyxDQUFDLEdBQUcsQ0FBQyxHQUFHLEdBQUcsR0FBRyxDQUFDLENBQUMsR0FBRyxDQUFDLENBQUMsQ0FBQyxDQUFDO1FBQ2hFLEdBQUcsQ0FBQyxDQUFDLEdBQUcsQ0FBQyxHQUFHLENBQUMsQ0FBQyxHQUFHLElBQUksQ0FBQyxLQUFLLENBQUMsR0FBRyxDQUFDLENBQUMsR0FBRyxDQUFDLEdBQUcsQ0FBQyxDQUFDLEdBQUcsQ0FBQyxHQUFHLEdBQUcsR0FBRyxDQUFDLENBQUMsR0FBRyxDQUFDLENBQUMsQ0FBQyxDQUFDO1FBQ2hFLEdBQUcsQ0FBQyxDQUFDLEdBQUcsQ0FBQyxHQUFHLENBQUMsQ0FBQyxHQUFHLEdBQUcsQ0FBQztJQUN6QixDQUFDO0lBQ0QsT0FBTyxHQUFHLENBQUM7QUFDZixDQUFDO0FBRUQ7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QUMxQixNQUFNLElBQUksS0FBSyxDQUFDLHFCQUFxQixHQUFHLFNBQVMsUUFBUSxFQUFFLENBQUMsQ0FBQztJQUNqRSxDQUFDO0lBQ0QsSUFBQSx3QkFBYSxFQUFDLFFBQVEsRUFBRSxNQUFNLENBQUMsQ0FBQztJQUNoQyxXQUFXLENBQUMsS0FBSyxFQUFFLENBQUM7SUFDcEIsWUFBWSxDQUFDLE1BQU0sQ0FBQyxRQUFRLENBQUMsQ0FBQztJQUM5QixPQUFPLENBQUMsR0FBRyxDQUFDLDZCQUE2QixRQUFRLEtBQUssQ0FBQyxZQUFZLEdBQUcsSUFBSSxDQUFDLENBQUMsT0FBTyxDQUFDLENBQUMsQ0FBQyxTQUFTLENBQUMsTUFBTSxDQUFDLE1BQU0sR0FBRyxJQUFJLENBQUMsQ0FBQyxPQUFPLENBQUMsQ0FBQyxDQUFDLE1BQU0sQ0FBQyxDQUFDO0lBQ3hJLE9BQU87UUFDSCxFQUFFLEVBQUUsSUFBSTtRQUNSLE9BQU8sRUFBRSxLQUFLO1FBQ2QsR0FBRyxFQUFFLE1BQU07UUFDWCxZQUFZO1FBQ1osY0FBYyxFQUFFLE1BQU0sQ0FBQyxNQUFNO1FBQzdCLFFBQVEsRUFBRSxZQUFZLEdBQUcsTUFBTSxDQUFDLE1BQU07S0FDekMsQ0FBQztBQUNOLENBQUMiLCJzb3VyY2VzQ29udGVudCI6WyJpbXBvcnQgeyByZWFkRmlsZVN5bmMsIHdyaXRlRmlsZVN5bmMsIHN0YXRTeW5jLCBleGlzdHNTeW5jLCByZW5hbWVTeW5jLCB1bmxpbmtTeW5jIH0gZnJvbSAnZnMtZXh0cmEnO1xyXG5pbXBvcnQgeyBleHRuYW1lLCBiYXNlbmFtZSwgZGlybmFtZSwgam9pbiB9IGZyb20gJ3BhdGgnO1xyXG5cclxuLyoqXHJcbiAqIOWbvueJh+WOi+e8qeaooeWdl1xyXG4gKiAtIG1lYXN1cmVDb21wcmVzc2VkU2l6ZTog5a6e5rWL5Y6L57yp77yI5YiX6KGo55So77yMcG5nL2pwZyDmjInovawgV2ViUCDlj6PlvoTvvIlcclxuICogLSBjb21wcmVzc0ltYWdlSW5QbGFjZTog5a6e6ZmF5Y6L57yp5bm25YaZ5Zue5paH5Lu2XHJcbiAqIC0gcHJldmlld0NvbXByZXNzIC8gY29uZmlybUNvbXByZXNzSW1hZ2U6IOmihOiniC3noa7orqTkuKTmraXlvI/ljovnvKnvvIjpnaLmnb/nlKjnmoTpgqPlpZfvvIlcclxuICpcclxuICog5LyY5YWI55SoIHNoYXJw77yIbW96anBlZyArIGxpYmltYWdlcXVhbnTvvIzmlYjmnpzlr7nmoIcgVGlueVBOR++8ie+8jOS4jeWPr+eUqOaXtuWbnumAgCBqcGVnLWpzIC8gdXBuZy1qc1xyXG4gKi9cclxuXHJcbi8vIOW3suaYr+WOi+e8qee6ueeQhuagvOW8j++8jOaXoOmcgOWGjeWOi1xyXG5jb25zdCBDT01QUkVTU0VEX0VYVFMgPSBbJ2FzdGMnLCAncHZyJywgJ3BrbScsICdldGMnLCAnZXRjMicsICdrdHgnLCAna3R4MiddO1xyXG4vLyDlj6/lrp7mtYvljovnvKnnmoTmoLzlvI/vvIhzaGFycCDog73or7vog73lhpnvvIlcclxuY29uc3QgVEVTVEFCTEVfRVhUUyA9IFsnanBnJywgJ2pwZWcnLCAncG5nJywgJ3dlYnAnXTtcclxuLy8g5Y+v55Sf5oiQ57yp55Wl5Zu+55qE5qC85byPXHJcbmNvbnN0IFRIVU1CX0VYVFMgPSBbJ2pwZycsICdqcGVnJywgJ3BuZycsICd3ZWJwJywgJ2dpZicsICdibXAnXTtcclxuXHJcbi8qKiDmlofku7blpLTprZTmlbDliKTlrprvvIznlKjkuo7noa7orqTigJznm67moIfmlofku7bnnJ/nmoTmmK/ov5nkuKrmoLzlvI/igJ0gKi9cclxuZnVuY3Rpb24gbG9va3NMaWtlKGV4dDogc3RyaW5nLCBidWY6IEJ1ZmZlcik6IGJvb2xlYW4ge1xyXG4gICAgaWYgKCFidWYgfHwgYnVmLmxlbmd0aCA8IDEyKSByZXR1cm4gZmFsc2U7XHJcbiAgICBpZiAoZXh0ID09PSAncG5nJykgcmV0dXJuIGJ1ZlswXSA9PT0gMHg4OSAmJiBidWZbMV0gPT09IDB4NTAgJiYgYnVmWzJdID09PSAweDRFICYmIGJ1ZlszXSA9PT0gMHg0NztcclxuICAgIGlmIChleHQgPT09ICdqcGcnIHx8IGV4dCA9PT0gJ2pwZWcnKSByZXR1cm4gYnVmWzBdID09PSAweEZGICYmIGJ1ZlsxXSA9PT0gMHhEODtcclxuICAgIGlmIChleHQgPT09ICd3ZWJwJykgcmV0dXJuIGJ1Zi50b1N0cmluZygnYXNjaWknLCAwLCA0KSA9PT0gJ1JJRkYnICYmIGJ1Zi50b1N0cmluZygnYXNjaWknLCA4LCAxMikgPT09ICdXRUJQJztcclxuICAgIHJldHVybiBmYWxzZTtcclxufVxyXG5cclxuLyoqXHJcbiAqIOWGmeWFpeWJjee9ruajgOafpe+8muebruagh+aWh+S7tuW/hemhu+S4juS6p+eJqeWQjOexu+Wei+OAgeS4lOWGheWuueehruWunuaYr+ivpeagvOW8j+OAglxyXG4gKiDlrZDotYTkuqfvvIjlpoIgRkJYIOWGheW1jOi0tOWbvu+8ieeahCBwcm9qZWN0UGF0aCDkvJrmjIflkJHniLbotYTkuqfvvIzkuI3mi6bkvY/lsLHkvJrmioogUE5HIOWGmei/myAuZmJ4IOaKiuaooeWei+avgeaOiVxyXG4gKi9cclxuZnVuY3Rpb24gYXNzZXJ0Q29tcHJlc3NpYmxlSW1hZ2UodGFyZ2V0UGF0aDogc3RyaW5nLCBleHQ6IHN0cmluZyk6IHZvaWQge1xyXG4gICAgaWYgKCFURVNUQUJMRV9FWFRTLmluY2x1ZGVzKGV4dCkpIHtcclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ+ivpeagvOW8j+aaguS4jeaUr+aMgeWOi+e8qTogJyArIGV4dCk7XHJcbiAgICB9XHJcbiAgICBjb25zdCB0YXJnZXRFeHQgPSBleHRuYW1lKHRhcmdldFBhdGgpLnNsaWNlKDEpLnRvTG93ZXJDYXNlKCk7XHJcbiAgICBpZiAodGFyZ2V0RXh0ICE9PSBleHQpIHtcclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoYOaLkue7neWOi+e8qe+8muaehOW7uuS6p+eJqeaYryAuJHtleHR977yM5L2G5pig5bCE5Yiw55qE5rqQ5paH5Lu25pivIC4ke3RhcmdldEV4dCB8fCAnPyd977yI5a2Q6LWE5LqnL+WGheW1jOi1hOa6kO+8jOWmgiBGQlgg5YaF5bWM6LS05Zu+77yJ77yM5pu/5o2i5a6D5Lya56C05Z2P5Y6f6LWE5LqnYCk7XHJcbiAgICB9XHJcbiAgICBpZiAoIWxvb2tzTGlrZShleHQsIHJlYWRGaWxlU3luYyh0YXJnZXRQYXRoKSkpIHtcclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoYOaLkue7neWOi+e8qe+8muebruagh+aWh+S7tuWGheWuueS4jeaYryAuJHtleHR977yM57G75Z6L5qCH6K6w5LiN5Y+v5L+hOiAke3RhcmdldFBhdGh9YCk7XHJcbiAgICB9XHJcbn1cclxuXHJcbmZ1bmN0aW9uIG1pbWVPZihleHQ6IHN0cmluZyk6IHN0cmluZyB7XHJcbiAgICBpZiAoZXh0ID09PSAnanBnJyB8fCBleHQgPT09ICdqcGVnJykgcmV0dXJuICdpbWFnZS9qcGVnJztcclxuICAgIGlmIChleHQgPT09ICd3ZWJwJykgcmV0dXJuICdpbWFnZS93ZWJwJztcclxuICAgIHJldHVybiAnaW1hZ2UvcG5nJztcclxufVxyXG5cclxuZXhwb3J0IGludGVyZmFjZSBJbWFnZUZpbGVMaWtlIHtcclxuICAgIGV4dDogc3RyaW5nO1xyXG4gICAgc2l6ZTogbnVtYmVyO1xyXG59XHJcblxyXG5leHBvcnQgaW50ZXJmYWNlIENvbXByZXNzT3B0aW9ucyB7XHJcbiAgICBxdWFsaXR5PzogbnVtYmVyO1xyXG4gICAgcG5nQ29sb3JzPzogbnVtYmVyO1xyXG59XHJcblxyXG5leHBvcnQgaW50ZXJmYWNlIENvbXByZXNzUmVzdWx0IHtcclxuICAgIG9rOiBib29sZWFuO1xyXG4gICAgc2tpcHBlZD86IGJvb2xlYW47XHJcbiAgICBtc2c/OiBzdHJpbmc7XHJcbiAgICBvcmlnaW5hbFNpemU6IG51bWJlcjtcclxuICAgIGNvbXByZXNzZWRTaXplOiBudW1iZXI7XHJcbiAgICBzYXZlU2l6ZTogbnVtYmVyO1xyXG4gICAgcmF0aW8/OiBudW1iZXI7XHJcbiAgICBuZXdQYXRoPzogc3RyaW5nOyAgIC8vIOi9rOagvOW8j+aIkOWKn+aXtui/lOWbnuaWsOaWh+S7tui3r+W+hO+8iOmdouadv+WQjOatpeWIl+ihqOeUqO+8iVxyXG4gICAgbmV3RXh0Pzogc3RyaW5nO1xyXG59XHJcblxyXG5leHBvcnQgaW50ZXJmYWNlIFJlc29sdXRpb24ge1xyXG4gICAgd2lkdGg6IG51bWJlcjtcclxuICAgIGhlaWdodDogbnVtYmVyO1xyXG59XHJcblxyXG5leHBvcnQgaW50ZXJmYWNlIFByZXZpZXdSZXN1bHQge1xyXG4gICAgb2s6IGJvb2xlYW47XHJcbiAgICBlbmdpbmU6IHN0cmluZztcclxuICAgIHF1YWxpdHk6IG51bWJlcjtcclxuICAgIG9yaWdpbmFsRGF0YVVybDogc3RyaW5nO1xyXG4gICAgY29tcHJlc3NlZERhdGFVcmw6IHN0cmluZztcclxuICAgIG9yaWdpbmFsU2l6ZTogbnVtYmVyO1xyXG4gICAgY29tcHJlc3NlZFNpemU6IG51bWJlcjtcclxuICAgIHNhdmVTaXplOiBudW1iZXI7XHJcbiAgICBvcmlnaW5hbFdpZHRoOiBudW1iZXI7XHJcbiAgICBvcmlnaW5hbEhlaWdodDogbnVtYmVyO1xyXG4gICAgbmV3V2lkdGg6IG51bWJlcjtcclxuICAgIG5ld0hlaWdodDogbnVtYmVyO1xyXG59XHJcblxyXG5mdW5jdGlvbiBsb2FkTGlicygpOiB7IGpwZWc6IGFueTsgVVBORzogYW55IH0ge1xyXG4gICAgbGV0IGpwZWc6IGFueSA9IG51bGw7XHJcbiAgICBsZXQgVVBORzogYW55ID0gbnVsbDtcclxuICAgIHRyeSB7IGpwZWcgPSByZXF1aXJlKCdqcGVnLWpzJyk7IH0gY2F0Y2ggKGUpIHsgY29uc29sZS53YXJuKCdbSW1hZ2VDb21wcmVzc29yXSBqcGVnLWpzIOS4jeWPr+eUqDonLCBlKTsgfVxyXG4gICAgdHJ5IHsgVVBORyA9IHJlcXVpcmUoJ3VwbmctanMnKTsgfSBjYXRjaCAoZSkgeyBjb25zb2xlLndhcm4oJ1tJbWFnZUNvbXByZXNzb3JdIHVwbmctanMg5LiN5Y+v55SoOicsIGUpOyB9XHJcbiAgICByZXR1cm4geyBqcGVnLCBVUE5HIH07XHJcbn1cclxuXHJcbi8vIHNoYXJw77yIbW96anBlZyArIGxpYmltYWdlcXVhbnTvvIzljovnvKnmlYjmnpzlr7nmoIcgVGlueVBOR++8ie+8jOS4jeWPr+eUqOaXtuWbnumAgCBqcGVnLWpzL3VwbmdcclxubGV0IHNoYXJwTGliOiBhbnk7XHJcbmZ1bmN0aW9uIGdldFNoYXJwKCk6IGFueSB7XHJcbiAgICBpZiAoc2hhcnBMaWIgIT09IHVuZGVmaW5lZCkgcmV0dXJuIHNoYXJwTGliO1xyXG4gICAgdHJ5IHtcclxuICAgICAgICBzaGFycExpYiA9IHJlcXVpcmUoJ3NoYXJwJyk7XHJcbiAgICAgICAgY29uc29sZS5sb2coJ1tJbWFnZUNvbXByZXNzb3JdIHNoYXJwIOW8leaTjuWKoOi9veaIkOWKn++8iG1vempwZWcg57yW56CB77yJJyk7XHJcbiAgICB9XHJcbiAgICBjYXRjaCAoZSkge1xyXG4gICAgICAgIGNvbnNvbGUud2FybignW0ltYWdlQ29tcHJlc3Nvcl0gc2hhcnAg5LiN5Y+v55So77yM5Zue6YCA5YiwIGpwZWctanMvdXBuZzonLCBlKTtcclxuICAgICAgICBzaGFycExpYiA9IG51bGw7XHJcbiAgICB9XHJcbiAgICByZXR1cm4gc2hhcnBMaWI7XHJcbn1cclxuXHJcbi8qKlxyXG4gKiDnlKggc2hhcnAg57yW56CB77yM6Ieq5Yqo6ZmN6LSo5a+75LyY77ya5LuO5oyH5a6a6LSo6YeP5byA5aeL6YCQ57qn5LiL6LCD77yM55u05Yiw5L2T56ev5bCP5LqO5Y6f5Zu+XHJcbiAqL1xyXG5hc3luYyBmdW5jdGlvbiBzaGFycEVuY29kZVdpdGhTZWFyY2gob3JpZ2luYWxCdWY6IEJ1ZmZlciwgZXh0OiBzdHJpbmcsIG5ld1c6IG51bWJlciwgc3RhcnRRdWFsaXR5OiBudW1iZXIpIHtcclxuICAgIGNvbnN0IHNoYXJwID0gZ2V0U2hhcnAoKTtcclxuICAgIGNvbnN0IGlzSnBnID0gKGV4dCA9PT0gJ2pwZycgfHwgZXh0ID09PSAnanBlZycpO1xyXG4gICAgY29uc3QgcXVhbGl0aWVzID0gaXNKcGcgPyBbc3RhcnRRdWFsaXR5LCA2NSwgNTUsIDQ1LCAzNSwgMjVdIDogW3N0YXJ0UXVhbGl0eSwgNzAsIDYwLCA0NSwgMzBdO1xyXG4gICAgbGV0IGJlc3Q6IHsgb3V0cHV0OiBCdWZmZXI7IHF1YWxpdHk6IG51bWJlciB9IHwgbnVsbCA9IG51bGw7XHJcbiAgICBmb3IgKGNvbnN0IHEgb2YgcXVhbGl0aWVzKSB7XHJcbiAgICAgICAgbGV0IHBpcGVsaW5lID0gc2hhcnAob3JpZ2luYWxCdWYsIHsgZmFpbE9uOiAnbm9uZScgfSk7XHJcbiAgICAgICAgaWYgKG5ld1cpIHBpcGVsaW5lID0gcGlwZWxpbmUucmVzaXplKHsgd2lkdGg6IG5ld1cgfSk7XHJcbiAgICAgICAgLy8g6L6T5Ye65qC85byP6Lef5rqQ5qC85byP5LiA6Ie077yILndlYnAg5Y6L5oiQIC53ZWJw77yJ77yM5LiN5YG35o2i5qC85byPXHJcbiAgICAgICAgY29uc3Qgb3V0cHV0OiBCdWZmZXIgPSBpc0pwZ1xyXG4gICAgICAgICAgICA/IGF3YWl0IHBpcGVsaW5lLmpwZWcoeyBxdWFsaXR5OiBxLCBtb3pqcGVnOiB0cnVlLCBjaHJvbWFTdWJzYW1wbGluZzogJzQ6MjowJyB9KS50b0J1ZmZlcigpXHJcbiAgICAgICAgICAgIDogZXh0ID09PSAnd2VicCdcclxuICAgICAgICAgICAgICAgID8gYXdhaXQgcGlwZWxpbmUud2VicCh7IHF1YWxpdHk6IHEsIGVmZm9ydDogNiB9KS50b0J1ZmZlcigpXHJcbiAgICAgICAgICAgICAgICA6IGF3YWl0IHBpcGVsaW5lLnBuZyh7IHF1YWxpdHk6IHEsIHBhbGV0dGU6IHRydWUsIGNvbG9yczogMjU2LCBlZmZvcnQ6IDEwIH0pLnRvQnVmZmVyKCk7XHJcbiAgICAgICAgaWYgKCFiZXN0IHx8IG91dHB1dC5sZW5ndGggPCBiZXN0Lm91dHB1dC5sZW5ndGgpIGJlc3QgPSB7IG91dHB1dCwgcXVhbGl0eTogcSB9O1xyXG4gICAgICAgIGlmIChvdXRwdXQubGVuZ3RoIDwgb3JpZ2luYWxCdWYubGVuZ3RoKSByZXR1cm4gYmVzdDsgLy8g5bey57uP5q+U5Y6f5Zu+5bCP77yM5YGc5q2i6ZmN6LSoXHJcbiAgICB9XHJcbiAgICByZXR1cm4gYmVzdCE7XHJcbn1cclxuXHJcbi8qKlxyXG4gKiDor7vlj5blm77niYfliIbovqjnjofvvIjlj6rop6PmnpDmlofku7blpLTvvIzkuI3op6PnoIHmlbTlm77vvIlcclxuICog5pSv5oyBIFBORy9KUEcvR0lGL0JNUC9XZWJQXHJcbiAqL1xyXG5leHBvcnQgZnVuY3Rpb24gcmVhZEltYWdlUmVzb2x1dGlvbihmdWxsUGF0aDogc3RyaW5nLCBleHQ6IHN0cmluZyk6IFJlc29sdXRpb24ge1xyXG4gICAgdHJ5IHtcclxuICAgICAgICBjb25zdCBidWYgPSByZWFkRmlsZVN5bmMoZnVsbFBhdGgpO1xyXG4gICAgICAgIGxldCB3aWR0aCA9IDA7XHJcbiAgICAgICAgbGV0IGhlaWdodCA9IDA7XHJcbiAgICAgICAgaWYgKGV4dCA9PT0gJ3BuZycgJiYgYnVmLmxlbmd0aCA+PSAyNCAmJiBidWYucmVhZFVJbnQzMkJFKDApID09PSAweDg5NTA0RTQ3KSB7XHJcbiAgICAgICAgICAgIHdpZHRoID0gYnVmLnJlYWRVSW50MzJCRSgxNik7XHJcbiAgICAgICAgICAgIGhlaWdodCA9IGJ1Zi5yZWFkVUludDMyQkUoMjApO1xyXG4gICAgICAgIH1cclxuICAgICAgICBlbHNlIGlmICgoZXh0ID09PSAnanBnJyB8fCBleHQgPT09ICdqcGVnJykgJiYgYnVmWzBdID09PSAweEZGICYmIGJ1ZlsxXSA9PT0gMHhEOCkge1xyXG4gICAgICAgICAgICBsZXQgb2Zmc2V0ID0gMjtcclxuICAgICAgICAgICAgd2hpbGUgKG9mZnNldCArIDkgPCBidWYubGVuZ3RoKSB7XHJcbiAgICAgICAgICAgICAgICBpZiAoYnVmW29mZnNldF0gIT09IDB4RkYpIHtcclxuICAgICAgICAgICAgICAgICAgICBvZmZzZXQrKztcclxuICAgICAgICAgICAgICAgICAgICBjb250aW51ZTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIGNvbnN0IG1hcmtlciA9IGJ1ZltvZmZzZXQgKyAxXTtcclxuICAgICAgICAgICAgICAgIC8vIFNPRjB+U09GMTUg5bin5aS077yI5o6S6ZmkIERIVC9KUEcvREFD77yJXHJcbiAgICAgICAgICAgICAgICBpZiAobWFya2VyID49IDB4QzAgJiYgbWFya2VyIDw9IDB4Q0YgJiYgbWFya2VyICE9PSAweEM0ICYmIG1hcmtlciAhPT0gMHhDOCAmJiBtYXJrZXIgIT09IDB4Q0MpIHtcclxuICAgICAgICAgICAgICAgICAgICBoZWlnaHQgPSBidWYucmVhZFVJbnQxNkJFKG9mZnNldCArIDUpO1xyXG4gICAgICAgICAgICAgICAgICAgIHdpZHRoID0gYnVmLnJlYWRVSW50MTZCRShvZmZzZXQgKyA3KTtcclxuICAgICAgICAgICAgICAgICAgICBicmVhaztcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIGlmIChtYXJrZXIgPT09IDB4RDggfHwgbWFya2VyID09PSAweDAxIHx8IChtYXJrZXIgPj0gMHhEMCAmJiBtYXJrZXIgPD0gMHhEOSkpIHtcclxuICAgICAgICAgICAgICAgICAgICBvZmZzZXQgKz0gMjtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIGVsc2Uge1xyXG4gICAgICAgICAgICAgICAgICAgIGNvbnN0IHNlZ0xlbiA9IGJ1Zi5yZWFkVUludDE2QkUob2Zmc2V0ICsgMik7XHJcbiAgICAgICAgICAgICAgICAgICAgb2Zmc2V0ICs9IDIgKyBzZWdMZW47XHJcbiAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICB9XHJcbiAgICAgICAgZWxzZSBpZiAoZXh0ID09PSAnZ2lmJyAmJiBidWYubGVuZ3RoID49IDEwKSB7XHJcbiAgICAgICAgICAgIHdpZHRoID0gYnVmLnJlYWRVSW50MTZMRSg2KTtcclxuICAgICAgICAgICAgaGVpZ2h0ID0gYnVmLnJlYWRVSW50MTZMRSg4KTtcclxuICAgICAgICB9XHJcbiAgICAgICAgZWxzZSBpZiAoZXh0ID09PSAnYm1wJyAmJiBidWYubGVuZ3RoID49IDI2KSB7XHJcbiAgICAgICAgICAgIHdpZHRoID0gYnVmLnJlYWRJbnQzMkxFKDE4KTtcclxuICAgICAgICAgICAgaGVpZ2h0ID0gTWF0aC5hYnMoYnVmLnJlYWRJbnQzMkxFKDIyKSk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGVsc2UgaWYgKGV4dCA9PT0gJ3dlYnAnICYmIGJ1Zi5sZW5ndGggPj0gMzAgJiYgYnVmLnRvU3RyaW5nKCdhc2NpaScsIDAsIDQpID09PSAnUklGRicgJiYgYnVmLnRvU3RyaW5nKCdhc2NpaScsIDgsIDEyKSA9PT0gJ1dFQlAnKSB7XHJcbiAgICAgICAgICAgIGNvbnN0IGZtdCA9IGJ1Zi50b1N0cmluZygnYXNjaWknLCAxMiwgMTYpO1xyXG4gICAgICAgICAgICBpZiAoZm10ID09PSAnVlA4ICcpIHtcclxuICAgICAgICAgICAgICAgIHdpZHRoID0gYnVmLnJlYWRVSW50MTZMRSgyNikgJiAweDNGRkY7XHJcbiAgICAgICAgICAgICAgICBoZWlnaHQgPSBidWYucmVhZFVJbnQxNkxFKDI4KSAmIDB4M0ZGRjtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBlbHNlIGlmIChmbXQgPT09ICdWUDhMJykge1xyXG4gICAgICAgICAgICAgICAgY29uc3QgYjAgPSBidWZbMjFdLCBiMSA9IGJ1ZlsyMl0sIGIyID0gYnVmWzIzXSwgYjMgPSBidWZbMjRdO1xyXG4gICAgICAgICAgICAgICAgd2lkdGggPSAxICsgKCgoYjEgJiAweDNGKSA8PCA4KSB8IGIwKTtcclxuICAgICAgICAgICAgICAgIGhlaWdodCA9IDEgKyAoKChiMyAmIDB4MEYpIDw8IDEwKSB8IChiMiA8PCAyKSB8ICgoYjEgJiAweEMwKSA+PiA2KSk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgZWxzZSBpZiAoZm10ID09PSAnVlA4WCcpIHtcclxuICAgICAgICAgICAgICAgIHdpZHRoID0gMSArIGJ1Zi5yZWFkVUludExFKDI0LCAzKTtcclxuICAgICAgICAgICAgICAgIGhlaWdodCA9IDEgKyBidWYucmVhZFVJbnRMRSgyNywgMyk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICB9XHJcbiAgICAgICAgaWYgKHdpZHRoID4gMCAmJiBoZWlnaHQgPiAwKSB7XHJcbiAgICAgICAgICAgIHJldHVybiB7IHdpZHRoLCBoZWlnaHQgfTtcclxuICAgICAgICB9XHJcbiAgICAgICAgcmV0dXJuIHsgd2lkdGg6IDAsIGhlaWdodDogMCB9O1xyXG4gICAgfVxyXG4gICAgY2F0Y2ggKGUpIHtcclxuICAgICAgICBjb25zb2xlLndhcm4oJ1tJbWFnZUNvbXByZXNzb3JdIOivu+WPluWIhui+qOeOh+Wksei0pTonLCBmdWxsUGF0aCwgZSk7XHJcbiAgICAgICAgcmV0dXJuIHsgd2lkdGg6IDAsIGhlaWdodDogMCB9O1xyXG4gICAgfVxyXG59XHJcblxyXG4vKipcclxuICog57yp55Wl5Zu+77yI5YiX6KGo6aKE6KeI55So77yJ77ya5LyY5YWI55SoIHNoYXJwIOe8qeWIsCA5NnB4IOWGjee8luegge+8iOWtl+espuS4suWwj+OAgeino+eggeW/q++8ie+8jFxyXG4gKiDml6Agc2hhcnAg5pe25Zue6YCA5Li65Y6f5Zu+IGJhc2U2NO+8iOi2hei/hyAxLjVNQiDnm7TmjqXot7Pov4fvvIlcclxuICovXHJcbmV4cG9ydCBhc3luYyBmdW5jdGlvbiByZWFkSW1hZ2VUaHVtYm5haWwoZnVsbFBhdGg6IHN0cmluZywgZXh0OiBzdHJpbmcsIG1heFNpemUgPSA5Nik6IFByb21pc2U8c3RyaW5nPiB7XHJcbiAgICBpZiAoIVRIVU1CX0VYVFMuaW5jbHVkZXMoZXh0KSkgcmV0dXJuICcnO1xyXG4gICAgdHJ5IHtcclxuICAgICAgICBjb25zdCBzaGFycCA9IGdldFNoYXJwKCk7XHJcbiAgICAgICAgaWYgKHNoYXJwKSB7XHJcbiAgICAgICAgICAgIGNvbnN0IGJ1ZiA9IGF3YWl0IHNoYXJwKGZ1bGxQYXRoLCB7IGZhaWxPbjogJ25vbmUnIH0pXHJcbiAgICAgICAgICAgICAgICAucm90YXRlKClcclxuICAgICAgICAgICAgICAgIC5yZXNpemUoeyB3aWR0aDogbWF4U2l6ZSwgaGVpZ2h0OiBtYXhTaXplLCBmaXQ6ICdpbnNpZGUnLCB3aXRob3V0RW5sYXJnZW1lbnQ6IHRydWUgfSlcclxuICAgICAgICAgICAgICAgIC5wbmcoeyBxdWFsaXR5OiA3MCwgZWZmb3J0OiA0IH0pXHJcbiAgICAgICAgICAgICAgICAudG9CdWZmZXIoKTtcclxuICAgICAgICAgICAgcmV0dXJuICdkYXRhOmltYWdlL3BuZztiYXNlNjQsJyArIGJ1Zi50b1N0cmluZygnYmFzZTY0Jyk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IHN0YXQgPSBzdGF0U3luYyhmdWxsUGF0aCk7XHJcbiAgICAgICAgaWYgKHN0YXQuc2l6ZSA+IDEuNSAqIDEwMjQgKiAxMDI0KSByZXR1cm4gJyc7XHJcbiAgICAgICAgY29uc3QgYnVmID0gcmVhZEZpbGVTeW5jKGZ1bGxQYXRoKTtcclxuICAgICAgICBjb25zdCBtaW1lID0gKGV4dCA9PT0gJ2pwZycgfHwgZXh0ID09PSAnanBlZycpID8gJ2ltYWdlL2pwZWcnIDogJ2ltYWdlLycgKyBleHQ7XHJcbiAgICAgICAgcmV0dXJuICdkYXRhOicgKyBtaW1lICsgJztiYXNlNjQsJyArIGJ1Zi50b1N0cmluZygnYmFzZTY0Jyk7XHJcbiAgICB9XHJcbiAgICBjYXRjaCAoZSkge1xyXG4gICAgICAgIGNvbnNvbGUud2FybignW0ltYWdlQ29tcHJlc3Nvcl0g55Sf5oiQ57yp55Wl5Zu+5aSx6LSlOicsIGZ1bGxQYXRoLCBlKTtcclxuICAgICAgICByZXR1cm4gJyc7XHJcbiAgICB9XHJcbn1cclxuXHJcbi8vIOino+eggee8k+WtmO+8iOmBv+WFjea7keWdl+iwg+aVtOaXtumHjeWkjeino+eggeWkp+Wbvu+8iTog6Lev5b6EfOWkp+WwjyAtPiB7IHdpZHRoLCBoZWlnaHQsIHJnYmEgfVxyXG5jb25zdCBkZWNvZGVDYWNoZSA9IG5ldyBNYXA8c3RyaW5nLCB7IHdpZHRoOiBudW1iZXI7IGhlaWdodDogbnVtYmVyOyByZ2JhOiBCdWZmZXIgfT4oKTtcclxuLy8g6aKE6KeI5Y6L57yp57uT5p6c57yT5a2YOiDot6/lvoQgLT4geyBvdXRwdXQsIG9yaWdpbmFsU2l6ZSwgZXh0IH3vvIjnoa7orqTlkI7moKHpqoznsbvlnovlho3lhpnlm57vvIlcclxuY29uc3QgcHJldmlld0NhY2hlID0gbmV3IE1hcDxzdHJpbmcsIHsgb3V0cHV0OiBCdWZmZXI7IG9yaWdpbmFsU2l6ZTogbnVtYmVyOyBleHQ6IHN0cmluZyB9PigpO1xyXG4vLyDovazmoLzlvI/pooTop4jnvJPlrZg6IOaXp+i3r+W+hCAtPiB7IG91dHB1dCwgb3JpZ2luYWxTaXplLCBvbGRFeHQsIG5ld0V4dCB977yI56Gu6K6k5ZCO5YaZ5YWl5paw5paH5Lu277yJXHJcbmNvbnN0IGNvbnZlcnRDYWNoZSA9IG5ldyBNYXA8c3RyaW5nLCB7IG91dHB1dDogQnVmZmVyOyBvcmlnaW5hbFNpemU6IG51bWJlcjsgb2xkRXh0OiBzdHJpbmc7IG5ld0V4dDogc3RyaW5nIH0+KCk7XHJcblxyXG4vKipcclxuICog6Kej56CB5Zu+54mH5Li6IFJHQkHvvIjluKbnvJPlrZjvvIlcclxuICovXHJcbmZ1bmN0aW9uIGRlY29kZVRvUmdiYShmdWxsUGF0aDogc3RyaW5nLCBleHQ6IHN0cmluZykge1xyXG4gICAgY29uc3Qgc3RhdCA9IHN0YXRTeW5jKGZ1bGxQYXRoKTtcclxuICAgIGNvbnN0IGtleSA9IGZ1bGxQYXRoICsgJ3wnICsgc3RhdC5zaXplO1xyXG4gICAgaWYgKGRlY29kZUNhY2hlLmhhcyhrZXkpKSByZXR1cm4gZGVjb2RlQ2FjaGUuZ2V0KGtleSkhO1xyXG4gICAgaWYgKGRlY29kZUNhY2hlLnNpemUgPiAxMCkgZGVjb2RlQ2FjaGUuY2xlYXIoKTtcclxuICAgIGNvbnN0IGlucHV0ID0gcmVhZEZpbGVTeW5jKGZ1bGxQYXRoKTtcclxuICAgIGNvbnN0IHsganBlZywgVVBORyB9ID0gbG9hZExpYnMoKTtcclxuICAgIGxldCBpbWc6IHsgd2lkdGg6IG51bWJlcjsgaGVpZ2h0OiBudW1iZXI7IHJnYmE6IEJ1ZmZlciB9O1xyXG4gICAgaWYgKGV4dCA9PT0gJ2pwZycgfHwgZXh0ID09PSAnanBlZycpIHtcclxuICAgICAgICBpZiAoIWpwZWcpIHRocm93IG5ldyBFcnJvcignanBlZy1qcyDlupPnvLrlpLEnKTtcclxuICAgICAgICBjb25zdCBkID0ganBlZy5kZWNvZGUoaW5wdXQsIHsgdXNlVEFycmF5OiB0cnVlLCBmb3JtYXRBc1JHQkE6IHRydWUgfSk7XHJcbiAgICAgICAgaW1nID0geyB3aWR0aDogZC53aWR0aCwgaGVpZ2h0OiBkLmhlaWdodCwgcmdiYTogQnVmZmVyLmZyb20oZC5kYXRhKSB9O1xyXG4gICAgfVxyXG4gICAgZWxzZSB7XHJcbiAgICAgICAgaWYgKCFVUE5HKSB0aHJvdyBuZXcgRXJyb3IoJ3VwbmctanMg5bqT57y65aSxJyk7XHJcbiAgICAgICAgY29uc3QgZCA9IFVQTkcuZGVjb2RlKGlucHV0KTtcclxuICAgICAgICBjb25zdCByZ2JhOCA9IFVQTkcudG9SR0JBOChkKVswXTtcclxuICAgICAgICBpbWcgPSB7IHdpZHRoOiBkLndpZHRoLCBoZWlnaHQ6IGQuaGVpZ2h0LCByZ2JhOiBCdWZmZXIuZnJvbShyZ2JhOCkgfTtcclxuICAgIH1cclxuICAgIGRlY29kZUNhY2hlLnNldChrZXksIGltZyk7XHJcbiAgICByZXR1cm4gaW1nO1xyXG59XHJcblxyXG4vKipcclxuICog5pyA6L+R6YK757yp5pS+IFJHQkFcclxuICovXHJcbmZ1bmN0aW9uIHJlc2l6ZVJnYmEoc3JjOiBCdWZmZXIsIHNyY1c6IG51bWJlciwgc3JjSDogbnVtYmVyLCBkc3RXOiBudW1iZXIsIGRzdEg6IG51bWJlcik6IEJ1ZmZlciB7XHJcbiAgICBjb25zdCBvdXQgPSBCdWZmZXIuYWxsb2MoZHN0VyAqIGRzdEggKiA0KTtcclxuICAgIGZvciAobGV0IHkgPSAwOyB5IDwgZHN0SDsgeSsrKSB7XHJcbiAgICAgICAgY29uc3Qgc3kgPSBNYXRoLm1pbihzcmNIIC0gMSwgTWF0aC5mbG9vcih5ICogc3JjSCAvIGRzdEgpKTtcclxuICAgICAgICBmb3IgKGxldCB4ID0gMDsgeCA8IGRzdFc7IHgrKykge1xyXG4gICAgICAgICAgICBjb25zdCBzeCA9IE1hdGgubWluKHNyY1cgLSAxLCBNYXRoLmZsb29yKHggKiBzcmNXIC8gZHN0VykpO1xyXG4gICAgICAgICAgICBjb25zdCBzaSA9IChzeSAqIHNyY1cgKyBzeCkgKiA0O1xyXG4gICAgICAgICAgICBjb25zdCBkaSA9ICh5ICogZHN0VyArIHgpICogNDtcclxuICAgICAgICAgICAgb3V0W2RpXSA9IHNyY1tzaV07XHJcbiAgICAgICAgICAgIG91dFtkaSArIDFdID0gc3JjW2RpICsgMV07XHJcbiAgICAgICAgICAgIG91dFtkaSArIDJdID0gc3JjW2RpICsgMl07XHJcbiAgICAgICAgICAgIG91dFtkaSArIDNdID0gc3JjW2RpICsgM107XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG4gICAgcmV0dXJuIG91dDtcclxufVxyXG5cclxuLyoqXHJcbiAqIOmihOiniOWOi+e8qe+8muaMieeZvuWIhuavlOe8qeaUvuWIhui+qOeOh+W5tumHjee8luegge+8iHNoYXJwL21vempwZWcg5byV5pOOICsg6Ieq5Yqo6ZmN6LSo5a+75LyY77yJ77yM6L+U5Zue5YmN5ZCO5a+55q+U5pWw5o2u77yI5LiN5YaZ5paH5Lu277yJXHJcbiAqL1xyXG5leHBvcnQgYXN5bmMgZnVuY3Rpb24gcHJldmlld0NvbXByZXNzKGZ1bGxQYXRoOiBzdHJpbmcsIGV4dDogc3RyaW5nLCBzY2FsZVBlcmNlbnQ6IG51bWJlciwgb3B0aW9ucz86IENvbXByZXNzT3B0aW9ucyk6IFByb21pc2U8UHJldmlld1Jlc3VsdD4ge1xyXG4gICAgY29uc3Qgb3B0cyA9IG9wdGlvbnMgfHwge307XHJcbiAgICAvLyDlhYjmi6bkvY/lrZDotYTkuqcv5qC85byP5LiN56ym55qE55uu5qCH77yM6YG/5YWN6aKE6KeI5oiQ5Yqf5L2G5YaZ5Zue5pe25q+B5o6J5Yir55qE6LWE5LqnXHJcbiAgICBhc3NlcnRDb21wcmVzc2libGVJbWFnZShmdWxsUGF0aCwgZXh0KTtcclxuICAgIGNvbnN0IHNjYWxlID0gTWF0aC5tYXgoMTAsIE1hdGgubWluKDEwMCwgc2NhbGVQZXJjZW50IHx8IDEwMCkpIC8gMTAwO1xyXG4gICAgY29uc29sZS5sb2coYFtJbWFnZUNvbXByZXNzb3JdIOeUn+aIkOWOi+e8qemihOiniDogJHtmdWxsUGF0aH0g5YiG6L6o546HPSR7TWF0aC5yb3VuZChzY2FsZSAqIDEwMCl9JWApO1xyXG4gICAgY29uc3Qgb3JpZ2luYWxCdWYgPSByZWFkRmlsZVN5bmMoZnVsbFBhdGgpO1xyXG4gICAgbGV0IG91dHB1dDogQnVmZmVyLCBvdzogbnVtYmVyLCBvaDogbnVtYmVyLCBudzogbnVtYmVyLCBuaDogbnVtYmVyLCB1c2VkUXVhbGl0eTogbnVtYmVyO1xyXG4gICAgY29uc3Qgc2hhcnAgPSBnZXRTaGFycCgpO1xyXG4gICAgaWYgKHNoYXJwKSB7XHJcbiAgICAgICAgY29uc3QgbWV0YSA9IGF3YWl0IHNoYXJwKG9yaWdpbmFsQnVmLCB7IGZhaWxPbjogJ25vbmUnIH0pLm1ldGFkYXRhKCk7XHJcbiAgICAgICAgb3cgPSBtZXRhLndpZHRoO1xyXG4gICAgICAgIG9oID0gbWV0YS5oZWlnaHQ7XHJcbiAgICAgICAgbncgPSBzY2FsZSA8IDEgPyBNYXRoLm1heCgxLCBNYXRoLnJvdW5kKG93ICogc2NhbGUpKSA6IG93O1xyXG4gICAgICAgIG5oID0gc2NhbGUgPCAxID8gTWF0aC5tYXgoMSwgTWF0aC5yb3VuZChvaCAqIHNjYWxlKSkgOiBvaDtcclxuICAgICAgICBjb25zdCBlbmNvZGVkID0gYXdhaXQgc2hhcnBFbmNvZGVXaXRoU2VhcmNoKG9yaWdpbmFsQnVmLCBleHQsIHNjYWxlIDwgMSA/IG53IDogMCwgb3B0cy5xdWFsaXR5IHx8IDc1KTtcclxuICAgICAgICBvdXRwdXQgPSBlbmNvZGVkLm91dHB1dDtcclxuICAgICAgICB1c2VkUXVhbGl0eSA9IGVuY29kZWQucXVhbGl0eTtcclxuICAgIH1cclxuICAgIGVsc2Uge1xyXG4gICAgICAgIC8vIOWbnumAgO+8mmpwZWctanMvdXBuZyDmlrnmoYhcclxuICAgICAgICBjb25zdCBkZWNvZGVkID0gZGVjb2RlVG9SZ2JhKGZ1bGxQYXRoLCBleHQpO1xyXG4gICAgICAgIG93ID0gZGVjb2RlZC53aWR0aDtcclxuICAgICAgICBvaCA9IGRlY29kZWQuaGVpZ2h0O1xyXG4gICAgICAgIG53ID0gTWF0aC5tYXgoMSwgTWF0aC5yb3VuZChvdyAqIHNjYWxlKSk7XHJcbiAgICAgICAgbmggPSBNYXRoLm1heCgxLCBNYXRoLnJvdW5kKG9oICogc2NhbGUpKTtcclxuICAgICAgICBjb25zdCByZ2JhID0gc2NhbGUgPT09IDEgPyBkZWNvZGVkLnJnYmEgOiByZXNpemVSZ2JhKGRlY29kZWQucmdiYSwgb3csIG9oLCBudywgbmgpO1xyXG4gICAgICAgIGNvbnN0IHsganBlZywgVVBORyB9ID0gbG9hZExpYnMoKTtcclxuICAgICAgICBpZiAoZXh0ID09PSAnanBnJyB8fCBleHQgPT09ICdqcGVnJykge1xyXG4gICAgICAgICAgICBpZiAoIWpwZWcpIHRocm93IG5ldyBFcnJvcignanBlZy1qcyDlupPnvLrlpLEnKTtcclxuICAgICAgICAgICAgb3V0cHV0ID0gQnVmZmVyLmZyb20oanBlZy5lbmNvZGUoeyBkYXRhOiByZ2JhLCB3aWR0aDogbncsIGhlaWdodDogbmggfSwgb3B0cy5xdWFsaXR5IHx8IDc1KS5kYXRhKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgZWxzZSB7XHJcbiAgICAgICAgICAgIGlmICghVVBORykgdGhyb3cgbmV3IEVycm9yKCd1cG5nLWpzIOW6k+e8uuWksScpO1xyXG4gICAgICAgICAgICBvdXRwdXQgPSBCdWZmZXIuZnJvbShVUE5HLmVuY29kZShbcmdiYV0sIG53LCBuaCwgb3B0cy5wbmdDb2xvcnMgfHwgMjU2KSk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIHVzZWRRdWFsaXR5ID0gb3B0cy5xdWFsaXR5IHx8IDc1O1xyXG4gICAgfVxyXG4gICAgcHJldmlld0NhY2hlLnNldChmdWxsUGF0aCwgeyBvdXRwdXQsIG9yaWdpbmFsU2l6ZTogb3JpZ2luYWxCdWYubGVuZ3RoLCBleHQgfSk7XHJcbiAgICBjb25zdCBtaW1lID0gbWltZU9mKGV4dCk7XHJcbiAgICBjb25zdCByZXN1bHQ6IFByZXZpZXdSZXN1bHQgPSB7XHJcbiAgICAgICAgb2s6IHRydWUsXHJcbiAgICAgICAgZW5naW5lOiBzaGFycCA/ICdtb3pqcGVnJyA6ICdmYWxsYmFjaycsXHJcbiAgICAgICAgcXVhbGl0eTogdXNlZFF1YWxpdHksXHJcbiAgICAgICAgb3JpZ2luYWxEYXRhVXJsOiAnZGF0YTonICsgbWltZSArICc7YmFzZTY0LCcgKyBvcmlnaW5hbEJ1Zi50b1N0cmluZygnYmFzZTY0JyksXHJcbiAgICAgICAgY29tcHJlc3NlZERhdGFVcmw6ICdkYXRhOicgKyBtaW1lICsgJztiYXNlNjQsJyArIG91dHB1dC50b1N0cmluZygnYmFzZTY0JyksXHJcbiAgICAgICAgb3JpZ2luYWxTaXplOiBvcmlnaW5hbEJ1Zi5sZW5ndGgsXHJcbiAgICAgICAgY29tcHJlc3NlZFNpemU6IG91dHB1dC5sZW5ndGgsXHJcbiAgICAgICAgc2F2ZVNpemU6IG9yaWdpbmFsQnVmLmxlbmd0aCAtIG91dHB1dC5sZW5ndGgsXHJcbiAgICAgICAgb3JpZ2luYWxXaWR0aDogb3csXHJcbiAgICAgICAgb3JpZ2luYWxIZWlnaHQ6IG9oLFxyXG4gICAgICAgIG5ld1dpZHRoOiBudyxcclxuICAgICAgICBuZXdIZWlnaHQ6IG5oLFxyXG4gICAgfTtcclxuICAgIGNvbnNvbGUubG9nKGBbSW1hZ2VDb21wcmVzc29yXSDpooTop4jnlJ/miJDlrozmiJAoJHtyZXN1bHQuZW5naW5lfSBxPSR7dXNlZFF1YWxpdHl9KTogJHtvd314JHtvaH0g4oaSICR7bnd9eCR7bmh9LCAkeyhvcmlnaW5hbEJ1Zi5sZW5ndGggLyAxMDI0KS50b0ZpeGVkKDEpfSBLQiDihpIgJHsob3V0cHV0Lmxlbmd0aCAvIDEwMjQpLnRvRml4ZWQoMSl9IEtCYCk7XHJcbiAgICByZXR1cm4gcmVzdWx0O1xyXG59XHJcblxyXG4vKipcclxuICog5a6e5rWL5Y6L57yp5L2T56ev77yI5YiX6KGo55So77yJ77ya6LWw5LiO4oCc56Gu6K6k5pu/5o2i4oCd5a6M5YWo55u45ZCM55qEIHNoYXJwL21vempwZWcg57yW56CB5rWB56iL77yIMTAwJSDliIbovqjnjocgKyDoh6rliqjpmY3otKjlr7vkvJjvvInvvIxcclxuICog5Y+q6L+U5Zue55yf5a6e5Y6L57yp5ZCO5aSn5bCP77yM5LiN55Sf5oiQIGJhc2U2NOOAgeS4jeWGmeaWh+S7tuOAguaXoCBzaGFycCDml7blm57pgIAganBlZy1qcy91cG5nIOWunua1i+OAglxyXG4gKi9cclxuZXhwb3J0IGludGVyZmFjZSBNZWFzdXJlUmVzdWx0IHtcclxuICAgIG9rOiBib29sZWFuO1xyXG4gICAgc3VwcG9ydGVkOiBib29sZWFuOyAgIC8vIGZhbHNlID0g5qC85byP5LiN5pSv5oyB5oiW55uu5qCH5piv5a2Q6LWE5Lqn77yM5LiN5Y+v5Y6L57yp77yI5LiN566X6ZSZ6K+v77yJXHJcbiAgICByZWFzb24/OiBzdHJpbmc7XHJcbiAgICBlbmdpbmU6IHN0cmluZztcclxuICAgIHF1YWxpdHk6IG51bWJlcjtcclxuICAgIG9yaWdpbmFsU2l6ZTogbnVtYmVyO1xyXG4gICAgY29tcHJlc3NlZFNpemU6IG51bWJlcjtcclxuICAgIHNhdmVTaXplOiBudW1iZXI7XHJcbiAgICByYXRpbzogbnVtYmVyO1xyXG59XHJcblxyXG5leHBvcnQgYXN5bmMgZnVuY3Rpb24gbWVhc3VyZUNvbXByZXNzZWRTaXplKGZ1bGxQYXRoOiBzdHJpbmcsIGV4dDogc3RyaW5nLCBvcHRpb25zPzogQ29tcHJlc3NPcHRpb25zKTogUHJvbWlzZTxNZWFzdXJlUmVzdWx0PiB7XHJcbiAgICBjb25zdCBvcHRzID0gb3B0aW9ucyB8fCB7fTtcclxuICAgIGNvbnN0IHN0YXJ0UXVhbGl0eSA9IG9wdHMucXVhbGl0eSB8fCA3NTtcclxuICAgIGNvbnN0IG9yaWdpbmFsQnVmID0gcmVhZEZpbGVTeW5jKGZ1bGxQYXRoKTtcclxuICAgIGNvbnN0IG9yaWdpbmFsU2l6ZSA9IG9yaWdpbmFsQnVmLmxlbmd0aDtcclxuICAgIGNvbnN0IHRhcmdldEV4dCA9IGV4dG5hbWUoZnVsbFBhdGgpLnNsaWNlKDEpLnRvTG93ZXJDYXNlKCk7XHJcblxyXG4gICAgLy8g5LiN5Y+v5Y6L57yp77yI5qC85byP5LiN5pSv5oyBIC8g55uu5qCH5piv5a2Q6LWE5LqnIC8g5YaF5a655LiO5omp5bGV5ZCN5LiN56ym77yJ4oaSIOaYjuehruWbnuaKpe+8jOS4jeaKm+W8guW4uOWIt+mUmeivr+aXpeW/l1xyXG4gICAgaWYgKCFURVNUQUJMRV9FWFRTLmluY2x1ZGVzKGV4dCkpIHtcclxuICAgICAgICByZXR1cm4gbm90U3VwcG9ydGVkKCfmmoLkuI3mlK/mjIHljovnvKnnmoTmoLzlvI86ICcgKyBleHQsIG9yaWdpbmFsU2l6ZSk7XHJcbiAgICB9XHJcbiAgICBpZiAodGFyZ2V0RXh0ICE9PSBleHQpIHtcclxuICAgICAgICByZXR1cm4gbm90U3VwcG9ydGVkKGDlrZDotYTkuqcv5YaF5bWM6LWE5rqQ77yI5p6E5bu65Lqn54mpIC4ke2V4dH0g55qE5rqQ5paH5Lu25pivIC4ke3RhcmdldEV4dCB8fCAnPyd977yJ77yM5LiN6IO95bCx5Zyw5pu/5o2iYCwgb3JpZ2luYWxTaXplKTtcclxuICAgIH1cclxuICAgIGlmICghbG9va3NMaWtlKGV4dCwgb3JpZ2luYWxCdWYpKSB7XHJcbiAgICAgICAgcmV0dXJuIG5vdFN1cHBvcnRlZChg5paH5Lu25YaF5a655LiOIC4ke2V4dH0g5LiN56ym77yM5bey6Lez6L+HYCwgb3JpZ2luYWxTaXplKTtcclxuICAgIH1cclxuXHJcbiAgICBsZXQgY29tcHJlc3NlZFNpemUgPSBvcmlnaW5hbFNpemU7XHJcbiAgICBsZXQgdXNlZFF1YWxpdHkgPSBzdGFydFF1YWxpdHk7XHJcbiAgICBsZXQgZW5naW5lID0gJ25vbmUnO1xyXG4gICAgY29uc3Qgc2hhcnAgPSBnZXRTaGFycCgpO1xyXG4gICAgaWYgKHNoYXJwKSB7XHJcbiAgICAgICAgLy8g5LiO5LiA6ZSu5Y6L57yp6buY6K6k562W55Wl5ZCM5Y+j5b6E77ya5Y6f5qC85byP6YeN57yW56CB5a6e5rWL77yIcG5nL2pwZyDnlKggbW96anBlZy/ph4/ljJbvvIx3ZWJwIOeUqCB3ZWJwIOe8luegge+8iVxyXG4gICAgICAgIGNvbnN0IGVuY29kZWQgPSBhd2FpdCBzaGFycEVuY29kZVdpdGhTZWFyY2gob3JpZ2luYWxCdWYsIGV4dCwgMCwgc3RhcnRRdWFsaXR5KTtcclxuICAgICAgICBjb21wcmVzc2VkU2l6ZSA9IGVuY29kZWQub3V0cHV0Lmxlbmd0aDtcclxuICAgICAgICB1c2VkUXVhbGl0eSA9IGVuY29kZWQucXVhbGl0eTtcclxuICAgICAgICBlbmdpbmUgPSAnbW96anBlZyc7XHJcbiAgICB9XHJcbiAgICBlbHNlIHtcclxuICAgICAgICAvLyDlm57pgIDvvJrnlKgganBlZy1qcy91cG5nIOWunua1i++8iOS4jiB0ZXN0Q29tcHJlc3NJbWFnZSDlkIzlj6PlvoTvvIlcclxuICAgICAgICB0cnkge1xyXG4gICAgICAgICAgICBjb25zdCByID0gdGVzdENvbXByZXNzSW1hZ2UoZnVsbFBhdGgsIGV4dCwgb3B0cyk7XHJcbiAgICAgICAgICAgIGNvbXByZXNzZWRTaXplID0gci5jb21wcmVzc2VkU2l6ZTtcclxuICAgICAgICAgICAgZW5naW5lID0gJ2ZhbGxiYWNrJztcclxuICAgICAgICB9IGNhdGNoIChlKSB7XHJcbiAgICAgICAgICAgIGNvbnNvbGUud2FybignW0ltYWdlQ29tcHJlc3Nvcl0g5a6e5rWL5Y6L57yp5aSx6LSlLCDmjInljp/lpKflsI/orqE6JywgZnVsbFBhdGgsIGUpO1xyXG4gICAgICAgIH1cclxuICAgIH1cclxuICAgIC8vIOWOi+WQjuWPjeiAjOabtOWkpyA9IOWunumZheS4jeS8muabv+aNou+8iOS/neaMgeWOn+Wbvu+8ie+8jOWPr+iKguecgeaMiSAwIOiuoVxyXG4gICAgaWYgKGNvbXByZXNzZWRTaXplID4gb3JpZ2luYWxTaXplKSBjb21wcmVzc2VkU2l6ZSA9IG9yaWdpbmFsU2l6ZTtcclxuICAgIGNvbnN0IHNhdmVTaXplID0gb3JpZ2luYWxTaXplIC0gY29tcHJlc3NlZFNpemU7XHJcbiAgICBjb25zdCByYXRpbyA9IG9yaWdpbmFsU2l6ZSA+IDAgPyBNYXRoLnJvdW5kKHNhdmVTaXplIC8gb3JpZ2luYWxTaXplICogMTAwKSA6IDA7XHJcbiAgICByZXR1cm4geyBvazogdHJ1ZSwgc3VwcG9ydGVkOiB0cnVlLCBlbmdpbmUsIHF1YWxpdHk6IHVzZWRRdWFsaXR5LCBvcmlnaW5hbFNpemUsIGNvbXByZXNzZWRTaXplLCBzYXZlU2l6ZSwgcmF0aW8gfTtcclxufVxyXG5cclxuZnVuY3Rpb24gbm90U3VwcG9ydGVkKHJlYXNvbjogc3RyaW5nLCBvcmlnaW5hbFNpemU6IG51bWJlcik6IE1lYXN1cmVSZXN1bHQge1xyXG4gICAgcmV0dXJuIHsgb2s6IHRydWUsIHN1cHBvcnRlZDogZmFsc2UsIHJlYXNvbiwgZW5naW5lOiAnbm9uZScsIHF1YWxpdHk6IDAsIG9yaWdpbmFsU2l6ZSwgY29tcHJlc3NlZFNpemU6IG9yaWdpbmFsU2l6ZSwgc2F2ZVNpemU6IDAsIHJhdGlvOiAwIH07XHJcbn1cclxuXHJcbi8qKlxyXG4gKiDnoa7orqTljovnvKnvvJrlsIbmnIDov5HkuIDmrKHpooTop4jnu5Pmnpzlhpnlm57mlofku7bvvIjnlKjmiLfnoa7orqTlkI7osIPnlKjvvIlcclxuICovXHJcbmV4cG9ydCBmdW5jdGlvbiBjb25maXJtQ29tcHJlc3NJbWFnZShmdWxsUGF0aDogc3RyaW5nKTogQ29tcHJlc3NSZXN1bHQge1xyXG4gICAgY29uc3QgY2FjaGVkID0gcHJldmlld0NhY2hlLmdldChmdWxsUGF0aCk7XHJcbiAgICBpZiAoIWNhY2hlZCkge1xyXG4gICAgICAgIHRocm93IG5ldyBFcnJvcign5pyq5om+5Yiw6aKE6KeI5Y6L57yp57uT5p6c77yM6K+36YeN5paw55Sf5oiQ6aKE6KeIJyk7XHJcbiAgICB9XHJcbiAgICAvLyDlhpnlhaXliY3nmoTmnIDlkI7kuIDpgZPpmLLnur/vvJrnm67moIfmianlsZXlkI3jgIHpooTop4jml7bnmoTmoLzlvI/jgIHovpPlh7rlhoXlrrnprZTmlbDkuInogIXlv4XpobvkuIDoh7RcclxuICAgIGNvbnN0IHRhcmdldEV4dCA9IGV4dG5hbWUoZnVsbFBhdGgpLnNsaWNlKDEpLnRvTG93ZXJDYXNlKCk7XHJcbiAgICBpZiAoY2FjaGVkLmV4dCAmJiB0YXJnZXRFeHQgIT09IGNhY2hlZC5leHQpIHtcclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoYOaLkue7neWGmeWFpe+8mumihOiniOaXtuaYryAuJHtjYWNoZWQuZXh0fe+8jOebruagh+aWh+S7tuWNtOaYryAuJHt0YXJnZXRFeHQgfHwgJz8nfe+8iOWtkOi1hOS6p+aYoOWwhOmUmeivr++8n++8iTogJHtmdWxsUGF0aH1gKTtcclxuICAgIH1cclxuICAgIGlmICghbG9va3NMaWtlKHRhcmdldEV4dCwgY2FjaGVkLm91dHB1dCkpIHtcclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoYOaLkue7neWGmeWFpe+8muWOi+e8qee7k+aenOS4juebruagh+aWh+S7tuexu+WeiyAuJHt0YXJnZXRFeHQgfHwgJz8nfSDkuI3kuIDoh7Q6ICR7ZnVsbFBhdGh9YCk7XHJcbiAgICB9XHJcbiAgICB3cml0ZUZpbGVTeW5jKGZ1bGxQYXRoLCBjYWNoZWQub3V0cHV0KTtcclxuICAgIGRlY29kZUNhY2hlLmNsZWFyKCk7XHJcbiAgICBwcmV2aWV3Q2FjaGUuZGVsZXRlKGZ1bGxQYXRoKTtcclxuICAgIGNvbnNvbGUubG9nKGBbSW1hZ2VDb21wcmVzc29yXSDlt7Lmm7/mjaLmlofku7Y6ICR7ZnVsbFBhdGh9ICgkeyhjYWNoZWQub3JpZ2luYWxTaXplIC8gMTAyNCkudG9GaXhlZCgxKX0gS0Ig4oaSICR7KGNhY2hlZC5vdXRwdXQubGVuZ3RoIC8gMTAyNCkudG9GaXhlZCgxKX0gS0IpYCk7XHJcbiAgICByZXR1cm4ge1xyXG4gICAgICAgIG9rOiB0cnVlLFxyXG4gICAgICAgIG9yaWdpbmFsU2l6ZTogY2FjaGVkLm9yaWdpbmFsU2l6ZSxcclxuICAgICAgICBjb21wcmVzc2VkU2l6ZTogY2FjaGVkLm91dHB1dC5sZW5ndGgsXHJcbiAgICAgICAgc2F2ZVNpemU6IGNhY2hlZC5vcmlnaW5hbFNpemUgLSBjYWNoZWQub3V0cHV0Lmxlbmd0aCxcclxuICAgIH07XHJcbn1cclxuXHJcbi8qKiBSR0JBIOmAj+aYjumAmumBk+WQiOaIkOWIsOeZveW6le+8iFBOR+KGkkpQRyDnlKjvvIxKUEcg5LiN5pSv5oyB6YCP5piO77yJICovXHJcbmZ1bmN0aW9uIGZsYXR0ZW5BbHBoYShyZ2JhOiBCdWZmZXIsIHc6IG51bWJlciwgaDogbnVtYmVyKTogQnVmZmVyIHtcclxuICAgIGNvbnN0IG91dCA9IEJ1ZmZlci5mcm9tKHJnYmEpO1xyXG4gICAgZm9yIChsZXQgaSA9IDA7IGkgPCB3ICogaDsgaSsrKSB7XHJcbiAgICAgICAgY29uc3QgYSA9IG91dFtpICogNCArIDNdIC8gMjU1O1xyXG4gICAgICAgIGlmIChhID49IDEpIGNvbnRpbnVlO1xyXG4gICAgICAgIG91dFtpICogNF0gPSBNYXRoLnJvdW5kKG91dFtpICogNF0gKiBhICsgMjU1ICogKDEgLSBhKSk7XHJcbiAgICAgICAgb3V0W2kgKiA0ICsgMV0gPSBNYXRoLnJvdW5kKG91dFtpICogNCArIDFdICogYSArIDI1NSAqICgxIC0gYSkpO1xyXG4gICAgICAgIG91dFtpICogNCArIDJdID0gTWF0aC5yb3VuZChvdXRbaSAqIDQgKyAyXSAqIGEgKyAyNTUgKiAoMSAtIGEpKTtcclxuICAgICAgICBvdXRbaSAqIDQgKyAzXSA9IDI1NTtcclxuICAgIH1cclxuICAgIHJldHVybiBvdXQ7XHJcbn1cclxuXHJcbi8qKlxyXG4gKiDovazmoLzlvI/pooTop4jvvJpQTkcvSlBHL1dlYlAg5LqS6L2s77yI6L2sIEpQRyDml7bpgI/mmI7ljLrloavnmb3lupXvvJtQTkfihpJXZWJQIOS/neeVmemAj+aYju+8ie+8jOi/lOWbnuWJjeWQjuWvueavlOaVsOaNru+8iOS4jeWGmeaWh+S7tu+8iVxyXG4gKi9cclxuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIHByZXZpZXdDb252ZXJ0KGZ1bGxQYXRoOiBzdHJpbmcsIGV4dDogc3RyaW5nLCB0YXJnZXRFeHQ6IHN0cmluZywgb3B0aW9ucz86IENvbXByZXNzT3B0aW9ucyk6IFByb21pc2U8UHJldmlld1Jlc3VsdD4ge1xyXG4gICAgY29uc3Qgb3B0cyA9IG9wdGlvbnMgfHwge307XHJcbiAgICBhc3NlcnRDb21wcmVzc2libGVJbWFnZShmdWxsUGF0aCwgZXh0KTtcclxuICAgIGNvbnN0IHRndCA9IHRhcmdldEV4dCA9PT0gJ2pwZWcnID8gJ2pwZycgOiB0YXJnZXRFeHQ7XHJcbiAgICBpZiAoIVsnanBnJywgJ3BuZycsICd3ZWJwJ10uaW5jbHVkZXModGd0KSkgdGhyb3cgbmV3IEVycm9yKCfku4XmlK/mjIEgUE5HL0pQRy9XZWJQIOS6kui9rCcpO1xyXG4gICAgY29uc3Qgc3JjID0gKGV4dCA9PT0gJ2pwZWcnKSA/ICdqcGcnIDogZXh0O1xyXG4gICAgaWYgKHNyYyA9PT0gdGd0KSB0aHJvdyBuZXcgRXJyb3IoJ+ebruagh+agvOW8j+S4juWOn+agvOW8j+ebuOWQjO+8jOaXoOmcgOi9rOaNoicpO1xyXG4gICAgY29uc3QgaXNUb0pwZyA9IHRndCA9PT0gJ2pwZyc7XHJcbiAgICBjb25zdCBxdWFsaXR5ID0gb3B0cy5xdWFsaXR5IHx8IDgwO1xyXG5cclxuICAgIGNvbnN0IG9yaWdpbmFsQnVmID0gcmVhZEZpbGVTeW5jKGZ1bGxQYXRoKTtcclxuICAgIGNvbnNvbGUubG9nKGBbSW1hZ2VDb21wcmVzc29yXSDovazmoLzlvI/pooTop4g6ICR7ZnVsbFBhdGh9IC4ke3NyY30g4oaSIC4ke3RndH1gKTtcclxuICAgIGxldCBvdXRwdXQ6IEJ1ZmZlciwgb3cgPSAwLCBvaCA9IDA7XHJcbiAgICBjb25zdCBzaGFycCA9IGdldFNoYXJwKCk7XHJcbiAgICBpZiAoc2hhcnApIHtcclxuICAgICAgICBjb25zdCBtZXRhID0gYXdhaXQgc2hhcnAob3JpZ2luYWxCdWYsIHsgZmFpbE9uOiAnbm9uZScgfSkubWV0YWRhdGEoKTtcclxuICAgICAgICBvdyA9IG1ldGEud2lkdGggfHwgMDtcclxuICAgICAgICBvaCA9IG1ldGEuaGVpZ2h0IHx8IDA7XHJcbiAgICAgICAgbGV0IHBpcGVsaW5lID0gc2hhcnAob3JpZ2luYWxCdWYsIHsgZmFpbE9uOiAnbm9uZScgfSk7XHJcbiAgICAgICAgaWYgKGlzVG9KcGcpIHtcclxuICAgICAgICAgICAgLy8gSlBHIOS4jeaUr+aMgemAj+aYju+8muWFiOW5s+mTuuWIsOeZveW6leWGjee8lueggVxyXG4gICAgICAgICAgICBwaXBlbGluZSA9IHBpcGVsaW5lLmZsYXR0ZW4oeyBiYWNrZ3JvdW5kOiB7IHI6IDI1NSwgZzogMjU1LCBiOiAyNTUgfSB9KTtcclxuICAgICAgICAgICAgb3V0cHV0ID0gYXdhaXQgcGlwZWxpbmUuanBlZyh7IHF1YWxpdHksIG1vempwZWc6IHRydWUsIGNocm9tYVN1YnNhbXBsaW5nOiAnNDoyOjAnIH0pLnRvQnVmZmVyKCk7XHJcbiAgICAgICAgfSBlbHNlIGlmICh0Z3QgPT09ICd3ZWJwJykge1xyXG4gICAgICAgICAgICAvLyBXZWJQIOaUr+aMgemAj+aYju+8iOS/neeVmSBhbHBoYe+8ie+8jOacieaNn+e8lueggeS9k+enr+mAmuW4uOi/nOWwj+S6jiBQTkdcclxuICAgICAgICAgICAgb3V0cHV0ID0gYXdhaXQgcGlwZWxpbmUud2VicCh7IHF1YWxpdHksIGVmZm9ydDogNiB9KS50b0J1ZmZlcigpO1xyXG4gICAgICAgIH0gZWxzZSB7XHJcbiAgICAgICAgICAgIG91dHB1dCA9IGF3YWl0IHBpcGVsaW5lLnBuZyh7IHF1YWxpdHksIHBhbGV0dGU6IHRydWUsIGNvbG9yczogMjU2LCBlZmZvcnQ6IDEwIH0pLnRvQnVmZmVyKCk7XHJcbiAgICAgICAgfVxyXG4gICAgfSBlbHNlIHtcclxuICAgICAgICAvLyDlm57pgIDlupPlj6rmlK/mjIEganBnL3BuZyDop6PnoIHkuI7nvJbnoIHvvIxXZWJQIOW/hemhu+i1sCBzaGFycFxyXG4gICAgICAgIGlmICh0Z3QgPT09ICd3ZWJwJyB8fCBzcmMgPT09ICd3ZWJwJykgdGhyb3cgbmV3IEVycm9yKCdXZWJQIOi9rOaNouS+nei1liBzaGFycCDlvJXmk47vvIjlvZPliY3njq/looPkuI3lj6/nlKjvvInvvIzor7flhYjlronoo4Ugc2hhcnAg5ZCO6YeN6K+VJyk7XHJcbiAgICAgICAgLy8g5Zue6YCA77yaanBlZy1qcyAvIHVwbmctanNcclxuICAgICAgICBjb25zdCBkZWNvZGVkID0gZGVjb2RlVG9SZ2JhKGZ1bGxQYXRoLCBleHQpO1xyXG4gICAgICAgIG93ID0gZGVjb2RlZC53aWR0aDtcclxuICAgICAgICBvaCA9IGRlY29kZWQuaGVpZ2h0O1xyXG4gICAgICAgIGNvbnN0IHsganBlZywgVVBORyB9ID0gbG9hZExpYnMoKTtcclxuICAgICAgICBpZiAoaXNUb0pwZykge1xyXG4gICAgICAgICAgICBpZiAoIWpwZWcpIHRocm93IG5ldyBFcnJvcignanBlZy1qcyDlupPnvLrlpLHvvIzml6Dms5XovawgSlBHJyk7XHJcbiAgICAgICAgICAgIGNvbnN0IHJnYmEgPSBmbGF0dGVuQWxwaGEoZGVjb2RlZC5yZ2JhLCBvdywgb2gpO1xyXG4gICAgICAgICAgICBvdXRwdXQgPSBCdWZmZXIuZnJvbShqcGVnLmVuY29kZSh7IGRhdGE6IHJnYmEsIHdpZHRoOiBvdywgaGVpZ2h0OiBvaCB9LCBxdWFsaXR5KS5kYXRhKTtcclxuICAgICAgICB9IGVsc2Uge1xyXG4gICAgICAgICAgICBpZiAoIVVQTkcpIHRocm93IG5ldyBFcnJvcigndXBuZy1qcyDlupPnvLrlpLHvvIzml6Dms5XovawgUE5HJyk7XHJcbiAgICAgICAgICAgIG91dHB1dCA9IEJ1ZmZlci5mcm9tKFVQTkcuZW5jb2RlKFtkZWNvZGVkLnJnYmFdLCBvdywgb2gsIG9wdHMucG5nQ29sb3JzIHx8IDI1NikpO1xyXG4gICAgICAgIH1cclxuICAgIH1cclxuXHJcbiAgICBjb252ZXJ0Q2FjaGUuc2V0KGZ1bGxQYXRoLCB7IG91dHB1dCwgb3JpZ2luYWxTaXplOiBvcmlnaW5hbEJ1Zi5sZW5ndGgsIG9sZEV4dDogc3JjLCBuZXdFeHQ6IHRndCB9KTtcclxuICAgIGNvbnN0IHJlc3VsdDogUHJldmlld1Jlc3VsdCA9IHtcclxuICAgICAgICBvazogdHJ1ZSxcclxuICAgICAgICBlbmdpbmU6IHNoYXJwID8gJ2NvbnZlcnQnIDogJ2NvbnZlcnQtZmFsbGJhY2snLFxyXG4gICAgICAgIHF1YWxpdHksXHJcbiAgICAgICAgb3JpZ2luYWxEYXRhVXJsOiAnZGF0YTonICsgbWltZU9mKHNyYykgKyAnO2Jhc2U2NCwnICsgb3JpZ2luYWxCdWYudG9TdHJpbmcoJ2Jhc2U2NCcpLFxyXG4gICAgICAgIGNvbXByZXNzZWREYXRhVXJsOiAnZGF0YTonICsgbWltZU9mKHRndCkgKyAnO2Jhc2U2NCwnICsgb3V0cHV0LnRvU3RyaW5nKCdiYXNlNjQnKSxcclxuICAgICAgICBvcmlnaW5hbFNpemU6IG9yaWdpbmFsQnVmLmxlbmd0aCxcclxuICAgICAgICBjb21wcmVzc2VkU2l6ZTogb3V0cHV0Lmxlbmd0aCxcclxuICAgICAgICBzYXZlU2l6ZTogb3JpZ2luYWxCdWYubGVuZ3RoIC0gb3V0cHV0Lmxlbmd0aCxcclxuICAgICAgICBvcmlnaW5hbFdpZHRoOiBvdyxcclxuICAgICAgICBvcmlnaW5hbEhlaWdodDogb2gsXHJcbiAgICAgICAgbmV3V2lkdGg6IG93LFxyXG4gICAgICAgIG5ld0hlaWdodDogb2gsXHJcbiAgICB9O1xyXG4gICAgY29uc29sZS5sb2coYFtJbWFnZUNvbXByZXNzb3JdIOi9rOagvOW8j+mihOiniOWujOaIkDogLiR7c3JjfSDihpIgLiR7dGd0fSwgJHsob3JpZ2luYWxCdWYubGVuZ3RoIC8gMTAyNCkudG9GaXhlZCgxKX0gS0Ig4oaSICR7KG91dHB1dC5sZW5ndGggLyAxMDI0KS50b0ZpeGVkKDEpfSBLQmApO1xyXG4gICAgcmV0dXJuIHJlc3VsdDtcclxufVxyXG5cclxuLyoqXHJcbiAqIOi9rOagvOW8j+iQveebmOWFseeUqOWKqOS9nO+8muWGmeaWsOaWh+S7tiArIC5tZXRhIOaUueWQjeS/neeVmSB1dWlkICsg5Yig6Zmk5pen5paH5Lu277yM6L+U5Zue5paw6Lev5b6EXHJcbiAqIO+8iC5tZXRhIOS/neeVmSB1dWlk77yMQ29jb3Mg6YeN5paw5a+85YWl5ZCO5Zy65pmvL+mihOWItuS9k+W8leeUqOS4jeS4ou+8iVxyXG4gKi9cclxuZnVuY3Rpb24gYXBwbHlDb252ZXJ0VG9EaXNrKGZ1bGxQYXRoOiBzdHJpbmcsIG91dHB1dDogQnVmZmVyLCBuZXdFeHQ6IHN0cmluZyk6IHN0cmluZyB7XHJcbiAgICBjb25zdCBkaXIgPSBkaXJuYW1lKGZ1bGxQYXRoKTtcclxuICAgIGNvbnN0IGJhc2UgPSBiYXNlbmFtZShmdWxsUGF0aCwgJy4nICsgYmFzZW5hbWUoZnVsbFBhdGgpLnNwbGl0KCcuJykucG9wKCkpO1xyXG4gICAgY29uc3QgbmV3UGF0aCA9IGpvaW4oZGlyLCBiYXNlICsgJy4nICsgbmV3RXh0KTtcclxuICAgIGlmIChleGlzdHNTeW5jKG5ld1BhdGgpKSB7XHJcbiAgICAgICAgdGhyb3cgbmV3IEVycm9yKGDnm67moIfmlofku7blt7LlrZjlnKjvvIzkuI3og73opobnm5Y6ICR7bmV3UGF0aH1gKTtcclxuICAgIH1cclxuICAgIC8vIDEuIOWGmeWFpeaWsOaWh+S7tlxyXG4gICAgd3JpdGVGaWxlU3luYyhuZXdQYXRoLCBvdXRwdXQpO1xyXG4gICAgLy8gMi4gLm1ldGEg5pS55ZCN77yI5L+d55WZIHV1aWTvvIzlvJXnlKjkuI3kuKLvvIlcclxuICAgIGNvbnN0IG9sZE1ldGEgPSBmdWxsUGF0aCArICcubWV0YSc7XHJcbiAgICBjb25zdCBuZXdNZXRhID0gbmV3UGF0aCArICcubWV0YSc7XHJcbiAgICBpZiAoZXhpc3RzU3luYyhvbGRNZXRhKSkge1xyXG4gICAgICAgIHJlbmFtZVN5bmMob2xkTWV0YSwgbmV3TWV0YSk7XHJcbiAgICAgICAgY29uc29sZS5sb2coYFtJbWFnZUNvbXByZXNzb3JdIC5tZXRhIOW3suaUueWQjeS/neeVmSB1dWlkOiAke2Jhc2VuYW1lKG9sZE1ldGEpfSDihpIgJHtiYXNlbmFtZShuZXdNZXRhKX1gKTtcclxuICAgIH1cclxuICAgIC8vIDMuIOWIoOmZpOaXp+aWh+S7tlxyXG4gICAgaWYgKG5ld1BhdGggIT09IGZ1bGxQYXRoKSB7XHJcbiAgICAgICAgdW5saW5rU3luYyhmdWxsUGF0aCk7XHJcbiAgICB9XHJcbiAgICByZXR1cm4gbmV3UGF0aDtcclxufVxyXG5cclxuLyoqXHJcbiAqIOehruiupOi9rOagvOW8j++8muWGmeWFpeaWsOaJqeWxleWQjeaWh+S7tiArIC5tZXRhIOaUueWQjeS/neeVmSB1dWlkICsg5Yig6Zmk5pen5paH5Lu2XHJcbiAqL1xyXG5leHBvcnQgZnVuY3Rpb24gY29uZmlybUNvbnZlcnRJbWFnZShmdWxsUGF0aDogc3RyaW5nKTogeyBvazogYm9vbGVhbjsgbmV3UGF0aDogc3RyaW5nOyBvcmlnaW5hbFNpemU6IG51bWJlcjsgY29tcHJlc3NlZFNpemU6IG51bWJlcjsgc2F2ZVNpemU6IG51bWJlciB9IHtcclxuICAgIGNvbnN0IGNhY2hlZCA9IGNvbnZlcnRDYWNoZS5nZXQoZnVsbFBhdGgpO1xyXG4gICAgaWYgKCFjYWNoZWQpIHtcclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ+acquaJvuWIsOi9rOagvOW8j+mihOiniOe7k+aenO+8jOivt+WFiOmihOiniCcpO1xyXG4gICAgfVxyXG4gICAgLy8g6a2U5pWw6Ziy5b6h77ya6L6T5Ye65YaF5a655b+F6aG755yf55qE5piv55uu5qCH5qC85byPXHJcbiAgICBpZiAoIWxvb2tzTGlrZShjYWNoZWQubmV3RXh0LCBjYWNoZWQub3V0cHV0KSkge1xyXG4gICAgICAgIHRocm93IG5ldyBFcnJvcihg6L2s5qC85byP6L6T5Ye65LiO55uu5qCH5qC85byPIC4ke2NhY2hlZC5uZXdFeHR9IOS4jeS4gOiHtO+8jOW3suaLkue7neWGmeWFpWApO1xyXG4gICAgfVxyXG4gICAgY29uc3QgbmV3UGF0aCA9IGFwcGx5Q29udmVydFRvRGlzayhmdWxsUGF0aCwgY2FjaGVkLm91dHB1dCwgY2FjaGVkLm5ld0V4dCk7XHJcbiAgICBjb252ZXJ0Q2FjaGUuZGVsZXRlKGZ1bGxQYXRoKTtcclxuICAgIHByZXZpZXdDYWNoZS5kZWxldGUoZnVsbFBhdGgpO1xyXG4gICAgZGVjb2RlQ2FjaGUuY2xlYXIoKTtcclxuICAgIGNvbnNvbGUubG9nKGBbSW1hZ2VDb21wcmVzc29yXSDovazmoLzlvI/lrozmiJA6ICR7YmFzZW5hbWUoZnVsbFBhdGgpfSDihpIgJHtiYXNlbmFtZShuZXdQYXRoKX0gKCR7KGNhY2hlZC5vcmlnaW5hbFNpemUgLyAxMDI0KS50b0ZpeGVkKDEpfSBLQiDihpIgJHsoY2FjaGVkLm91dHB1dC5sZW5ndGggLyAxMDI0KS50b0ZpeGVkKDEpfSBLQilgKTtcclxuICAgIHJldHVybiB7XHJcbiAgICAgICAgb2s6IHRydWUsXHJcbiAgICAgICAgbmV3UGF0aCxcclxuICAgICAgICBvcmlnaW5hbFNpemU6IGNhY2hlZC5vcmlnaW5hbFNpemUsXHJcbiAgICAgICAgY29tcHJlc3NlZFNpemU6IGNhY2hlZC5vdXRwdXQubGVuZ3RoLFxyXG4gICAgICAgIHNhdmVTaXplOiBjYWNoZWQub3JpZ2luYWxTaXplIC0gY2FjaGVkLm91dHB1dC5sZW5ndGgsXHJcbiAgICB9O1xyXG59XHJcblxyXG4vKipcclxuICog5a6e5rWL5Y6L57yp77ya5Y6L5Yiw5YaF5a2Y77yM6L+U5Zue55yf5a6e5Y6L57yp5ZCO5aSn5bCP77yI5LiN5YaZ5paH5Lu277yJXHJcbiAqL1xyXG5leHBvcnQgZnVuY3Rpb24gdGVzdENvbXByZXNzSW1hZ2UoZnVsbFBhdGg6IHN0cmluZywgZXh0OiBzdHJpbmcsIG9wdGlvbnM/OiBDb21wcmVzc09wdGlvbnMpOiBDb21wcmVzc1Jlc3VsdCB7XHJcbiAgICBjb25zdCBvcHRzID0gb3B0aW9ucyB8fCB7fTtcclxuICAgIGNvbnN0IHF1YWxpdHkgPSBvcHRzLnF1YWxpdHkgfHwgNzU7XHJcbiAgICBjb25zdCBwbmdDb2xvcnMgPSBvcHRzLnBuZ0NvbG9ycyB8fCAyNTY7XHJcbiAgICBpZiAoIVRFU1RBQkxFX0VYVFMuaW5jbHVkZXMoZXh0KSkge1xyXG4gICAgICAgIHRocm93IG5ldyBFcnJvcign6K+l5qC85byP5pqC5LiN5pSv5oyB5a6e5rWL5Y6L57ypOiAnICsgZXh0KTtcclxuICAgIH1cclxuICAgIGNvbnN0IHsganBlZywgVVBORyB9ID0gbG9hZExpYnMoKTtcclxuICAgIGNvbnN0IGlucHV0ID0gcmVhZEZpbGVTeW5jKGZ1bGxQYXRoKTtcclxuICAgIGNvbnN0IG9yaWdpbmFsU2l6ZSA9IGlucHV0Lmxlbmd0aDtcclxuICAgIGNvbnNvbGUubG9nKGBbSW1hZ2VDb21wcmVzc29yXSDlrp7mtYvljovnvKnlvIDlp4s6ICR7ZnVsbFBhdGh9ICgkeyhvcmlnaW5hbFNpemUgLyAxMDI0KS50b0ZpeGVkKDEpfSBLQilgKTtcclxuICAgIGxldCBvdXRwdXQ6IEJ1ZmZlcjtcclxuICAgIGlmIChleHQgPT09ICdqcGcnIHx8IGV4dCA9PT0gJ2pwZWcnKSB7XHJcbiAgICAgICAgaWYgKCFqcGVnKSB0aHJvdyBuZXcgRXJyb3IoJ2pwZWctanMg5bqT57y65aSx77yM5peg5rOV5Y6L57ypIEpQRycpO1xyXG4gICAgICAgIGNvbnN0IGRlY29kZWQgPSBqcGVnLmRlY29kZShpbnB1dCwgeyB1c2VUQXJyYXk6IHRydWUsIGZvcm1hdEFzUkdCQTogdHJ1ZSB9KTtcclxuICAgICAgICBvdXRwdXQgPSBCdWZmZXIuZnJvbShqcGVnLmVuY29kZShkZWNvZGVkLCBxdWFsaXR5KS5kYXRhKTtcclxuICAgIH1cclxuICAgIGVsc2Uge1xyXG4gICAgICAgIGlmICghVVBORykgdGhyb3cgbmV3IEVycm9yKCd1cG5nLWpzIOW6k+e8uuWkse+8jOaXoOazleWOi+e8qSBQTkcnKTtcclxuICAgICAgICBjb25zdCBpbWcgPSBVUE5HLmRlY29kZShpbnB1dCk7XHJcbiAgICAgICAgY29uc3QgcmdiYSA9IFVQTkcudG9SR0JBOChpbWcpWzBdO1xyXG4gICAgICAgIG91dHB1dCA9IEJ1ZmZlci5mcm9tKFVQTkcuZW5jb2RlKFtyZ2JhXSwgaW1nLndpZHRoLCBpbWcuaGVpZ2h0LCBwbmdDb2xvcnMpKTtcclxuICAgIH1cclxuICAgIGNvbnN0IGNvbXByZXNzZWRTaXplID0gb3V0cHV0Lmxlbmd0aDtcclxuICAgIGNvbnN0IHJlc3VsdDogQ29tcHJlc3NSZXN1bHQgPSB7XHJcbiAgICAgICAgb2s6IHRydWUsXHJcbiAgICAgICAgb3JpZ2luYWxTaXplLFxyXG4gICAgICAgIGNvbXByZXNzZWRTaXplLFxyXG4gICAgICAgIHNhdmVTaXplOiBvcmlnaW5hbFNpemUgLSBjb21wcmVzc2VkU2l6ZSxcclxuICAgICAgICByYXRpbzogb3JpZ2luYWxTaXplID4gMCA/IE1hdGgucm91bmQoKDEgLSBjb21wcmVzc2VkU2l6ZSAvIG9yaWdpbmFsU2l6ZSkgKiAxMDApIDogMCxcclxuICAgIH07XHJcbiAgICBjb25zb2xlLmxvZyhgW0ltYWdlQ29tcHJlc3Nvcl0g5a6e5rWL5Y6L57yp5a6M5oiQOiAkeyhvcmlnaW5hbFNpemUgLyAxMDI0KS50b0ZpeGVkKDEpfSBLQiDihpIgJHsoY29tcHJlc3NlZFNpemUgLyAxMDI0KS50b0ZpeGVkKDEpfSBLQiAo6IqC55yBICR7cmVzdWx0LnJhdGlvfSUpYCk7XHJcbiAgICBpZiAoY29tcHJlc3NlZFNpemUgPj0gb3JpZ2luYWxTaXplKSB7XHJcbiAgICAgICAgY29uc29sZS53YXJuKCdbSW1hZ2VDb21wcmVzc29yXSDljovnvKnlkI7kvZPnp6/mnKrlh4/lsI/vvIzlrp7pmYXlhpnlm57ml7bkvJrot7Pov4cnKTtcclxuICAgIH1cclxuICAgIHJldHVybiByZXN1bHQ7XHJcbn1cclxuXHJcbi8qKlxyXG4gKiDlrp7pmYXljovnvKnlubblhpnlm57mlofku7bvvIjljovnvKnlkI7mm7TlpKfliJnot7Pov4fvvIlcclxuICovXHJcbmV4cG9ydCBmdW5jdGlvbiBjb21wcmVzc0ltYWdlSW5QbGFjZShmdWxsUGF0aDogc3RyaW5nLCBleHQ6IHN0cmluZywgb3B0aW9ucz86IENvbXByZXNzT3B0aW9ucyk6IENvbXByZXNzUmVzdWx0IHtcclxuICAgIGNvbnN0IHJlc3VsdCA9IHRlc3RDb21wcmVzc0ltYWdlKGZ1bGxQYXRoLCBleHQsIG9wdGlvbnMpO1xyXG4gICAgaWYgKHJlc3VsdC5jb21wcmVzc2VkU2l6ZSA+PSByZXN1bHQub3JpZ2luYWxTaXplKSB7XHJcbiAgICAgICAgcmV0dXJuIHtcclxuICAgICAgICAgICAgb2s6IGZhbHNlLFxyXG4gICAgICAgICAgICBza2lwcGVkOiB0cnVlLFxyXG4gICAgICAgICAgICBtc2c6ICfljovnvKnlkI7kvZPnp6/mnKrlh4/lsI/vvIzlt7Lot7Pov4fvvIjljp/lp4sgJyArIChyZXN1bHQub3JpZ2luYWxTaXplIC8gMTAyNCkudG9GaXhlZCgxKSArICcgS0LvvIknLFxyXG4gICAgICAgICAgICBvcmlnaW5hbFNpemU6IHJlc3VsdC5vcmlnaW5hbFNpemUsXHJcbiAgICAgICAgICAgIGNvbXByZXNzZWRTaXplOiByZXN1bHQub3JpZ2luYWxTaXplLFxyXG4gICAgICAgICAgICBzYXZlU2l6ZTogMCxcclxuICAgICAgICB9O1xyXG4gICAgfVxyXG4gICAgLy8g6YeN5paw5Y6L57yp5bm25YaZ5Zue77yI5aSN55So5a6e5rWL6YC76L6R77yM566A5Y2V6LW36KeB5YaN5Y6L5LiA5qyh77yJXHJcbiAgICBjb25zdCBvcHRzID0gb3B0aW9ucyB8fCB7fTtcclxuICAgIGNvbnN0IHF1YWxpdHkgPSBvcHRzLnF1YWxpdHkgfHwgNzU7XHJcbiAgICBjb25zdCBwbmdDb2xvcnMgPSBvcHRzLnBuZ0NvbG9ycyB8fCAyNTY7XHJcbiAgICBjb25zdCB7IGpwZWcsIFVQTkcgfSA9IGxvYWRMaWJzKCk7XHJcbiAgICBjb25zdCBpbnB1dCA9IHJlYWRGaWxlU3luYyhmdWxsUGF0aCk7XHJcbiAgICBsZXQgb3V0cHV0OiBCdWZmZXI7XHJcbiAgICBpZiAoZXh0ID09PSAnanBnJyB8fCBleHQgPT09ICdqcGVnJykge1xyXG4gICAgICAgIGNvbnN0IGRlY29kZWQgPSBqcGVnLmRlY29kZShpbnB1dCwgeyB1c2VUQXJyYXk6IHRydWUsIGZvcm1hdEFzUkdCQTogdHJ1ZSB9KTtcclxuICAgICAgICBvdXRwdXQgPSBCdWZmZXIuZnJvbShqcGVnLmVuY29kZShkZWNvZGVkLCBxdWFsaXR5KS5kYXRhKTtcclxuICAgIH1cclxuICAgIGVsc2Uge1xyXG4gICAgICAgIGNvbnN0IGltZyA9IFVQTkcuZGVjb2RlKGlucHV0KTtcclxuICAgICAgICBjb25zdCByZ2JhID0gVVBORy50b1JHQkE4KGltZylbMF07XHJcbiAgICAgICAgb3V0cHV0ID0gQnVmZmVyLmZyb20oVVBORy5lbmNvZGUoW3JnYmFdLCBpbWcud2lkdGgsIGltZy5oZWlnaHQsIHBuZ0NvbG9ycykpO1xyXG4gICAgfVxyXG4gICAgd3JpdGVGaWxlU3luYyhmdWxsUGF0aCwgb3V0cHV0KTtcclxuICAgIGNvbnNvbGUubG9nKGBbSW1hZ2VDb21wcmVzc29yXSDlt7Llhpnlm57ljovnvKnmlofku7Y6ICR7ZnVsbFBhdGh9ICgkeyhyZXN1bHQub3JpZ2luYWxTaXplIC8gMTAyNCkudG9GaXhlZCgxKX0gS0Ig4oaSICR7KG91dHB1dC5sZW5ndGggLyAxMDI0KS50b0ZpeGVkKDEpfSBLQilgKTtcclxuICAgIHJldHVybiB7XHJcbiAgICAgICAgb2s6IHRydWUsXHJcbiAgICAgICAgc2tpcHBlZDogZmFsc2UsXHJcbiAgICAgICAgbXNnOiAn5Y6L57yp5a6M5oiQ77yM6IqC55yBICcgKyAoKHJlc3VsdC5vcmlnaW5hbFNpemUgLSBvdXRwdXQubGVuZ3RoKSAvIDEwMjQpLnRvRml4ZWQoMSkgKyAnIEtCJyxcclxuICAgICAgICBvcmlnaW5hbFNpemU6IHJlc3VsdC5vcmlnaW5hbFNpemUsXHJcbiAgICAgICAgY29tcHJlc3NlZFNpemU6IG91dHB1dC5sZW5ndGgsXHJcbiAgICAgICAgc2F2ZVNpemU6IHJlc3VsdC5vcmlnaW5hbFNpemUgLSBvdXRwdXQubGVuZ3RoLFxyXG4gICAgfTtcclxufVxyXG5cclxuLyoqXHJcbiAqIOS4gOmUruaJuemHj+WOi+e8qe+8iOm7mOiupOetlueVpe+8ie+8mnBuZy9qcGcvd2VicCDlnYfmjInjgIzljp/moLzlvI/jgI3ph43nvJbnoIHvvIhtb3pqcGVnL1BORyDph4/ljJYvd2VicO+8jOiHquWKqOmZjei0qOWvu+S8mO+8ie+8jFxyXG4gKiDljovlkI7ml6DmlLbnm4rliJnot7Pov4fkuI3lhpnmlofku7bjgILlhYjljovlpb3mupDlm77vvIzlr7zlh7rmnoTlu7rml7Ygc3VwZXItaHRtbCDlho3nu5/kuIDovawgV2ViUO+8jOS4pOWxguWOi+e8qeWPoOWKoOWMheS9k+abtOWwj+OAglxyXG4gKiDkuI7pooTop4jljovnvKnlkIzkuIDlpZfnvJbnoIHpgLvovpHvvIzkv53or4Hmibnph4/kuI7ljZXlvKDmlYjmnpzkuIDoh7TvvJvlm77niYfml6Doh6rliqjlpIfku73vvIzpnIDnlKjmiLfoh6rooYzmj5DkuqTniYjmnKzlupNcclxuICovXHJcbmV4cG9ydCBhc3luYyBmdW5jdGlvbiBjb21wcmVzc1RvRGVmYXVsdChmdWxsUGF0aDogc3RyaW5nLCBleHQ6IHN0cmluZywgb3B0aW9ucz86IENvbXByZXNzT3B0aW9ucyk6IFByb21pc2U8Q29tcHJlc3NSZXN1bHQ+IHtcclxuICAgIGNvbnN0IG9wdHMgPSBvcHRpb25zIHx8IHt9O1xyXG4gICAgYXNzZXJ0Q29tcHJlc3NpYmxlSW1hZ2UoZnVsbFBhdGgsIGV4dCk7XHJcbiAgICBjb25zdCBvcmlnaW5hbEJ1ZiA9IHJlYWRGaWxlU3luYyhmdWxsUGF0aCk7XHJcbiAgICBjb25zdCBvcmlnaW5hbFNpemUgPSBvcmlnaW5hbEJ1Zi5sZW5ndGg7XHJcbiAgICBjb25zb2xlLmxvZyhgW0ltYWdlQ29tcHJlc3Nvcl0g5LiA6ZSu5Y6L57yp5byA5aeLOiAke2Z1bGxQYXRofSAoJHsob3JpZ2luYWxTaXplIC8gMTAyNCkudG9GaXhlZCgxKX0gS0IpYCk7XHJcblxyXG4gICAgbGV0IG91dHB1dDogQnVmZmVyO1xyXG4gICAgY29uc3Qgc2hhcnAgPSBnZXRTaGFycCgpO1xyXG4gICAgaWYgKHNoYXJwKSB7XHJcbiAgICAgICAgY29uc3QgZW5jb2RlZCA9IGF3YWl0IHNoYXJwRW5jb2RlV2l0aFNlYXJjaChvcmlnaW5hbEJ1ZiwgZXh0LCAwLCBvcHRzLnF1YWxpdHkgfHwgNzUpO1xyXG4gICAgICAgIG91dHB1dCA9IGVuY29kZWQub3V0cHV0O1xyXG4gICAgfSBlbHNlIHtcclxuICAgICAgICAvLyDlm57pgIDvvJpqcGVnLWpzL3VwbmfvvIjkuI3nvKnmlL7vvIzlj6rph43nvJbnoIHvvIlcclxuICAgICAgICBjb25zdCB7IGpwZWcsIFVQTkcgfSA9IGxvYWRMaWJzKCk7XHJcbiAgICAgICAgY29uc3QgZGVjb2RlZCA9IGRlY29kZVRvUmdiYShmdWxsUGF0aCwgZXh0KTtcclxuICAgICAgICBpZiAoZXh0ID09PSAnanBnJyB8fCBleHQgPT09ICdqcGVnJykge1xyXG4gICAgICAgICAgICBpZiAoIWpwZWcpIHRocm93IG5ldyBFcnJvcignanBlZy1qcyDlupPnvLrlpLHvvIzml6Dms5XljovnvKkgSlBHJyk7XHJcbiAgICAgICAgICAgIG91dHB1dCA9IEJ1ZmZlci5mcm9tKGpwZWcuZW5jb2RlKHsgZGF0YTogZGVjb2RlZC5yZ2JhLCB3aWR0aDogZGVjb2RlZC53aWR0aCwgaGVpZ2h0OiBkZWNvZGVkLmhlaWdodCB9LCBvcHRzLnF1YWxpdHkgfHwgNzUpLmRhdGEpO1xyXG4gICAgICAgIH0gZWxzZSB7XHJcbiAgICAgICAgICAgIGlmICghVVBORykgdGhyb3cgbmV3IEVycm9yKCd1cG5nLWpzIOW6k+e8uuWkse+8jOaXoOazleWOi+e8qSBQTkcnKTtcclxuICAgICAgICAgICAgb3V0cHV0ID0gQnVmZmVyLmZyb20oVVBORy5lbmNvZGUoW2RlY29kZWQucmdiYV0sIGRlY29kZWQud2lkdGgsIGRlY29kZWQuaGVpZ2h0LCBvcHRzLnBuZ0NvbG9ycyB8fCAyNTYpKTtcclxuICAgICAgICB9XHJcbiAgICB9XHJcblxyXG4gICAgLy8g5Y6L5ZCO5rKh5Y+Y5bCP77yI5oiW5Y+Y5aSn77yJ5bCx5LiN5YaZ77yM6YG/5YWN55m95pS55paH5Lu25pe26Ze05oizL+avgeWbvlxyXG4gICAgaWYgKG91dHB1dC5sZW5ndGggPj0gb3JpZ2luYWxTaXplKSB7XHJcbiAgICAgICAgY29uc29sZS5sb2coYFtJbWFnZUNvbXByZXNzb3JdIOS4gOmUruWOi+e8qei3s+i/h++8iOaXoOaUtuebiu+8iTogJHtmdWxsUGF0aH0gKCR7KG9yaWdpbmFsU2l6ZSAvIDEwMjQpLnRvRml4ZWQoMSl9IEtCIOKGkiAkeyhvdXRwdXQubGVuZ3RoIC8gMTAyNCkudG9GaXhlZCgxKX0gS0IpYCk7XHJcbiAgICAgICAgcmV0dXJuIHtcclxuICAgICAgICAgICAgb2s6IGZhbHNlLFxyXG4gICAgICAgICAgICBza2lwcGVkOiB0cnVlLFxyXG4gICAgICAgICAgICBtc2c6ICfljovnvKnlkI7kvZPnp6/mnKrlh4/lsI/vvIzlt7Lot7Pov4cnLFxyXG4gICAgICAgICAgICBvcmlnaW5hbFNpemUsXHJcbiAgICAgICAgICAgIGNvbXByZXNzZWRTaXplOiBvcmlnaW5hbFNpemUsXHJcbiAgICAgICAgICAgIHNhdmVTaXplOiAwLFxyXG4gICAgICAgIH07XHJcbiAgICB9XHJcblxyXG4gICAgLy8g5YaZ5YWl5YmN6a2U5pWw6Ziy5b6h77ya6L6T5Ye65YaF5a655b+F6aG75LiO55uu5qCH5qC85byP5LiA6Ie0XHJcbiAgICBpZiAoIWxvb2tzTGlrZShleHQsIG91dHB1dCkpIHtcclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoYOaLkue7neWGmeWFpe+8muWOi+e8qee7k+aenOS4juebruagh+aWh+S7tuexu+WeiyAuJHtleHR9IOS4jeS4gOiHtDogJHtmdWxsUGF0aH1gKTtcclxuICAgIH1cclxuICAgIHdyaXRlRmlsZVN5bmMoZnVsbFBhdGgsIG91dHB1dCk7XHJcbiAgICBkZWNvZGVDYWNoZS5jbGVhcigpO1xyXG4gICAgcHJldmlld0NhY2hlLmRlbGV0ZShmdWxsUGF0aCk7XHJcbiAgICBjb25zb2xlLmxvZyhgW0ltYWdlQ29tcHJlc3Nvcl0g5LiA6ZSu5Y6L57yp5a6M5oiQOiAke2Z1bGxQYXRofSAoJHsob3JpZ2luYWxTaXplIC8gMTAyNCkudG9GaXhlZCgxKX0gS0Ig4oaSICR7KG91dHB1dC5sZW5ndGggLyAxMDI0KS50b0ZpeGVkKDEpfSBLQilgKTtcclxuICAgIHJldHVybiB7XHJcbiAgICAgICAgb2s6IHRydWUsXHJcbiAgICAgICAgc2tpcHBlZDogZmFsc2UsXHJcbiAgICAgICAgbXNnOiAn5Y6L57yp5a6M5oiQJyxcclxuICAgICAgICBvcmlnaW5hbFNpemUsXHJcbiAgICAgICAgY29tcHJlc3NlZFNpemU6IG91dHB1dC5sZW5ndGgsXHJcbiAgICAgICAgc2F2ZVNpemU6IG9yaWdpbmFsU2l6ZSAtIG91dHB1dC5sZW5ndGgsXHJcbiAgICB9O1xyXG59XHJcbiJdfQ==