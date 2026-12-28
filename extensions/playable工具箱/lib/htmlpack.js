'use strict';
Object.defineProperty(exports, '__esModule', { value: true });
exports.onAfterBuild = void 0;

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// html-studio：web-mobile → 按渠道打包单文件 HTML（Brotli + Blob 原生加载）
// 完全自含：资源解压后全部转 Blob URL，引擎 XHR/fetch/<script>/<img>/Worker 统一重定向；
// 渠道 glue 内置（mraid 生命周期、下载跳转、game_ready/game_end 接口）。
// 渠道列表配置在 conf.json 的 channels。

const DATA_PLACEHOLDER = '__HTML_STUDIO_DATA__';

function loadConfig() {
    const def = {
        enable: true,
        quality: 11,
        imageWebp: true,
        imageWebpQuality: 80,
        project: '',
        channels: ['applovin', 'appier', 'adikteev', 'bigo', 'chartboost', 'common', 'facebook', 'gdt', 'google', 'google_landscape', 'google_portrait', 'inmobi', 'ironsource', 'kwai', 'liftoff', 'mintegral', 'moloco', 'nefta', 'news', 'pangle', 'remerge', 'snapchat', 'tiktok', 'unity', 'vungle', 'yandex'],
        google_play_url: '',
        appstore_url: ''
    };
    try {
        const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '../conf/html-pack.json'), 'utf-8'));
        return Object.assign(def, cfg);
    }
    catch (e) { return def; }
}

function findWebMobileDir(start) {
    if (fs.existsSync(path.join(start, 'index.html'))) return start;
    const sub = path.join(start, 'web-mobile');
    if (fs.existsSync(path.join(sub, 'index.html'))) return sub;
    return start;
}

/**
 * 读取构建任务表（builder.json 的 BuildTaskManager.taskMap）
 */
function readTasks() {
    try {
        const bj = JSON.parse(fs.readFileSync(path.join(Editor.Project.path, 'profiles', 'v2', 'packages', 'builder.json'), 'utf8'));
        return (bj.BuildTaskManager && bj.BuildTaskManager.taskMap) || {};
    } catch (e) {
        return {};
    }
}

/**
 * 由产物目录名解析构建信息（游戏名称优先取匹配任务的 options.name）
 */
function buildInfoFor(dirName) {
    const tasks = readTasks();
    let name = '';
    let bestTime = 0;
    for (const id of Object.keys(tasks)) {
        const t = tasks[id] || {};
        const opt = t.options || {};
        if (opt.outputName !== dirName) continue;
        if (opt.platform && opt.platform !== 'web-mobile') continue;
        const ts = Number(t.time) || Number(id) || 0;
        if (!name || ts >= bestTime) { name = opt.name || ''; bestTime = ts; }
    }
    return { name: name || dirName, outputName: dirName };
}

/**
 * 识别构建信息（默认取最新的 web-mobile 任务）
 * - name：游戏名称（构建发布面板「游戏名称」），用作交付子文件夹名（多迭代靠它区分）
 * - outputName：产物目录名（build/<outputName>/），用作打包源目录
 * 回退：builder.json 不可用时扫 build/ 下最新的含 index.html 的目录
 */
function detectBuild() {
    const tasks = readTasks();
    let best = null;
    let bestTime = 0;
    for (const id of Object.keys(tasks)) {
        const t = tasks[id] || {};
        const opt = t.options || {};
        if (opt.platform && opt.platform !== 'web-mobile') continue;
        const ts = Number(t.time) || Number(id) || 0;
        if (!best || ts >= bestTime) { best = opt; bestTime = ts; }
    }
    if (best && (best.outputName || best.taskName)) {
        const out = best.outputName || best.taskName;
        // 最新任务的产物目录可能已被删除，须校验存在性，否则回退到实际存在的目录
        if (fs.existsSync(path.join(Editor.Project.path, 'build', out, 'index.html'))) {
            return { name: best.name || out, outputName: out };
        }
    }
    // 回退：build/ 下最新的含 index.html 的目录
    try {
        const buildRoot = path.join(Editor.Project.path, 'build');
        let bestDir = '';
        let bestM = 0;
        for (const d of fs.readdirSync(buildRoot)) {
            if (/^(html-studio|渠道包|super-html|export)$/.test(d) || d.endsWith('交付')) continue;
            const dir = path.join(buildRoot, d);
            const idx = path.join(dir, 'index.html');
            if (fs.existsSync(idx) && fs.statSync(idx).isFile()) {
                const m = fs.statSync(idx).mtimeMs;
                if (m > bestM) { bestDir = d; bestM = m; }
            }
        }
        if (bestDir) return buildInfoFor(bestDir);
    } catch (e) { /* ignore */ }
    return { name: 'web-mobile', outputName: 'web-mobile' };
}

/**
 * 列出 build/ 下所有 web-mobile* 构建产物（供页签左侧选择）
 * @returns [{ dir, gameName, mtime }] 按修改时间倒序
 */
/**
 * 项目商店地址表（与渠道检查工具共用 商店地址.json）：项目 → appleUrl/googleUrl
 */
function storeProjects() {
    try {
        return JSON.parse(fs.readFileSync(path.join(__dirname, 'channel-check', '商店地址.json'), 'utf8'));
    } catch (e) {
        return {};
    }
}

/**
 * 动态定位 oops.ts（不写死路径，不缓存）：
 * 每个项目目录结构可能不同（assets/scripts 或 assets/script），先试常见路径，
 * 找不到再在 assets/ 下递归搜 oops.ts；每次调用都重新读磁盘，换项目永远取当前项目的值。
 */
function oopsJumpUrls() {
    try {
        const root = path.join(Editor.Project.path, 'assets');
        let p = '';
        for (const rel of ['scripts/framework/oops.ts', 'script/framework/oops.ts']) {
            const f = path.join(root, rel);
            if (fs.existsSync(f)) { p = f; break; }
        }
        if (!p) {
            const stack = [root];
            while (stack.length && !p) {
                const d = stack.pop();
                let ents;
                try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { continue; }
                for (const e of ents) {
                    const f = path.join(d, e.name);
                    if (e.isDirectory()) { if (e.name !== 'node_modules') stack.push(f); }
                    else if (e.name === 'oops.ts') { p = f; break; }
                }
            }
        }
        if (!p) return null;
        const src = fs.readFileSync(p, 'utf8');
        const apple = /appstoreUrl\s*:\s*string\s*=\s*["']([^"']+)["']/.exec(src);
        const google = /googleUrl\s*:\s*string\s*=\s*["']([^"']+)["']/.exec(src);
        if (!apple && !google) return null;
        return { apple: apple ? apple[1] : '', google: google ? google[1] : '', file: p };
    } catch (e) {
        return null;
    }
}

/**
 * 解析跳转地址：只认 oops.ts（每次打包实时读取，绝不缓存到本插件）。
 * oops.ts 读不到时才用面板里显式选择的备用项目（商店地址.json），
 * 不再使用 conf 里的 google_play_url/appstore_url——那是上个项目残留的缓存。
 */
