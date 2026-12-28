"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.collectProjectChars = collectProjectChars;
exports.previewSubset = previewSubset;
exports.applySubset = applySubset;
const fs_extra_1 = require("fs-extra");
const path_1 = require("path");
// @ts-ignore 无类型声明
const subset_font_1 = (() => { const m = require("subset-font"); return (m && m.__esModule) ? m : { default: m }; })();
/**
 * 字体瘦身模块（参考【AL】字体瘦身插件的采集+子集化思路）
 * - collectProjectChars: 扫描项目 assets 下文本类文件，采集实际用到的字符集合
 * - previewSubset:      subset-font 内存子集化，返回瘦身后体积（不写文件）
 * - applySubset:        确认后子集化并替换源字体，原件备份到 playable-font-backup/
 */
// 标点符号 + 基础 ASCII（游戏 UI 几乎必用）
const COMMON_SIGNALS = ',.~!@#$%^&*()_+-=<>?/:;"\'[]{}|\\`·！￥……（）——【】、；：‘“《，。？0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ%×÷±≥≤℃';
// 常用汉字（一级常用，约 500 字）
const COMMON_CHARACTERS = '一二三四五六七八九十零百千万亿的地在人了有和是我不他这中大来上国个到说们为子就时要下以生会自着去之过家学对可里后小么心多天而能好都没出起看定还想事把那你她开如前只又于行然边样头面公法者新用当动现分方度电水化理机使点业本应合其因些外天政日社义平形相全表间与关重线内数正反明原么利比或但质气第向道命此变条没结解问意建月无系很情最立代已通并提直党程展五果料象员革位入常文总次品式活设及管特件长求老基资边流路级少图山统接知较将组见计别手角期根论运农指几九区强放决西被干做必战先回则任取据处队南给色光门即保治北造热领七口东导器压志世金增争济阶油思术极交受联什认六共权收证改清己美再采转更单风切打白教速花带安场身车例真务具万每目至达走积示议声报斗完类八离华名确才科张信马节话米整空元况今集温传土许步群广石记需段研界拉林律叫且究观越织装影算低持音众书布复容儿须际商非验连断深难近矿千周委素技备半办青省列习响约支般史感劳便团往酸历市克何除消构府称太准精值号率族维划选标写存候毛亲快效';
// 参与字符采集的文本类文件
const TEXT_EXTS = new Set(['.txt', '.json', '.js', '.ts', '.tsx', '.jsx', '.css', '.scss', '.less',
    '.html', '.htm', '.vue', '.prefab', '.fire', '.scene', '.ini', '.cfg', '.yaml', '.yml',
    '.md', '.meta', '.plist', '.xml']);
function targetFormatOf(ext) {
    if (ext === 'woff')
        return 'woff';
    if (ext === 'woff2')
        return 'woff2';
    return 'truetype'; // ttf / otf
}
/**
 * 采集项目实际用到的字符集
 * @param options.includeSignals 追加常用标点/数字/字母
 * @param options.includeCommon 追加常用汉字
 */
async function collectProjectChars(projectPath, options) {
    const opts = options || {};
    const assetsDir = (0, path_1.join)(projectPath, 'assets');
    const charSet = new Set();
    let fileCount = 0;
    if (!(0, fs_extra_1.existsSync)(assetsDir)) {
        throw new Error('assets 目录不存在: ' + assetsDir);
    }
    function walk(dir) {
        let entries;
        try {
            entries = (0, fs_extra_1.readdirSync)(dir);
        }
        catch (_a) {
            return;
        }
        for (const name of entries) {
            const full = (0, path_1.join)(dir, name);
            let stat;
            try {
                stat = (0, fs_extra_1.statSync)(full);
            }
            catch (_b) {
                continue;
            }
            if (stat.isDirectory()) {
                walk(full);
                continue;
            }
            const ext = (0, path_1.extname)(name).toLowerCase();
            if (!TEXT_EXTS.has(ext))
                continue;
            try {
                const content = (0, fs_extra_1.readFileSync)(full, 'utf-8');
                for (const ch of content) {
                    if (!/\s/.test(ch))
                        charSet.add(ch);
                }
                fileCount++;
            }
            catch (_c) {
                // 二进制或读取失败，跳过
            }
        }
    }
    walk(assetsDir);
    if (opts.includeSignals) {
        for (const ch of COMMON_SIGNALS)
            charSet.add(ch);
    }
    if (opts.includeCommon) {
        for (const ch of COMMON_CHARACTERS)
            charSet.add(ch);
    }
    const chars = Array.from(charSet).join('');
    console.log(`[FontCompressor] 字符采集完成: ${fileCount} 个文本文件, ${chars.length} 个字符${opts.includeSignals ? ' (+常用标点)' : ''}${opts.includeCommon ? ' (+常用汉字)' : ''}`);
    return { chars, charCount: chars.length, fileCount };
}
/**
 * 预览瘦身：子集化到内存，返回前后体积（不写文件）
 */
