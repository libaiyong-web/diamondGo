/* External-template runtime. No animation interception; no selector-specific visual rewrites. */
(function () {
 'use strict';
 const cfg=window.__OLE_TEMPLATE_CONFIG__||{}, token=cfg.token;
 let progress=0,ready=false,lastNative=-1,installed=false,applying=false,statusValue='';
 const records=new Map(), originals=new WeakMap();

 const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
 function send(type,extra){if(parent!==window)parent.postMessage(Object.assign({__ole6:token,type},extra||{}),'*');}
 function emit(n,d){window.dispatchEvent(new CustomEvent(n,{detail:d}));}
 function nodes(s){try{return Array.from(document.querySelectorAll(s));}catch{return [];}}
 function remember(el){let r=originals.get(el);if(!r){r={styles:new Map(),attrs:new Map(),content:null,contentKey:null,related:[],textNodes:null};originals.set(el,r);}return r;}
 function restore(el){const r=originals.get(el);if(!r)return;
  r.styles.forEach((v,k)=>{if(v[0])el.style.setProperty(k,v[0],v[1]);else el.style.removeProperty(k);});r.styles.clear();
  r.attrs.forEach((v,k)=>{v===null?el.removeAttribute(k):el.setAttribute(k,v);});r.attrs.clear();
  (r.related||[]).forEach(restore);r.related=[];if(r.textNodes){r.textNodes.forEach((v,n)=>n.textContent=v);r.textNodes=null;}
  if(r.content){el.replaceChildren(...r.content);r.content=null;r.contentKey=null;}
 }
 function setStyle(el,k,v){const r=remember(el);if(!r.styles.has(k))r.styles.set(k,[el.style.getPropertyValue(k),el.style.getPropertyPriority(k)]);el.style.setProperty(k,String(v),'important');}
 function setAttr(el,k,v){const r=remember(el);if(!r.attrs.has(k))r.attrs.set(k,el.getAttribute(k));el.setAttribute(k,String(v));}
 function setContent(el,key,build){const r=remember(el);if(r.contentKey===key)return;if(!r.content)r.content=Array.from(el.childNodes);r.contentKey=key;el.replaceChildren();build();}
 function applyRule(el,rule){const old=records.get(el);const key=JSON.stringify(rule);if(old===key)return;records.set(el,key);const r=remember(el),style={...(rule.style||{})},attrs={};let contentKey=null,build=null;
  if(rule.hidden)style.display='none';
  if(own(rule,'x')||own(rule,'y'))style.translate=(Number(rule.x)||0)+'px '+(Number(rule.y)||0)+'px';
  if(own(rule,'scale'))style.scale=String(Math.max(.01,Number(rule.scale)/100));
  if(own(rule,'rotation'))style.rotate=(Number(rule.rotation)||0)+'deg';
  const svgTexts=el.tagName.toLowerCase()==='svg'?Array.from(el.querySelectorAll('text')):[];
  if(own(rule,'text')&&svgTexts.length){if(!r.textNodes)r.textNodes=new Map(svgTexts.map(n=>[n,n.textContent]));svgTexts.forEach(n=>n.textContent=rule.text);}else{if(r.textNodes){r.textNodes.forEach((v,n)=>n.textContent=v);r.textNodes=null;}if(own(rule,'text')){contentKey='text:'+rule.text;build=()=>{el.textContent=rule.text;};}}
  if(!rule.image&&(r.related||[]).length){r.related.forEach(restore);r.related=[];}
  if(rule.image){const mode=rule.imageMode||'auto';
   if(mode==='background'){style['background-image']='url('+JSON.stringify(rule.image)+')';style['background-size']='contain';style['background-repeat']='no-repeat';style['background-position']='center';}
   else if(el.tagName==='IMG'||mode==='src'){attrs.src=rule.image;if(el.tagName==='IMG'){attrs.srcset='';const picture=el.closest('picture');if(picture)picture.querySelectorAll('source').forEach(n=>{if(!r.related.includes(n))r.related.push(n);setAttr(n,'srcset',rule.image);});}}
   else if(el.tagName.toLowerCase()==='image'){attrs.href=rule.image;}
   else{contentKey='img:'+rule.image;build=()=>{const img=document.createElement('img');img.src=rule.image;img.alt='';img.draggable=false;img.style.cssText='display:block;width:100%;height:100%;object-fit:contain;';el.appendChild(img);};}
  }
  r.styles.forEach((v,k)=>{if(!own(style,k)||style[k]===''||style[k]==null){v[0]?el.style.setProperty(k,v[0],v[1]):el.style.removeProperty(k);r.styles.delete(k);}});
  r.attrs.forEach((v,k)=>{if(!own(attrs,k)){v===null?el.removeAttribute(k):el.setAttribute(k,v);r.attrs.delete(k);}});
  Object.keys(style).forEach(k=>{if(style[k]!==''&&style[k]!=null&&el.style.getPropertyValue(k)!==String(style[k]))setStyle(el,k,style[k]);});
  Object.keys(attrs).forEach(k=>{if(el.getAttribute(k)!==attrs[k])setAttr(el,k,attrs[k]);});
  if(contentKey&&build)setContent(el,contentKey,build);else if(r.content){el.replaceChildren(...r.content);r.content=null;r.contentKey=null;}
 }
 function updateRules(rules){cfg.rules=rules||[];applying=true;const keep=new Set();
  (cfg.rules||[]).filter(r=>r.enabled!==false).forEach(rule=>{let found=nodes(rule.selector);if(!found.length&&rule.create&&/^#ole_added_[a-z0-9_]+$/i.test(rule.selector)){const el=document.createElement(rule.create==='image'?'img':'div');el.id=rule.selector.slice(1);el.dataset.oleCreated='1';document.body.appendChild(el);found=[el];}found.forEach(el=>{keep.add(el);applyRule(el,rule);});});
  records.forEach((v,el)=>{if(!keep.has(el)){restore(el);if(el.dataset.oleCreated==='1')el.remove();records.delete(el);}});
  applying=false;emit('ole-editor-refresh',{});
 }
 function nativeProgress(p){const ls=window.LoadingScreen;if(!ls||typeof ls.setProgress!=='function'||ls===api)return;
  if(lastNative===p)return;
  try{const n=typeof ls.getProgress==='function'?Number(ls.getProgress()):0;if(p<n&&p<100)return;ls.stopAuto?.();lastNative=p;ls.setProgress(p);}catch(e){send('warning',{message:'前端 setProgress 异常：'+e.message});}
 }
 function setProgress(v,fromParent){progress=Math.max(progress,Math.min(100,Number(v)||0));document.documentElement.style.setProperty('--ole-progress',progress+'%');
  const sels=new Set(['[data-ole-progress-fill]']);if(cfg.progressSelector)sels.add(cfg.progressSelector);
  sels.forEach(s=>nodes(s).forEach(el=>{if(el.dataset.oleProgressMode==='transform'||(s===cfg.progressSelector&&cfg.progressMode==='transform')){el.style.transformOrigin='0 50%';el.style.transform='scaleX('+(progress/100)+')';}else el.style.width=progress+'%';}));
  const ts=new Set(['[data-ole-progress-text]']);if(cfg.percentSelector)ts.add(cfg.percentSelector);ts.forEach(s=>nodes(s).forEach(el=>el.textContent=Math.floor(progress)+'%'));
  nativeProgress(progress);emit('outer-loader-progress',{progress});if(!fromParent)send('template-progress',{value:progress});
 }
 function setStatus(value){statusValue=String(value==null?'':value);if(cfg.statusSelector)nodes(cfg.statusSelector).forEach(el=>el.textContent=statusValue);try{if(typeof window.LoadingScreen?.setStatus==='function')window.LoadingScreen.setStatus(statusValue);}catch(e){send('warning',{message:'前端 setStatus 异常：'+e.message});}}
 function completed(){if(ready)return;ready=true;setProgress(100,true);if(cfg.readyStatusText)setStatus(cfg.readyStatusText);try{const ls=window.LoadingScreen;if(ls&&typeof ls.complete==='function')ls.complete(false);}catch(e){send('warning',{message:e.message});}emit('outer-loader-ready',{});send('template-complete');}
 const api={setProgress(v){setProgress(v,false);},setStatus,getProgress(){return progress;},ready(){send('template-ready');},finishHide(){send('template-exit-done');}};
 window.CocosOuterLoader=api;window.OuterLoaderBridge=api;
 // Limited editor-only surface; never executes arbitrary parent-provided JS.
 window.__oleTemplate={updateRules,restore,remember,send,nodes,cfg};
 window.addEventListener('message',e=>{const d=e.data;if(e.source!==parent||!d||d.__ole6!==token)return;
  if(d.type==='progress')setProgress(d.value,true);
  else if(d.type==='complete')completed();
  else if(d.type==='status')setStatus(d.value);
  else if(d.type==='hidden'){emit('outer-loader-hide',{});try{window.LoadingScreen?.stopAuto?.();}catch{}}
  else if(cfg.editor&&d.type==='rules')updateRules(d.rules);
  else if(cfg.editor&&d.type==='global-css'){let s=document.getElementById('__ole_custom_css');if(!s){s=document.createElement('style');s.id='__ole_custom_css';document.head.appendChild(s);}s.textContent=d.css||'';}
  else if(cfg.editor&&d.type==='bindings'){cfg.progressSelector=d.progressSelector||'';cfg.percentSelector=d.percentSelector||'';cfg.progressMode=d.progressMode||'width';cfg.statusSelector=d.statusSelector||'';cfg.statusText=d.statusText||'';cfg.readyStatusText=d.readyStatusText||'';if(cfg.statusSelector&&statusValue)setStatus(statusValue);}
 });
 async function boot(){if(installed)return;installed=true;updateRules(cfg.rules);if(cfg.statusSelector&&cfg.statusText)setStatus(cfg.statusText);
  // Wait for actual visual readiness, including decode/font completion. An image can be
  // `complete` while its pixels are not decoded yet; revealing at that point can show a blank frame.
  const delay=ms=>new Promise(r=>setTimeout(r,ms));
  const imgs=Array.from(document.images).map(async img=>{
   if(!img.complete)await new Promise(res=>{img.addEventListener('load',res,{once:true});img.addEventListener('error',res,{once:true});});
   if(typeof img.decode==='function')try{await Promise.race([img.decode(),delay(500)]);}catch{}
  });
  const fonts=document.fonts?.ready?Promise.race([document.fonts.ready,delay(700)]):Promise.resolve();
  await Promise.race([Promise.all([Promise.all(imgs),fonts]),delay(1600)]);
  try{window.LoadingScreen?.stopAuto?.();if(typeof window.LoadingScreen?.getProgress==='function')progress=Math.max(0,Math.min(95,Number(window.LoadingScreen.getProgress())||0));}catch{}
  // Editor preview only: show a demo fill so progress-bar skins are visible without 试播.
  if(cfg.editor&&!window.LoadingScreen)setProgress(66,true);
  document.documentElement.dataset.oleVisualReady='1';
  requestAnimationFrame(()=>requestAnimationFrame(()=>send('visible',{progress,native:typeof window.LoadingScreen?.setProgress==='function',bindings:!!(cfg.progressSelector||document.querySelector('[data-ole-progress-fill]')),readyState:document.readyState,width:innerWidth,height:innerHeight})));
  if(cfg.editor)send('editor-loaded');
  // Diagnostic heartbeat. It is informational only and is never used as a presentation gate.
  let __oleHbLast=0;function __oleHeartbeat(ts){if(ts-__oleHbLast>=250){__oleHbLast=ts;send('heartbeat',{t:Math.round(ts*10)/10});}requestAnimationFrame(__oleHeartbeat);}requestAnimationFrame(__oleHeartbeat);
  // Apply overrides to newly-created frontend elements without reapplying on every animation/style change.
  let queued=false;
  new MutationObserver(ms=>{if(applying||queued||!cfg.rules?.length||!ms.some(m=>m.addedNodes.length))return;queued=true;setTimeout(()=>{queued=false;updateRules(cfg.rules);},60);}).observe(document.body,{childList:true,subtree:true});
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();
})();
