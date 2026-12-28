'use strict';

// 压缩包体页签：原样移植 playable-resources 资源分析与压缩面板
// - dist/analysis + dist/panels 按原目录层级复制到 lib/resources/dist（面板 '../../../static' 相对路径不变）
// - 原面板不走消息，直接 require 分析模块，用 Vue3 挂载到 #app
// - 挂载点改名 #pr-app、样式加作用域，避免与其他页签冲突
// - 依赖（sharp/@ffmpeg/subset-font 等）由 main.js 在扩展加载时创建 node_modules 联接借用原扩展

const path = require('path');

const RES = path.join(__dirname, '..', '..', 'lib', 'resources');
const def = require(path.join(RES, 'dist', 'panels', 'default', 'index.js'));

// 把 CSS 选择器限定到 #pr-app 子树（:host 规则保持原样）
function scopeCss(css, scope) {
    return css
        .replace(/(^|\})\s*([^@{}]+?)\s*\{/g, (m, brace, sel) => {
            const scoped = sel.split(',').map((s) => {
                s = s.trim();
                if (!s) return s;
                if (s === ':host') return ':host';
                if (s.indexOf(':host ') === 0) return ':host ' + s.slice(6);
                return scope + ' ' + s;
            }).join(', ');
            return brace + ' ' + scoped + ' {';
        })
        .replace(/\{\s+/g, '{ ')
        .replace(/\s+\}/g, ' }');
}

exports.html = String(def.template || '').replace(/id="app"/g, 'id="pr-app"');
exports.style = scopeCss(String(def.style || ''), '#pr-app')
    // 原工具为独立整页设计：fixed + 100vw/100vh 会逃出页签盖住页签栏，
    // 改为 absolute（相对 .ptb-page 定位）并去掉视口单位
    .replace(/position:\s*fixed/g, 'position: absolute')
    .replace(/100vh/g, '100%')
    .replace(/100vw/g, '100%')
    + `
.ptb-page[data-page="resources"] { padding: 0; position: relative; overflow: hidden; }
.ptb-page[data-page="resources"] > div { height: 100%; }
#pr-app { height: 100%; }
`;

let mounted = null;

exports.ready = function (ctx) {
    const el = ctx.q('#pr-app');
    if (!el) {
        console.error('[playable-toolbox] 未找到 #pr-app 容器，压缩包体面板挂载失败');
        return;
    }
    if (typeof def.ready !== 'function') return;
    // 原面板通过 this.$.app 取挂载点，这里提供等价的伪面板上下文
    mounted = { $: { app: el } };
    try {
        def.ready.call(mounted);
    } catch (e) {
        console.error('[playable-toolbox] 压缩包体面板挂载失败:', e);
        mounted = null;
    }
};

exports.close = function () {
    if (mounted && typeof def.close === 'function') {
        try { def.close.call(mounted); } catch (e) { /* ignore */ }
    }
    mounted = null;
};
