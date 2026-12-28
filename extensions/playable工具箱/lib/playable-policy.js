'use strict';
// Serialized into the single-file playable. No editor or project dependencies.
module.exports = function install(readyAttribute) {
    const w = window, doc = document, api = w.super_html, channel = api.channel;
    // BusLoop renders one in-game CTA after its third vehicle interaction.
    const gameCta = readyAttribute === 'data-busloop-ready';
    const mtg = channel === 'mintegral';
    let sdk = !mtg && channel !== 'google' && w.mraid;
    let announced=false, ended=false, closed=false, cta;
    let allowed=!mtg || typeof w.gameReady !== 'function';
    function announce(){
        if(!mtg || announced) return;
        announced=true;
        window.gameReady && window.gameReady();
    }
    function button(){
        if(!mtg || !ready || failed || ended || closed || cta) return;
        cta=doc.createElement('button');
        cta.id='mtg-cta';
        cta.textContent='PLAY NOW';
        cta.style.cssText='position:fixed;z-index:2147483646;bottom:calc(12px + env(safe-area-inset-bottom,0px));left:50%;transform:translateX(-50%) scale(.85);transform-origin:bottom center;border:2px solid white;border-radius:32px;color:white;background:#11b887;box-shadow:0 3px 0 #087561;font:bold clamp(14px,4vmin,20px) sans-serif;padding:9px 24px;white-space:nowrap;touch-action:manipulation';
        function layout(){
            cta.style.left=w.innerWidth>w.innerHeight?'78%':'50%';
        }
        layout();
        w.addEventListener('resize',layout);
        cta.onclick=e=>{ if(e.isTrusted && !closed) api.download(); };
        doc.body.appendChild(cta);
    }
    if(mtg){
        window.gameStart=function(){ if(!closed){ allowed=true; sync(); } };
        window.gameClose=function(){ closed=true; allowed=false; if(cta)cta.hidden=true; sync(); };
    }
    let viewable = !sdk, foreground = true, active = false, started = false;
    let touched = false, elapsed = 0, failed = false, ready = false, paused = false;
    const sent = new Set(), gates = new Map(), media = new Map();
    function track(key) {
        if (channel !== 'applovin' || sent.has(key) || !w.ALPlayableAnalytics) return;
        try { w.ALPlayableAnalytics.trackEvent(key); sent.add(key); } catch (_) {}
    }
    track('LOADING');
    let sdkMuted = false;
    w.playablePolicy = {
        persistentCta: gameCta || channel === 'applovin',
        get audible() { return active && touched && !failed && !sdkMuted; },
        progress(n) {
            for (const k of [25,50,75]) if (n >= k) track('CHALLENGE_PASS_' + k);
        },
        retry() {
            if(!mtg || closed) return;
            ended=false;
            if(cta) cta.hidden=false;
            window.gameRetry && window.gameRetry();
        },
        end(win) {
            if(mtg && !ended && !closed){
                ended=true;
                if(cta) cta.hidden=true;
                window.gameEnd && window.gameEnd();
            }
            if (win !== null) { track(win ? 'CHALLENGE_SOLVED' : 'CHALLENGE_FAILED'); track('COMPLETED'); }
            track('ENDCARD_SHOWN');
        }
    };
    const policy = w.playablePolicy;
    let signaled = false;
    w.PlayableToolbox = Object.freeze({
        channel,
        get readyState() { return ready && !failed; },
        get persistentCta() { return policy.persistentCta; },
        get audible() { return policy.audible; },
        ready() { signaled = true; },
        progress(percent) {
            if (Number.isFinite(percent)) policy.progress(Math.max(0, Math.min(100, percent)));
        },
        retry() { policy.retry(); },
        end(result = 'neutral') {
            if (!['win','lose','neutral'].includes(result)) return;
            policy.end(result === 'neutral' ? null : result === 'win');
        },
        download() { if (ready && !failed) api.download(); }
    });
    // Route only final WebAudio outputs. Preserve graph disconnect/reconnect semantics.
    if (w.AudioNode) {
        const proto = AudioNode.prototype, connect = proto.connect, disconnect = proto.disconnect;
        proto.connect = function(target, ...args) {
            const ctx = this.context;
            if (target !== ctx.destination || !ctx.resume) return connect.apply(this, arguments);
            if (!gates.has(ctx)) {
                const gain = ctx.createGain();
                gain.gain.value = policy.audible ? 1 : 0;
                connect.call(gain, target);
                gates.set(ctx, gain);
            }
            connect.call(this, gates.get(ctx), ...args);
            return target;
        };
        proto.disconnect = function(target, ...args) {
            if (target === this.context.destination && gates.has(this.context))
                return disconnect.call(this, gates.get(this.context), ...args);
            return disconnect.apply(this, arguments);
        };
    }
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function() {
        if (!media.has(this)) media.set(this, this.muted);
        if (!policy.audible) this.muted = true;
        return play.apply(this, arguments);
    };
    function sound() {
        for (const [ctx, gain] of gates) {
            if (ctx.state === 'closed') { gates.delete(ctx); continue; }
            gain.gain.value = policy.audible ? 1 : 0;
            if (policy.audible) ctx.resume().catch(()=>{});
            else if (!active || failed) ctx.suspend().catch(()=>{});
        }
        for (const [el, muted] of media) el.muted = muted || !policy.audible;
    }
    let gesture = -Infinity, last = -Infinity;
    for (const type of ['pointerdown','touchstart','mousedown','keydown','click']) {
        w.addEventListener(type, e => {
            if (!active || !e.isTrusted) return;
            if (!touched && (ready || failed)) { touched = true; sound(); }
            if (ready && !failed) track('CHALLENGE_STARTED');
        }, true);
    }
    for (const type of ['pointerup','touchend','mouseup','click']) {
        w.addEventListener(type, e => {
            if (active && e.isTrusted) gesture = performance.now();
        }, true);
    }
    const download = api.download;
    api.download = function() {
        const now = performance.now();
        if (!active || !touched || now - gesture > 350 || now - last < 800) return;
        last = now;
        track('CTA_CLICKED');
        download.call(api);
    };
    function pause() {
        const game = w.cc && w.cc.game;
        if (!game || !started) return;
        if (!active || failed) {
            if (!game.isPaused()) { game.pause(); paused = true; }
        } else if (paused) { paused = false; game.resume(); }
    }
    function fallback() {
        if (failed) return;
        failed = true;
        if(cta) cta.hidden=true;
        announce();
        sound();
        const panel = doc.createElement('div');
        panel.id = 'playable-fallback';
        panel.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#14345b;color:white;display:grid;place-content:center;text-align:center;font:600 19px sans-serif;padding:10vmin';
        panel.innerHTML = '<p>Preview unavailable</p><button style="background:#52df94;color:#112b4b;border:0;border-radius:24px;padding:15px 25px;font:bold 18px sans-serif">Continue</button>';
        const button = panel.querySelector('button');
        let confirmed = false;
        button.onclick = e => {
            if (!e.isTrusted || !active) return;
            if (confirmed) api.download();
            else { confirmed = true; button.textContent = 'View in store'; }
        };
        doc.body.appendChild(panel);
        pause();
    }
    doc.addEventListener('webglcontextlost', e => {
        if (e.target.id === 'GameCanvas') fallback();
    }, true);
    function sync() {
        active = foreground && viewable && !doc.hidden && !closed && (allowed || (!ready && !failed));
        if (!active) gesture = -Infinity;
        sound();
        pause();
        if (ready && active && !failed) track('DISPLAYED');
        if (!active || failed || started) return;
        started = true;
        try {
            const canvas = doc.createElement('canvas');
            const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
            if (!gl || !w.super_boot_engine) return fallback();
            gl.getExtension('WEBGL_lose_context')?.loseContext();
            w.super_boot_engine();
        } catch (_) { fallback(); }
    }
    doc.addEventListener('visibilitychange', sync);
    w.addEventListener('pagehide', () => { foreground = false; sync(); });
    w.addEventListener('pageshow', () => { foreground = true; sync(); });
    // Unity hosts may expose only a subset of the optional MRAID events.
    // Forward host rotation to the engine's normal canvas resize path once per frame.
    let layoutQueued = false;
    function scheduleResize() {
        if (layoutQueued) return;
        layoutQueued = true;
        w.requestAnimationFrame(() => {
            layoutQueued = false;
            w.dispatchEvent(new Event('resize'));
        });
    }
    if (channel === 'unity') w.addEventListener('orientationchange', scheduleResize);
    function hostVolume(volume) {
        if (typeof volume !== 'number' || !Number.isFinite(volume) || volume < 0) return;
        // The OS already applies the device volume; do not attenuate it twice.
        sdkMuted = volume === 0;
        sound();
    }
    // Unity can supply a loading bridge before the creative, or inject it during boot.
    let boundHost, configuredHost;
    function unitySync() {
        const host = w.mraid;
        if (!host) { viewable = true; sync(); return; }
        sdk = host;
        function listen(key, callback) {
            try {
                host.addEventListener(key, (...args) => {
                    if (host === w.mraid) callback(...args);
                });
            } catch (_) { /* optional MRAID feature */ }
        }
        if (boundHost !== host) {
            boundHost = host;
            listen('ready', unitySync);
            listen('stateChange', state => {
                if (state === 'hidden' || state === 'loading') { viewable = false; sync(); }
                else unitySync();
            });
            listen('viewableChange', visible => {
                if (!visible) { viewable = false; sync(); }
                else unitySync();
            });
        }
        let state;
        try {
            state = host.getState?.();
            if (state === 'loading' || (state == null && host.isReady?.() === false)) {
                viewable = false; sync(); return;
            }
            viewable = state !== 'hidden' && (typeof host.isViewable !== 'function' || host.isViewable());
        } catch (_) { viewable = false; sync(); return; }
        if (configuredHost !== host) {
            configuredHost = host;
            listen('sizeChange', scheduleResize);
            listen('audioVolumeChange', hostVolume);
            try { hostVolume(host.getAudioVolume?.()); } catch (_) {}
            scheduleResize();
        }
        sync();
    }
    function bind() {
        viewable = sdk.isViewable();
        sdk.addEventListener('viewableChange', v => { viewable = v; sync(); });
        sdk.addEventListener('stateChange', state => { viewable = state !== 'hidden' && sdk.isViewable(); sync(); });
        sync();
    }
    const timer = setInterval(() => {
        if (failed || ready) return clearInterval(timer);
        if (!foreground || doc.hidden || (started && !viewable)) return;
        if (channel === 'unity') {
            if (!started || w.mraid !== boundHost) unitySync();
            if (!viewable) return;
        } else if (!failed && !started && sdk && sdk.getState() !== 'loading') return;
        elapsed += 250;
        if (started && (signaled || (readyAttribute ? doc.documentElement.getAttribute(readyAttribute) === '1' : w.cc?.director?.getScene()))) {
            ready = true;
            if(mtg){ if(!gameCta) button(); sync(); announce(); }
            track('LOADED');
            if (active) track('DISPLAYED');
            pause();
        } else if (elapsed >= 20000) fallback();
    }, 250);
    if (channel === 'unity') {
        w.addEventListener('pageshow', unitySync);
        w.addEventListener('load', unitySync, { once: true });
        unitySync();
    } else if (!sdk) sync();
    else if (sdk.getState() === 'loading') sdk.addEventListener('ready', bind);
    else bind();
};
