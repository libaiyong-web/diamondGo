'use strict';

// playable-toolbox：试玩项目一站式工具箱
// 模块划分：
//   lib/lang.js      多语言翻译（移植 multi-lang-tool）
//   lib/htmlpack.js  HTML 渠道包（移植 html-studio：web-mobile → 各渠道单文件 HTML）
//   lib/exporter.js  一键导出（移植 build_tool：渠道产物 → build/<项目名>交付/）
//   lib/ole/         开屏效果（原样移植 outer-loader-editor，含独立面板 controller/运行时/依赖）
//   lib/channel-check/ 渠道检查（原样移植渠道文件检查工具：本地 HTTP 服务 + 浏览器启动器）
//   lib/resources/   压缩包体（原样移植 playable-resources 资源分析与压缩；依赖通过 node_modules 联接借用原扩展）

const fs = require('fs');
const path = require('path');
const lang = require('./lib/lang');
const trackEvents = require('./lib/trackEvents');
const htmlpack = require('./lib/htmlpack');
const ole = require('./lib/ole/main');
const channelCheck = require('./lib/channel-check/server');

exports.methods = {
    openPanel() {
        Editor.Panel.open('playable-toolbox');
    },

    // ===== 多语言 =====
    langTranslate: lang.translate,
    langFindFiles: lang.findLanFiles,
    langGetKeys: lang.getExistingKeys,
    langLoadEntries: lang.loadAllEntries,
    langAddConfig: lang.addConfig,

    // ===== 打点事件 =====
    trackEventsGet() { const st = trackEvents.load(); return { events: st.events, configured: st.configured, presets: trackEvents.presets() }; },
    trackEventsSave(msg) { const conf = trackEvents.save(msg); return { events: conf.events, path: trackEvents.CONF_FILE }; },
    trackEventsInjectNow() { return trackEvents.injectChannels(Editor.Project.path); },

    // ===== HTML 渠道包 =====
    htmlPack: htmlpack.methods.packChannels,
    htmlGetConf: htmlpack.getConf,
    htmlSaveConf: htmlpack.saveConf,
    htmlDetectBuild: htmlpack.detectBuild,
    htmlListBuilds: htmlpack.listBuilds,
    htmlStoreProjects: htmlpack.storeProjects,
    htmlJumpUrls: () => {
        const cfg = htmlpack.getConf();
        return { urls: htmlpack.resolveJumpUrls(cfg), source: htmlpack.resolveJumpUrls(cfg).source, oops: htmlpack.oopsJumpUrls() };
    },
    htmlOpenOutDir: htmlpack.openOutDir,

    // ===== 开屏效果（outer-loader-editor 原版消息，一一对应）=====
    getState: ole.methods.getState,
    saveConfig: ole.methods.saveConfig,
    importHtml: ole.methods.importHtml,
    importDirectory: ole.methods.importDirectory,
    refreshTemplate: ole.methods.refreshTemplate,
    chooseImage: ole.methods.chooseImage,
    preparePreview: ole.methods.preparePreview,
    resolveRules: ole.methods.resolveRules,
    builtinCss: ole.methods.builtinCss,
    builtinAssets: ole.methods.builtinAssets,
    beginBuild: ole.methods.beginBuild,
    wrapSuperHtmlOutputs: ole.methods.wrapSuperHtmlOutputs,
    wrapExisting: ole.methods.wrapExisting,
    openFolder: ole.methods.openFolder,
    readReport: ole.methods.readReport,

    // ===== 渠道检查 =====
    async channelCheckUrl() {
        const port = await channelCheck.start();
        return { url: port ? 'http://127.0.0.1:' + port : '', page: channelCheck.findEntryHtml() };
    },
    channelCheckOpen: channelCheck.open,
    channelCheckStop() {
        channelCheck.stop();
        return { ok: true };
    }
};

exports.load = function () {
    ensureResourcesModules();
    try {
        ole.load();
    } catch (e) {
        console.error('[playable-toolbox] 开屏效果模块初始化失败:', e);
    }
    console.log('[playable-toolbox] 一站式工具箱已加载');
};

// 压缩包体（playable-resources）依赖借用：用目录联接把原扩展的 node_modules
// 映射到 lib/resources/node_modules，避免复制 100MB+ 的原生依赖（sharp/@ffmpeg 等）
function ensureResourcesModules() {
    const linkPath = path.join(__dirname, 'lib', 'resources', 'node_modules');
    const target = path.resolve(__dirname, '..', 'playable-resources', 'node_modules');
    try {
        if (fs.existsSync(path.join(linkPath, 'sharp'))) return; // 已就绪
        if (fs.existsSync(linkPath)) return; // 已存在（非联接），不覆盖
        if (!fs.existsSync(target)) {
            console.warn('[playable-toolbox] 未找到 extensions/playable-resources/node_modules，压缩包体工具依赖缺失');
            return;
        }
        fs.symlinkSync(target, linkPath, 'junction');
        console.log('[playable-toolbox] 已创建 node_modules 联接（压缩包体）');
    } catch (e) {
        console.warn('[playable-toolbox] 创建 node_modules 联接失败:', e.message);
    }
}

exports.unload = function () {
    try {
        ole.unload();
    } catch (e) { /* ignore */ }
    channelCheck.stop();
};
