'use strict';

// 渠道包开屏注入器
// 把「开屏效果」页签配置的启动页（皮肤/进度条/Logo/时长）直接注入到
// build/渠道包/ 下所有 .html 渠道包里（html-studio 格式，ole 的 wrapHtml 只支持
// super-html 的 window.__zip 格式，故这里做轻量直接注入）。
// - 幂等：已注入的文件先剥离旧片段再重新注入（改配置后重新点即可更新）
// - 进度：打包后模拟进度到 92%，游戏首场景就绪（cc.director.getScene()）后淡出移除

const fs = require('fs');
const path = require('path');
const injector = require('./injector');
const crypto = require('crypto');
const {atomic,hash,jsonScript,within} = require('./common');

const MARKER = '__ole_channel_splash';
const START = '<!-- OLE_CHANNEL_SPLASH_START -->';
const END = '<!-- OLE_CHANNEL_SPLASH_END -->';

function listChannelFiles(projectPath) {
    const root = path.join(projectPath, 'build', '渠道包');
    const out = [];
    if (!fs.existsSync(root)) return out;
    const walk = (d) => {
        let entries;
        try { entries = fs.readdirSync(d); } catch (e) { return; }
        for (const name of entries) {
            const p = path.join(d, name);
            let st;
            try { st = fs.statSync(p); } catch (e) { continue; }
            if (st.isDirectory()) walk(p);
            else if (/\.html$/i.test(name)) out.push(p);
        }
    };
    walk(root);
    return out;
}

// External HTML remains in a sandboxed iframe: no CSS or JS injected into the Cocos page.
// The same templateDocument bridge is used for preview, Super HTML and HTML Studio.
function buildExternalSplashFragment(cfg, dir) {
    const file = path.resolve(dir, cfg.templateFile || 'missing');
    if (!within(dir, file) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        throw new Error('已选择外部 HTML 模式，但模板文件不存在。请在“启动页”重新导入。');
    }
    const raw = fs.readFileSync(file, 'utf8');
    const token = crypto.randomBytes(16).toString('hex');
    const document = injector.templateDocument(raw, cfg, dir, false, token);
    const minMs = Math.max(0, Math.min(30000, Number(cfg.minDisplayMs) || 0));
    const fadeMs = Math.max(0, Math.min(10000, Number(cfg.fadeMs) || 0));
    const options = { token, document, minDisplayMs: minMs, fadeMs,
        statusText: cfg.statusText || '', readyStatusText: cfg.readyStatusText || '' };
    // 外部 HTML 模式：容器与 iframe 均为透明，背景完全由外部模板自己呈现，不再注入内部默认底色
    const css = '#__ole_channel_splash{position:fixed;inset:0;z-index:2147483000;overflow:hidden;background:transparent;opacity:1;pointer-events:auto}'
        + '#__ole_channel_template_frame{position:absolute;inset:0;width:100%;height:100%;border:0;display:block;background:transparent}'
        + '#__ole_channel_error{position:absolute;z-index:2;bottom:0;left:0;right:0;padding:16px;background:#742525;color:#fff;font:14px/1.5 sans-serif;white-space:pre-wrap}'
        + '#__ole_channel_error[hidden]{display:none!important}';
    const runtime = fs.readFileSync(path.join(__dirname, 'runtime', 'channel-bridge.js'), 'utf8').replace(/<\/script/gi, '<\\/script');
    return START + '\n<div id="' + MARKER + '" data-ole-mode="external">'
        + '<style>' + css + '</style>'
        + '<iframe id="__ole_channel_template_frame" title="外部 HTML 加载页" sandbox="allow-scripts"></iframe>'
        + '<div id="__ole_channel_error" hidden></div>'
        + '<script id="__ole_channel_template_source" type="application/json">' + jsonScript(options) + '</script>'
        + '<script>' + runtime + '</script></div>' + END;
}

