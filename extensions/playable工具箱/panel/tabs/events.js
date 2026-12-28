'use strict';

// 打点事件页签：勾选 AppLovin 标准事件（固定预设），保存后打包 HTML 渠道包时自动注入
// 插件独立运行，不依赖游戏项目内是否有 Report 组件：
// - 勾选的自动事件（LOADING/LOADED/DISPLAYED/CTA_CLICKED）由注入脚本自己上报
// - 游戏时机事件（WIN/LOSE 等）注册进 ReporterImpl.EventType，游戏代码在节点调用 sendEvent 即报

exports.html = `
<div class="ptb-card">
  <div class="ptb-title">打点事件（AppLovin）</div>
  <div class="ptb-desc">勾选要上报的事件，点「HTML 渠道包 → 打包」后自动注入到每个渠道包（走 <code>ALPlayableAnalytics.trackEvent</code>）。
    带「自动上报」标签的事件由插件注入后<b>自动上报</b>，任何项目都能用（首次触摸/点击 = 游戏开始，胜利/失败时自动连带 COMPLETED）；
    其余事件需游戏代码在对应节点调用，写法见下方示例。</div>
  <div class="ptb-row" style="margin:4px 0 8px">
    <button id="tev-all" class="ptb-btn">全选</button>
    <button id="tev-none" class="ptb-btn">全不选</button>
    <span id="tev-count" class="ptb-status"></span>
  </div>
  <div id="tev-list" class="tev-list"></div>
  <details class="ptb-card" style="margin-top:8px">
    <summary class="ptb-title" style="cursor:pointer">📱 游戏代码上报示例（需要游戏代码触发的节点看这里）</summary>
    <pre class="tev-code">// 在游戏对应节点调用（注入后 window.ReporterImpl 全局可用）：

// ✅ 游戏胜利（会自动连带上报 COMPLETED）：
window.ReporterImpl.sendEvent(window.ReporterImpl.EventType.WIN);

// ✅ 游戏失败（也会自动连带上报 COMPLETED）：
window.ReporterImpl.sendEvent(window.ReporterImpl.EventType.LOSE);

// 失败后玩家点击重新开始：
window.ReporterImpl.sendEvent(window.ReporterImpl.EventType.RETRY);

// 被动跳转商店 / endcard 弹出时：
window.ReporterImpl.sendEvent(window.ReporterImpl.EventType.ENDCARD_SHOWN);

// 也可直接传平台事件字符串，效果相同：
window.ReporterImpl.sendEvent('CHALLENGE_SOLVED');</pre>
  </details>
  <div class="ptb-row" style="margin-top:8px">
    <button id="tev-save" class="ptb-btn ptb-btn-primary">保存勾选</button>
    <button id="tev-inject" class="ptb-btn">立即注入到 build/</button>
    <span id="tev-status" class="ptb-status"></span>
  </div>
</div>`;

exports.style = `
.tev-list { border: 1px solid #3a4047; border-radius: 4px; background: #1e2126; padding: 4px 0; max-height: 420px; overflow: auto; }
.tev-item { display: flex; align-items: center; gap: 8px; padding: 5px 12px; }
.tev-item:hover { background: #262b31; }
.tev-item input { cursor: pointer; }
.tev-item .tev-key { width: 170px; color: #e0e2e5; font-family: Consolas, monospace; flex-shrink: 0; }
.tev-item .tev-val { width: 190px; color: #7fb2e5; font-family: Consolas, monospace; flex-shrink: 0; }
.tev-item .tev-note { color: #7a8189; }
.tev-item .tev-auto { flex-shrink: 0; font-size: 10px; color: #58c088; border: 1px solid #2f5c46; border-radius: 8px; padding: 0 6px; }
.tev-code { margin: 8px 0 0; padding: 10px; background: #16181b; border: 1px solid #33373d; border-radius: 4px; color: #8fd48f; font-size: 11px; line-height: 1.7; white-space: pre-wrap; word-break: break-all; }
`;

exports.ready = function (ctx) {
    const q = ctx.q;
    const list = q('#tev-list');
    const status = q('#tev-status');
    const countEl = q('#tev-count');
    if (!list) return;
    let presets = [];   // 固定预设清单
    let picked = new Set(); // 勾选的 key

    const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

    function render() {
        list.innerHTML = presets.map(e => `
        <label class="tev-item">
          <input type="checkbox" data-key="${esc(e.key)}"${picked.has(e.key) ? ' checked' : ''}>
          <span class="tev-key">${esc(e.key)}</span>
          <span class="tev-val">${esc(e.value)}</span>
          ${e.auto ? '<span class="tev-auto">自动上报</span>' : ''}
          <span class="tev-note">${esc(e.note)}</span>
        </label>`).join('');
        list.querySelectorAll('input[type="checkbox"]').forEach(cb => {
            cb.addEventListener('change', () => {
                if (cb.checked) picked.add(cb.dataset.key); else picked.delete(cb.dataset.key);
                updateCount();
            });
        });
        updateCount();
    }

    function updateCount() {
        if (countEl) countEl.textContent = `已勾选 ${picked.size} / ${presets.length} 个事件`;
    }

    async function reload() {
        try {
            const r = await Editor.Message.request('playable-toolbox', 'track-events-get');
            presets = (r && r.presets) || [];
            picked = new Set(((r && r.events) || []).map(e => e.key));
        } catch (e) {
            presets = [];
            picked = new Set();
            if (status) status.textContent = '加载失败: ' + e.message;
        }
        render();
    }

    q('#tev-all').addEventListener('click', () => { presets.forEach(e => picked.add(e.key)); render(); });
    q('#tev-none').addEventListener('click', () => { picked.clear(); render(); });
    q('#tev-save').addEventListener('click', async () => {
        if (status) status.textContent = '保存中...';
        try {
            const events = presets.filter(e => picked.has(e.key));
            await Editor.Message.request('playable-toolbox', 'track-events-save', { events });
            if (status) status.textContent = `已保存：勾选 ${events.length} 个事件，打包/导出时自动注入`;
        } catch (e) {
            if (status) status.textContent = '保存失败: ' + e.message;
        }
    });
    q('#tev-inject').addEventListener('click', async () => {
        if (status) status.textContent = '注入中...';
        try {
            // 先保存当前勾选再注入：之前必须先手动点「保存勾选」，忘掉就会拿旧配置（可能是空）注入成 0 个
            const events = presets.filter(e => picked.has(e.key));
            await Editor.Message.request('playable-toolbox', 'track-events-save', { events });
            const r = await Editor.Message.request('playable-toolbox', 'track-events-inject-now');
            if (r.skipped) {
                if (status) status.textContent = '未执行：' + (r.reason || '');
            } else {
                if (status) status.textContent = `注入完成：新写入 ${r.count || 0}，已是最新 ${r.already || 0}，共 ${r.total} 个文件（勾选 ${events.length} 个事件；build/ 下渠道包与交付目录），刷新预览即可看到 PLASDK.SendData 日志`;
            }
        } catch (e) {
            if (status) status.textContent = '注入失败: ' + e.message;
        }
    });

    reload();
};
