'use strict';
const fs = require('fs'), path = require('path');
const supported = channel => ['unity','applovin','google','mintegral'].includes(channel);
function limits(channel, bytes) {
    if (bytes > 5000000 || (channel === 'unity' && bytes === 5000000)) throw Error(channel+' 包体超限 '+bytes);
    if (bytes >= 4500000) console.warn(channel+' 包体预警 '+bytes);
}
function compiler() {
    const roots = [__dirname, process.resourcesPath, process.env.COCOS_ENGINE,
        '/Applications/Cocos/Creator/3.8.6/CocosCreator.app/Contents/Resources'].filter(Boolean);
    return require(require.resolve('terser',{paths:roots.flatMap(r=>[r,path.join(r,'resources/3d/engine')])}));
}
async function compact(html, channel) {
    const parser = compiler();
    html = html.replace(/<!-- playable-toolbox:track-events:start -->[\s\S]*?<!-- playable-toolbox:track-events:end -->/g,'');
    const parts = html.split(/(<script\b[^>]*>[\s\S]*?<\/script>)/gi);
    for (let i=1; i<parts.length; i+=2) {
        const block=parts[i], start=block.indexOf('>')+1;
        let code=block.slice(start,-9);
        if (!code.trim() || code.includes('window.__data="') || /type=["'](?:application\/json|importmap)/.test(block.slice(0,start))) continue;
        // Preserve the public store bridge for independent UA/URL validation.
        const pos=code.includes('window.super_html_channel = "') ? code.indexOf('};',code.indexOf('game_end: function'))+2 : 0;
        const result=await parser.minify(code.slice(pos),{compress:false,mangle:true,format:{comments:false}});
        parts[i]=block.slice(0,start)+code.slice(0,pos)+result.code+'</script>';
    }
    const out=parts.join('').replace(/>\s+<(?=\/?(?:head|body|script|meta|html|style)\b)/gi,'><');
    require('./project').inspect(out,channel);
    if (channel !== 'google') limits(channel,Buffer.byteLength(out));
    return out;
}
module.exports={supported,limits,compact};
