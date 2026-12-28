'use strict';

// 渠道检查工具服务
// - start()：把本目录（工具 HTML + 商店地址.json + 项目规则/）用本地 HTTP 服务起来，
//   供工具箱页签 iframe 内嵌使用（http 下 fetch 同目录配置无跨域问题）
// - open()：用 Chrome/Edge 打开工具页（等效原「启动检查工具.bat」，
//   带 --allow-file-access-from-files，支持渠道交付页的 file:// 真实预览）

const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn, exec } = require('child_process');

// 本文件位于 lib/channel-check/ 下，工具文件与它同目录
const ROOT = __dirname;

const MIME = {
    '.html': 'text/html', '.htm': 'text/html', '.json': 'application/json',
    '.txt': 'text/plain', '.js': 'text/javascript', '.css': 'text/css',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
    '.webp': 'image/webp'
};

let server = null;
let port = 0;

// ===== 交付目录自动识别（build/xxxx交付，供工具页自动加载）=====
function findDeliveryDir() {
    try {
        const buildRoot = path.join(Editor.Project.path, 'build');
        let best = null;
        for (const d of fs.readdirSync(buildRoot)) {
            if (!/交付$/.test(d)) continue;
            const dir = path.join(buildRoot, d);
            let st;
            try { st = fs.statSync(dir); } catch (e) { continue; }
            if (!st.isDirectory()) continue;
            if (!best || st.mtimeMs > best.m) best = { dir, name: d, m: st.mtimeMs };
        }
        return best;
    } catch (e) {
        return null;
    }
}

function deliveryInfo() {
    const best = findDeliveryDir();
    if (!best) return null;
    const files = [];
    (function walk(d, pre) {
        let entries;
        try { entries = fs.readdirSync(d); } catch (e) { return; }
        for (const name of entries) {
            const full = path.join(d, name);
            let st;
            try { st = fs.statSync(full); } catch (e) { continue; }
            if (st.isDirectory()) walk(full, pre + name + '/');
            else files.push({ rel: pre + name, size: st.size, abs: full });
        }
    })(best.dir, '');
    return { dir: best.name, abs: best.dir, files };
}

// 机型模拟/FPS 探针：劫持 requestAnimationFrame 模拟中低端机主线程变慢，左下角实时显示 FPS
// cpu: high=不节流（纯计数） mid=每帧忙 5ms（约 1.5-2 倍减速） low=每帧忙 12ms（约 4 倍）
const PERF_BUSY = { high: 0, mid: 5, low: 12 };
const PERF_LABEL = { high: '高端机', mid: '中端机', low: '低端机' };

function perfProbeScript(cpu, showFps) {
    const busy = PERF_BUSY[cpu] || 0;
    const label = PERF_LABEL[cpu] || cpu;
    // FPS 计数优先 hook Cocos 引擎主循环（Director.tick）＝游戏真实渲染帧率（与引擎帧率上限一致，真机表现对齐）；
    // hook 不到（非 Cocos 页面）才回退用 rAF 计数（受屏幕刷新率影响，高刷屏会偏大）。机型节流仍作用于 rAF。
    return '<script>(function(){'
        + 'var F=0,L=performance.now(),EL=null,RAF_COUNT=true;'
        + 'function mk(){var d=document.createElement("div");'
        + 'd.style.cssText="position:fixed;left:8px;bottom:8px;z-index:2147483647;background:rgba(0,0,0,.65);color:#4dff88;font:bold 14px monospace;padding:4px 10px;border-radius:6px;pointer-events:none";'
        + 'document.body?document.body.appendChild(d):document.addEventListener("DOMContentLoaded",function(){document.body.appendChild(d)});return d;}'
        + (showFps ? 'EL=mk();' : '')
        + 'function upd(){var n=performance.now();if(n-L>=500){'
        + (showFps ? 'if(EL)EL.textContent=Math.round(F*1000/(n-L))+" FPS · ' + label + '";' : '')
        + 'F=0;L=n;}}'
        + 'var O=window.requestAnimationFrame.bind(window);'
        + 'window.requestAnimationFrame=function(cb){return O(function(t){'
        + (busy ? 'var s0=performance.now();while(performance.now()-s0<' + busy + '){}' : '')
        + 'if(RAF_COUNT)F++;upd();cb(t);});};'
        + 'var n=0,ht=setInterval(function(){'
        + 'try{if(window.cc&&cc.Director&&cc.Director.prototype&&typeof cc.Director.prototype.tick==="function"){'
        + 'var orig=cc.Director.prototype.tick;'
        + 'cc.Director.prototype.tick=function(){F++;upd();return orig.apply(this,arguments);};'
        + 'RAF_COUNT=false;clearInterval(ht);'
        + '}}catch(e){}'
        + 'if(++n>60)clearInterval(ht);},250);'
        + '})();</' + 'script>';
    return s;
}

