'use strict';

// playable-toolbox 面板：一键导出 / HTML 渠道包 / 多语言 / 启动页 / 打点事件
// 「一键导出」页签 = build_tool 原版面板移植；「启动页」页签 = outer-loader-editor 原版面板移植

const fs = require('fs');
const path = require('path');

const htmlTab = require('./tabs/htmlpack');
const exportTab = require('./tabs/export');
const langTab = require('./tabs/lang');
const eventsTab = require('./tabs/events');
const splashTab = require('./tabs/splash');
const checkTab = require('./tabs/check');
const previewCheckTab = require('./tabs/preview-check');
const resourcesTab = require('./tabs/resources');

exports.template = `
<div class="ptb-root">
  <div class="ptb-nav">
    <button class="ptb-tab active" data-page="htmlpack">HTML 渠道包</button>
    <button class="ptb-tab" data-page="resources">压缩包体</button>
    <button class="ptb-tab" data-page="lang">多语言</button>
    <button class="ptb-tab" data-page="events">打点事件</button>
    <button class="ptb-tab" data-page="splash">启动页</button>
    <button class="ptb-tab" data-page="export">一键导出</button>
    <button class="ptb-tab" data-page="check">渠道检查</button>
    <button class="ptb-tab" data-page="preview-check">预览检查</button>
    <button class="ptb-doc-btn" id="ptbDocBtn" title="打开插件使用说明">📖 使用说明</button>
  </div>
  <div class="ptb-body">
    <div class="ptb-page" data-page="htmlpack">${htmlTab.html}</div>
    <div class="ptb-page" data-page="resources" style="display:none">${resourcesTab.html}</div>
    <div class="ptb-page" data-page="lang" style="display:none">${langTab.html}</div>
    <div class="ptb-page" data-page="events" style="display:none">${eventsTab.html}</div>
    <div class="ptb-page" data-page="splash" style="display:none">${splashTab.html}</div>
    <div class="ptb-page" data-page="export" style="display:none">${exportTab.html}</div>
    <div class="ptb-page" data-page="check" style="display:none">${checkTab.html}</div>
    <div class="ptb-page" data-page="preview-check" style="display:none">${previewCheckTab.html}</div>
  </div>
  <div class="ptb-doc-overlay" id="ptbDocOverlay">
    <div class="ptb-doc-bar">
      <span>📖 插件使用说明</span>
      <button id="ptbDocClose" class="ptb-btn">✕ 关闭</button>
    </div>
    <iframe id="ptbDocFrame" title="使用说明"></iframe>
  </div>
</div>`;

exports.style = `
:host { display: block; height: 100%; }
.ptb-root {
  position: relative;
  display: flex; flex-direction: column; height: 100%; box-sizing: border-box;
  background: #1f2226; color: #c9ccd1;
  font-size: 12px; font-family: "Microsoft YaHei", "Segoe UI", Arial, sans-serif;
}
.ptb-nav {
  display: flex; gap: 2px; padding: 8px 12px 0; flex-shrink: 0;
  border-bottom: 1px solid #2e3238;
}
.ptb-tab {
  background: transparent; border: none; border-bottom: 2px solid transparent;
  color: #8b939c; padding: 6px 16px; cursor: pointer; font-size: 13px;
}
.ptb-tab:hover { color: #d7dbe0; }
.ptb-tab.active { color: #4d9fff; border-bottom-color: #4d9fff; }
.ptb-doc-btn {
  margin-left: auto; background: transparent; border: 1px solid #3a4047;
  color: #c9ccd1; border-radius: 3px; padding: 4px 12px; cursor: pointer; font-size: 12px;
}
.ptb-doc-btn:hover { color: #fff; border-color: #4d9fff; }
.ptb-doc-overlay {
  position: absolute; inset: 0; z-index: 60;
  background: #1f2226; display: none; flex-direction: column;
}
.ptb-doc-bar {
  display: flex; align-items: center; justify-content: space-between;
  padding: 8px 14px; border-bottom: 1px solid #2e3238;
  color: #e8eaed; font-weight: 600; font-size: 13px; flex-shrink: 0;
}
.ptb-doc-overlay iframe { flex: 1; border: none; width: 100%; background: #f5f7fa; }
.ptb-body { flex: 1; min-height: 0; }
.ptb-page { height: 100%; box-sizing: border-box; padding: 12px 14px; overflow: auto; }
.ptb-page[data-page="splash"] { padding: 0; overflow: hidden; }
.ptb-page[data-page="check"] { padding: 8px 10px; }
.ptb-card {
  background: #262a30; border: 1px solid #3a4047; border-radius: 4px;
  padding: 12px 14px; margin-bottom: 12px;
}
.ptb-title { font-weight: 600; color: #e8eaed; margin-bottom: 8px; font-size: 13px; }
.ptb-desc { color: #7a8189; margin-bottom: 10px; }
.ptb-row { display: flex; align-items: center; gap: 14px; margin: 8px 0; flex-wrap: wrap; }
.ptb-row label { display: flex; align-items: center; gap: 5px; cursor: pointer; }
.ptb-field { display: flex; align-items: center; gap: 6px; }
.ptb-field span { color: #9aa4ae; }
.ptb-btn {
  background: #33383f; color: #d0d3d7; border: 1px solid #464d56;
  border-radius: 3px; padding: 5px 16px; font-size: 12px; cursor: pointer;
}
.ptb-btn:hover { background: #3d434b; }
.ptb-btn-primary { background: #1f6feb; border-color: #1f6feb; color: #fff; }
.ptb-btn-primary:hover { background: #2b7df5; }
.ptb-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.ptb-status { color: #9aa4ae; }
.ptb-input {
  background: #262a30; border: 1px solid #3a4047; border-radius: 3px;
  color: #e0e2e5; padding: 5px 8px; font-size: 12px; outline: none;
}
.ptb-input:focus { border-color: #4d90fe; }
.ptb-log {
  width: 100%; box-sizing: border-box; height: 150px; overflow: auto;
  background: #16181b; border: 1px solid #33373d; border-radius: 3px;
  padding: 8px; color: #8fd48f; font-size: 11px;
  white-space: pre-wrap; word-break: break-all;
}
.ptb-progress-wrap { display: flex; align-items: center; gap: 8px; margin: 8px 0; }
.ptb-progress-track {
  flex: 1; height: 8px; background: #1a1d21; border: 1px solid #3a4047;
  border-radius: 4px; overflow: hidden;
}
.ptb-progress-bar {
  height: 100%; width: 0%; background: linear-gradient(90deg, #1f6feb, #4d9fff);
  border-radius: 4px; transition: width 0.25s ease;
}
input[type="color"].ptb-input { padding: 1px 2px; width: 42px; height: 24px; cursor: pointer; }
` + htmlTab.style + resourcesTab.style + langTab.style + eventsTab.style + splashTab.style + exportTab.style + checkTab.style + previewCheckTab.style;

