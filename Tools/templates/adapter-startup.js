/* 在广告容器可见后调用原插件启动；资源、Spine 补丁和解包继续由插件持有。 */
(function () {
    'use strict';
    const original = window.__adapter_init, status = document.getElementById('diamondgo-inline-status');
    const progress = document.getElementById('diamondgo-loading-progress'), fill = document.getElementById('diamondgo-loading-fill');
    if (typeof original !== 'function') throw Error('缺少 playable adapter 初始化');
    let started = false, requested = false, progressStarted = false, loaded = false, entered = false, failed = false, animation = null;
    function showProgress() {
        progressStarted = true;
        animation = fill.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(0.9)' }],
            { duration: 2000, easing: 'linear', fill: 'forwards' });
        animation.onfinish = () => {
            fill.style.transform = 'scaleX(0.9)';progress.setAttribute('aria-valuenow', '90');
            animation.cancel();animation = null;
        };
    }
    function cleanup() {
        document.removeEventListener('visibilitychange', start);window.removeEventListener('pageshow', start);
    }
    function start() {
        if (entered || failed) return;
        if (document.hidden) { animation?.pause();return; }
        if (loaded) {
            entered = true;animation?.cancel();animation = null;
            fill.style.transform = 'scaleX(1)';progress.setAttribute('aria-valuenow', '100');
            status.remove();cleanup();
            window.dispatchEvent(new Event('diamondgo-playable-enter'));
            return;
        }
        if (animation?.playState === 'paused') animation.play();
        if (!progressStarted) {
            try { showProgress(); } catch (error) { fail(error);return; }
        }
        if (started || !requested) return;
        started = true;
        Promise.resolve().then(() => original()).catch(fail);
    }
    function fail(error) {
        failed = true;animation?.pause();console.error('[Playable] 启动失败', error);
    }
    window.addEventListener('diamondgo-playable-loaded', () => { loaded = true;start(); }, { once: true });
    document.addEventListener('visibilitychange', start);window.addEventListener('pageshow', start);
    window.__adapter_init = function () {
        requested = true;
        start();
    };
    start();
})();

// Map the DiamondGo scene signals to the reference adapter.
window.addEventListener('diamondgo-playable-enter',()=>{
    window.dispatchEvent(new Event('fish-playable-ready'));
},{once:true});
window.diamondGoEvent=name=>window.__playableAdapter.trackAnalytics(name);
let lastDiamondGesture=-Infinity;
for(const key of ['touchend','pointerup','click'])window.addEventListener(key,e=>{
    if(e.isTrusted && !document.hidden)lastDiamondGesture=performance.now();
},true);
window.diamondGoCanClick=()=>!document.hidden && performance.now()-lastDiamondGesture<500;
window.gameDownload=()=>{
    if(!window.diamondGoCanClick())return;
    try {
        if(typeof window.supermagic==='function')return window.supermagic();
    }catch(error){console.warn('[CTA] 商店接口不可用',error)}
};