// 预览跳转引导 + 诊断脚本。需求：跳转不拦截、要真实跳转过去；但 iframe 内导航到商店页会被
// X-Frame-Options 拒绝嵌入而黑屏，所以跨源跳转（商店地址）统一引导为「新窗口真实打开」：
// - a 链接点击（跨源）→ preventDefault + 新窗口打开（站内/锚点放行）
// - mraid.open(u) → 新窗口打开
// - location.href 类导航 → navigation API 拦截跨源导航后新窗口打开（Chromium 102+，Creator 内核支持）
// - window.open 本身就是新窗口，不覆写
// 每次接管都会上报 JUMPOPEN 消息（预览工具页提示条 + 转发 Creator 控制台），便于取证。
// 另保留 WebGL 上下文丢失上报（GLLOST，状态栏诊断用）。
function diagScript() {
    return '<script>(function(){'
        // OPENTRACE：最先包装 window.open，任何跳转调用都上报完整调用栈（定位是谁触发的跳转）
        + 'var _wo=window.open;'
        + 'window.open=function(u){try{parent.postMessage({__pv:1,msg:"OPENTRACE window.open("+String(u).slice(0,100)+")\\n"+String(new Error().stack||"").slice(0,600)},"*")}catch(e){}return _wo.apply(this,arguments)};'
        // 非首次预览时弹窗的根因：预览切换文件会先把 iframe 置为 about:blank，
        // 而 about:blank 的 origin 是 "null"，被误判为跨源商店跳转而弹空窗。
        // 只把 http/https 的跨源地址当作真实跳转接管，about:blank/blob:/data: 等协议一律放行
        + 'function cross(u){try{var U=new URL(u,location.href);if(U.protocol!=="http:"&&U.protocol!=="https:")return false;return U.origin!==location.origin}catch(e){return false}}'
        + 'function openReal(u){try{var w=window.open(u,"_blank");try{parent.postMessage({__pv:1,msg:"JUMPOPEN 真实跳转（新窗口）："+String(u).slice(0,120)},"*")}catch(e){}if(!w){try{parent.postMessage({__pv:1,msg:"JUMPOPENFAIL 弹窗被浏览器拦截，请允许弹窗后重试："+String(u).slice(0,100)},"*")}catch(e2){}}}catch(e){}}'
        + 'document.addEventListener("click",function(e){var t=e.target;while(t&&t!==document){if(t.tagName==="A"){var h=t.getAttribute("href");if(h&&!/^(#|javascript:|mailto:|tel:|data:)/i.test(h)&&cross(h)){e.preventDefault();try{openReal(new URL(h,location.href).href)}catch(e2){}return;}}t=t.parentNode;}},true);'
        + 'document.addEventListener("DOMContentLoaded",function(){try{if(window.mraid){window.mraid.open=function(u){if(u)openReal(u);};window.mraid.useCustomClose=window.mraid.useCustomClose||function(){};}}catch(e){}});'
        + 'try{if(window.navigation&&navigation.addEventListener){navigation.addEventListener("navigate",function(e){try{var u=e.destination&&e.destination.url||"";if(u&&cross(u)&&e.cancelable&&!e.hashChange){e.preventDefault();openReal(u);}}catch(err){}});}}catch(e){}'
        + 'var glHooked=false;'
        + 'var glPoll=setInterval(function(){try{var c=document.querySelector("canvas");'
        + 'if(c&&!c.__glHooked){c.__glHooked=true;c.addEventListener("webglcontextlost",function(e){try{parent.postMessage({__pv:1,msg:"GLLOST WebGL上下文丢失，画面黑屏（渲染层崩溃，点重载恢复）"},"*")}catch(err){}},false);glHooked=true;}'
        + 'if(glHooked)clearInterval(glPoll);}catch(e){}},1000);'
        + '})();</' + 'script>';
}