exports.$ = {
  root: '.ptb-root'
};

exports.ready = function () {
  const root = this.$.root;
  const q = (sel) => root.querySelector(sel);
  const ctx = {
    q: q,
    pkg: 'playable-toolbox',
    // 创建一个日志函数，绑定到指定日志元素
    makeLogger: (sel) => {
      const el = q(sel);
      return (msg) => {
        if (!el) return;
        const t = new Date().toLocaleTimeString();
        el.textContent += '[' + t + '] ' + msg + '\n';
        el.scrollTop = el.scrollHeight;
      };
    }
  };

  // 内嵌工具页（渠道检查/预览检查）转发诊断日志 → Creator Console 面板
  // （iframe 里没有开发者控制台，黑屏/跳转/WebGL 丢失等事件写到这里便于取证）
  window.addEventListener('message', (e) => {
      const d = e.data;
      if (!d || !d.__ptbLog) return;
      const msg = String(d.__ptbLog);
      try {
          if (/GLLOST|ERR /.test(msg)) Editor.Console.error(msg);
          else if (/JUMP/.test(msg)) Editor.Console.warn(msg);
          else Editor.Console.log(msg);
      } catch (err) { /* Console 不可用时忽略 */ }
  });
  
  // 页签切换
  const tabs = root.querySelectorAll('.ptb-tab');
  tabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      tabs.forEach((b) => b.classList.toggle('active', b === btn));
      root.querySelectorAll('.ptb-page').forEach((page) => {
        page.style.display = (page.dataset.page === btn.dataset.page) ? '' : 'none';
      });
    });
  });

  // 使用说明：右上角按钮 → 覆盖层内通过本地服务 /doc 路由打开文档（截图走 /doc-img/）
  const docBtn = q('#ptbDocBtn');
  const docOverlay = q('#ptbDocOverlay');
  if (docBtn && docOverlay) {
    const docFrame = docOverlay.querySelector('#ptbDocFrame');
    docBtn.addEventListener('click', async () => {
      docOverlay.style.display = 'flex';
      try {
        const r = await Editor.Message.request('playable-toolbox', 'channel-check-url');
        if (r && r.url) {
          docFrame.src = r.url + '/doc';
        } else {
          docFrame.srcdoc = '<body style="font-family:sans-serif;padding:24px;color:#c0392b">本地服务启动失败，无法打开使用说明；可直接用浏览器打开插件目录下的 使用说明.html</body>';
        }
      } catch (e) {
        docFrame.srcdoc = '<body style="font-family:sans-serif;padding:24px;color:#c0392b">打开失败：' + String(e.message || e).replace(/</g, '&lt;') + '</body>';
      }
    });
    docOverlay.querySelector('#ptbDocClose').addEventListener('click', () => {
      docOverlay.style.display = 'none';
      docFrame.src = 'about:blank';
    });
  }

  // 初始化各页签（splash = outer-loader-editor 原版面板挂载；check = 渠道检查工具内嵌；
  // resources = playable-resources 原版面板挂载）
  resourcesTab.ready(ctx);
  htmlTab.ready(ctx);
  langTab.ready(ctx);
  eventsTab.ready(ctx);
  splashTab.ready(ctx);
  exportTab.ready(ctx);
  checkTab.ready(ctx);
  previewCheckTab.ready(ctx);
};

exports.close = function () {
  try { splashTab.close(); } catch (e) { /* ignore */ }
  try { checkTab.close(); } catch (e) { /* ignore */ }
  try { resourcesTab.close(); } catch (e) { /* ignore */ }
};