function resolveJumpUrls(cfg) {
    const project = require('./project').config(Editor.Project.path);
    if ('googlePlayUrl' in project || 'appstoreUrl' in project) {
        return require('./project').validate({googlePlayUrl:project.googlePlayUrl,appstoreUrl:project.appstoreUrl,source:'playable.config.json'});
    }
    const oops = oopsJumpUrls();
    if (oops && (oops.apple || oops.google)) {
        return {
            googlePlayUrl: oops.google || '',
            appstoreUrl: oops.apple || '',
            source: 'oops.ts'
        };
    }
    const proj = cfg && cfg.project ? storeProjects()[cfg.project] : null;
    if (proj && (proj.appleUrl || proj.googleUrl)) {
        return { googlePlayUrl: proj.googleUrl || '', appstoreUrl: proj.appleUrl || '', source: 'project' };
    }
    console.warn('[html-studio] 未找到 oops.ts 的跳转地址，且未选择备用项目；渠道包跳转地址将为空');
    return { googlePlayUrl: '', appstoreUrl: '', source: 'none' };
}

function listBuilds() {
    const projectPath = Editor.Project.path;
    const buildRoot = path.join(projectPath, 'build');
    const out = [];
    try {
        for (const d of fs.readdirSync(buildRoot)) {
            if (!/^web-mobile/i.test(d)) continue;
            const dir = path.join(buildRoot, d);
            const idx = path.join(dir, 'index.html');
            if (!fs.existsSync(idx) || !fs.statSync(idx).isFile()) continue;
            const st = fs.statSync(idx);
            // 已构建 = build/html-studio 里实际存在以该构建「游戏名称_」为前缀的渠道文件（按名字比对）
            const info = buildInfoFor(d);
            const packed = packedByHtmlStudio(info.name);
            out.push({ dir: d, gameName: info.name, mtime: st.mtimeMs, packed: packed });
        }
    } catch (e) { /* ignore */ }
    out.sort((a, b) => (b.mtime - a.mtime) || (a.dir < b.dir ? 1 : -1));
    return out;
}

/**
 * 当前生效的打包源目录名：页签选中的（conf.buildDir，须有效）优先，否则自动识别
 */
function activeBuildDirName() {
    try {
        const conf = getConf();
        if (conf && conf.buildDir) {
            const idx = path.join(Editor.Project.path, 'build', conf.buildDir, 'index.html');
            if (fs.existsSync(idx)) return conf.buildDir;
        }
    } catch (e) { /* ignore */ }
    return detectBuild().outputName;
}

/**
 * 该构建产物是否已打包过渠道：按名字实际比对——
 * build/html-studio/<渠道>/ 下是否存在以「游戏名称_」为前缀的渠道文件
 * （删了渠道包 / 打了别的迭代覆盖后，标识自动消失）
 */
function packedByHtmlStudio(gameName) {
    try {
        const hs = path.join(Editor.Project.path, 'build', '渠道包');
        if (!fs.existsSync(hs)) return false;
        const prefix = gameName + '_';
        for (const ch of fs.readdirSync(hs)) {
            const chDir = path.join(hs, ch);
            let st;
            try { st = fs.statSync(chDir); } catch (e) { continue; }
            if (!st.isDirectory()) continue;
            for (const f of fs.readdirSync(chDir)) {
                if (f.startsWith(prefix)) return true;
            }
        }
        return false;
    } catch (e) {
        return false;
    }
}

function walk(dir, base) {
    const out = [];
    for (const name of fs.readdirSync(dir)) {
        const p = path.join(dir, name);
        const rel = base ? base + '/' + name : name;
        if (fs.statSync(p).isDirectory()) out.push(...walk(p, rel));
        else out.push({ name: rel, content: fs.readFileSync(p) });
    }
    return out;
}

// ===== 图片转 WebP（打包前处理，浏览器按文件内容嗅探解码，保留原文件名不破坏引用）=====

let sharpLib = null;
let sharpTried = false;
let sharpError = '';
function getSharp() {
    if (sharpTried) return sharpLib;
    sharpTried = true;
    // sharp 位于压缩包体工具的 node_modules（main.js 已建 junction）
    for (const p of [
        path.join(__dirname, 'resources', 'node_modules', 'sharp'),
        path.resolve(__dirname, '..', 'playable-resources', 'node_modules', 'sharp'),
        'sharp',
    ]) {
        try { sharpLib = require(p); break; } catch (e) { sharpError = e.message; }
    }
    if (!sharpLib) console.warn('[html-studio] sharp 加载失败，图片将保持原格式: ' + sharpError);
    return sharpLib;
}

function walkPaths(dir, base) {
    const out = [];
    for (const name of fs.readdirSync(dir)) {
        const p = path.join(dir, name);
        const rel = base ? base + '/' + name : name;
        if (fs.statSync(p).isDirectory()) out.push(...walkPaths(p, rel));
        else out.push(rel);
    }
    return out;
}

/**
 * 把构建产物里的 png/jpg 就地转成 webp（保留原文件名）。
 * 只在转出来更小时才替换；单个文件失败不影响整体。
 */
async function convertImagesToWebp(srcDir, quality) {
    const sharp = getSharp();
    if (!sharp) return { converted: 0, savedKB: 0, error: 'sharp 加载失败: ' + (sharpError || '未知原因') };
    let converted = 0;
    let saved = 0;
    let origTotal = 0;
    let skipped = 0;
    for (const rel of walkPaths(srcDir)) {
        if (!/\.(png|jpe?g)$/i.test(rel)) continue;
        const full = path.join(srcDir, rel);
        try {
            const st = fs.statSync(full);
            if (st.size < 2048) continue; // 太小不值得转
            const buf = fs.readFileSync(full);
            const out = await sharp(buf).webp({ lossless: true, effort: 5 }).toBuffer();
            if (out.length > 0 && out.length < buf.length) {
                fs.writeFileSync(full, out);
                converted++;
                origTotal += buf.length;
                saved += buf.length - out.length;
            } else {
                skipped++;
            }
        }
        catch (e) {
            console.warn(`[html-studio] 图片转 webp 失败（保留原图）: ${rel} - ${e.message}`);
        }
    }
    console.log(`[html-studio] 图片转 webp: ${converted} 张，${(origTotal / 1024).toFixed(1)} KB → ${((origTotal - saved) / 1024).toFixed(1)} KB，节省 ${(saved / 1024).toFixed(1)} KB${skipped ? `（另 ${skipped} 张 webp 不比原图小，已跳过）` : ''}`);
    return { converted, savedKB: saved / 1024, origKB: origTotal / 1024, skipped };
}

function scanVirtualModules(files) {
    const map = {};
    for (const f of files) {
        if (!f.name.endsWith('.js')) continue;
        const txt = f.content.toString('utf8');
        const re = /System\.register\("(chunks:\/\/\/_virtual\/[^"]+?)"/g;
        let m;
        while ((m = re.exec(txt))) {
            const full = m[1];
            const base = full.split('/').pop();
            map[base] = full;
        }
    }
    return map;
}