// 音效检测探针：监测未点击屏幕前是否有音频开始播放（HTMLMediaElement.play / AudioContext 进入 running）
// 命中即通过 parent.postMessage({__pv:1,msg:'AUD HIT ...'}) 上报，首个用户手势上报 'AUD GESTURE'
// 音频检测探针：检测加载后未点击屏幕就自动播放音频（Cocos WebAudio 走 AudioBufferSourceNode，HTML 音频走 play）
// 加载完毕（canvas 出现）即上报 AUD LOADED，页面端立即出结论，无需等用户点击
function audioProbeScript() {
    return '<script>(function(){'
        + 'var gestured=false;'
        + 'function send(m){try{parent.postMessage({__pv:1,msg:m},"*")}catch(e){}}'
        + '["pointerdown","touchstart","mousedown","keydown"].forEach(function(ev){window.addEventListener(ev,function(){if(!gestured){gestured=true;send("AUD GESTURE");}},true)});'
        + 'function hit(w){if(!gestured)send("AUD HIT "+w);}'
        + 'if(window.HTMLMediaElement){var _p=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(){if(!gestured)hit("<audio> 自动播放: "+((this.currentSrc||this.src||"").split("/").pop()||"未知音频"));return _p.apply(this,arguments)};}'
        + 'if(window.AudioBufferSourceNode){var _st=AudioBufferSourceNode.prototype.start;AudioBufferSourceNode.prototype.start=function(){if(!gestured)hit("BGM/音效(WebAudio)在点击前播放");return _st.apply(this,arguments)};}'
        + 'var n=0,t=setInterval(function(){n++;var c=document.querySelector("canvas");if(c){send("AUD LOADED");clearInterval(t);}if(n>120)clearInterval(t);},500);'
        + '})();</' + 'script>';
}

function deliveryFile(rel) {
    const info = deliveryInfo();
    if (!info) return null;
    const full = path.normalize(path.join(info.abs, rel));
    if (full !== info.abs && full.indexOf(info.abs + path.sep) !== 0) return null;
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return null;
    return full;
}

