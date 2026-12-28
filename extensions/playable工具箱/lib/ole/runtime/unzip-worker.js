/* Runs ONLY in a dedicated Web Worker. JSZip code is supplied by the original channel payload. */
(function(){
 'use strict';let ack=null;
 self.onmessage=async function(e){const d=e.data||{};if(d.type==='ack'){if(ack){const f=ack;ack=null;f();}return;}if(d.type!=='start')return;
  self.postMessage({type:'started'});
  try{
   if(typeof JSZip==='undefined'||typeof JSZip.loadAsync!=='function')throw Error('Worker 中 JSZip 未初始化');
   let zip=d.zip;const binary=atob(zip),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);zip=null;
   const archive=await JSZip.loadAsync(bytes);const names=Object.keys(archive.files).filter(n=>!archive.files[n].dir);let done=0,batch=[],size=0;
   const total=names.reduce((s,n)=>s+(archive.files[n]._data?.uncompressedSize||1),0);let loaded=0;
   async function flush(){if(!batch.length)return;const entries=batch;batch=[];size=0;const pending=new Promise(r=>ack=r);self.postMessage({type:'batch',entries,done,total: names.length,progress:total?loaded/total:0});await pending;}
   for(const name of names){const value=await archive.file(name).async('string');loaded+=archive.files[name]._data?.uncompressedSize||1;done++;
    if(name==='__res'){const map=JSON.parse(value);for(const key of Object.keys(map)){if(['__proto__','constructor','prototype'].includes(key))continue;batch.push([key,map[key]]);size+=String(map[key]).length;if(size>=262144)await flush();}}
    else{batch.push([name,value]);size+=value.length;}
    if(size>=262144||batch.length>=16)await flush();delete archive.files[name];
   }
   await flush();self.postMessage({type:'done',files:done});self.close();
  }catch(e){self.postMessage({type:'error',message:e.message||String(e)});}
 };
})();