async function previewSubset(fontPath, text) {
    if (!text)
        throw new Error('字符集为空，没有可保留的字形');
    const buf = (0, fs_extra_1.readFileSync)(fontPath);
    const ext = (0, path_1.extname)(fontPath).slice(1).toLowerCase();
    const t0 = Date.now();
    const out = await (0, subset_font_1.default)(buf, text, { targetFormat: targetFormatOf(ext) });
    const result = {
        originalSize: buf.length,
        compressedSize: out.length,
        saveSize: buf.length - out.length,
        ratio: buf.length > 0 ? Math.round((1 - out.length / buf.length) * 100) : 0,
        durationMs: Date.now() - t0,
    };
    console.log(`[FontCompressor] 预览: ${(0, path_1.basename)(fontPath)} ${(buf.length / 1024).toFixed(1)} KB → ${(out.length / 1024).toFixed(1)} KB (${result.ratio}%), ${result.durationMs}ms`);
    return result;
}
/**
 * 确认瘦身：子集化并替换源字体，原件备份到 <项目>/playable-font-backup/
 */
async function applySubset(fontPath, text) {
    const buf = (0, fs_extra_1.readFileSync)(fontPath);
    const ext = (0, path_1.extname)(fontPath).slice(1).toLowerCase();
    const out = await (0, subset_font_1.default)(buf, text, { targetFormat: targetFormatOf(ext) });
    if (out.length >= buf.length) {
        return {
            ok: false, skipped: true,
            msg: '瘦身后体积未减小（' + (buf.length / 1024).toFixed(1) + ' KB），可能字符集已覆盖大部分字形，已跳过',
            originalSize: buf.length, compressedSize: buf.length, saveSize: 0, backupPath: '',
        };
    }
    // 备份原件（assets 之外，不会被引擎导入）
    let backupPath = '';
    try {
        let dir = (0, path_1.join)(fontPath, '..');
        let projectRoot = '';
        for (let i = 0; i < 12; i++) {
            if ((0, fs_extra_1.existsSync)((0, path_1.join)(dir, 'assets'))) {
                projectRoot = dir;
                break;
            }
            const parent = (0, path_1.join)(dir, '..');
            if (parent === dir)
                break;
            dir = parent;
        }
        if (!projectRoot)
            projectRoot = (0, path_1.join)(fontPath, '..');
        const backupDir = (0, path_1.join)(projectRoot, 'playable-font-backup');
        (0, fs_extra_1.ensureDirSync)(backupDir);
        const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
        const base = (0, path_1.basename)(fontPath);
        backupPath = (0, path_1.join)(backupDir, base.replace(/(\.[^.]+)$/, '.' + stamp + '$1'));
        (0, fs_extra_1.writeFileSync)(backupPath, buf);
    }
    catch (e) {
        console.warn('[FontCompressor] 备份原件失败（继续替换）:', e);
        backupPath = '';
    }
    (0, fs_extra_1.writeFileSync)(fontPath, out);
    console.log(`[FontCompressor] 已替换字体: ${(0, path_1.basename)(fontPath)} (${(buf.length / 1024).toFixed(1)} KB → ${(out.length / 1024).toFixed(1)} KB)${backupPath ? '，备份 → ' + backupPath : ''}`);
    return {
        ok: true, skipped: false,
        msg: '瘦身完成',
        originalSize: buf.length,
        compressedSize: out.length,
        saveSize: buf.length - out.length,
        backupPath,
    };
}