function packArchive(srcDir, quality) {
    const files = walk(srcDir);
    const parts = [Buffer.alloc(4)];
    parts[0].writeUInt32LE(files.length, 0);
    for (const f of files) {
        const nb = Buffer.from(f.name, 'utf8');
        const hdr = Buffer.alloc(8);
        hdr.writeUInt32LE(nb.length, 0);
        hdr.writeUInt32LE(f.content.length, 4);
        parts.push(hdr, nb, f.content);
    }
    const archive = Buffer.concat(parts);
    const comp = zlib.brotliCompressSync(archive, {
        params: { [zlib.constants.BROTLI_PARAM_QUALITY]: quality, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: archive.length }
    });
    console.log(`[html-studio] 文件 ${files.length} 个: 归档 ${(archive.length / 1024).toFixed(1)}KB → Brotli ${(comp.length / 1024).toFixed(1)}KB (q${quality})`);
    return comp.toString('base64');
}

// 渠道定义表：每渠道的下载跳转方式 / head 注入（SDK script、meta）/ 启动模式
// 依据 super-html 各渠道产物 diff 归纳：
// - download: super_html.download 函数体（可用 e、super_get_url、super_open、mraid、super_log）
// - head: 注入 </head> 前的 SDK script / meta
// - startMode: viewable（默认，mraid viewable 后启动）| immediate（页面就绪即启动）
// Unity / AppLovin: only the user's download action may open the store.
const storeMraid = `if (!url) return;
    if (window.mraid && typeof mraid.open === 'function') {
      mraid.open(url);
    } else if (!window.mraid) {
      super_open(url);
    }`;
const googleExit = `if (window.ExitApi && typeof ExitApi.exit === 'function') {
      ExitApi.exit();
    } else {
      super_log('Google ExitApi unavailable');
    }`;
const CHANNEL_DEFS = {
    _base: {
        download: `e=super_get_url(e);window.mraid?mraid.open(e):super_open(e);`,
        head: '',
        startMode: 'viewable'
    },
    applovin: { download: storeMraid }, appier: {}, common: {}, common_min: {}, ironsource: {}, remerge: {}, inmobi: {},
    facebook: { head: `<!-- FbPlayableAd.onCTAClick() -->` },
    nefta: {
        download: `var u=super_get_url(e);u||console.error('[html-studio] not set google_play_url or appstore_url');window.mraid?(u?mraid.open(u):mraid.open()):super_open(u);`
    },
    chartboost: {
        download: `e=super_get_url(e);super_log('url '+e);window.mraid?(e?mraid.open(e):mraid.open()):super_open(e);`
    },
    liftoff: {
        download: `e=super_get_url(e);super_log('url '+e);window.mraid?(e?mraid.open(e):mraid.open()):super_open(e);`,
        startMode: 'immediate'
    },
    moloco: {
        download: `window.open(url);`,
        head: `<!-- window.open(url) --><!-- FbPlayableAd.onCTAClick() --><script>document.body.addEventListener('clicks',function(e){FbPlayableAd.onCTAClick()})</script>`
    },
    news: { download: `window.open(url || e || '', '_blank');` },
    unity: {
        download: storeMraid,
        // 跳转地址由 resolveJumpUrls 解析后打入（与 glue 的 __GP_URL__/__AS_URL__ 同源），不再硬编码
        head: `<script src="mraid.js"></script><!-- https://play.google.com/store/apps/details?id=__GP_ID__ --><!-- __AS_URL__ -->`
    },
    bigo: {
        download: `window.BGY_MRAID.open();`,
        head: `<script src="https://static-web.likeevideo.com/as/common-static/big-data/dsp-public/bgy-mraid-sdk.js"></script>`
    },
    gdt: {}, gdt_landscape: {}, gdt_portrait: {},
    gdtCommon: {
        download: `window._gdtUnSdk.playAble.onClick();`,
        head: `<script type="text/javascript" src="https://qzs.gdtimg.com/union/res/union_sdk/page/unjs/unsdk.js"></script>`
    },
    google: {
        head: `<meta name="ad.orientation" content="portrait,landscape"><script type="text/javascript" src="https://tpc.googlesyndication.com/pagead/gadgets/html5/api/exitapi.js"></script>`,
        download: googleExit
    },
    google_landscape: {
        outDir: 'google',
        head: `<meta name="ad.size" content="width=480,height=320"><script type="text/javascript" src="https://tpc.googlesyndication.com/pagead/gadgets/html5/api/exitapi.js"></script>`,
        download: googleExit
    },
    google_portrait: {
        outDir: 'google',
        head: `<meta name="ad.size" content="width=320,height=480"><script type="text/javascript" src="https://tpc.googlesyndication.com/pagead/gadgets/html5/api/exitapi.js"></script>`,
        download: googleExit
    },
    kwai: {
        download: `window.ks_playable_openAppStore();`,
        head: `<script src="https://s1.kwai.net/kos/s101/nlav11187/playable/kwai-playable-sdk.js"></script>`
    },
    mintegral: { download: `window.install && window.install();` },
    pangle: {}, pangle_landscape: {}, pangle_portrait: {},
    pangleCommon: {
        download: `window.openAppStore();`,
        head: `<script src="https://sf16-muse-va.ibytedtos.com/obj/union-fe-nc-i18n/playable/sdk/playable-sdk.js"></script>`
    },
    snapchat_portrait: { download: `window.ScPlayableAd.onCTAClick();` },
    tiktok: { download: `window.openAppStore();` },
    vungle: { download: `parent.postMessage('download', '*');` },
    yandex: {
        head: `<meta name="ad.size" content="width=300,height=250">`,
        download: `window.open(super_get_url(e), '_blank');`
    },
    adikteev: {
        head: `<script type="application/javascript">var AK_CLICK_DESTINATION_URL="PLACEHOLDER_CLICK_REDIRECT";var AK_CLICK_PIXEL_URL="PLACEHOLDER_CLICK_PIXEL";</script>`
    }
};
// 继承组：gdt_* 用 gdtCommon，pangle_* 用 pangleCommon
for (const k of ['gdt', 'gdt_landscape', 'gdt_portrait']) CHANNEL_DEFS[k] = Object.assign({}, CHANNEL_DEFS.gdtCommon, CHANNEL_DEFS[k] || {});
for (const k of ['pangle', 'pangle_landscape', 'pangle_portrait']) CHANNEL_DEFS[k] = Object.assign({}, CHANNEL_DEFS.pangleCommon, CHANNEL_DEFS[k] || {});