// Builtin branch intentionally retains the 1.2.0 output behavior.
function buildSplashFragment(cfg, dir) {
    if (cfg.templateMode === 'external') return buildExternalSplashFragment(cfg, dir);
    const page = injector.builtinStandaloneHtml(cfg, dir);
    const styleMatch = page.match(/<style>([\s\S]*?)<\/style>/);
    const bodyMatch = page.match(/<body>([\s\S]*?)<\/body>/);
    const style = (styleMatch ? styleMatch[1] : '')
        + '\n' + (injector.builtinCss(cfg, dir) || '')
        + '\n#loader{z-index:2147483000;}';
    const loader = bodyMatch ? bodyMatch[1] : '';
    const min = Math.max(0, Math.min(30000, Number(cfg.minDisplayMs) || 0));
    const fade = Math.max(0, Math.min(10000, Number(cfg.fadeMs) || 500));
    const script = '<script>(function(){'
        + 'var root=document.getElementById("' + MARKER + '");if(!root)return;'
        + 'var fill=root.querySelector("[data-ole-progress-fill]"),txt=root.querySelector("[data-ole-progress-text]");'
        + 'var t0=Date.now(),MIN=' + min + ',FADE=' + fade + ',w=0,done=false;'
        + 'var timer=setInterval(function(){if(done)return;w+=(92-w)*0.03;if(fill)fill.style.width=w+"%";if(txt)txt.textContent=Math.round(w)+"%";},100);'
        + 'function ready(){try{return document.documentElement.getAttribute("data-busloop-ready")==="1"}catch(e){return false}}'
        + 'var poll=setInterval(function(){var t=Date.now()-t0;'
        + 'if((t>MIN&&ready())||t>60000){done=true;clearInterval(timer);clearInterval(poll);'
        + 'if(fill)fill.style.width="100%";if(txt)txt.textContent="100%";'
        + 'setTimeout(function(){root.style.transition="opacity "+FADE+"ms ease";root.style.opacity="0";'
        + 'setTimeout(function(){root.parentNode&&root.parentNode.removeChild(root)},FADE+60)},150)}},100)})();</scr' + 'ipt>';
    return START + '<div id="' + MARKER + '"><style>' + style + '</style>' + loader + script + '</div>' + END;
}

function stripSplash(html) {
    const i = html.indexOf(START);
    const j = html.indexOf(END);
    if (i < 0 || j < i) return html;
    const before = html.slice(0, i > 0 && html[i - 1] === '\n' ? i - 1 : i);
    return before + html.slice(j + END.length);
}

/**
 * 批量把开屏注入到 build/渠道包/ 下所有 .html
 * @param {string} projectPath
 * @param {object} [options] { force: true 手动包装时忽略 enabled 开关（开关只管自动包装） }
 * @returns {ok, skipped, reason, count, total, mode, files}
 */
function injectChannelSplash(projectPath, options) {
    const opts = options || {};
    const { Store } = require('./store');
    const store = new Store(projectPath);
    const cfg = store.read();
    // enabled 开关只约束自动包装；手动包装（force）始终执行
    if (!cfg.enabled && !opts.force) {
        console.log('[channel-wrap] 跳过：开屏效果未启用（enabled=false）');
        return { ok: true, skipped: true, reason: '开屏效果未启用（勾选「构建最终渠道包时自动包装」后打包才会自动注入）', count: 0, files: [] };
    }
    const fragment = buildSplashFragment(cfg, store.dir); // Validate external template before touching any channel file.
    const files = listChannelFiles(projectPath);
    if (!files.length) {
        console.log('[channel-wrap] 未找到 build/渠道包/ 下的 .html 渠道包');
        return { ok: true, skipped: true, reason: '未找到 build/渠道包/ 下的 .html 渠道包（请先在「HTML 渠道包」页签打包）', count: 0, files: [] };
    }
    const reports = [];
    for (const f of files) {
        try {
            const original = fs.readFileSync(f, 'utf8');
            if (original.includes('window.super_html_channel = "mintegral"')) continue;
            let html = original;
            if (html.indexOf(MARKER) !== -1) html = stripSplash(html); // 重新注入 = 更新为新配置
            if (/<body\b[^>]*>/i.test(html)) {
                html = html.replace(/<body\b[^>]*>/i, (m) => m + '\n' + fragment);
            } else {
                html = fragment + html;
            }
            const backupDir = path.join(store.dir, 'backups', 'html-studio');
            const backupName = hash(path.relative(projectPath, f)).slice(0, 12) + '-' + hash(original).slice(0, 16) + '.html.bak';
            const backup = path.join(backupDir, backupName);
            if (!fs.existsSync(backup)) atomic(backup, original);
            atomic(f, html);
            reports.push({ file: f, ok: true, backup });
        } catch (e) {
            reports.push({ file: f, error: e.message });
        }
    }
    const count = reports.filter((r) => r.ok).length;
    console.log('[channel-wrap] 渠道包开屏注入: ' + count + '/' + files.length + ' 个文件（enabled=' + !!cfg.enabled + ', force=' + !!opts.force + ', mode=' + (cfg.templateMode || 'builtin') + '）');
    return { ok: count === files.length, skipped: false, count, total: files.length, mode: cfg.templateMode || 'builtin', files: reports };
}

module.exports = { MARKER, listChannelFiles, buildSplashFragment, buildExternalSplashFragment, injectChannelSplash, stripSplash };
