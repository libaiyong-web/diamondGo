'use strict';
const fs=require('fs'), path=require('path');
function config(root) {
    const f=path.join(root,'playable.config.json');
    if(!fs.existsSync(f)) return {};
    const cfg=JSON.parse(fs.readFileSync(f,'utf8'));
    if(cfg.readyAttribute && !/^data-[a-z0-9-]+$/.test(cfg.readyAttribute)) throw Error('readyAttribute 必须为 data-*');
    return cfg;
}
function validate(urls) {
    for(const [k,host,valid] of [
        ['googlePlayUrl','play.google.com',u=>u.pathname==='/store/apps/details' && /^[\w.]+$/.test(u.searchParams.get('id')||'')],
        ['appstoreUrl','apps.apple.com',u=>/\/id\d+\/?$/.test(u.pathname)]
    ]) {
        const value=urls[k];
        // Temporary iOS fallback only for this exact Diamond Go listing.
        if(k==='appstoreUrl' && value===urls.googlePlayUrl && value==='https://play.google.com/store/apps/details?id=com.nimblemind.diamond.go.color.sort') continue;
        let url;
        try {url=new URL(value);} catch {}
        if(!url || url.origin!=='https://'+host || url.username || url.password || !valid(url) || /[<>"'\\\s$]/.test(value))
            throw Error('请在项目根目录 playable.config.json 或 oops.ts 配置有效的 '+k);
    }
    return urls;
}
function inspect(html,channel) {
    const check=(ok,key)=>{if(!ok)throw Error(channel+' 渠道校验失败: '+key);};
    check(html.includes('window.super_html_channel = "'+channel+'"'),'channel');
    check(html.includes('window.__data="') && html.includes('PlayableToolbox') && html.includes('playable-fallback'),'runtime');
    const google=channel==='google';
    if(channel==='mintegral'){
        for(const name of ['window.install()', 'gameReady','gameStart','gameEnd','gameClose','gameRetry','mtg-cta']) check(html.includes(name),name);
        check(!html.includes('OLE_CHANNEL_SPLASH_START'),'不得注入开屏');
    } else check(google?html.includes('ExitApi.exit()') && html.includes('https://tpc.googlesyndication.com/pagead/gadgets/html5/api/exitapi.js'):html.includes('mraid.open('),'SDK');
    check(!html.includes('playable-toolbox:track-events:start'),'重复打点');
    for(const match of html.matchAll(/<script\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']/ig))
        check((channel==='unity' && match[1]==='mraid.js') || google && match[1]==='https://tpc.googlesyndication.com/pagead/gadgets/html5/api/exitapi.js','外部脚本 '+match[1].slice(0,120));
}
module.exports={config,validate,inspect};