// 使用说明文档：/doc 返回插件根目录的使用说明.html（截图路径改写到 /doc-img/），/doc-img/<文件名> 返回截图
const DOC_IMG_DIR = path.join(__dirname, '..', '..', 'lib', 'channel-check', '试玩工具截图');
const DOC_FILE = [
    path.join(__dirname, '..', '..', 'lib', 'channel-check', '试玩工具截图', '使用说明.html'),
    path.join(__dirname, '..', '..', '使用说明.html'),
].find((p) => fs.existsSync(p)) || path.join(__dirname, '..', '..', 'lib', 'channel-check', '试玩工具截图', '使用说明.html');
function serveDoc(req, res) {
    if (req.url === '/doc' || req.url.indexOf('/doc?') === 0) {
        if (!fs.existsSync(DOC_FILE)) { res.writeHead(404); res.end('doc not found'); return true; }
        let t = fs.readFileSync(DOC_FILE, 'utf8');
        // 兼容两种图片写法：老版文档带 lib/channel-check/试玩工具截图/ 前缀；
        // 现行版用同目录相对文件名（如 src="构建渠道包.png"）。面板内经 /doc 打开时
        // 相对路径会落在 http://127.0.0.1:PORT/ 根下导致 404，统一改写到 /doc-img/。
        t = t.split('lib/channel-check/试玩工具截图/').join('/doc-img/');
        t = t.replace(/(src=["'])(?!(?:[\w.~-]+:\/\/|\/|data:|blob:|#))([^"'\/]+\.png)(?=["'])/gi, '$1/doc-img/$2');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(t);
        return true;
    }
    const m = (req.url || '').match(/^\/doc-img\/(.+)$/);
    if (m) {
        const full = path.join(DOC_IMG_DIR, path.basename(decodeURIComponent(m[1])));
        if (!fs.existsSync(full)) { res.writeHead(404); res.end('not found'); return true; }
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
        res.end(fs.readFileSync(full));
        return true;
    }
    return false;
}

// 固定端口段优先：保持工具 localStorage 的配置缓存跨会话稳定
const PORT_BASE = 18173;

// 渠道检测配置：/channel-config 读取 渠道检测.json，/channel-config-save 保存（渠道 → 检查的文件后缀 zip/html）
const CHANNEL_CONFIG_FILE = path.join(__dirname, '渠道检测.json');
const DEFAULT_CHANNEL_CONFIG = {
    adikteev: 'zip', applovin: 'html', facebook: 'zip',
    google: 'zip', google_landscape: 'zip', google_portrait: 'zip',
    inmobi: 'zip', ironsource: 'html',
    liftoff: 'zip', mintegral: 'zip', moloco: 'html',
    remerge: 'zip', snapchat_portrait: 'zip', tiktok: 'zip', unity: 'html'
};
function readChannelConfig() {
    try {
        const j = JSON.parse(fs.readFileSync(CHANNEL_CONFIG_FILE, 'utf8'));
        if (j && j.channels && Object.keys(j.channels).length) return { channels: j.channels };
    } catch (e) { /* 不存在或损坏则用默认值 */ }
    return { channels: { ...DEFAULT_CHANNEL_CONFIG } };
}
function serveChannelConfig(req, res) {
    if (req.url === '/channel-config' || req.url.indexOf('/channel-config?') === 0) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(readChannelConfig()));
        return true;
    }
    if (req.url === '/channel-config-save' || req.url.indexOf('/channel-config-save?') === 0) {
        let body = '';
        req.on('data', (c) => { body += c; if (body.length > 1e6) req.destroy(); });
        req.on('end', () => {
            try {
                const j = JSON.parse(body || '{}');
                if (!j || typeof j.channels !== 'object' || !Object.keys(j.channels).length) throw new Error('无效的渠道配置');
                fs.writeFileSync(CHANNEL_CONFIG_FILE, JSON.stringify({ channels: j.channels }, null, 2));
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end('{"ok":true}');
            } catch (e) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ ok: false, msg: e.message }));
            }
        });
        return true;
    }
    return false;
}