// 渠道 glue：mraid 生命周期 + 下载跳转 + super_html 接口；super_boot_engine 由 loader 定义
const GLUE = `
window.super_html_channel = "__CHANNEL__";
window.super_log = function(c){ console.log('[html-studio] ' + c); };
window.super_get_url = function(c){
  if(c) return c;
  var ua = navigator.userAgent || navigator.vendor;
  if(/android/i.test(ua)) return super_html.google_play_url;
  return super_html.appstore_url;
};
window.super_open = function(c){
  c = c || super_get_url(c);
  var ua = navigator.userAgent || navigator.vendor;
  if(/android/i.test(ua)) window.open(c);
  else window.location.href = c;
};
window.super_html = {
  channel: window.super_html_channel,
  google_play_url: "__GP_URL__",
  appstore_url: "__AS_URL__",
  download: function(e){
    super_log('game download');
    var url = super_get_url(e);
    __DOWNLOAD__
  },
  game_ready: function(){ super_log('game ready'); },
  game_end: function(){ super_log('game end'); }
};
(function(){
  var started = false;
  function start(){ if(started) return; started = true; super_boot_engine(); }
  function onSdkReady(){
    super_log('onSdkReady');
    mraid.addEventListener('viewableChange', function(v){ if(v) start(); });
    if(mraid.isViewable()) start();
  }
  if(__START_IMMEDIATE__){ start(); }
  else if(typeof mraid !== 'undefined' && mraid.addEventListener){
    if(mraid.getState() === 'loading') mraid.addEventListener('ready', onSdkReady);
    else onSdkReady();
  } else start();
})();
`;

