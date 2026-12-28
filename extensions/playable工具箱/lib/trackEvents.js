'use strict';

// 打点事件：AppLovin 事件勾选 + 渠道包自动注入（独立插件，不依赖游戏项目内是否有 Report 组件）
// - AppLovin 标准事件是固定预设（APPLOVIN_DEFAULT_EVENTS），面板上只做勾选
// - 勾选结果存 conf/track-events.json：{ platform, events: [...] }（不存在 = 未配置，默认全选）
// - 打包渠道包后把自包含上报脚本注入每个 .html 的 </head> 前（幂等，带标记注释）：
//     · 定义 window.ReporterImpl { EventType, sendEvent→ALPlayableAnalytics.trackEvent }（有 Report 组件的游戏自动对接）
//     · 生命周期事件（LOADING / LOADED / DISPLAYED）由注入脚本按页面时机自动上报
//     · CTA_CLICKED 由注入脚本自动钩（a[href] 点击捕获 + window.open 包装），无需游戏代码
//     · 其余游戏时机事件（WIN/LOSE/RETRY…）注册进 EventType，由游戏代码在对应节点调用 sendEvent 上报

const fs = require('fs');
const path = require('path');

const CONF_FILE = path.join(__dirname, '..', 'conf', 'track-events.json');
// 注入块标记：重新打包/重复注入时先移除旧块，保证幂等
const MARK_START = '<!-- playable-toolbox:track-events:start -->';
const MARK_END = '<!-- playable-toolbox:track-events:end -->';

// AppLovin 标准事件预设（固定清单，面板勾选；与官方试玩模板事件对齐）
// auto = 插件注入后可全自动上报，无需游戏代码：
//   LOADING/LOADED/DISPLAYED = 页面生命周期；CLICK_DOWNLOAD = 钩 a 链接/window.open；
//   FSTART = 首次触摸/点击；CHALLENGE_PASS_25/50/75 = 首次交互后 10/30/60s；
//   COMPLETED = 游戏代码上报 WIN 或 LOSE 时自动连带（体验完成=无论成败）
const APPLOVIN_DEFAULT_EVENTS = [
    { key: 'LOADING', value: 'LOADING', auto: true, note: '页面开始加载（脚本执行即报）' },
    { key: 'LOADED', value: 'LOADED', auto: true, note: '页面加载完成（window load）' },
    { key: 'DISPLAYED', value: 'DISPLAYED', auto: true, note: '试玩展示（window load）' },
    { key: 'CLICK_DOWNLOAD', value: 'CTA_CLICKED', auto: true, note: '点击下载按钮（自动钩 a 链接 / window.open）' },
    { key: 'FSTART', value: 'CHALLENGE_STARTED', auto: true, note: '首次触摸/点击自动上报' },
    { key: 'CHALLENGE_PASS_25', value: 'CHALLENGE_PASS_25', auto: true, note: '首次交互后 10s 自动上报' },
    { key: 'CHALLENGE_PASS_50', value: 'CHALLENGE_PASS_50', auto: true, note: '首次交互后 30s 自动上报' },
    { key: 'CHALLENGE_PASS_75', value: 'CHALLENGE_PASS_75', auto: true, note: '首次交互后 60s 自动上报' },
    { key: 'COMPLETED', value: 'COMPLETED', auto: true, note: 'WIN/LOSE 上报时自动连带' },
    { key: 'WIN', value: 'CHALLENGE_SOLVED', auto: false, note: '游戏胜利（游戏代码上报，连带 COMPLETED）' },
    { key: 'LOSE', value: 'CHALLENGE_FAILED', auto: false, note: '游戏失败（游戏代码上报，连带 COMPLETED）' },
    { key: 'RETRY', value: 'CHALLENGE_RETRY', auto: false, note: '失败后重开（游戏代码上报，见下方示例）' },
    { key: 'ENDCARD_SHOWN', value: 'ENDCARD_SHOWN', auto: false, note: '被动跳转商店（游戏代码上报，见下方示例）' },
];

const clonePresets = () => JSON.parse(JSON.stringify(APPLOVIN_DEFAULT_EVENTS));

/**
 * 读勾选清单。返回 { events, configured }：
 * - conf 不存在 = 从未配置过 → 返回预设全选（configured=false）
 * - conf 存在 → 返回用户勾选的子集（configured=true，可以是空 = 全不注入）
 */
