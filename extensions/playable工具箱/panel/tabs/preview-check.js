'use strict';

// 预览检查页签：内嵌「渠道预览检查工具」（渠道文件检查工具的纯预览版）
// - 自动识别 build/xxx交付，左侧渠道文件夹 + 每渠道文件子列表，右侧内嵌预览 + 语言调试
// - 与「渠道检查」页签相互独立（渠道检查保留完整分析功能）

exports.html = `
<div class="ptb-card" style="margin-bottom:8px;padding:8px 12px">
  <div class="ptb-row" style="margin:0">
    <span class="ptb-desc" style="margin:0">渠道预览检查（纯预览版）：自动列出交付文件夹的每个渠道文件夹与文件子列表，点「预览」在右侧直接查看，支持多语言调试。完整分析请用「渠道检查」页签。</span>
    <button id="ptp-reload" class="ptb-btn">重新加载</button>
    <span id="ptp-status" class="ptb-status"></span>
  </div>
</div>
<iframe id="ptp-frame" style="width:100%;height:calc(100% - 46px);border:1px solid #33373d;border-radius:4px;background:#16181b;box-sizing:border-box"></iframe>`;

exports.style = '';

exports.ready = function (ctx) {
    const q = ctx.q;
    const frame = q('#ptp-frame');
    const status = q('#ptp-status');
    const PAGE = '渠道预览检查工具.html';

    const load = async () => {
        if (status) status.textContent = '启动本地服务...';
        try {
            const r = await Editor.Message.request('playable-toolbox', 'channel-check-url');
            if (r && r.url) {
                if (frame) frame.src = r.url + '/' + encodeURIComponent(PAGE);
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

    q('#ptp-reload').addEventListener('click', load);
    load();
};
