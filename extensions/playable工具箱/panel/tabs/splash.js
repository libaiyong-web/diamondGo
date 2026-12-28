'use strict';

// 开屏效果页签：原样移植 outer-loader-editor 面板
// 模板/样式直接读取 lib/ole/panels/ 下的 view.html 与 style.css，
// controller 以 mount(app, request) 方式挂载（与原版 panels/default.js 一致），
// 消息目标由 outer-loader-editor 换成本扩展。
// 注意：ole 的 style.css 含大量元素级选择器，这里统一加 #app 作用域避免污染其他页签。

const fs = require('fs');
const path = require('path');

const OLE_PANELS = path.join(__dirname, '..', '..', 'lib', 'ole', 'panels');

// 把 CSS 选择器限定到 #app 子树（:host 规则保持原样）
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

exports.html = fs.readFileSync(path.join(OLE_PANELS, 'view.html'), 'utf8');
exports.style = scopeCss(fs.readFileSync(path.join(OLE_PANELS, 'style.css'), 'utf8'), '#app')
    // 根元素自身带 class="app"：作用域后的 `#app .app` 匹配不到根，改回复合选择器，
    // 否则根容器高度失控、整个页签一起滚（应只有左侧 aside 滚动）
    .replace(/#app \.app/g, '#app.app');

let handle = null;

exports.ready = function (ctx) {
    const mount = require(path.join(OLE_PANELS, 'controller'));
    const app = ctx.q('#app');
    if (!app) {
        console.error('[playable-toolbox] 未找到 #app 容器，开屏效果面板挂载失败');
        return;
    }
    // 与原版 panels/default.js 相同：mount(app, request)，返回 { dispose, getState }
    handle = mount(app, (message, arg) => Editor.Message.request('playable-toolbox', message, arg));
};

exports.close = function () {
    if (handle) {
        try { handle.dispose(); } catch (e) { /* ignore */ }
        handle = null;
    }
};