function load() {
    try {
        const j = JSON.parse(fs.readFileSync(CONF_FILE, 'utf8'));
        if (j && Array.isArray(j.events)) {
            return { events: j.events, configured: true };
        }
    } catch (e) { /* 不存在或损坏按未配置处理 */ }
    return { events: clonePresets(), configured: false };
}

/** 保存勾选清单（按预设补全字段，只保留预设内且勾选顺序稳定的项） */
function save(data) {
    const picked = Array.isArray(data && data.events) ? data.events : [];
    const byKey = {};
    APPLOVIN_DEFAULT_EVENTS.forEach(e => { byKey[e.key] = e; });
    const events = [];
    const seen = new Set();
    picked.forEach(e => {
        const key = String(e.key || '').trim();
        if (!byKey[key] || seen.has(key)) return;
        seen.add(key);
        events.push({ key, value: byKey[key].value, auto: byKey[key].auto, note: byKey[key].note });
    });
    const conf = { platform: 'AppLovin', events };
    fs.mkdirSync(path.dirname(CONF_FILE), { recursive: true });
    fs.writeFileSync(CONF_FILE, JSON.stringify(conf, null, 4), 'utf8');
    return conf;
}

/**
 * 生成注入到渠道包的自包含上报脚本：
 * 1) 定义 ReporterImpl（EventType 只含勾选事件；sendEvent 走 ALPlayableAnalytics.trackEvent）
 * 2) 自动上报：LOADING 立即 / LOADED、DISPLAYED 在 window load / FSTART 首次触摸 /
 *    CHALLENGE_PASS_25/50/75 首次交互后 10/30/60s / COMPLETED 在 WIN 或 LOSE 上报时连带
 * 3) 勾选 CLICK_DOWNLOAD 时自动钩 a[href] 点击与 window.open
 */
function runtimeScript(events) {
    const et = {};
    events.forEach(e => { et[e.key] = e.value; });
    const etJson = JSON.stringify(et);
    const has = k => events.some(e => e.key === k);
    const sendOnLoad = events.filter(e => e.auto && (e.key === 'LOADED' || e.key === 'DISPLAYED')).map(e => e.value);
    const sendImmediate = events.filter(e => e.auto && e.key === 'LOADING').map(e => e.value);
    const ctaValue = has('CLICK_DOWNLOAD') ? JSON.stringify(et.CLICK_DOWNLOAD) : '';
    const needFirstTouch = has('FSTART') || has('CHALLENGE_PASS_25') || has('CHALLENGE_PASS_50') || has('CHALLENGE_PASS_75');
    const passes = [[25, 10000], [50, 30000], [75, 60000]]
        .filter(([n]) => has('CHALLENGE_PASS_' + n))
        .map(([n, ms]) => ({ v: et['CHALLENGE_PASS_' + n], ms }));
    const followCompleted = has('COMPLETED') && has('WIN') && has('LOSE');

    return `(function(){
if (window.ReporterImpl) return;
var ET = ${etJson};
window.ReporterImpl = {
    EventType: ET,
    sendEvent: function (event) {
        if (!event || typeof window.ALPlayableAnalytics === 'undefined') { return; }
        window.ALPlayableAnalytics.trackEvent(event);
    }
};
function ptSend(n) { try { console.log('PLASDK.SendData: ' + n); window.ReporterImpl.sendEvent(n); } catch (e) { } }
${followCompleted ? `// COMPLETED = 体验完成（无论成败）：游戏代码报 WIN 或 LOSE 时自动连带
var _rawSend = window.ReporterImpl.sendEvent;
window.ReporterImpl.sendEvent = function (ev) {
    _rawSend(ev);
    try { if (ev === ET.WIN || ev === ET.LOSE) { setTimeout(function () { ptSend(ET.COMPLETED); }, 0); } } catch (e) { }
};` : ''}
var IMM = ${JSON.stringify(sendImmediate)};
var ONLOAD = ${JSON.stringify(sendOnLoad)};
IMM.forEach(ptSend);
if (ONLOAD.length) {
    if (document.readyState === 'complete') ONLOAD.forEach(ptSend);
    else window.addEventListener('load', function () { ONLOAD.forEach(ptSend); });
}
${needFirstTouch ? `// 首次触摸/点击 = 游戏开始：报 FSTART，并从此刻起计时报 CHALLENGE_PASS_25/50/75
var PASSES = ${JSON.stringify(passes)};
var __ptStarted = false;
function __ptOnFirstTouch() {
    if (__ptStarted) return;
    __ptStarted = true;
    document.removeEventListener('pointerdown', __ptOnFirstTouch, true);
    document.removeEventListener('touchstart', __ptOnFirstTouch, true);
    document.removeEventListener('keydown', __ptOnFirstTouch, true);
    ${has('FSTART') ? 'if (ET.FSTART) ptSend(ET.FSTART);' : ''}
    PASSES.forEach(function (p) { setTimeout(function () { ptSend(p.v); }, p.ms); });
}
document.addEventListener('pointerdown', __ptOnFirstTouch, true);
document.addEventListener('touchstart', __ptOnFirstTouch, true);
document.addEventListener('keydown', __ptOnFirstTouch, true);` : ''}
${ctaValue ? `// 点击下载按钮：钩 a 链接点击与 window.open
document.addEventListener('click', function (e) {
    var t = e.target;
    while (t && t !== document) { if (t.tagName === 'A' && t.getAttribute('href')) { ptSend(${ctaValue}); return; } t = t.parentNode; }
}, true);
var _ptOpen = window.open;
window.open = function () { ptSend(${ctaValue}); return _ptOpen.apply(this, arguments); };` : ''}
})();`;
}

