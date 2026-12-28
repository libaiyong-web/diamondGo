/* Explicit Super HTML 5.x adapter. Source and compressed ZIP are retained unchanged as inert text. */
(function(){
 'use strict';const cfg=window.__OLE_CONFIG__,api=window.CocosOuterLoader;let started=false,engineWrapped=false,evalWrapped=false,ioInstalled=false;const nativeFetch=typeof window.fetch==='function'?window.fetch.bind(window):null;
 const script=(code)=>{const s=document.createElement('script');s.textContent=code;document.head.appendChild(s);s.remove();};
 const hasJsZip=()=>!!(window.JSZip&&typeof window.JSZip.loadAsync==='function');
 function installJsZip(library){
  if(hasJsZip())return window.JSZip;
  if(typeof library!=='string'||!/JSZip/.test(library)||library.length<1024)throw Error('Super HTML 内置 JSZip 运行库数据无效。');
  // Some Creator/Electron preview hosts expose CommonJS globals (module/exports). JSZip's UMD wrapper
  // then writes module.exports instead of window.JSZip. Shadow AMD/CommonJS names so the exact original
  // library always takes its browser/global branch. This source is still the unmodified Super HTML JSZip.
  const wrapped=';(function(exports,module,define){\n'+library+'\n})(void 0,void 0,void 0);';
  script(wrapped);
  if(!hasJsZip())throw Error('JSZip 运行库初始化失败；当前环境阻止了 Super HTML 内置 JSZip 的执行。');
  api._mark('jszip-installed',{mode:'main-fallback'});return window.JSZip;
 }
 const yieldTurn=()=>new Promise(r=>{if(window.scheduler?.yield)window.scheduler.yield().then(r);else setTimeout(r,0);});
 async function waitForElement(id,timeout=10000){const start=performance.now();let el=document.getElementById(id);while(!el&&performance.now()-start<timeout){await new Promise(r=>setTimeout(r,0));el=document.getElementById(id);}if(!el)throw Error('等待页面节点超时：'+id);return el;}
 function stage(name,p){api._stage(name,p);}
 function installFastLocalIO(){if(ioInstalled)return;ioInstalled=true;
  // Prefer the browser's native data-URL decoder over Super HTML's JS atob+copy loop for binary fetches.
  const currentFetch=window.fetch;if(nativeFetch&&typeof currentFetch==='function'&&typeof window.getRes==='function'){
   window.fetch=async function(input,...rest){const url=typeof input==='string'?input:(input&&input.url)||'';let local=null;try{local=window.getRes(url);}catch{}
    if(typeof local==='string'&&/^data:/i.test(local)){api._resourceStart('fetch',url);try{return await nativeFetch(local);}catch(e){api._mark('native-fetch-fallback',{url:String(url).slice(0,160),message:e.message||String(e)});}finally{api._resourceEnd('fetch',url);}}
    return currentFetch.call(this,input,...rest);
   };
  }
 }
 function attachEngine(){
  if(typeof window.super_eval==='function'&&!evalWrapped){evalWrapped=true;const original=window.super_eval;window.super_eval=function(name){const t=performance.now();const result=original.apply(this,arguments);api._mark('script',{file:name,ms:performance.now()-t});attachEngine();api._attachCocos();return result;};}
  if(typeof window.super_boot_engine==='function'&&!engineWrapped){engineWrapped=true;const original=window.super_boot_engine;window.super_boot_engine=function(){stage('引擎启动',72);const r=original.apply(this,arguments);installFastLocalIO();installDeliveryQueue();api._attachCocos();return r;};}
 }
 function installDeliveryQueue(){
  const Original=window._XMLLocalRequest;if(typeof Original!=='function'||Original.__oleQueued)return;let running=false;const jobs=[];
  function enqueue(job){jobs.push(job);if(!running){running=true;setTimeout(drain,0);}}
  async function drain(){const start=performance.now();while(jobs.length&&performance.now()-start<3){const j=jobs.shift();try{j();}catch(e){api._mark('resource-error',{message:e.message});}}if(jobs.length){await yieldTurn();drain();}else running=false;}
  function Queued(){const obj=new Original(...arguments);const send=obj.send;if(typeof send==='function')obj.send=function(){const args=arguments,url=obj.url||obj._url||'';let ended=false;const end=()=>{if(ended)return;ended=true;api._resourceEnd('xhr',url);};const oldLoad=obj.onload,oldError=obj.onerror;obj.onload=function(){end();return typeof oldLoad==='function'?oldLoad.apply(this,arguments):undefined;};obj.onerror=function(){end();return typeof oldError==='function'?oldError.apply(this,arguments):undefined;};api._resourceStart('xhr',url);enqueue(()=>{try{send.apply(obj,args);}catch(e){end();throw e;}});setTimeout(end,15000);};return obj;}
  Queued.prototype=Original.prototype;Object.setPrototypeOf(Queued,Original);Queued.__oleQueued=true;window._XMLLocalRequest=Queued;
 }
 async function unpackFallback(library,zip){
  stage('兼容模式解压',5);api._mark('warning',{message:'Worker 未启用或启动失败，使用分批兼容解压；此路径不保证不卡顿。'});const JSZipRuntime=installJsZip(library);
  const parts=[];for(let i=0;i<zip.length;i+=65536){const b=atob(zip.slice(i,i+65536)),a=new Uint8Array(b.length);for(let j=0;j<b.length;j++)a[j]=b.charCodeAt(j);parts.push(a);await yieldTurn();}
  const length=parts.reduce((s,a)=>s+a.length,0),bytes=new Uint8Array(length);let offset=0;for(const a of parts){bytes.set(a,offset);offset+=a.length;}const archive=await JSZipRuntime.loadAsync(bytes);const names=Object.keys(archive.files).filter(k=>!archive.files[k].dir);
  for(let i=0;i<names.length;i++){const k=names[i],v=await archive.file(k).async('string');if(k==='__res'){const m=JSON.parse(v);let count=0;for(const n of Object.keys(m)){if(!['__proto__','constructor','prototype'].includes(n))window.__res[n]=m[n];if(++count%16===0)await yieldTurn();}}else window.__res[k]=v;stage('兼容解压文件',5+60*(i+1)/names.length);await yieldTurn();}
 }
 async function unzip(library,zip){
  if(typeof library!=='string'||!/JSZip/.test(library)||library.length<1024)throw Error('Super HTML 内置 JSZip 运行库提取失败。');
  if(!cfg.worker||typeof Worker==='undefined'){api._mark('worker-fallback',{message:'Worker 不可用'});await unpackFallback(library,zip);return;}
  const workerEl=await waitForElement('__ole_worker_source',5000),source=workerEl.textContent||'';if(!source.trim())throw Error('Worker 源代码为空：__ole_worker_source');let worker,url;
  try{url=URL.createObjectURL(new Blob([library,'\n',source],{type:'text/javascript'}));worker=new Worker(url);}catch(e){api._mark('worker-fallback',{message:'Worker 创建失败：'+(e.message||String(e))});if(url)URL.revokeObjectURL(url);await unpackFallback(library,zip);return;}
  let received=false;const success=await new Promise((resolve,reject)=>{const startup=setTimeout(()=>{worker.terminate();resolve(false);},3500);
   worker.onerror=e=>{api._mark('worker-fallback',{message:e.message||'Worker 启动失败',line:e.lineno});e.preventDefault?.();clearTimeout(startup);worker.terminate();if(received)reject(Error(e.message||'Worker 解压失败'));else resolve(false);};
   worker.onmessage=async e=>{clearTimeout(startup);const d=e.data||{};if(d.type==='batch'){received=true;const t=performance.now();for(const [k,v]of d.entries){if(!['__proto__','constructor','prototype'].includes(k))window.__res[k]=v;}stage('Worker 资源解压',5+60*d.progress);api._mark('resource-batch',{count:d.entries.length,ms:performance.now()-t});await yieldTurn();worker.postMessage({type:'ack'});}else if(d.type==='done'){api._mark('worker-done',{files:d.files});resolve(true);}else if(d.type==='error'){worker.terminate();reject(Error(d.message));}};worker.postMessage({type:'start',zip});
  }).finally(()=>{worker.terminate();URL.revokeObjectURL(url);});if(!success)await unpackFallback(library,zip);
 }
 async function cooperativePrelude(){const keys=Object.keys(window.__res||{}).filter(k=>k.startsWith('@'));if(!keys.length)return;stage('准备运行环境',66);for(const k of keys){window.super_eval(k);attachEngine();await yieldTurn();}}
 async function boot(){if(started)return;started=true;
  try{const el=await waitForElement('__ole_game_payload',10000);stage('读取游戏包',3);let source=el.textContent||'';if(!source)throw Error('Super HTML 游戏数据为空：__ole_game_payload');const m=cfg.payload;
   if(!m||m.zipStart<0||m.zipEnd<=m.zipStart||m.libraryStart<0||m.libraryEnd<=m.libraryStart||m.callStart<m.libraryEnd)throw Error('Super HTML 游戏包索引无效。');
   const zip=source.slice(m.zipStart,m.zipEnd),library=source.slice(m.libraryStart,m.libraryEnd);if(zip.length!==m.zipChars)throw Error('Super HTML ZIP 长度校验失败。');if(!/^!?function\b/.test(library.trim())||!/JSZip/.test(library.slice(0,3000)))throw Error('Super HTML JSZip 运行库边界校验失败。');
   const shell=source.slice(0,m.assignmentStart)+'\n'+source.slice(m.libraryEnd,m.callStart)+'\n'+source.slice(m.callEnd);window.__zip=zip;window.__res=window.__res||{};
   script(shell);attachEngine();await yieldTurn();stage('Worker 资源解压',5);await unzip(library,zip);await yieldTurn();await cooperativePrelude();stage('准备游戏模块',68);attachEngine();window.super_boot();api._attachCocos();
  }catch(e){api.fail('游戏启动失败：'+e.message);console.error('[outer-loader-editor]',e);}
 }
 api._startGame=boot;if(api._visible)boot();
})();
