'use strict';

// 渠道检查页签：内嵌原「渠道文件检查工具」（单文件 HTML + 商店地址.json + 项目规则/）
// - 页签内通过本地 HTTP 服务 iframe 加载，配置自动读取照常工作
// - 「浏览器打开」= 原「启动检查工具.bat」等效逻辑（Chrome/Edge + file 读取放行），
//   需要渠道交付页 file:// 真实预览时使用

exports.html = `
<div class="ptb-card" style="margin-bottom:8px;padding:8px 12px">
  <div class="ptb-row" style="margin:0">
    <span class="ptb-desc" style="margin:0">渠道文件检查工具（完整内嵌；配置自动加载 商店地址.json + 项目规则）。需要渠道页 file:// 真实预览时请点「浏览器打开」。</span>
    <button id="ptk-reload" class="ptb-btn">重新加载</button>
    <button id="ptk-open" class="ptb-btn ptb-btn-primary">浏览器打开</button>
    <span id="ptk-status" class="ptb-status"></span>
  </div>
</div>
<iframe id="ptk-frame" style="width:100%;height:calc(100% - 46px);border:1px solid #33373d;border-radius:4px;background:#16181b;box-sizing:border-box"></iframe>`;

exports.style = '';

exports.ready = function (ctx) {
    const q = ctx.q;
    const frame = q('#ptk-frame');
    const status = q('#ptk-status');

    const load = async () => {
        if (status) status.textContent = '启动本地服务...';
        try {
            const r = await Editor.Message.request('playable-toolbox', 'channel-check-url');
            if (r && r.url && r.page) {
                if (frame) frame.src = r.url + '/' + encodeURIComponent(r.page);
                if (status) status.textContent = '';
            } else {
                if (status) status.textContent = '本地服务启动失败';
            }
        } catch (e) {
            if (status) {
                status.textContent = String(e.message || '').indexOf('Message does not exist') !== -1
                    ? '扩展消息未注册：请在扩展管理器中重新载入 playable-toolbox（或重启 Creator）后重试'
                    : '加载失败: ' + e.message;
            }
        }
    };

    q('#ptk-reload').addEventListener('click', load);

    q('#ptk-open').addEventListener('click', async () => {
        if (status) status.textContent = '正在启动浏览器...';
        try {
            const r = await Editor.Message.request('playable-toolbox', 'channel-check-open');
            if (r && r.ok) {
                if (status) status.textContent = '已用 ' + (r.browser || '默认浏览器') + ' 打开';
            } else {
                if (status) status.textContent = '✘ ' + ((r && r.msg) || '启动失败');
            }
        } catch (e) {
            if (status) {
                status.textContent = String(e.message || '').indexOf('Message does not exist') !== -1
                    ? '✘ 扩展消息未注册：请在扩展管理器中重新载入 playable-toolbox（或重启 Creator）后重试'
                    : '✘ 启动失败: ' + e.message;
            }
        }
    });

    load();
};

exports.close = function () {
    // 面板关闭时停掉本地服务（工具箱卸载时 main.js 也会兜底 stop）
    try {
        Editor.Message.request('playable-toolbox', 'channel-check-stop');
    } catch (e) { /* ignore */ }
};