function injectionBlock(events) {
    return MARK_START + '\n<script charset="utf-8">' + runtimeScript(events) + '</script>\n' + MARK_END;
}

/** 把清单注入到单个 HTML 内容（幂等：先移除旧块再插入；清单为空只移除不写入） */
function injectIntoHtml(html, events) {
    // Policy-enabled packages own analytics. Never re-inject timers at export.
    if (html.includes('window.super_html_channel = "') && html.includes('playablePolicy')) events = [];
    const block = injectionBlock(events);
    const re = new RegExp(MARK_START + '[\\s\\S]*?' + MARK_END + '\\n?', 'g');
    let out = html.replace(re, '');
    if (!events.length) return { html: out, injected: false };
    if (/<\/head>/i.test(out)) out = out.replace(/<\/head>/i, block + '\n</head>');
    else out = block + '\n' + out;
    return { html: out, injected: true };
}

/**
 * 批量注入到 build/ 下所有交付产物 .html：
 * - build/渠道包/（HTML 渠道包打包产物）
 * - build/xxx交付/（一键导出产物，渠道检查工具预览的就是这些）
 * 勾选为空时只移除旧注入不写入
 */
function injectChannels(projectPath) {
    const st = load();
    const events = st.events;
    const buildRoot = path.join(projectPath, 'build');
    let targets = [];
    let entries;
    try { entries = fs.readdirSync(buildRoot, { withFileTypes: true }); } catch (e) { entries = []; }
    for (const ent of entries) {
        if (!ent.isDirectory()) continue;
        if (ent.name === '渠道包' || /交付$/.test(ent.name)) targets.push(path.join(buildRoot, ent.name));
    }
    let total = 0, count = 0, already = 0;
    if (!targets.length || !events.length) {
        const reason = events.length ? 'build/ 下未找到 渠道包/交付 目录' : '未勾选任何打点事件（配置文件 events 为空）';
        console.log('[track-events] 注入跳过：' + reason + '；targets=' + targets.length + ', events=' + events.length + ', configured=' + st.configured + ', conf=' + CONF_FILE);
        return { total, count, skipped: true, reason, eventsCount: events.length, confPath: CONF_FILE };
    }
    for (const root of targets) {
        (function walk(dir) {
            let dirs;
            try { dirs = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
            for (const ent of dirs) {
                const full = path.join(dir, ent.name);
                if (ent.isDirectory()) { walk(full); continue; }
                if (!/\.html?$/i.test(ent.name)) continue;
                total++;
                try {
                    const html = fs.readFileSync(full, 'utf8');
                    const r = injectIntoHtml(html, events);
                    if (r.injected && r.html !== html) {
                        fs.writeFileSync(full, r.html, 'utf8');
                        count++;
                    } else if (r.injected) {
                        already++; // 内容已一致（之前注入过且事件清单没变）——也算注入成功
                    }
                } catch (e) {
                    console.warn('[playable-toolbox] 打点注入失败 ' + ent.name + ':', e.message);
                }
            }
        })(root);
    }
    console.log('[track-events] 注入完成: 新写入 ' + count + '，已是最新 ' + already + '，共 ' + total + ' 个文件（' + events.length + ' 个事件，目标: ' + targets.map(t => path.basename(t)).join(', ') + '）');
    return { total, count, already, eventsCount: events.length };
}

module.exports = { load, save, presets: clonePresets, injectChannels, injectIntoHtml, runtimeScript, APPLOVIN_DEFAULT_EVENTS, CONF_FILE };
