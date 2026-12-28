(function(){
 'use strict';const cfg=window.__OLE_CONFIG__,root=document.getElementById('__cocos_outer_loader'),frame=document.getElementById('__ole_template_frame'),guard=document.getElementById('__ole_present_guard');if(!root||!frame)return;
 const minRaw=Number(cfg.minDisplayMs),fadeRaw=Number(cfg.fadeMs),MIN_DISPLAY_MS=Math.max(0,Math.min(30000,Number.isFinite(minRaw)?minRaw:1500)),FADE_MS=Math.max(0,Math.min(10000,Number.isFinite(fadeRaw)?fadeRaw:500)),PRELOAD_GAME=cfg.preloadGameBeforeFade!==false,GAME_PREROLL_MS=1800,POST_MAJOR_BUSY_MS=900,RESOURCE_IDLE_MS=450,MIN_STABLE_DRAWS=10,MAJOR_DRAW_GAP_MS=220,MAJOR_LONG_TASK_MS=180,FAILSAFE_RUN_MS=5000;
 const diag={version:'0.6.21',marks:[],longTasks:[],gaps:[],loaderHeartbeats:[],status:'waiting-template',minDisplayMs:MIN_DISPLAY_MS,fadeMs:FADE_MS,gamePrerollMs:GAME_PREROLL_MS,postMajorBusyMs:POST_MAJOR_BUSY_MS,resourceIdleMs:RESOURCE_IDLE_MS,isolatedTemplate:false,stableSameOrigin:true,preloadGameBeforeFade:PRELOAD_GAME};
 let firstVisible=0,target=0,display=0,lastTick=0,raf=0,readyAt=0,fadeAt=0,finished=false,failed=false,completeSent=false,poll=0,observer=null,ccHook=null,sceneLaunched=false,sceneLaunchAt=0,firstSceneDrawAt=0,lastSceneDraw=0,stableDraws=0,totalSceneDraws=0,lastMajorBusyEnd=0,lastLongTaskEnd=0,lastResourceActivity=0,pendingResources=0,lastSent=-1,frameLoaded=false,childVisual=null,revealStarted=false,prepaintReleased=false,frameStarted=false,transitionPrepareStarted=false,transitionFrameReady=false,gameHeld=false,gameTimeout=0;
 const token=cfg.token,now=()=>performance.now();
 function mark(name,data){diag.marks.push({t:Math.round(now()*10)/10,name,...data});if(diag.marks.length>800)diag.marks.shift();}
 function nextFrame(){return new Promise(r=>requestAnimationFrame(r));}
 async function frames(n){for(let i=0;i<n;i++)await nextFrame();}
 function releasePrepaint(){if(prepaintReleased)return;prepaintReleased=true;document.getElementById('__ole_prepaint')?.remove();document.querySelector('meta[data-ole-prepaint="1"]')?.remove();mark('prepaint-released');}
 function presentationReady(){try{const d=frame.contentDocument,w=frame.contentWindow;if(!d||!w||d.readyState!=='complete')return false;const el=d.querySelector('#loader,[data-ole-loader-root]')||d.body;if(!el||d.documentElement?.dataset?.oleVisualReady!=='1')return false;const r=el.getBoundingClientRect(),fw=frame.clientWidth||innerWidth,fh=frame.clientHeight||innerHeight;if(r.width<Math.max(1,fw*.75)||r.height<Math.max(1,fh*.75))return false;const cs=w.getComputedStyle(el);return cs.display!=='none'&&cs.visibility!=='hidden'&&(Number(cs.opacity||1)>0.01);}catch{return frameLoaded;}}
 function directVisual(){try{const d=frame.contentDocument,w=frame.contentWindow;if(!d?.getElementById('__ole_inner_prepaint'))return null;let progress=0;try{progress=Number(w.LoadingScreen?.getProgress?.())||0;}catch{}return{progress:Math.max(0,Math.min(95,progress)),native:typeof w.LoadingScreen?.setProgress==='function',bindings:!!d.querySelector('[data-ole-progress-fill]'),readyState:d.readyState,width:w.innerWidth||0,height:w.innerHeight||0,direct:true};}catch{return null;}}
 async function revealTemplate(){if(revealStarted||firstVisible||!frameLoaded||!childVisual||finished||failed)return;revealStarted=true;mark('presentation-gate-start');const until=now()+1400;while(!presentationReady()&&now()<until)await nextFrame();await frames(2);if(finished||failed)return;guard?.remove();frame.classList.add('__ole_interactive');firstVisible=now();api._visible=true;diag.status='loading';display=Math.max(0,Math.min(95,childVisual.progress||0));target=display;mark('template-visible',{native:childVisual.native,bindings:childVisual.bindings,frameLoaded,documentReady:presentationReady(),direct:!!childVisual.direct});if(!childVisual.native&&!childVisual.bindings)mark('warning',{message:'模板未声明进度接口；仅发送进度事件，请在插件指定进度条元素。'});await frames(2);if(PRELOAD_GAME)api._startGame?.();}
 function tryReveal(){if(frameLoaded&&childVisual&&!revealStarted)revealTemplate().catch(e=>fail('加载页显示失败：'+(e.message||String(e))));}
 function send(type,extra){try{frame.contentWindow?.postMessage({__ole6:token,type,...extra},'*');}catch{}}
 function targetProgress(v){const n=Number(v);if(!Number.isFinite(n))return;target=Math.max(target,Math.min(readyAt?100:96,Math.max(0,n)));}
 function majorBusy(reason,endAt,extra){const t=Number(endAt)||now();if(t>lastMajorBusyEnd)lastMajorBusyEnd=t;stableDraws=0;mark('major-busy',{reason,...(extra||{})});}
 function resourceStart(kind,url){pendingResources++;lastResourceActivity=now();if(pendingResources<=3)mark('resource-start',{kind:kind||'',url:String(url||'').slice(0,120),pending:pendingResources});}
 function resourceEnd(kind,url){pendingResources=Math.max(0,pendingResources-1);lastResourceActivity=now();if(pendingResources<=2)mark('resource-end',{kind:kind||'',url:String(url||'').slice(0,120),pending:pendingResources});}
 function fail(message){if(finished||failed)return;failed=true;diag.status='error';mark('error',{message});const e=document.getElementById('__ole_error');if(e){e.textContent=message+'\n请重新打开页面，或导出诊断信息检查。';e.hidden=false;e.classList.add('__ole_show');}clearInterval(poll);}
 function ready(){if(readyAt||finished||failed)return;readyAt=now();target=100;diag.status='completing';mark('game-ready',{sceneRunMs:sceneLaunchAt?Math.round(readyAt-sceneLaunchAt):0,firstDrawRunMs:firstSceneDrawAt?Math.round(readyAt-firstSceneDrawAt):0,totalSceneDraws,stableDraws,pendingResources,quietMs:lastMajorBusyEnd?Math.round(readyAt-lastMajorBusyEnd):null});}
 function cleanup(){clearInterval(poll);clearTimeout(gameTimeout);if(ccHook){try{ccHook.d.off(ccHook.draw,ccHook.onDraw);if(ccHook.launch)ccHook.d.off(ccHook.launch,ccHook.onLaunch);}catch{}}observer?.disconnect();cancelAnimationFrame(raf);}
 function resumeHeldGame(){if(!gameHeld)return;gameHeld=false;try{const g=window.cc?.game;if(typeof g?.resume==='function'){g.resume();mark('game-resumed-after-fade');}else mark('warning',{message:'Cocos game.resume 不可用，无法在渐出结束后恢复游戏。'});}catch(e){mark('warning',{message:'恢复游戏失败：'+(e.message||String(e))});}}
 function finish(){if(finished)return;finished=true;diag.status='hidden';mark('fade-end');send('hidden');cleanup();releasePrepaint();window.__OLE_LAST_DIAGNOSTICS=JSON.parse(JSON.stringify(diag));root.remove();resumeHeldGame();window.dispatchEvent(new CustomEvent('outer-loader-hidden',{detail:{diagnostics:diag}}));}
 function prepareTransitionGame(){if(PRELOAD_GAME||transitionPrepareStarted||finished||failed)return;transitionPrepareStarted=true;diag.status='preparing-game-frame';mark('transition-game-prepare-start');if(!poll)poll=setInterval(attachCocos,100);api._startGame?.();gameTimeout=setTimeout(()=>{if(!transitionFrameReady&&!finished&&!failed)fail('游戏首帧准备超时（45 秒）。');},45000);}
 function fade(){if(fadeAt||failed)return;fadeAt=now();diag.status='fading';mark('fade-start',{visibleMs:fadeAt-firstVisible,progress:display,postBusyMs:lastMajorBusyEnd?Math.round(fadeAt-lastMajorBusyEnd):null});root.addEventListener('transitionend',e=>{if(e.target===root&&e.propertyName==='opacity')finish();},{once:true});root.style.opacity='0';setTimeout(finish,FADE_MS+240);}
 function tick(t){raf=0;if(finished)return;const rawDt=lastTick?t-lastTick:16,dt=Math.min(64,Math.max(0,rawDt));
  if(lastTick&&rawDt>50&&diag.gaps.length<400)diag.gaps.push({t:Math.round(t),ms:Math.round(rawDt)});lastTick=t;
  if(firstVisible&&!failed){
   const elapsed=t-firstVisible;
   if(!readyAt){if(PRELOAD_GAME)target=Math.max(target,Math.min(88,4+84*(1-Math.exp(-elapsed/2600))));else{const q=MIN_DISPLAY_MS<=0?1:Math.min(1,elapsed/MIN_DISPLAY_MS),e=1-Math.pow(1-q,1.7);target=Math.max(target,8+88*e);if(q>=1)prepareTransitionGame();}}
   const speed=readyAt?Math.max(110,(100-display)/.24):(PRELOAD_GAME?30:Math.max(80,100000/Math.max(500,MIN_DISPLAY_MS)));
   display=Math.min(target,display+Math.min((target-display)*(1-Math.exp(-dt/(readyAt?55:130))),speed*dt/1000));
   if(target-display<.06)display=target;
   const sent=Math.round(display*10)/10;if(sent!==lastSent){lastSent=sent;send('progress',{value:sent});}
   if(readyAt&&(display>=99.94||elapsed>=MIN_DISPLAY_MS)&&!completeSent){display=100;completeSent=true;send('progress',{value:100});send('complete');mark('progress-100');}
   if(completeSent&&!fadeAt&&elapsed>=MIN_DISPLAY_MS)fade();
  }
  if(!finished)raf=requestAnimationFrame(tick);
 }
 function attachCocos(){if(ccHook||finished)return;const c=window.cc,d=c?.director,D=c?.Director;if(!d||!D||typeof d.on!=='function')return;
  const launch=D.EVENT_AFTER_SCENE_LAUNCH,draw=D.EVENT_AFTER_DRAW;if(!draw)return;
  const beginScene=(t,kind)=>{if(sceneLaunched)return;sceneLaunched=true;sceneLaunchAt=t||now();lastSceneDraw=0;firstSceneDrawAt=0;stableDraws=0;totalSceneDraws=0;lastMajorBusyEnd=Math.max(lastMajorBusyEnd,sceneLaunchAt);mark(kind||'scene-launch');targetProgress(94);};
  const onLaunch=()=>beginScene(now(),'scene-launch');
  const onDraw=()=>{let scene;try{scene=d.getScene();}catch{}if(!scene)return;const canvas=document.getElementById('GameCanvas');if(canvas&&(!canvas.width||!canvas.height))return;
   const t=now();if(!sceneLaunched)beginScene(t,'scene-detected');totalSceneDraws++;if(!firstSceneDrawAt){firstSceneDrawAt=t;mark('scene-first-draw',{scene:scene.name||''});}
   const gap=lastSceneDraw?t-lastSceneDraw:0;lastSceneDraw=t;
   if(gap>MAJOR_DRAW_GAP_MS){majorBusy('scene-draw-gap',t,{ms:Math.round(gap)});stableDraws=1;mark('scene-draw-gap',{ms:Math.round(gap)});}else stableDraws++;
   targetProgress(96);
   if(!PRELOAD_GAME&&!transitionFrameReady){transitionFrameReady=true;clearTimeout(gameTimeout);mark('transition-game-first-frame',{scene:scene.name||'',draws:totalSceneDraws});let alreadyPaused=false;try{const p=c.game?.isPaused;alreadyPaused=typeof p==='function'?!!p.call(c.game):!!p;}catch{}try{if(!alreadyPaused&&typeof c.game?.pause==='function'){c.game.pause();gameHeld=true;mark('game-held-for-fade');}else if(alreadyPaused)mark('warning',{message:'游戏首帧出现时已经处于暂停状态；插件不会在渐出结束时强制恢复它。'});else mark('warning',{message:'Cocos game.pause 不可用；渐出期间游戏会继续运行。'});}catch(e){mark('warning',{message:'冻结游戏首帧失败：'+(e.message||String(e))});}
    d.off(draw,onDraw);if(launch)d.off(launch,onLaunch);frames(2).then(()=>{if(finished||failed)return;mark('transition-frame-presented');ready();}).catch(()=>ready());return;}
   const engineRunMs=Number(c.game?.totalTime);const actualRunMs=Number.isFinite(engineRunMs)&&engineRunMs>=0?engineRunMs:(firstSceneDrawAt?t-firstSceneDrawAt:0);
   const quietMs=lastMajorBusyEnd?t-lastMajorBusyEnd:Infinity,resourceIdleMs=lastResourceActivity?t-lastResourceActivity:Infinity,resourcesIdle=pendingResources===0&&resourceIdleMs>=RESOURCE_IDLE_MS;
   const normalReady=actualRunMs>=GAME_PREROLL_MS&&stableDraws>=MIN_STABLE_DRAWS&&quietMs>=POST_MAJOR_BUSY_MS&&resourcesIdle;
   const failsafeReady=actualRunMs>=FAILSAFE_RUN_MS&&totalSceneDraws>=MIN_STABLE_DRAWS&&quietMs>=Math.min(600,POST_MAJOR_BUSY_MS)&&pendingResources===0;
   if(normalReady||failsafeReady){mark('scene-settled',{scene:scene.name||'',mode:normalReady?'normal':'failsafe',actualRunMs:Math.round(actualRunMs),sceneRunMs:Math.round(t-sceneLaunchAt),stableDraws,totalSceneDraws,quietMs:Number.isFinite(quietMs)?Math.round(quietMs):null,resourceIdleMs:Number.isFinite(resourceIdleMs)?Math.round(resourceIdleMs):null,pendingResources});d.off(draw,onDraw);ready();}
  };
  ccHook={d,draw,launch,onDraw,onLaunch};if(launch)d.on(launch,onLaunch);d.on(draw,onDraw);mark('cocos-hooked');targetProgress(86);
 }
 const api=window.CocosOuterLoader={version:'0.6.21',setProgress:targetProgress,getProgress:()=>display,ready,fail,getDiagnostics:()=>JSON.parse(JSON.stringify(diag)),
  downloadDiagnostics(){const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(diag,null,2)],{type:'application/json'}));a.href=url;a.download='outer-loader-diagnostics.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);},
  _visible:false,_attachCocos:attachCocos,_mark:mark,_stage(name,p){diag.stage=name;mark('stage',{stage:name});targetProgress(p);},_resourceStart:resourceStart,_resourceEnd:resourceEnd,_majorBusy:majorBusy,_startGame:null};
 frame.addEventListener('load',()=>{if(!frameStarted)return;const v=directVisual();if(!v)return;frameLoaded=true;if(!childVisual)childVisual=v;mark('template-frame-load',{direct:true});tryReveal();setTimeout(()=>{if(!firstVisible&&!failed&&frameLoaded){childVisual=childVisual||directVisual()||{progress:0,native:false,bindings:false,direct:true};revealStarted=false;tryReveal();}},700);});
 window.addEventListener('message',e=>{const d=e.data;if(e.source!==frame.contentWindow||d?.__ole6!==token)return;
  if(d.type==='visible'&&!childVisual){childVisual=d;mark('template-child-ready',{native:d.native,bindings:d.bindings,readyState:d.readyState,width:d.width,height:d.height});tryReveal();}
  else if(d.type==='template-progress')targetProgress(d.value);else if(d.type==='heartbeat'){if(diag.loaderHeartbeats.length<240)diag.loaderHeartbeats.push({childT:Number(d.t)||0,recvT:Math.round(now()*10)/10});}else if(d.type==='warning')mark('warning',{message:d.message});
 });
 try{observer=new PerformanceObserver(list=>{list.getEntries().forEach(e=>{const end=e.startTime+e.duration;lastLongTaskEnd=Math.max(lastLongTaskEnd,end);if(sceneLaunched&&e.duration>=MAJOR_LONG_TASK_MS)majorBusy('long-task',end,{ms:Math.round(e.duration)});if(diag.longTasks.length<400)diag.longTasks.push({t:Math.round(e.startTime),ms:Math.round(e.duration)});});});observer.observe({type:'longtask',buffered:true});}catch{}
 window.addEventListener('error',e=>{mark('window-error',{message:e.message||'resource error'});});window.addEventListener('unhandledrejection',e=>mark('unhandled-rejection',{message:String(e.reason)}));
 if(PRELOAD_GAME)poll=setInterval(attachCocos,100);raf=requestAnimationFrame(tick);
 setTimeout(()=>{if(!firstVisible&&!finished)fail('加载页未完成初始化。请检查模板脚本、网络资源和 CSP 设置。');},10000);
 if(PRELOAD_GAME)setTimeout(()=>{if(!readyAt&&!finished)fail('游戏启动超时（45 秒），场景仍未达到稳定运行条件。');},45000);
 requestAnimationFrame(releasePrepaint);
 const doc=document.getElementById('__ole_template_source');if(!doc){fail('加载页模板数据缺失：__ole_template_source');return;}let source;try{source=JSON.parse(doc.textContent||'');}catch(e){fail('加载页模板数据损坏：'+(e.message||String(e)));return;}(cfg.images||[]).forEach((uri,i)=>{source=source.split('__OLE_IMAGE_POOL_'+i+'__').join(uri);});
 try{
  // Keep one same-origin iframe document for the whole loader lifetime. The iframe paints at opacity 1
  // behind the presentation guard, so reveal never triggers a first-time rasterization/surface promotion.
  frameLoaded=false;frameStarted=true;frame.srcdoc=source;mark('template-srcdoc-direct');
 }catch(e){fail('加载页无法启动：'+(e.message||String(e)));}
})();
