'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const {execFileSync}=require('child_process');
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,process.cwd(),path.join(require('os').homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node')]}));
function mock({channel,noGL}) {
    window.calls=[]; window.events=[]; window.peaks=[];
    const handlers={};
    window.visible=true;
    if (channel==='unity') window.testHostEvent=(key,...args)=>handlers[key].forEach(fn=>fn(...args));
    window.change=v=>{
        window.visible=v;
        if(channel==='google'||channel==='mintegral') dispatchEvent(new Event(v?'pageshow':'pagehide'));
        else handlers.viewableChange.forEach(f=>f(v));
    };
    window.ALPlayableAnalytics={trackEvent:k=>events.push(k)};
    if(channel==='mintegral'){
        window.mtgLog=[];
        window.install=()=>calls.push('install');
        window.gameReady=()=>{mtgLog.push('ready');if(noGL)window.gameStart();};
        window.gameEnd=()=>mtgLog.push('end');
        window.gameRetry=()=>mtgLog.push('retry');
    } else if(channel==='google') window.ExitApi={exit:()=>calls.push('exit')};
    else window.mraid={getState:()=> 'default',isViewable:()=>visible,
        addEventListener:(k,f)=>(handlers[k] ||= []).push(f),open:u=>calls.push(u)};
    if(channel==='unity' && !noGL) {
        let state='loading';
        window.mraid.getState=()=>state;
        window.mraid.getAudioVolume=()=>70;
        window.visible=false;
        window.startHost=()=>{
            state='default';
            testHostEvent('ready');
            testHostEvent('stateChange',state);
        };
    }
    const ctx=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(k,...args){
        if(noGL&&/webgl/.test(k)) return null;
        return ctx.call(this,k,...args);
    };
    const connect=AudioNode.prototype.connect;
    AudioNode.prototype.connect=function(dest,...args){
        if(dest===this.context.destination) {
            const a=this.context.createAnalyser(),buf=new Float32Array(a.fftSize);
            connect.call(this,a); connect.call(a,dest);
            // A suspended graph retains its last pre-pause FFT buffer. Only sample advancing output.
            setInterval(()=>{
                if (a.context.state !== 'running') return;
                a.getFloatTimeDomainData(buf);
                peaks.push(Math.max(...buf.map(Math.abs)));
            },60);
            return dest;
        }
        return connect.call(this,dest,...args);
    };
}
async function test(browser,spec,scenario,noGL=false) {
    const {channel,file}=spec, origin='https://preview.invalid/';
    const html=spec.html ?? (channel==='google'?execFileSync('unzip',['-p',file,'index.html'],{maxBuffer:32e6}).toString():fs.readFileSync(file,'utf8'));
    const page=await browser.newPage({hasTouch:true,viewport:{width:390,height:760},
        userAgent:'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 Chrome/132 Mobile Safari/537.36'});
    const errors=[];
    try {
        page.on('pageerror',e=>errors.push(e.message.slice(0,160)));
        await page.route('**/*',r=>{
            const u=r.request().url();
            if(channel==='unity' && u===origin+'mraid.js')
                return r.fulfill({contentType:'application/javascript',body:'/* SDK supplied by mock */'});
            if(u===origin)return r.fulfill({contentType:'text/html',body:html});
            if(channel==='google'&&u==='https://tpc.googlesyndication.com/pagead/gadgets/html5/api/exitapi.js')return r.fulfill({contentType:'application/javascript',body:' '});
            if(!u.startsWith('blob:')&&!u.endsWith('/favicon.ico'))errors.push(u.slice(0,110));
            return r.abort();
        });
        await page.addInitScript(mock,{channel,noGL});
        await page.goto(origin);
        if(channel==='unity' && !noGL) {
            await page.evaluate(()=>startHost());
            await page.waitForTimeout(100);
            assert(await page.evaluate(()=>!window.PlayableToolbox?.readyState && !playablePolicy.audible && !calls.length));
            await page.evaluate(()=>change(true));
        }
        if(noGL) {
            const button=page.locator('#playable-fallback button');
            await button.tap({timeout:4000});
            assert.equal(await page.evaluate(()=>calls.length),0);
            await button.tap();
        } else {
            await page.waitForFunction(scenario.ready || (()=>window.PlayableToolbox?.readyState),null,{timeout:19000});
            const nativeCta = await page.evaluate(()=>window.playablePolicy?.persistentCta === true);
            if(channel==='mintegral'){
                await page.waitForFunction(()=>mtgLog.includes('ready'));
                assert(await page.evaluate(()=>cc.game.isPaused() && !PlayableToolbox.audible));
                await page.evaluate(()=>window.gameStart());
                if(nativeCta) assert.equal(await page.locator('#mtg-cta').count(),0,'duplicate CTA');
                else await page.locator('#mtg-cta').waitFor({state:'visible'});
            }
            await page.waitForTimeout(750);
            assert.equal(await page.evaluate(()=>Math.max(0,...peaks)),0,'pre-interaction audio');
            await page.touchscreen.tap(...(scenario.blank || [17,100]));
            await page.evaluate(()=>change(false));
            await page.waitForTimeout(240);
            assert(await page.evaluate(()=>cc.game.isPaused()&&!playablePolicy.audible));
            await page.evaluate(()=>{peaks.length=0});
            await page.waitForTimeout(150);
            assert.equal(await page.evaluate(()=>Math.max(0,...peaks)),0,'hidden audio');
            await page.evaluate(()=>change(true));
            await page.waitForTimeout(300);
            assert(await page.evaluate(()=>!cc.game.isPaused()&&playablePolicy.audible));
            if(channel==='unity'){
                assert.equal(await page.locator('script[src="mraid.js"]').count(),1);
                assert(await page.evaluate(async()=>{
                    testHostEvent('audioVolumeChange',0);
                    if(playablePolicy.audible)return false;
                    testHostEvent('audioVolumeChange',70);
                    let resized=false;
                    window.addEventListener('resize',()=>{resized=true},{once:true});
                    testHostEvent('sizeChange',innerWidth,innerHeight);
                    await new Promise(resolve=>requestAnimationFrame(resolve));
                    return resized && playablePolicy.audible;
                }),'Unity host resize and audio restore');
            }
            for(const [width,height] of [[760,390],[390,760]]){
                await page.setViewportSize({width,height});
                await page.waitForTimeout(450);
                assert(await page.evaluate(()=>{
                    const r=document.getElementById('GameCanvas').getBoundingClientRect();
                    return r.width>0&&r.height>0&&r.right<=innerWidth+2&&r.bottom<=innerHeight+2;
                }),'canvas viewport');
            }
            if(channel==='mintegral' && !nativeCta){
                assert.deepEqual(await page.evaluate(()=>calls),[]);
                await page.locator('#mtg-cta').click();
                assert.deepEqual(await page.evaluate(()=>calls.splice(0)),['install']);
                await page.waitForTimeout(850);
            }
            if (!scenario.end && !scenario.cta) {
                assert.deepEqual(await page.evaluate(()=>calls),[]);
                assert.deepEqual(errors,[]);
                console.error(channel,'lifecycle OK (未接入游戏结算脚本)');
                return;
            }
            await scenario.end(page);
            await page.touchscreen.tap(...(scenario.blank || [17,100]));
            assert.equal(await page.evaluate(()=>calls.length),0,'blank redirect');
            await scenario.cta(page);
        }
        await page.waitForTimeout(300);
        assert.deepEqual(await page.evaluate(()=>calls),[channel==='mintegral'?'install':channel==='google'?'exit':spec.url]);
        if(channel==='mintegral' && !noGL){
            assert.deepEqual(await page.evaluate(()=>mtgLog),['ready','end']);
            await page.evaluate(()=>{PlayableToolbox.retry();window.gameClose();});
            assert.deepEqual(await page.evaluate(()=>mtgLog),['ready','end','retry']);
            assert(await page.evaluate(()=>cc.game.isPaused() && !PlayableToolbox.audible));
        }
        const events=await page.evaluate(()=>events);
        if(channel!=='applovin')assert.deepEqual(events,[]);
        else assert(events.includes('CTA_CLICKED'));
        if(!noGL){
            if(channel==='applovin'){
                assert(events.includes('ENDCARD_SHOWN'),'missing end card');
                const outcome=scenario.outcome || 'neutral';
                assert.equal(events.includes('CHALLENGE_SOLVED'),outcome==='win','win event');
                assert.equal(events.includes('CHALLENGE_FAILED'),outcome==='lose','lose event');
            }
            await page.evaluate(()=>document.getElementById('GameCanvas').dispatchEvent(new Event('webglcontextlost')));
            await page.waitForSelector('#playable-fallback',{timeout:2000});
        }
        assert.deepEqual(errors,[]);
        console.error(spec.level || 'toolbox',channel,noGL?'fallback':'runtime','OK');
    } catch(e) {
        console.error(channel,errors.slice(0,4),await page.evaluate(()=>[window.calls,window.events,window.__trace?.slice(-2)]));
        throw e;
    } finally {await page.close();}
}
module.exports=async function check(specs,scenario={}){
    const browser=await chromium.launch({executablePath:require('path').join(require('os').homedir(),'.codex/cft/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),args:['--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required']});
    try { for(const spec of specs){await test(browser,spec,scenario);await test(browser,spec,scenario,true);} }
    finally {await browser.close();}
};
