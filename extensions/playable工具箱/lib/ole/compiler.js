'use strict';
// Source-range edits preserve original script text. No regex replacements over full JS/HTML bodies.
const {fs,path,within,dataUri,escapeAttr}=require('./common');
const {parseDocument}=require('htmlparser2');
const babel=require('@babel/parser');
function walk(n,fn){if(!n||typeof n!=='object')return;if(n.type&&fn(n)===false)return;for(const k of Object.keys(n)){if(['loc','tokens','comments','errors'].includes(k))continue;const v=n[k];if(Array.isArray(v))v.forEach(x=>walk(x,fn));else if(v&&typeof v==='object')walk(v,fn);}}
function patch(text,edits){edits.sort((a,b)=>b[0]-a[0]);let edge=text.length;for(const [a,b,s]of edits){if(b>edge)throw Error('资源转换出现重叠修改');text=text.slice(0,a)+s+text.slice(b);edge=a;}return text;}
function compile(entry,root){
 root=path.resolve(root||path.dirname(entry));entry=path.resolve(entry);
 if(!within(root,entry))throw Error('HTML 入口必须位于所选前端目录中。');
 if(fs.statSync(entry).size>16*1024*1024)throw Error('加载页 HTML 超过16 MiB，请先缩小素材；不要导入整个游戏渠道包。');
 let html=fs.readFileSync(entry,'utf8');
 if(/window\s*(?:\.__zip|\[\s*['"]__zip['"]\s*\])\s*=/.test(html)||/id\s*=\s*['"]GameCanvas['"]/.test(html))throw Error('这是游戏渠道包，不是加载页模板。请导入只含加载界面的前端 HTML。');
 const warnings=new Set(),files=new Set([entry]),memo=new Map();
 const remote=s=>/^(?:data:|blob:|https?:|\/\/|#|about:|mailto:|tel:)/i.test(s);
 function local(ref,base){const clean=ref.split(/[?#]/)[0];if(!clean)return null;let file;try{file=path.resolve(clean.startsWith('/')?root:base,decodeURIComponent(clean).replace(/^\//,''));}catch{throw Error('资源路径无效：'+ref);}
  if(!within(root,file))throw Error('资源引用超出模板目录：'+ref+'。请导入包含该资源的完整目录。');
  if(!fs.existsSync(file)||!fs.statSync(file).isFile())throw Error('模板资源缺失：'+ref+'\n查找位置：'+file);
  if(!within(fs.realpathSync(root),fs.realpathSync(file)))throw Error('不允许通过软链接读取模板目录外的资源。');files.add(file);return file;}
 function asset(ref,base){if(!ref||remote(ref)){if(/^(https?:|\/\/)/i.test(ref))warnings.add('保留了网络资源，离线渠道中可能不可用：'+ref);return ref;}const f=local(ref,base);return f?dataUri(f)+(ref.includes('#')?ref.slice(ref.indexOf('#')):''):ref;}
 function css(code,base,seen=new Set()){
  code=code.replace(/@import\s+(?:url\(\s*)?(["'])(.*?)\1\s*\)?\s*([^;]*);/gi,(m,q,ref,media)=>{
   if(remote(ref)){warnings.add('存在外部 CSS @import：'+ref);return m;}const f=local(ref,base);if(seen.has(f))throw Error('CSS 循环引用：'+f);const next=new Set(seen);next.add(f);const body=css(fs.readFileSync(f,'utf8'),path.dirname(f),next);return media.trim()?'@media '+media+'{'+body+'}':body;
  });
  return code.replace(/url\(\s*(?:(["'])(.*?)\1|([^\s)][^)]*))\s*\)/gi,(m,q,a,b)=>'url('+JSON.stringify(asset((a||b||'').trim(),base))+')');
 }
 function js(code,base,seen,isModule){
  let ast;try{ast=babel.parse(code,{sourceType:isModule?'module':'unambiguous',allowReturnOutsideFunction:!isModule,plugins:['importAssertions']});}catch(e){if(isModule)throw Error('模块脚本无法解析，请导入已构建的前端：'+e.message);return code;}
  const edits=[];
  function moduleRef(ref){if(remote(ref)){if(!/^data:/.test(ref))warnings.add('外部模块未内联：'+ref);return ref;}if(!/^(\.|\/)/.test(ref))throw Error('模块包含未打包的依赖 '+ref+'；请先使用前端工具构建为 dist。');const f=local(ref,base);if(memo.has(f))return memo.get(f);if(seen.has(f))throw Error('检测到循环模块依赖：'+ref+'；请将前端 JS 打成单一 bundle 后导入。');const next=new Set(seen);next.add(f);let c;
   if(path.extname(f)==='.css'){c='const s=document.createElement("style");s.textContent='+JSON.stringify(css(fs.readFileSync(f,'utf8'),path.dirname(f)))+';document.head.appendChild(s);export default {};';}
   else c=js(fs.readFileSync(f,'utf8'),path.dirname(f),next,true);
   const uri='data:text/javascript;base64,'+Buffer.from(c).toString('base64');memo.set(f,uri);return uri;}
  walk(ast,n=>{
   if(['ImportDeclaration','ExportNamedDeclaration','ExportAllDeclaration'].includes(n.type)&&n.source){const x=n.source;edits.push([x.start,x.end,JSON.stringify(moduleRef(x.value))]);return false;}
   if(n.type==='CallExpression'&&n.callee.type==='Import'){const x=n.arguments[0];if(x&&x.type==='StringLiteral')edits.push([x.start,x.end,JSON.stringify(moduleRef(x.value))]);else throw Error('包含运行时拼接的 import()；请先打为单一 bundle。');return false;}
   if(n.type==='NewExpression'&&n.callee.name==='URL'&&n.arguments[0]?.type==='StringLiteral'&&n.arguments[1]?.type==='MemberExpression'&&n.arguments[1].object?.type==='MetaProperty'){edits.push([n.start,n.end,'new URL('+JSON.stringify(asset(n.arguments[0].value,base))+')']);return false;}
   if(n.type==='CallExpression'&&n.callee.name==='fetch'&&n.arguments[0]?.type==='StringLiteral'){const x=n.arguments[0];if(!remote(x.value))edits.push([x.start,x.end,JSON.stringify(asset(x.value,base))]);return false;}
   if(n.type==='StringLiteral'&&/^(?:\.?\.?\/)?assets\/.+\.(?:png|jpe?g|webp|gif|avif|svg|woff2?|ttf|mp3|ogg|wav|mp4|webm|wasm|json)(?:[?#].*)?$/i.test(n.value)){edits.push([n.start,n.end,JSON.stringify(asset(n.value,base))]);return false;}
   if(n.type==='NewExpression'&&['Worker','SharedWorker'].includes(n.callee.name))warnings.add('模板自身包含 Worker；请确认它的脚本也是内联资源，最终离线包需实测。');
  });return patch(code,edits);
 }
 const doc=parseDocument(html,{withStartIndices:true,withEndIndices:true,decodeEntities:true});const edits=[];
 function visit(n){if(!n.name){(n.children||[]).forEach(visit);return;}const tag=n.name.toLowerCase(),attrs={...n.attribs},start=n.startIndex,end=n.endIndex+1;let openEnd=html.indexOf('>',start)+1;
  // The tokenizer already parsed attributes; locate the closing > outside quoted values.
  let quote='';for(let i=start;i<html.length;i++){const ch=html[i];if(quote){if(ch===quote)quote='';}else if(ch==='"'||ch==="'")quote=ch;else if(ch==='>'){openEnd=i+1;break;}}
  const open=()=>'<'+tag+Object.entries(attrs).map(([k,v])=>' '+k+'="'+escapeAttr(v)+'"').join('')+'>';
  if(tag==='base')throw Error('模板包含 <base>；为避免改变路径语义，请先移除它并使用相对资源目录。');
  if(tag==='meta'&&String(attrs['http-equiv']).toLowerCase()==='content-security-policy')warnings.add('模板自带 CSP，可能阻止内联脚本/编辑桥，请在最终预览检查。');
  if(tag==='script'){
   const module=attrs.type==='module',type=attrs.type||'';if(type&&!['module','text/javascript','application/javascript'].includes(type))return;
   const close=html.toLowerCase().lastIndexOf('</script',end);let code=html.slice(openEnd,close);
   if(attrs.src){if(remote(attrs.src)){warnings.add('存在网络脚本：'+attrs.src);return;}const f=local(attrs.src,path.dirname(entry));code=js(fs.readFileSync(f,'utf8'),path.dirname(f),new Set([f]),module);delete attrs.integrity;delete attrs.crossorigin;if(('defer' in attrs||'async' in attrs)&&!module){attrs.src='data:text/javascript;base64,'+Buffer.from(code).toString('base64');code='';}else delete attrs.src;}
   else code=js(code,path.dirname(entry),new Set(),module);
   // External classic scripts with a closing-script token are encoded as data URLs.
   if(/<\/script/i.test(code)){attrs.src='data:text/javascript;base64,'+Buffer.from(code).toString('base64');code='';}
   edits.push([start,end,open()+code+'</script>']);return;
  }
  if(tag==='style'){const close=html.toLowerCase().lastIndexOf('</style',end);edits.push([openEnd,close,css(html.slice(openEnd,close),path.dirname(entry))]);return;}
  if(tag==='link'&&attrs.rel?.split(/\s+/).includes('stylesheet')){if(remote(attrs.href||'')){warnings.add('存在网络样式：'+attrs.href);return;}const f=local(attrs.href,path.dirname(entry));edits.push([start,end,'<style'+(attrs.media?' media="'+escapeAttr(attrs.media)+'"':'')+'>'+css(fs.readFileSync(f,'utf8'),path.dirname(f),new Set([f]))+'</style>']);return;}
  if(tag==='link'&&/preload|prefetch|modulepreload/.test(attrs.rel||'')){edits.push([start,end,'']);return;}
  let changed=false;
  for(const k of ['src','poster','background'])if(attrs[k]){attrs[k]=asset(attrs[k],path.dirname(entry));changed=true;}
  if((tag==='image'||tag==='use'||tag==='link')&&(attrs.href||attrs['xlink:href'])){const k=attrs.href?'href':'xlink:href';attrs[k]=asset(attrs[k],path.dirname(entry));changed=true;}
  if(attrs.style){attrs.style=css(attrs.style,path.dirname(entry));changed=true;}
  if(attrs.srcset){if(/data:/i.test(attrs.srcset))warnings.add('保留已有 data URI srcset，请检查多分辨率图片。');else{attrs.srcset=attrs.srcset.split(',').map(p=>{const a=p.trim().split(/\s+/);return asset(a.shift(),path.dirname(entry))+' '+a.join(' ');}).join(', ');changed=true;}}
  if(changed)edits.push([start,openEnd,open()]);(n.children||[]).forEach(visit);
 }
 visit(doc);html=patch(html,edits);return{html,warnings:[...warnings],files:[...files],bytes:Buffer.byteLength(html)};
}
function findEntry(dir){for(const p of ['index.html','dist/index.html','build/index.html']){const f=path.join(dir,p);if(fs.existsSync(f))return f;}throw Error('目录中找不到 index.html、dist/index.html 或 build/index.html。');}
module.exports={compile,findEntry,patch};