function handler(req, res) {
    try {
        // 使用说明文档与截图路由（面板右上角「使用说明」按钮用）
        if (serveDoc(req, res)) return;
        // 渠道检测配置读写（渠道后缀配置持久化到 渠道检测.json）
        if (serveChannelConfig(req, res)) return;
        // 交付文件静态路由：/delivery/<相对路径> 按目录结构流出，iframe/新页签可直接加载（http 页面加载 file:// 会被 Chromium 拦截）
        if (req.url && req.url.indexOf('/delivery/') === 0) {
            let rel;
            try {
                rel = decodeURIComponent(req.url.slice('/delivery/'.length).split('?')[0]);
            } catch (e) {
                rel = '';
            }
            const full = rel ? deliveryFile(rel) : null;
            if (!full) {
                res.writeHead(404);
                res.end('not found');
                return;
            }
            const ext = path.extname(full).toLowerCase();
            const mime = MIME[ext] || 'application/octet-stream';
            // html 交付页只注入 WebGL 诊断与音效探针；跳转不拦截，真实生效（需求变更：预览要真实跳转过去）
            let out = null;
            if (ext === '.html' || ext === '.htm') {
                out = fs.readFileSync(full, 'utf8');
                const head = diagScript() + audioProbeScript();
                if (/<head[^>]*>/i.test(out)) out = out.replace(/<head[^>]*>/i, (m) => m + head);
                else out = head + out;
                // 机型测试：?cpu=mid&fps=1 时额外注入节流探针 + FPS 显示
                if (req.url.indexOf('cpu=') !== -1 || req.url.indexOf('fps=1') !== -1) {
                    const qs = new URL('http://x' + req.url).searchParams;
                    const cpu = PERF_BUSY[qs.get('cpu')] !== undefined ? qs.get('cpu') : '';
                    const showFps = qs.get('fps') === '1';
                    if (cpu || showFps) {
                        const probe = perfProbeScript(cpu, showFps);
                        if (/<head[^>]*>/i.test(out)) out = out.replace(/<head[^>]*>/i, (m) => m + probe);
                        else out = probe + out;
                    }
                }
            }
            const headers = { 'Content-Type': mime, 'Cache-Control': 'no-store' };
            if (/^text\//.test(mime)) headers['Content-Type'] += '; charset=utf-8';
            if (out !== null) {
                res.writeHead(200, headers);
                res.end(out);
                return;
            }
            res.writeHead(200, headers);
            fs.createReadStream(full).pipe(res);
            return;
        }
        // API：保存 商店地址.json（添加项目/改地址后直接写回）
        if (req.url && req.url.indexOf('/api/save-store-json') === 0 && req.method === 'POST') {
            let body = '';
            req.on('data', d => { body += d; if (body.length > 5 * 1024 * 1024) req.destroy(); });
            req.on('end', () => {
                try {
                    JSON.parse(body); // 校验合法 JSON
                    fs.writeFileSync(path.join(ROOT, '商店地址.json'), body, 'utf8');
                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ ok: true }));
                } catch (e) {
                    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ ok: false, msg: e.message }));
                }
            });
            return;
        }
        // API：打开 商店地址.json 所在文件夹（资源管理器定位并选中该文件，供用户直接编辑）
        if (req.url && req.url.indexOf('/api/open-config-dir') === 0) {
            const target = path.join(ROOT, '商店地址.json');
            const file = fs.existsSync(target) ? target : ROOT;
            try {
                if (process.platform === 'win32') exec('explorer /select,"' + file + '"');
                else if (process.platform === 'darwin') exec('open -R "' + file + '"');
                else exec('xdg-open "' + path.dirname(file) + '"');
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ ok: true }));
            } catch (e) {
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ ok: false, msg: e.message }));
            }
            return;
        }
        // API：交付目录自动识别
        if (req.url && req.url.indexOf('/api/delivery') === 0) {
            const qs = new URL('http://x' + req.url).searchParams;
            if (req.url.indexOf('/api/delivery/file') === 0) {
                const rel = qs.get('rel') || '';
                const full = rel ? deliveryFile(rel) : null;
                if (!full) { res.writeHead(404); res.end('not found'); return; }
                res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
                fs.createReadStream(full).pipe(res);
                return;
            }
            const info = deliveryInfo();
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify(info
                ? { found: true, dir: info.dir, abs: info.abs, files: info.files.map(({ rel, size, abs }) => ({ rel, size, abs })) }
                : { found: false }));
            return;
        }
        let p;
        try {
            p = decodeURIComponent(String(req.url || '/').split('?')[0]);
        } catch (e) {
            p = '/';
        }
        if (p === '/') p = '/' + findEntryHtml();
        const file = path.normalize(path.join(ROOT, p));
        // 防目录穿越：只允许本目录内的文件
        if (file !== ROOT && file.indexOf(ROOT + path.sep) !== 0) {
            res.writeHead(403);
            res.end('forbidden');
            return;
        }
        let st = fs.existsSync(file) ? fs.statSync(file) : null;
        if (st && st.isDirectory()) {
            file = path.join(file, 'index.html');
            st = fs.existsSync(file) ? fs.statSync(file) : null;
        }
        if (!st) {
            res.writeHead(404);
            res.end('not found');
            return;
        }
        const ext = path.extname(file).toLowerCase();
        const mime = MIME[ext] || 'application/octet-stream';
        const headers = { 'Content-Type': mime, 'Cache-Control': 'no-store' };
        if (/^text\//.test(mime) || mime === 'application/json') headers['Content-Type'] += '; charset=utf-8';
        res.writeHead(200, headers);
        fs.createReadStream(file).pipe(res);
    } catch (e) {
        res.writeHead(500);
        res.end(String(e.message));
    }
}