// Blob 加载器：解压 → Blob URL → 五类请求入口重定向 → 引擎启动入口挂到 super_boot_engine
const LOADER = `
(function(){
// ===== 诊断追踪 =====
window.__trace=[];
window.__tlog=function(m){window.__trace.push(m);try{console.log('[trace]',m)}catch(e){}};
window.addEventListener('error',function(e){__tlog('ONERROR: '+e.message+' @'+(e.filename||'').split('/').pop()+':'+e.lineno)});
window.addEventListener('unhandledrejection',function(e){var r=e.reason;__tlog('UNHANDLED: '+(r&&(r.stack||r.message)||r))});
var __res={},J2N={},N2J={},B=window.__blobs={},T=window.__raw={},td=new TextDecoder();
var _VMAP=__VMAP__;
var del=window.unbrotli(window.base64ToArrayBuffer(window.__data));
var dv=new DataView(del.buffer,del.byteOffset,del.byteLength);
var fc=dv.getUint32(0,true),off=4;
for(var i=0;i<fc;i++){
var nl=dv.getUint32(off,true);off+=4;
var cl=dv.getUint32(off,true);off+=4;
var nm=td.decode(del.subarray(off,off+nl));off+=nl;
var raw=del.slice(off,off+cl);off+=cl;
T[nm]=raw;
var MIMES={js:'text/javascript',json:'application/json',bin:'application/octet-stream',wasm:'application/wasm',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',bmp:'image/bmp',ttf:'font/ttf',otf:'font/otf',ttc:'font/collection',woff:'font/woff',woff2:'font/woff2',eot:'application/vnd.ms-fontobject',mp3:'audio/mpeg',wav:'audio/wav',mp4:'video/mp4'};
var ext=(nm.split('.').pop()||'').toLowerCase();
if(ext==='js'||ext==='mjs'){
// JS 不走 blob/网络：源码存 __res，假 URL 仅作 SystemJS registry key
__res[nm]=td.decode(raw);
var fu='blob:null/js-'+i;N2J[nm]=fu;J2N[fu]=nm;
}else{
B[nm]=URL.createObjectURL(new Blob([raw],{type:MIMES[ext]||'application/octet-stream'}));
}
}
__tlog('归档解压完成: JS '+Object.keys(__res).length+', 资源 '+Object.keys(B).length);
function norm(u){u=String(u).split('?')[0].split('#')[0];u=u.replace(/^[a-z][a-z0-9+.\\-]*:\\/\\/[^\\/]*/i,'').replace(/^\\/+/,'');var sd=location.pathname.replace(/[^\\/]*$/,'').replace(/^\\/+/,'');if(sd&&u.indexOf(sd)===0)u=u.slice(sd.length);try{u=decodeURI(u)}catch(e){}var seg=u.split('/'),o=[];for(var i=0;i<seg.length;i++){var s=seg[i];if(s===''||s==='.')continue;if(s==='..'){o.pop();continue}o.push(s)}return o.join('/')}
function patchUrl(u){if(u==null)return u;var n=norm(u);if(B[n])return B[n];if(N2J[n])return N2J[n];
if(n.indexOf('blob:')===0){var p=n.split('blob:')[1]||'';p=p.replace(/^[a-z]+:\\/*/i,'').replace(/^\\/+/,'');p=norm(p);if(B[p])return B[p];if(N2J[p])return N2J[p];var base=p.split('/').pop();for(var k in B){if(k.split('/').pop()===base)return B[k]}for(var k9 in N2J){if(k9.split('/').pop()===base)return N2J[k9]}}
return u}
function baseLookup(name){var bn=String(name).split('?')[0].split('#')[0].split('/').pop();
if(_VMAP[bn])return _VMAP[bn];
for(var k1 in N2J){if(k1.split('/').pop()===bn)return N2J[k1]}
for(var k2 in B){if(k2.split('/').pop()===bn)return B[k2]}
return null}
var _XHR=window.XMLHttpRequest;
window.XMLHttpRequest=function(){
var self=this;
this.__method='';this.__url='';
this.readyState=0;this.status=0;this.response=null;this.responseText='';this.responseType='';this.withCredentials=false;
this.onload=null;this.onerror=null;this.onabort=null;this.onprogress=null;this.onreadystatechange=null;
this.open=function(m,u){self.__method=m;self.__url=u;self.readyState=1};
this.setRequestHeader=function(){};
this.abort=function(){};
this.getAllResponseHeaders=function(){return ''};
this.getResponseHeader=function(){return null};
this.overrideMimeType=function(){};
this.addEventListener=function(t,fn){if(t==='load')self.onload=fn;else if(t==='error')self.onerror=fn;else if(t==='readystatechange')self.onreadystatechange=fn};
this.removeEventListener=function(){};
this.send=function(){
var u=String(self.__url||'');
var pu=patchUrl(u);
var nm=J2N[pu]||null;
var resFn=null;
if(!nm&&pu&&pu.indexOf('blob:')===0){for(var k in B){if(B[k]===pu){resFn=k;break}}}
// 本地 JS：返回 __res 源码
if(nm&&__res[nm]!=null){
var code=__res[nm];delete __res[nm];
self.status=200;self.readyState=4;self.response=code;self.responseText=code;
setTimeout(function(){self.onreadystatechange&&self.onreadystatechange();self.onload&&self.onload()},0);
return}
// 本地资源：按 responseType 返回字节
if(resFn&&T[resFn]){
var data=T[resFn];var rt=self.responseType;
self.status=200;self.readyState=4;
if(rt==='arraybuffer'){self.response=rawSlice(data)}
else if(rt==='blob'){self.response=new Blob([rawSlice(data)],{type:MIMES[(resFn?resFn.split('.').pop():'').toLowerCase()]||'application/octet-stream'})}
else if(rt==='json'){try{self.response=JSON.parse(td.decode(data))}catch(e){self.response=null}}
else{var txt=td.decode(data);self.responseText=txt;self.response=txt}
setTimeout(function(){self.onreadystatechange&&self.onreadystatechange();self.onload&&self.onload()},0);
return}
// 真实网络请求：原生 XHR 转发
try{
var x=new _XHR();
x.open(self.__method,u,true);
x.responseType=rt||self.responseType;
x.onload=function(){self.status=x.status;self.response=x.response;self.responseText=x.responseText;self.readyState=4;self.onload&&self.onload()};
x.onerror=function(){self.status=0;self.readyState=4;self.onerror&&self.onerror()};
x.onprogress=function(e){self.onprogress&&self.onprogress(e)};
x.send();
}catch(e){self.status=0;self.readyState=4;self.onerror&&self.onerror()}};
function rawSlice(data){try{return data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength)}catch(e){return data}}
};
// 注意：不能把 _XHR.prototype 挂回来——responseType/status 等原生 accessor setter
// 会校验 this 为真 XHR 实例，否则抛 Illegal invocation。保持默认干净原型。
window.XMLHttpRequest.UNSENT=0;window.XMLHttpRequest.OPENED=1;window.XMLHttpRequest.HEADERS_RECEIVED=2;window.XMLHttpRequest.LOADING=3;window.XMLHttpRequest.DONE=4;
var _sd=Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype,'src');
Object.defineProperty(HTMLScriptElement.prototype,'src',{set:function(v){
var pv=patchUrl(v);
if(pv&&J2N[pv]){
// 引擎下载器的 <script src=假URL>：不设原生 src，直接 eval __res 源码并派发 load
var nm=J2N[pv];var code=__res[nm];var self=this;
if(code!=null){delete __res[nm];
setTimeout(function(){
try{(0,eval)(code+'\\n//# sourceURL='+nm);__tlog('script tag eval OK: '+nm)}
catch(e){__tlog('script tag eval FAIL: '+nm+' '+((e&&(e.stack||e.message))||e));self.dispatchEvent(new Event('error'));return}
self.dispatchEvent(new Event('load'));
},0);
return}
}
_sd.set.call(this,pv);
},get:function(){return _sd.get.call(this)},configurable:true});
var _id=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src');
Object.defineProperty(HTMLImageElement.prototype,'src',{set:function(v){_id.set.call(this,patchUrl(v))},get:function(){return _id.get.call(this)},configurable:true});
var _wu=window.Worker;
if(_wu){window.Worker=function(u,o){return new _wu(patchUrl(u),o)};window.Worker.prototype=_wu.prototype}
// URL 构造函数拦截：cc.js 用 new URL(relPath, import.meta.url) 加载 .mem 等资源，
// 当 import.meta.url 为 blob:null/xxx 时浏览器以 null origin 解析，丢失 cocos-js/ 路径前缀，
// 导致 .mem 文件 fetch 失败、spine WASM 初始化不完整（Alt.SkeletonInstance is not a constructor）。
// 拦截 URL 构造：base 为 blob: 时改用原始页面 URL 作为 base，保留正确的路径上下文。
var _URL=window.URL,_pageBase=location.origin+location.pathname;
window.URL=function(u,b){
if(b&&typeof b==='string'&&b.indexOf('blob:')===0){
// spine .mem 等场景：new URL(rel, blobBase) 在 WebView 丢失路径 → 按文件名直接映射到真 blob
var bn=String(u).split('?')[0].split('#')[0].split('/').pop();
for(var kb in B){if(kb.split('/').pop()===bn)return new _URL(B[kb])}
return new _URL(u,_pageBase)}
return b?new _URL(u,b):new _URL(u)};
window.URL.prototype=_URL.prototype;window.URL.createObjectURL=_URL.createObjectURL;window.URL.revokeObjectURL=_URL.revokeObjectURL;
// 字体：FontFace 的 url(...) 由浏览器内部抓取，不走 XHR/fetch 劫持，
// 必须在构造时把归档内路径改写到 blob URL，否则单文件包里字体 404 回退系统默认字体
var _UUID_RE=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
var _FF=window.FontFace;
if(_FF){window.FontFace=function(family,src,desc){
 try{
  if(typeof src==='string'&&src.indexOf('url(')>=0){
   src=src.replace(/url\\(\\s*(['\"]?)([^)'\"]+?)\\1\\s*\\)/g,function(m,q,u){
    var pu=patchUrl(u);
    if(pu&&pu!==u&&pu.indexOf('blob:')===0)return 'url("'+pu+'")';
    var bn=String(u).split('?')[0].split('#')[0].split('/').pop();
    for(var k in B){if(k.split('/').pop()===bn)return 'url("'+B[k]+'")'}
    // uuid 兑底：引擎会用 native 目录 + 原文件名拼 URL，但归档里字体按 <uuid>.ttf 存储，
    // 拼出来的路径不存在；按 uuid 找归档条目，优先取扩展名一致的
    var mu=_UUID_RE.exec(u);
    if(mu){var ext=(bn.split('.').pop()||'').toLowerCase(),hit=null;
     for(var k3 in B){if(k3.indexOf(mu[0])>=0){if(!hit)hit=B[k3];if(k3.toLowerCase().split('.').pop()===ext){hit=B[k3];break}}}
     if(hit)return 'url("'+hit+'")'}
    return m;
   });
  }
 }catch(e){}
 return new _FF(family,src,desc);
};window.FontFace.prototype=_FF.prototype;
try{Object.getOwnPropertyNames(_FF).forEach(function(k){try{window.FontFace[k]=_FF[k]}catch(e){}})}catch(e){}}
// 字体 CSS：引擎通过注入 <style>@font-face{src:url(原始路径)} 加载字体，浏览器内部抓取不经过劫持，
// 必须在插入前把 url 改写到 blob URL（归档内字体按 native/xx/<uuid>/<原名>.ttf 存储）
var _UUID_RE2=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
function _fontBlobOf(u){
 try{
  var pu=patchUrl(u);
  if(pu&&pu!==u&&pu.indexOf('blob:')===0)return pu;
  var bn=String(u).split('?')[0].split('#')[0].split('/').pop();
  for(var k in B){if(k.split('/').pop()===bn)return B[k]}
  var mu=_UUID_RE2.exec(u);
  if(mu){var ext=(bn.split('.').pop()||'').toLowerCase(),hit=null;
   for(var k3 in B){if(k3.indexOf(mu[0])>=0){if(!hit)hit=B[k3];if(k3.toLowerCase().split('.').pop()===ext){hit=B[k3];break}}}
   if(hit)return hit}
 }catch(e){}
 return null;
}
var _append=Node.prototype.appendChild;
Node.prototype.appendChild=function(n){
 try{
  if(n&&n.tagName==='STYLE'&&typeof n.textContent==='string'&&n.textContent.indexOf('@font-face')>=0){
   n.textContent=n.textContent.replace(/url\\(\\s*(['\"]?)([^)'\\"]+?)\\1\\s*\\)/g,function(m,q,u){
    var b=_fontBlobOf(u);
    return b?'url("'+b+'")':m;
   });
  }
 }catch(e){}
 return _append.call(this,n);
};
var _f=window.fetch;
var _revB=null;function _mkRevB(){if(_revB)return _revB;_revB={};for(var k in B)_revB[B[k]]=k;return _revB}
window.fetch=function(u){
if(u instanceof _URL)u=u.href;
if(typeof u==='string')u=patchUrl(u);
if(typeof u==='string'){
// JS 假 URL → __res 源码直接合成 Response，不走网络
if(J2N[u]&&__res[J2N[u]]!=null){__tlog('fetch JS: '+J2N[u]);return Promise.resolve(new Response(__res[J2N[u]],{status:200,headers:{'Content-Type':'text/javascript'}}))}
if(u.indexOf('blob:')===0){
var fn=_mkRevB()[u];
if(fn&&T[fn]){
var ext=(fn.split('.').pop()||'').toLowerCase();
var ct='application/octet-stream';
if(ext==='json')ct='application/json';
else if(ext==='wasm')ct='application/wasm';
__tlog('fetch 资源: '+fn);
return Promise.resolve(new Response(T[fn],{status:200,headers:{'Content-Type':ct}}));
}
}
}
__tlog('fetch NATIVE: '+String(u&&u.href||u));
arguments[0]=u;
return _f.apply(this,arguments)};
var booted=false;
window.super_boot_engine=function(){
if(booted)return;booted=true;
(function wait(){
if(!window.__bootReady||typeof System==='undefined'){setTimeout(wait,50);return}
System.shouldFetch=function(){return true};
// resolve 层拦截：相对依赖经 patchUrl 统一为唯一 blob URL，
// 避免 SystemJS 以不同坏地址重复注册同一模块（spine 双实例导致 Alt.SkeletonInstance not a constructor）
var _resolve=System.resolve.bind(System);
System.resolve=function(name,parent,opts){
var r=null;
try{r=_resolve(name,parent,opts)}catch(e){r=null}
if(typeof r==='string'&&r.indexOf('blob:')===0){
  var fn=r.split('/').pop();
  if(_VMAP[fn])return _VMAP[fn];
}
if(typeof r==='string'&&r.indexOf('chunks://')===0)return r;
try{r=patchUrl(r)}catch(e){}
// 兜底：解析结果不是已知 blob（如 file:// 基底下 '../src/chunks/bundle.js' 解析到
// 不存在的页面外路径，native 不抛异常但 fetch 必败，game.init 静默中断、灰屏）
// → 按 basename 在虚拟模块表和 blob 表中查找。
if(typeof r!=='string'||(r.indexOf('blob:')!==0&&!B[norm(r)]&&!N2J[norm(r)])){
  var hit=baseLookup(name);
  if(hit){__tlog('resolve 兜底: '+name);r=hit}
}
return r};
// 等 cc 可用后钩住引擎启动关键节点
var _hooked=false;
(function hookCC(){
if(_hooked)return;
if(!window.cc||!window.cc.game||!window.cc.assetManager){setTimeout(hookCC,50);return}
try{
var gi=cc.game.init.bind(cc.game);
cc.game.init=function(o){__tlog('game.init 被调用');var p=gi(o);if(p&&p.then)p.then(function(){__tlog('game.init OK')},function(e){__tlog('game.init FAIL: '+((e&&(e.stack||e.message))||e))});return p};
var gr=cc.game.run.bind(cc.game);
cc.game.run=function(){__tlog('game.run 被调用');return gr.apply(null,arguments)};
var lb=cc.assetManager.loadBundle.bind(cc.assetManager);
cc.assetManager.loadBundle=function(){
var args=[].slice.call(arguments);var cb=null,ci=-1;
for(var i=args.length-1;i>=0;i--){if(args[i]instanceof Function){cb=args[i];ci=i;break}}
__tlog('loadBundle:'+args[0]);
if(cb){args[ci]=function(e,b){__tlog('loadBundle done:'+args[0]+':'+(e?e.message:'ok'));cb(e,b)}}
return lb.apply(null,args)};
var ls=cc.director.loadScene.bind(cc.director);
cc.director.loadScene=function(s){__tlog('loadScene:'+s);return ls.apply(null,arguments)};
_hooked=true;__tlog('引擎钩子已安装');
}catch(e){__tlog('hookCC err:'+e.message)}
setTimeout(hookCC,500)})();
setTimeout(function(){try{console.log('[trace] ===== 全量追踪 =====');window.__trace.forEach(function(m){console.log('[trace]',m)})}catch(e){}},10000);
var imRaw=T['src/import-map.json'];
if(imRaw){try{
var im=JSON.parse(td.decode(imRaw)),imps=im.imports||im;
for(var k in imps){var n=patchUrl(imps[k]);imps[k]=n;}
// JS 模块：'./文件名' 与 './完整路径' 两种精确 key → 假 URL
// basename 冲突（如 4 个 index.js）时保留路径最浅的——根目录入口 index.js 必须赢，
// 否则 System.import('./index.js') 加载到 bundle 的 index.js，入口链断裂、game.init 永不触发
for(var k2 in N2J){
var bn=k2.split('/').pop();
var b1='./'+bn;
if(!imps[b1]){imps[b1]=N2J[k2]}
else{var _old=J2N[imps[b1]];if(_old&&k2.split('/').length<_old.split('/').length)imps[b1]=N2J[k2]}
var b2='./'+k2;if(!imps[b2])imps[b2]=N2J[k2];
}
for(var k3 in B){var bk='./'+k3.split('/').pop();if(!imps[bk])imps[bk]=B[k3]}
var s=document.createElement('script');s.type='systemjs-importmap';s.textContent=JSON.stringify(im);document.head.appendChild(s);
__tlog('import map 注入完成');
}catch(e){__tlog('import map 异常: '+e.message)}}
// System.import 全量追踪：定位哪条 import 链没走通（如 'cc' → game.init）
var _simport=System.import.bind(System);
System.import=function(n){__tlog('System.import: '+n);return _simport(n).then(function(v){__tlog('import OK: '+n);return v},function(e){__tlog('import FAIL: '+n+' '+((e&&(e.stack||e.message))||e));throw e})};
// createScript 接管（super-html 验证机制）=====
// SystemJS 所有 script 加载改为假元素：从 __res 取源码 eval，彻底绕开
// WebView 的 script src/blob 加载限制与 CORS，也绕开 fetch 的 MIME 校验
var sp=System.constructor.prototype;
sp.createScript=function(url){
var el=document.createElement('script');
var ls={};
el.addEventListener=function(t,fn){ls[t]=fn};
el.src=url;
setTimeout(function(){
var nm=J2N[el.src]||J2N[url];
if(nm&&__res[nm]!=null){
var code=__res[nm];delete __res[nm];
try{(0,eval)(code+'\\n//# sourceURL='+nm);__tlog('createScript eval OK: '+nm)}
catch(e){__tlog('createScript eval FAIL: '+nm+' '+((e&&(e.stack||e.message))||e));ls.error&&ls.error();return}
}else{__tlog('createScript 未命中: '+url);ls.error&&ls.error();return}
ls.load&&ls.load();
},0);
return el};
__tlog('createScript 已接管');
// 预执行 bundle.js：让它的外层匿名模块 execute 跑起来，内部的 System.register("chunks:///_virtual/env")
// 和 rollupPluginModLoBabelHelpers 才会写入 registerRegistry。后续 internal/main bundle 的
// 虚拟依赖（./rollupPluginModLoBabelHelpers.js）解析时直接命中，不再走 loadScript（CORS 报错）。
// 注意：internal/main/resources 的 index.js 不在此预加载——必须由 Cocos 资源管线自己加载，
// 否则会过早执行游戏代码/消耗 registerRegistry，导致场景加载失败（灰屏）。
__tlog('import map 注入完成，开始预加载');
// 显式按依赖顺序加载入口模块（全部用无冲突的全路径 key）：
// 1. bundle.js → 内部 System.register("chunks:///_virtual/env|rollupPlugin...") 写入 registerRegistry
// 2. application.js → 定义 Application（含 game.init 调用逻辑）
// 3. index.js → execute 里 topLevelImport('cc') 后启动 Application → game.init → 资源管线加载 internal/main → loadScene
Promise.resolve()
.then(function(){return System.import('./src/chunks/bundle.js').then(function(){__tlog('预加载 bundle.js OK')},function(e){__tlog('预加载 bundle.js FAIL: '+(e&&(e.stack||e.message)||e));throw e})})
.then(function(){return System.import('./application.js').then(function(){__tlog('预加载 application.js OK')},function(e){__tlog('预加载 application.js FAIL: '+(e&&(e.stack||e.message)||e));throw e})})
.then(function(){return System.import('./index.js').then(function(){__tlog('预加载 index.js OK')},function(e){__tlog('预加载 index.js FAIL: '+(e&&(e.stack||e.message)||e));throw e})})
.catch(function(e){__tlog('预加载链中断')});
})();
};
// polyfills/system 直接从 __res eval（不走 script 标签，System 定义完成后等 glue 启动）
(function boot(){
function evalBoot(nm){var code=__res[nm];
if(code==null){__tlog('启动脚本缺失: '+nm);window.__bootReady=true;return}
delete __res[nm];
try{(0,eval)(code+'\\n//# sourceURL='+nm);__tlog('启动脚本 eval OK: '+nm)}
catch(e){__tlog('启动脚本 eval FAIL: '+nm+' '+((e&&(e.stack||e.message))||e))}
window.__bootReady=true}
evalBoot('src/polyfills.bundle.js');
evalBoot('src/system.bundle.js');
})();
})();
`;

