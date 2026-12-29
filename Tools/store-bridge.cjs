'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const config = require('./store-links.json');
function store(key, host) {
    const link = new URL(config[key]);
    assert(link.protocol === 'https:' && link.hostname === host);
    return link.href;
}
function install(ios, android) {
    let last = -Infinity;
    window.gameDownload = () => {
        const now = performance.now();
        if (document.hidden || !window.diamondGoCanClick() || now-last < 800) return;
        last = now;
        const apple = /iPad|iPhone|iPod/i.test(navigator.userAgent) ||
            (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        const url = apple ? ios : android;
        try {
            if (typeof window.supermagic === 'function') return window.supermagic();
        } catch (e) { console.warn('[CTA] supermagic', e); }
        window.open(url, '_blank', 'noopener,noreferrer');
    };
}
const links = [config.appstoreUrl ? store('appstoreUrl','apps.apple.com') : store('googleUrl','play.google.com'),store('googleUrl','play.google.com')];
function withStore(html) {
    const original = fs.readFileSync(path.join(__dirname,'templates/adapter-startup.js'),'utf8');
    const bridge = original.slice(original.indexOf('window.gameDownload=')).trim();
    assert(bridge && html.split(bridge).length === 2, '下载接口模板不匹配');
    return html.replace(bridge, () => '(' + install.toString() + ')(...' + JSON.stringify(links) + ');');
}
module.exports = {withStore};
