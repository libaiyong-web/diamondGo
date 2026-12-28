/* HTML Studio channel overlay: does not patch Cocos, Worker, download hooks or the channel boot chain. */
(function () {
    'use strict';
    var root = document.getElementById('__ole_channel_splash');
    if (!root) return;
    var source = root.querySelector('#__ole_channel_template_source');
    var frame = root.querySelector('#__ole_channel_template_frame');
    var errorNode = root.querySelector('#__ole_channel_error');
    if (!source || !frame) return;
    var options;
    try { options = JSON.parse(source.textContent || '{}'); }
    catch (e) { errorNode.textContent = '加载页模板数据无效：' + e.message; errorNode.hidden = false; return; }
    var token = options.token;
    var minMs = Math.max(0, Math.min(30000, Number(options.minDisplayMs) || 0));
    var fadeMs = Math.max(0, Math.min(10000, Number(options.fadeMs) || 0));
    var t0 = Date.now(), progress = 0, finished = false, childReady = false;
    var poll, timeout;
    var diagnostics = { mode: 'external', childReady: false, gameReady: false, progress: 0, error: '' };
    window.__OLE_CHANNEL_DIAGNOSTICS = diagnostics;

    function send(type, extra) {
        try { frame.contentWindow.postMessage(Object.assign({ __ole6: token, type: type }, extra || {}), '*'); }
        catch (e) { /* iframe not yet available */ }
    }
    function showError(message) {
        if (finished || diagnostics.error) return;
        diagnostics.error = message;
        clearInterval(poll); clearTimeout(timeout);
        errorNode.textContent = message;
        errorNode.hidden = false;
        console.error('[playable-toolbox] ' + message);
    }
    function gameReady() {
        try { return document.documentElement.getAttribute("data-busloop-ready")==="1"; }
        catch (e) { return false; }
    }
    function setProgress(value) {
        if (finished) return;
        progress = Math.max(progress, Math.min(100, Number(value) || 0));
        diagnostics.progress = progress;
        send('progress', { value: progress });
    }
    function onMessage(event) {
        var data = event.data;
        if (event.source !== frame.contentWindow || !data || data.__ole6 !== token) return;
        if (data.type === 'visible' || data.type === 'editor-loaded') {
            childReady = true;
            diagnostics.childReady = true;
            send('progress', { value: progress });
            if (options.statusText) send('status', { value: options.statusText });
        } else if (data.type === 'template-progress') {
            // A template may animate its own progress, but it cannot declare that Cocos has loaded.
            if (Number.isFinite(Number(data.value))) progress = Math.max(progress, Math.min(92, Number(data.value)));
        } else if (data.type === 'warning') {
            console.warn('[playable-toolbox] 外部加载页：' + data.message);
        }
    }
    function finish() {
        if (finished) return;
        finished = true;
        diagnostics.gameReady = true;
        diagnostics.progress = 100;
        clearInterval(poll); clearTimeout(timeout);
        send('progress', { value: 100 });
        send('complete');
        if (options.readyStatusText) send('status', { value: options.readyStatusText });
        // The game continues its original startup. Only this overlay fades and is removed.
        setTimeout(function () {
            root.style.transition = 'opacity ' + fadeMs + 'ms ease';
            root.style.opacity = '0';
            setTimeout(function () {
                send('hidden');
                window.removeEventListener('message', onMessage);
                if (root.parentNode) root.parentNode.removeChild(root);
            }, fadeMs + 80);
        }, 150);
    }
    window.addEventListener('message', onMessage);
    frame.addEventListener('load', function () {
        // The bridge's `visible` message confirms visual readiness; `load` alone is not enough.
        send('progress', { value: progress });
    });
    // 真实加载里程碑：进度与引擎实际启动阶段挂钩（而不是匀速假模拟）：
    // 5 启动页就绪 → 20 System 引导脚本就绪 → 45 cc 引擎可用 → 80 main bundle 已加载 → 100 首场景就绪
    function realTarget() {
        try {
            if (window.cc) {
                var bundles = window.cc.assetManager && window.cc.assetManager.bundles;
                if (bundles && typeof bundles.has === 'function' && bundles.has('main')) return 80;
                return 45;
            }
            if (window.System) return 20;
        } catch (e) { /* 引擎未就绪时保持当前档位 */ }
        return 5;
    }
    poll = setInterval(function () {
        if (finished || diagnostics.error) return;
        if (gameReady()) {
            diagnostics.gameReady = true;
            if (childReady && Date.now() - t0 >= minMs) { finish(); return; }
        }
        var target = gameReady() ? 100 : realTarget();
        // 向真实里程碑平滑逼近：每拍至少 +0.4，避免跳变；里程碑未推进时自然停在当前位置
        if (target > progress) setProgress(Math.min(target, progress + Math.max(0.4, (target - progress) * 0.06)));
    }, 100);
    timeout = setTimeout(function () {
        if (!childReady) showError('外部 HTML 加载页未完成初始化，请检查模板资源、脚本或 CSP。');
        else if (!gameReady()) showError('Cocos 场景在 60 秒内未就绪；为避免露出未启动的游戏，加载页不会自动消失。');
    }, 60000);
    try { frame.srcdoc = options.document; }
    catch (e) { showError('外部 HTML 加载页无法载入：' + e.message); }
})();
