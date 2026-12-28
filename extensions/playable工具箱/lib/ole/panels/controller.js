/* Shared by Creator's panel and the browser QA harness. Skin editor for the standalone loading page. */
(function(global){
 'use strict';
 global.mountOuterLoaderPanel=function(root,request){
  const $=id=>root.querySelector('#'+id), clone=v=>JSON.parse(JSON.stringify(v));
  let cfg=null,token='',undo=[],redo=[],saveTimer=0,saveSerial=Promise.resolve(),playRaf=0,playRestore=0,disposed=false,loaded=false,picking='';
  const frame=$('frame'),events=[];const on=(el,type,fn)=>{if(!el)return;el.addEventListener(type,fn);events.push([el,type,fn]);};
  // Panel content lives in a shadow root: never query via document, always via the panel root.
  const qAll=sel=>Array.from(root.querySelectorAll(sel));
  function say(s,error=false){$('status').textContent=s;$('status').style.color=error?'#ffb0ac':'';}
  async function action(fn){try{return await fn();}catch(e){say(e.message||String(e),true);return null;}}
  function send(type,data){if(token)frame.contentWindow?.postMessage({__ole6:token,type,...data},'*');}
  function checkpoint(){undo.push(clone(cfg));if(undo.length>60)undo.shift();redo=[];buttons();}
  function buttons(){$('undo').disabled=!undo.length;$('redo').disabled=!redo.length;}
  function push(){action(async()=>{const p=await request('builtin-css',cfg);send('global-css',{css:[cfg.customCss||'',(p&&p.css)||''].filter(Boolean).join('\n')});});}
  function applyBindings(){send('bindings',{progressSelector:cfg.progressSelector||'',percentSelector:cfg.percentSelector||'',statusSelector:cfg.statusSelector||'',statusText:cfg.statusText||'',readyStatusText:cfg.readyStatusText||'',progressMode:cfg.progressMode||'width'});send('progress',{value:66});if(cfg.statusText)send('status',{value:cfg.statusText});}
  function saveNow(){if(!cfg)return Promise.resolve();clearTimeout(saveTimer);const c=clone(cfg);saveSerial=saveSerial.catch(()=>{}).then(()=>request('save-config',c));return saveSerial;}
  // reload=true for config that lives in the generated page markup (position/size/logo); others are live CSS.
  function change(fn,reload=false){checkpoint();fn();push();fill();clearTimeout(saveTimer);saveTimer=setTimeout(()=>action(async()=>{await saveNow();}),240);if(reload&&loaded)action(preview);}
  function doUndo(forward){const from=forward?redo:undo,to=forward?undo:redo;if(!from.length)return;to.push(clone(cfg));cfg=from.pop();push();fill();action(preview);say(forward?'已重做':'已撤回');}
  function setActive(sel,current){qAll(sel+' button[data-key]').forEach(b=>b.dataset.active=(b.dataset.key||'')===current?'1':'0');}
  function fill(){if(!cfg)return;buttons();
   $('enabled').checked=cfg.enabled;$('worker').checked=cfg.worker!==false;$('preloadGame').checked=cfg.preloadGameBeforeFade!==false;
   $('minDisplaySec').value=((Number.isFinite(Number(cfg.minDisplayMs))?Number(cfg.minDisplayMs):1500)/1000).toFixed(2).replace(/0+$/,'').replace(/\.$/,'');
   $('fadeSec').value=((Number.isFinite(Number(cfg.fadeMs))?Number(cfg.fadeMs):500)/1000).toFixed(2).replace(/0+$/,'').replace(/\.$/,'');
   $('preloadHint').textContent=cfg.preloadGameBeforeFade!==false?'开启：游戏会在加载页后方提前运行并稳定后再切换。':'关闭：进度到末段才启动并准备第一帧，随后冻结该画面；加载页渐出期间显示游戏首帧，渐出结束后才恢复运行。';
   setActive('#progressList',cfg.progressPreset||'');
   // 选中态互斥：选了内置图片时，预设按钮（含空 key 的默认深蓝）不得点亮；选“自定义”时自定义按钮要能点亮
   const isCustomBg=cfg.backgroundPreset==='custom',hasImage=!isCustomBg&&!!cfg.builtinBackground;
   qAll('#bgList button[data-key]').forEach(b=>{const active=b.dataset.kind==='image'?(hasImage&&b.dataset.key===cfg.builtinBackground):(!hasImage&&(b.dataset.key||'')===(cfg.backgroundPreset||''));b.dataset.active=active?'1':'0';});
   $('progressX').value=cfg.progressX??50;$('progressY').value=cfg.progressY??90;$('progressWidth').value=cfg.progressWidth??60;$('progressHeight').value=cfg.progressHeight??10;
   $('logoX').value=cfg.logoX??50;$('logoY').value=cfg.logoY??38;$('logoSize').value=cfg.logoSize??170;$('logoRadius').value=cfg.logoRadius??16;$('logoPadding').value=cfg.logoPadding??9;$('logoBorderWidth').value=cfg.logoBorderWidth??2;
  $('progressLx').value=cfg.progressLx??50;$('progressLy').value=cfg.progressLy??64;$('progressLw').value=cfg.progressLw??60;$('progressLh').value=cfg.progressLh??10;
  $('logoLx').value=cfg.logoLx??50;$('logoLy').value=cfg.logoLy??42;$('logoLs').value=cfg.logoLs??150;
  const isCustom=cfg.backgroundPreset==='custom';$('customBgRow').hidden=!isCustom;if(isCustom){$('customBgColor').value=/^#[a-f0-9]{6}$/i.test(cfg.customBgColor||'')?cfg.customBgColor:'#06131f';$('customBgInfo').textContent=cfg.customBgAsset?'已上传自定义背景图':'未上传图片时使用底色';}
   setActive('#borderList',cfg.logoBorder||'');
   $('logoInfo').textContent=cfg.logoAsset?'已设置 Logo':'未设置 Logo（仅背景与进度条）';
   $('customCss').value=cfg.customCss||'';
   $('warnings').textContent=(cfg.warnings||[]).join('\n');
   const external=cfg.templateMode==='external';$('reset').disabled=external;
   qAll('[data-ole-mode="builtin"]').forEach(el=>{if(el.tagName==='SECTION')el.hidden=external;});
   qAll('section[data-ole-mode="external"]').forEach(el=>el.hidden=!external);
   qAll('#sourceMode button[data-mode]').forEach(b=>{b.dataset.active=(b.dataset.mode===cfg.templateMode?'1':'0');b.disabled=b.dataset.mode==='external'&&!cfg.templateFile;});
   $('externalSourceTools').hidden=false;
   $('fileInfo').textContent=cfg.sourcePath?'模板：'+cfg.sourcePath:'尚未导入外部 HTML；请先点击“导入 HTML 文件”或“导入前端构建目录”。';
   $('refreshTemplate').disabled=!cfg.sourcePath;
   for(const k of ['progressSelector','percentSelector','statusSelector','statusText','readyStatusText'])$(k).value=cfg[k]||'';
   $('progressMode').value=cfg.progressMode||'width';
  }
  function deviceSize(){const b=root.querySelector('#deviceList button[data-active="1"]')||root.querySelector('#deviceList button');return (b&&b.dataset.size||'428,926').split(',').map(Number);}
  function resize(){const [w,h]=deviceSize(),v=$('viewport'),s=$('surface');const k=Math.min((v.clientWidth-24)/w,(v.clientHeight-24)/h,1.2);s.style.width=w+'px';s.style.height=h+'px';s.style.transform='scale('+Math.max(.1,k)+')';s.style.left=(v.clientWidth-w*k)/2+'px';s.style.top=(v.clientHeight-h*k)/2+'px';}
  function stopPlay(){cancelAnimationFrame(playRaf);clearTimeout(playRestore);playRaf=0;frame.style.opacity='1';frame.style.transition='';$('previewState').textContent='';}
  async function preview(){stopPlay();picking='';await saveNow();const p=await request('prepare-preview',cfg);token=p.token;frame.setAttribute('sandbox',cfg.templateMode==='external'?'allow-scripts':'allow-scripts allow-same-origin');frame.src=p.url;frame.style.visibility='visible';$('placeholder').hidden=true;loaded=true;fill();resize();}
  function buildGrid(id,items,render){const el=$(id);if(!el)return;el.replaceChildren();items.forEach(it=>{const b=document.createElement('button');b.type='button';b.dataset.key=it.key==null?'':it.key;b.title=it.name;if(it.kind)b.dataset.kind=it.kind;render(b,it);const s=document.createElement('small');s.textContent=it.name;b.appendChild(s);el.appendChild(b);});}
  // Real thumbnail images per option; if the asset message is unavailable (e.g. message registry
  // not refreshed after upgrade), fall back to named cards so the grids are never empty.
  const FALLBACK={
   progress:[{key:'',name:'默认渐变'},{key:'flow',name:'流光渐变'},{key:'stripes',name:'斜纹滚动'},{key:'glow',name:'霓虹光晕'},{key:'mono',name:'极简净色'}],
   backgrounds:[{key:'',name:'默认深蓝'},{key:'night',name:'深夜蓝'},{key:'dusk',name:'暮色紫'},{key:'pitch',name:'球场绿'},{key:'ember',name:'暖光橙'}],
   borders:[{key:'',name:'无边框'},{key:'ring',name:'圆形白环'},{key:'soft',name:'圆角描边'},{key:'glow',name:'霓虹发光'}]
  };
  const setThumb=(b,t)=>{if(!t)return;b.style.backgroundImage='url('+t+')';b.style.backgroundSize='cover';b.style.backgroundPosition='center';};
  on(window,'message',e=>{const d=e.data;if(e.source!==frame.contentWindow||!d||d.__ole6!==token)return;
   if(d.type==='visible'||d.type==='editor-loaded')$('previewState').textContent='动态预览已就绪';
   else if(d.type==='selected'&&picking){
    const k=picking,selector=d.info&&d.info.selector;picking='';send('edit-mode',{value:false});
    if(selector){change(()=>cfg[k]=selector);applyBindings();say('已绑定 '+({progressSelector:'进度条',percentSelector:'百分比文字',statusSelector:'状态文字'}[k]||'元素')+'：'+selector);}
   }
   else if(d.type==='warning')say(d.message,true);
   else if(d.type==='undo')doUndo(false);else if(d.type==='redo')doUndo(true);
  });
  on($('undo'),'click',()=>action(()=>doUndo(false)));on($('redo'),'click',()=>action(()=>doUndo(true)));
  on($('reset'),'click',()=>{if(!cfg||!window.confirm('恢复默认皮肤、进度条与 Logo 设置？'))return;change(()=>{cfg.progressPreset='stripes';cfg.backgroundPreset='';cfg.builtinBackground='stadium';cfg.customBgAsset='';cfg.customBgColor='';cfg.logoAsset='';cfg.logoBorder='';cfg.progressX=50;cfg.progressY=90;cfg.progressWidth=60;cfg.progressHeight=10;cfg.logoX=50;cfg.logoY=38;cfg.logoSize=170;cfg.logoRadius=16;cfg.logoPadding=9;cfg.logoBorderWidth=2;cfg.progressLx=50;cfg.progressLy=64;cfg.progressLw=60;cfg.progressLh=10;cfg.logoLx=50;cfg.logoLy=42;cfg.logoLs=150;},true);});
  on($('save'),'click',()=>action(async()=>{await saveNow();say('已保存到项目配置');}));
  on($('preview'),'click',()=>action(preview));
  on($('sourceMode'),'click',e=>{const b=e.target.closest('button[data-mode]');if(!b||!cfg)return;
   const next=b.dataset.mode;if(next==='external'&&!cfg.templateFile){say('请先导入外部 HTML。',true);return;}
   if(cfg.templateMode===next)return;picking='';send('edit-mode',{value:false});change(()=>cfg.templateMode=next,true);say(next==='external'?'已切换到外部 HTML 模板':'已切换到内置 Loading');
  });
  async function importTemplate(method){await saveNow();const p=await request(method);if(!p||p.canceled)return;cfg=p.config;undo=[];redo=[];picking='';fill();await preview();say('已导入外部 HTML；预览与渠道打包均使用此模板。');}
  on($('importHtml'),'click',()=>action(()=>importTemplate('import-html')));
  on($('importDirectory'),'click',()=>action(()=>importTemplate('import-directory')));
  on($('refreshTemplate'),'click',()=>action(()=>importTemplate('refresh-template')));
  for(const [id,k] of [['progressSelector','progressSelector'],['percentSelector','percentSelector'],['statusSelector','statusSelector'],['statusText','statusText'],['readyStatusText','readyStatusText'],['progressMode','progressMode']]){
   on($(id),'change',()=>{change(()=>cfg[k]=$(id).value);applyBindings();});
  }
  for(const [id,k] of [['pickProgress','progressSelector'],['pickPercent','percentSelector'],['pickStatus','statusSelector']]){
   on($(id),'click',()=>{if(!cfg||cfg.templateMode!=='external')return;picking=k;send('edit-mode',{value:true});say('请在右侧预览中点击要绑定的元素；不需要拖动。');});
  }
  on($('deviceList'),'click',e=>{const b=e.target.closest('button[data-size]');if(!b)return;qAll('#deviceList button[data-size]').forEach(x=>x.dataset.active=x===b?'1':'0');resize();});
  on($('progressList'),'click',e=>{const b=e.target.closest('button[data-key]');if(!b)return;change(()=>cfg.progressPreset=b.dataset.key,true);});
  on($('bgList'),'click',e=>{const b=e.target.closest('button[data-key]');if(!b)return;const isImage=b.dataset.kind==='image';change(()=>{if(isImage){cfg.builtinBackground=b.dataset.key;cfg.backgroundPreset='';}else{cfg.backgroundPreset=b.dataset.key;cfg.builtinBackground='';}},true);});
  on($('borderList'),'click',e=>{const b=e.target.closest('button[data-key]');if(!b)return;change(()=>cfg.logoBorder=b.dataset.key,true);});
  for(const [id,key,lo,hi] of [['progressX','progressX',0,100],['progressY','progressY',0,100],['progressWidth','progressWidth',10,100],['progressHeight','progressHeight',4,60],['logoX','logoX',0,100],['logoY','logoY',0,100],['logoSize','logoSize',40,400],['progressLx','progressLx',0,100],['progressLy','progressLy',0,100],['progressLw','progressLw',10,100],['progressLh','progressLh',4,60],['logoLx','logoLx',0,100],['logoLy','logoLy',0,100],['logoLs','logoLs',40,400],['logoRadius','logoRadius',0,100],['logoPadding','logoPadding',0,40],['logoBorderWidth','logoBorderWidth',0,999999]])
   on($(id),'change',()=>change(()=>{const n=Number($(id).value);if(Number.isFinite(n))cfg[key]=Math.max(lo,Math.min(hi,Math.round(n)));},true));
  on($('uploadLogo'),'click',()=>action(async()=>{const p=await request('choose-image');if(!p||p.canceled)return;change(()=>cfg.logoAsset=p.asset,true);say('Logo 已更新。');}));
  on($('removeLogo'),'click',()=>change(()=>cfg.logoAsset='',true));
  on($('uploadBg'),'click',()=>action(async()=>{const p=await request('choose-image');if(!p||p.canceled)return;change(()=>{cfg.backgroundPreset='custom';cfg.builtinBackground='';cfg.customBgAsset=p.asset;},true);say('自定义背景图已更新。');}));
  on($('removeBg'),'click',()=>change(()=>cfg.customBgAsset='',true));
  on($('customBgColor'),'change',()=>change(()=>{cfg.backgroundPreset='custom';cfg.builtinBackground='';cfg.customBgColor=$('customBgColor').value;},true));
  for(const k of ['enabled','worker'])on($(k),'change',()=>change(()=>cfg[k]=$(k).checked));on($('preloadGame'),'change',()=>change(()=>cfg.preloadGameBeforeFade=$('preloadGame').checked));
  on($('minDisplaySec'),'change',()=>change(()=>cfg.minDisplayMs=Math.max(0,Math.min(30000,(Number.isFinite(Number($('minDisplaySec').value))?Number($('minDisplaySec').value):1.5)*1000))));
  on($('fadeSec'),'change',()=>change(()=>cfg.fadeMs=Math.max(0,Math.min(10000,(Number.isFinite(Number($('fadeSec').value))?Number($('fadeSec').value):0.5)*1000))));
  on($('customCss'),'change',()=>change(()=>cfg.customCss=$('customCss').value));
  on($('wrap'),'click',()=>action(async()=>{await saveNow();say('正在包装渠道文件…');const p=await request('wrap-existing');if(p?.canceled)return;say('已包装 '+p.files.length+' 个文件；原文件备份在配置目录 backups。');}));on($('openFolder'),'click',()=>action(()=>request('open-folder')));
  on($('play'),'click',()=>action(async()=>{await preview();const wait=()=>new Promise(r=>setTimeout(r,20));let n=0;while(n++<150&&$('previewState').textContent!=='动态预览已就绪')await wait();const minRaw=Number(cfg.minDisplayMs),fadeRaw=Number(cfg.fadeMs),minMs=Math.max(0,Number.isFinite(minRaw)?minRaw:1500),fadeMs=Math.max(0,Number.isFinite(fadeRaw)?fadeRaw:500),t0=performance.now();$('previewState').textContent='试播：'+(minMs/1000).toFixed(2).replace(/0+$/,'').replace(/\.$/,'')+' 秒加载 + '+(fadeMs/1000).toFixed(2).replace(/0+$/,'').replace(/\.$/,'')+' 秒渐出';function tick(t){const q=minMs<=0?1:Math.min(1,(t-t0)/minMs);send('progress',{value:8+92*q});if(q<1)playRaf=requestAnimationFrame(tick);else{send('complete');frame.style.transition='opacity '+fadeMs+'ms ease';frame.style.opacity='0';playRestore=setTimeout(()=>{$('previewState').textContent='试播结束；自动重播中';setTimeout(()=>action(preview),400);},fadeMs);}}playRaf=requestAnimationFrame(tick);}));
  const resizeObs=new ResizeObserver(resize);resizeObs.observe($('viewport'));
  action(async()=>{const p=await request('get-state');if(disposed)return;cfg=p.config;fill();resize();await action(preview);say('就绪；实时预览中，所有修改即时生效。');});
  action(async()=>{let p=null;try{p=await request('builtin-assets');}catch(e){p=null;}if(disposed)return;
   const d=p||FALLBACK;
   buildGrid('progressList',d.progress||FALLBACK.progress,(b,it)=>setThumb(b,it.thumb));
   const bgItems=(d.backgrounds||FALLBACK.backgrounds).map(x=>({...x,kind:'grad'}));(d.assets||[]).forEach(a=>bgItems.push({key:a.key,name:a.name,kind:'image',thumb:a.thumb||''}));
   buildGrid('bgList',bgItems,(b,it)=>setThumb(b,it.thumb));
   buildGrid('borderList',d.borders||FALLBACK.borders,(b,it)=>setThumb(b,it.thumb));
   fill();});
  return{dispose(){disposed=true;clearTimeout(saveTimer);stopPlay();resizeObs.disconnect();events.forEach(([el,t,f])=>el.removeEventListener(t,f));frame.src='about:blank';},getState:()=>clone(cfg)};
 };
if(typeof module==='object'&&module.exports)module.exports=global.mountOuterLoaderPanel;
})(typeof window==='undefined'?globalThis:window);