function findEntryHtml() {
    try {
        const html = fs.readdirSync(ROOT).filter((f) => /\.html?$/i.test(f)).sort();
        if (html.length) return html[0];
    } catch (e) { /* ignore */ }
    return '';
}

/**
 * 启动（或复用已启动的）本地服务
 * @returns {Promise<number>} 端口；0 = 启动失败
 */
function start() {
    if (server && port) return Promise.resolve(port);
    return new Promise((resolve) => {
        let attempt = 0;
        const tryListen = () => {
            const srv = http.createServer(handler);
            srv.once('error', () => {
                srv.close();
                attempt += 1;
                if (attempt > 10) { resolve(0); return; }
                tryListen();
            });
            srv.listen(PORT_BASE + attempt, '127.0.0.1', () => {
                server = srv;
                port = PORT_BASE + attempt;
                resolve(port);
            });
        };
        tryListen();
    });
}

function stop() {
    if (server) {
        try { server.close(); } catch (e) { /* ignore */ }
        server = null;
        port = 0;
    }
}

/**
 * 用 Chrome/Edge 打开工具页（与原 bat 等效，含 file 读取放行参数）
 */
async function open() {
    const p = await start();
    if (!p) return { ok: false, msg: '本地服务启动失败' };
    const entry = findEntryHtml();
    const url = 'http://127.0.0.1:' + p + '/' + encodeURIComponent(entry);

    const env = process.env;
    const home = env.LOCALAPPDATA || env.ProgramFiles || 'C:';
    const candidates = [
        path.join(env.ProgramFiles || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(env['ProgramFiles(x86)'] || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(home, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(env['ProgramFiles(x86)'] || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(env.ProgramFiles || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ];
    const browser = candidates.find((c) => c && fs.existsSync(c));

    try {
        if (browser) {
            // 独立 user-data-dir：保证 --allow-file-access-from-files 在浏览器已开着时也生效（与原 bat 一致）
            const profile = path.join(home, 'ChannelCheckProfile');
            spawn(browser, [
                '--user-data-dir=' + profile,
                '--allow-file-access-from-files',
                '--no-first-run',
                '--no-default-browser-check',
                url,
            ], { detached: true, stdio: 'ignore' }).unref();
            return { ok: true, browser: path.basename(browser), url: url };
        }
        // 没有Chrome/Edge：退回系统默认浏览器（file:// 预览可能受限，工具内可用导入按钮）
        if (process.platform === 'win32') exec('start "" "' + url + '"');
        else if (process.platform === 'darwin') exec('open "' + url + '"');
        else exec('xdg-open "' + url + '"');
        return { ok: true, browser: 'default', url: url };
    } catch (e) {
        return { ok: false, msg: e.message };
    }
}

exports.start = start;
exports.stop = stop;
exports.open = open;
exports.findEntryHtml = findEntryHtml;
exports.perfProbeScript = perfProbeScript;