function buildChannelHtml(channel, dataB64, cfg, style, title, vmJson) {
    const def = Object.assign({}, CHANNEL_DEFS._base, CHANNEL_DEFS[channel] || {});
    const urls = resolveJumpUrls(cfg);
    if (require('./compliance').supported(channel)) require('./project').validate(urls);
    let glue = GLUE
        .replace(/__CHANNEL__/g, channel)
        .replace(/__GP_URL__/g, urls.googlePlayUrl)
        .replace(/__AS_URL__/g, urls.appstoreUrl)
        .replace('__DOWNLOAD__', def.download || '')
        .replace('__START_IMMEDIATE__', def.startMode === 'immediate' ? 'true' : 'false');
    if (require('./compliance').supported(channel)) {
        glue = glue.slice(0, glue.indexOf('(function(){')) +
            '(' + require('./playable-policy').toString() + ')(' + JSON.stringify(require('./project').config(Editor.Project.path).readyAttribute || cfg.readyAttribute || '') + ');';
    }
    // head 注入里的跳转地址占位符也用解析后的真实地址（与 glue 同源，避免硬编码旧项目地址）
    const gpId = (urls.googlePlayUrl.split('id=')[1] || urls.googlePlayUrl).split('&')[0];
    const headExtra = (def.head || '')
        .replace(/__GP_ID__/g, gpId)
        .replace(/__AS_URL__/g, urls.appstoreUrl);
    const head = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>${title}</title>
<meta name="viewport" content="width=device-width,user-scalable=no,initial-scale=1,minimum-scale=1,maximum-scale=1,minimal-ui=true"/>
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="format-detection" content="telephone=no">
<meta name="renderer" content="webkit"/>
<meta name="force-rendering" content="webkit"/>
<meta name="full-screen" content="yes"/>
<meta name="x5-fullscreen" content="true"/>
<meta name="360-fullscreen" content="true"/>
<meta name="x5-page-mode" content="app">
<style>${style}</style>
${headExtra}
</head>
<body>
<div id="GameDiv" cc_exact_fit_screen="true"><div id="Cocos3dGameContainer"><canvas id="GameCanvas" oncontextmenu="event.preventDefault()" tabindex="99"></canvas></div></div>
<script charset="utf-8">${fs.readFileSync(path.join(__dirname, 'brotli_decoder.js'), 'utf8')}</script>
<script charset="utf-8">window.__data="${dataB64}";</script>
<script charset="utf-8">${LOADER.replace('__VMAP__', vmJson || '{}')}</script>
<script charset="utf-8">${glue}</script>`;
    return head;
}

// 手动打包菜单：不依赖构建钩子，对指定（或当前选中的）构建产物出全渠道包
exports.methods = {
    async packChannels(dir, selectedChannels) {
        try {
            const projectPath = Editor.Project.path;
            const pkgName = path.basename(projectPath);
            // 支持传入构建产物目录名（左侧列表挨个打包时用）；不传则用当前选中的
            const sourceName = typeof dir === 'string' && dir.trim() ? dir.trim() : activeBuildDirName();
            const info = buildInfoFor(sourceName);
            const dest = path.join(projectPath, 'build', sourceName);
            if (!fs.existsSync(path.join(dest, 'index.html'))) {
                console.error('[html-studio] 未找到 ' + dest + ' 下的 index.html，请先完成 web-mobile 构建');
                return { success: false, message: '未找到构建产物 build/' + info.outputName + '/index.html，请先构建（游戏名称: ' + info.name + '）' };
            }
            console.log('[html-studio] 手动打包开始: ' + dest + '（游戏名称: ' + info.name + '）');
            // 产物文件名用「游戏名称」作前缀（含迭代号）：产物带迭代号共存，不删旧迭代
            const safeGame = String(info.name || pkgName).replace(/[\\/:*?"<>|]/g, '-');
            // onAfterBuild 是 async，必须 await 才能拿到真实结果（否则返回 Promise 序列化为 {}）
            // 转换统计由 onAfterBuild 内部挂到 result.imageWebp
            const result = await exports.onAfterBuild({ name: safeGame, packageName: pkgName, deferCompact:true, selectedChannels }, { dest });
            // 渠道包保持全部 .html；若开屏效果已启用，自动把启动页批量注入到所有渠道包
            try {
                const { injectChannelSplash } = require('./ole/channel-wrap');
                const ir = injectChannelSplash(Editor.Project.path);
                if (!ir.skipped) console.log('[html-studio] 开屏已注入 ' + ir.count + '/' + ir.total + ' 个渠道包');
            } catch (e) {
                console.warn('[html-studio] 开屏注入失败（不影响渠道包）:', e.message);
            }
            // 打点事件清单非空时，自动把打点运行时注入到所有渠道包
            try {
                const tr = require('./trackEvents').injectChannels(Editor.Project.path);
                if (!tr.skipped) console.log('[html-studio] 打点事件已注入 ' + tr.count + '/' + tr.total + ' 个渠道包');
            } catch (e) {
                console.warn('[html-studio] 打点注入失败（不影响渠道包）:', e.message);
            }
            if (result && result.success === false) return result;
            if (!result) {
                return { success: true, count: 0, outRoot: path.join(Editor.Project.path, 'build', '渠道包') };
            }
            const policy = require('./compliance');
            for (const {channel,outPath} of result.artifacts || []) {
                if (policy.supported(channel)) fs.writeFileSync(outPath, await policy.compact(fs.readFileSync(outPath, 'utf8'), channel));
            }
            return result;
        }
        catch (e) {
            console.error('[html-studio] 手动打包失败:', e);
            return { success: false, message: e.message };
        }
    }
};

exports.onAfterBuild = async function (buildOptions, destOptions) {
    const opt = buildOptions || {};
    if (opt.platform && opt.platform !== 'web-mobile') return;
    const dest = (destOptions && destOptions.dest) || (opt.dest) || '';
    try {
        const cfg = loadConfig();
        if (!cfg.enable) { console.warn('[html-studio] 跳过: enable=' + cfg.enable); return { success: false, message: 'html-studio 已禁用（enable=false）' }; }
        const resolvedDest = dest && dest.indexOf('project://') === 0
            ? path.join(Editor.Project.path, dest.replace('project://', ''))
            : dest;
        if (!resolvedDest) { console.warn('[html-studio] 跳过: 无 dest'); return { success: false, message: '无构建产物目录' }; }
        const srcDir = findWebMobileDir(resolvedDest);
        if (!fs.existsSync(path.join(srcDir, 'index.html'))) {
            console.warn('[html-studio] 未找到 web-mobile 产物（index.html），跳过: ' + srcDir);
            return { success: false, message: '未找到 web-mobile 产物，请先构建' };
        }
        const channels = Array.isArray(opt.selectedChannels) ? opt.selectedChannels : Array.isArray(cfg.channels) && cfg.channels.length ? cfg.channels : ['common'];
        const pkgName = opt.name || opt.packageName || path.basename(Editor.Project.path);
        const title = 'Cocos Creator | ' + pkgName;
        let style = '';
        const stylePath = path.join(srcDir, 'style.css');
        if (fs.existsSync(stylePath)) style = fs.readFileSync(stylePath, 'utf8');

        // 图片转 WebP（可配 imageWebp: false 关闭；就地转换，保留原文件名）
        let webpStat = { converted: 0, savedKB: 0, skipped: 0, error: '已关闭（imageWebp=false）' };
        if (cfg.imageWebp !== false) {
            try {
                webpStat = await convertImagesToWebp(srcDir, cfg.imageWebpQuality || 80);
            } catch (e) {
                webpStat = { converted: 0, savedKB: 0, error: e.message };
                console.warn('[html-studio] 图片转 webp 异常，继续打包:', e.message);
            }
        }

        const dataB64 = packArchive(srcDir, cfg.quality || 11);
        const vmJson = JSON.stringify(scanVirtualModules(walk(srcDir)));
        console.log(`[html-studio] 虚拟模块 ${Object.keys(JSON.parse(vmJson)).length} 个`);
        const outRoot = path.join(path.dirname(resolvedDest), '渠道包');

        const artifacts = [];
        for (const channel of channels) {
            const def = Object.assign({}, CHANNEL_DEFS._base, CHANNEL_DEFS[channel] || {});
            let html = buildChannelHtml(channel, dataB64, cfg, style, title, vmJson) + '\n</body>\n</html>';
            const outDir = path.join(outRoot, def.outDir || channel);
            fs.mkdirSync(outDir, { recursive: true });
            const outPath = path.join(outDir, `${pkgName}_${channel}.html`);
            const policy = require('./compliance');
            if (policy.supported(channel) && !opt.deferCompact) html = await policy.compact(html, channel);
            fs.writeFileSync(outPath, html);
            artifacts.push({channel,outPath});
            console.log(`[html-studio] ${channel} → ${path.relative(process.cwd(), outPath)} (${(html.length / 1024).toFixed(1)}KB)`);
        }
        console.log(`[html-studio] 完成: ${channels.length} 个渠道包 → ${outRoot}`);
        return { success: true, count: channels.length, artifacts, outRoot: outRoot, imageWebp: webpStat };
    }
    catch (e) {
        console.error('[html-studio] 打包异常:', e);
        return { success: false, message: e.message };
    }
};

// ===== playable-toolbox 配置读写 =====

function confPath() {
    return path.join(__dirname, '../conf/html-pack.json');
}

function ensureConf() {
    try {
        fs.mkdirSync(path.join(__dirname, '../conf'), { recursive: true });
        if (!fs.existsSync(confPath())) {
            fs.writeFileSync(confPath(), JSON.stringify(loadConfig(), null, 2), 'utf-8');
        }
    } catch (e) { /* ignore */ }
}

function getConf() {
    return loadConfig();
}

function saveConf(cfg) {
    ensureConf();
    const merged = Object.assign(loadConfig(), cfg || {});
    fs.writeFileSync(confPath(), JSON.stringify(merged, null, 2), 'utf-8');
    return { ok: true, conf: merged };
}

exports.ensureConf = ensureConf;
exports.getConf = getConf;
exports.saveConf = saveConf;
exports.detectBuild = detectBuild;
exports.listBuilds = listBuilds;
exports.activeBuildDirName = activeBuildDirName;
exports.storeProjects = storeProjects;
exports.oopsJumpUrls = oopsJumpUrls;
exports.resolveJumpUrls = resolveJumpUrls;

/**
 * 用系统文件管理器打开目录：优先 electron shell（部分版本扩展主进程无 Editor.Shell），
 * 失败则回退到系统命令（Windows explorer / macOS open / Linux xdg-open）
 */
function openPathSafe(target) {
    try {
        try {
            const electron = require('electron');
            const shell = electron && (electron.shell || (electron.remote && electron.remote.shell));
            if (shell && typeof shell.openPath === 'function') {
                shell.openPath(target);
                return true;
            }
        } catch (e) { /* 无 electron 环境则走系统命令 */ }
        const { spawn } = require('child_process');
        if (process.platform === 'win32') spawn('explorer', [target], { detached: true, stdio: 'ignore' }).unref();
        else if (process.platform === 'darwin') spawn('open', [target], { detached: true, stdio: 'ignore' }).unref();
        else spawn('xdg-open', [target], { detached: true, stdio: 'ignore' }).unref();
        return true;
    } catch (e) {
        return false;
    }
}
exports.openPathSafe = openPathSafe;

/**
 * 打开渠道包输出文件夹（build/渠道包，不存在时退回 build）
 */
function openOutDir() {
    const dir = path.join(Editor.Project.path, 'build', '渠道包');
    const target = fs.existsSync(dir) ? dir : path.join(Editor.Project.path, 'build');
    if (openPathSafe(target)) return { ok: true, path: target };
    return { ok: false, msg: '无法打开文件夹: ' + target };
}
exports.openOutDir = openOutDir;
