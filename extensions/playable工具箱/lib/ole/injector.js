'use strict';
const {fs,path,hash,atomic,jsonScript,injectHead,beforeClose,dataUri,within}=require('./common');const {parseDocument}=require('htmlparser2');
const ROOT=path.join(__dirname,'runtime'),START='<!-- OUTER_LOADER_EDITOR_START -->',END='<!-- OUTER_LOADER_EDITOR_END -->';
// Built-in effect presets. Progress presets style the bound fill element inside the template iframe;
// background presets override both the parent loader and the iframe document background.
const BUILTIN_DIR=path.join(__dirname,'assets','builtin');
const PROGRESS_PRESETS={
 flow:{name:'流光渐变',css:'$FILL{background:linear-gradient(90deg,#22d3ee,#818cf8,#e879f9,#22d3ee)!important;background-size:200% 100%!important;background-position:0% 0!important;border-radius:999px!important;animation:__ole_flow 1.8s linear infinite!important;}@keyframes __ole_flow{0%{background-position:0% 0}100%{background-position:-200% 0}}'},
 stripes:{name:'斜纹滚动',css:'$FILL{background:repeating-linear-gradient(45deg,#38bdf8 0 10px,#0c8fd6 10px 20px)!important;border-radius:4px!important;animation:__ole_stripes .8s linear infinite!important;}@keyframes __ole_stripes{0%{background-position:0 0}100%{background-position:28.28px 0}}'},
 glow:{name:'霓虹光晕',css:'$FILL{background:linear-gradient(90deg,#34d399,#10b981)!important;box-shadow:0 0 14px 2px rgba(52,211,153,.6),0 0 4px 0 rgba(16,185,129,.9)!important;border-radius:999px!important;animation:__ole_glow 1.4s ease-in-out infinite alternate!important;}@keyframes __ole_glow{0%{filter:brightness(.92)}100%{filter:brightness(1.18)}}'},
 mono:{name:'极简净色',css:'$FILL{background:#f3f4f6!important;border-radius:3px!important;box-shadow:0 1px 4px rgba(0,0,0,.35)!important;}'}
};
const BACKGROUND_PRESETS={
 dusk:{name:'暮色紫',value:'linear-gradient(160deg,#191528,#3b2f4e 55%,#6e5a7e)',base:'#191528'},
 pitch:{name:'球场绿',value:'linear-gradient(180deg,#04150c,#0c3b22 55%,#052e16)',base:'#04150c'},
 ember:{name:'暖光橙',value:'linear-gradient(160deg,#1a0b08,#5c1f0f 55%,#9a3d1b)',base:'#1a0b08'}
};
const CUSTOM_BG='custom';
const BUILTIN_IMAGES={stadium:{name:'夜色球场',base:'#0a1626'},sunset:{name:'落日球场',base:'#3a1f0e'},aurora:{name:'极光渐变',base:'#0b1026'}};
const PROGRESS_PRESET_KEYS=Object.keys(PROGRESS_PRESETS),BACKGROUND_PRESET_KEYS=Object.keys(BACKGROUND_PRESETS).concat(CUSTOM_BG),BUILTIN_IMAGE_KEYS=Object.keys(BUILTIN_IMAGES);
function builtinImageValue(key){const b=BUILTIN_IMAGES[key];if(!b)return null;const f=path.join(BUILTIN_DIR,key+'.jpg');if(!fs.existsSync(f))return null;return{image:'url("'+dataUri(f)+'") center/cover no-repeat fixed',base:b.base};}
function builtinCss(cfg,dir){
 if(cfg.templateMode==='external')return '';
 let css='';const fillSel=String(cfg.progressSelector||'').replace(/[{}<>]/g,'').trim();
 const fill=fillSel?'[data-ole-progress-fill],'+fillSel:'[data-ole-progress-fill]';
 const p=PROGRESS_PRESETS[cfg.progressPreset];if(p)css+=p.css.replace(/\$FILL/g,fill);
 const bp=BACKGROUND_PRESETS[cfg.backgroundPreset];if(bp)css+='html,body{background:'+bp.value+'!important;background-attachment:fixed!important;}';
 // 图片背景（内置图/自定义上传）改由 builtinStandaloneHtml 直接铺在 #loader 上：
 // 照片挂在 html,body 会被不透明的 #loader 盖住（永不可见），还会让照片 data URI 在渠道包里重复出现
 if(cfg.backgroundPreset===CUSTOM_BG){const cb=customBackgroundValue(cfg,dir);if(cb&&!cb.image)css+=cb.css;}
 // Live logo frame tuning: radius/width/padding apply via CSS push without reloading the preview.
 if(cfg.logoAsset){const n=(v,lo,hi,def)=>{const x=Number(v);return Number.isFinite(x)?Math.round(Math.max(lo,Math.min(hi,x))):def;};css+='#ole_logo{'+(Math.max(0,Math.round(Number(cfg.logoBorderWidth))||0)>0?'border-width:'+Math.round(Number(cfg.logoBorderWidth))+'px!important;':'border-style:none!important;')+'border-radius:'+n(cfg.logoRadius,0,100,16)+'px!important;padding:'+n(cfg.logoPadding,0,40,9)+'px!important;}';}
 return css;
}
// User-provided custom background: uploaded image (inlined) or plain hex color.
function customBackgroundValue(cfg,dir){
 const col=/^#[a-f0-9]{3,8}$/i.test(cfg.customBgColor||'')?cfg.customBgColor:'';
 if(cfg.customBgAsset&&dir){const f=path.resolve(dir,cfg.customBgAsset);if(!within(dir,f)||!fs.existsSync(f))return null;const base=col||'#06131f';const img='url("'+dataUri(f)+'") center/cover no-repeat fixed';return{value:base,base,css:'html,body{background:'+base+' '+img+'!important;}',image:img};}
 if(col)return{value:col,base:col,css:'html,body{background:'+col+'!important;}'};
 return null;
}
// Effective parent/loader background. Builtin images only tint the parent with their base color;
// the photo itself lives inside the iframe CSS (pooled once, no duplicate bytes in parent markup).
function builtinBackground(cfg,dir){if(cfg.backgroundPreset===CUSTOM_BG){const c=customBackgroundValue(cfg,dir);if(c)return{value:c.value,base:c.base};}const bi=builtinImageValue(cfg.builtinBackground);if(bi)return{value:bi.base,base:bi.base};const bp=BACKGROUND_PRESETS[cfg.backgroundPreset];if(bp)return{value:bp.value,base:bp.base};return null;}
const LOGO_BORDER_PRESETS={
 ring:{name:'白色描边',css:'border-style:solid;border-color:rgba(255,255,255,.85);background:rgba(0,0,0,.25)'},
 soft:{name:'圆角描边',css:'border-style:solid;border-color:rgba(255,255,255,.65);background:rgba(0,0,0,.28);box-shadow:0 4px 18px rgba(0,0,0,.35)'},
 glow:{name:'霓虹发光',css:'border-style:solid;border-color:rgba(125,211,252,.8);box-shadow:0 0 22px rgba(56,189,248,.55),0 0 6px rgba(56,189,248,.8)'}
};
const LOGO_BORDER_KEYS=Object.keys(LOGO_BORDER_PRESETS);
// Standalone loading page: rendered entirely from config, no imported template required.
// Marks data-ole-progress-fill / data-ole-progress-text so template-bridge drives them unchanged.
function builtinStandaloneHtml(cfg,dir){
 const bg=builtinBackground(cfg,dir);
 const base=bg?bg.base:(/^#[a-f0-9]{3,8}$/i.test(cfg.background||'')?cfg.background:'#0b4c69');
 const bgVal=bg?bg.value:base;
 // 图片背景（内置图/自定义上传）直接铺在 #loader 上——挂 html,body 会被不透明 #loader 盖住；
 // 注意必须把 dir 传给 builtinBackground，否则自定义背景图解析失败、整页回退默认底色
 let photo='';if(cfg.backgroundPreset===CUSTOM_BG){const cb=customBackgroundValue(cfg,dir);if(cb&&cb.image)photo=cb.base+' '+cb.image;}else{const bi=builtinImageValue(cfg.builtinBackground);if(bi)photo=bi.base+' '+bi.image;}
 const loaderBg=photo||bgVal;
 const num=(v,lo,hi,def)=>{const n=Number(v);return Number.isFinite(n)?Math.max(lo,Math.min(hi,n)):def;};
 const x=num(cfg.progressX,0,100,50),y=num(cfg.progressY,0,100,72),w=num(cfg.progressWidth,10,100,60),h=num(cfg.progressHeight,4,60,10);
 const lx=num(cfg.logoX,0,100,50),ly=num(cfg.logoY,0,100,38),ls=num(cfg.logoSize,40,400,170),lr=num(cfg.logoRadius,0,100,16),lp=num(cfg.logoPadding,0,40,9),lbw=Math.max(0,Math.round(Number(cfg.logoBorderWidth))||0);
 // Separate portrait/landscape layouts; the page adapts to device orientation at runtime.
 const xl=num(cfg.progressLx,0,100,50),yl=num(cfg.progressLy,0,100,64),wl=num(cfg.progressLw,10,100,60),hl=num(cfg.progressLh,4,60,10);
 const lxl=num(cfg.logoLx,0,100,50),lyl=num(cfg.logoLy,0,100,42),lsl=num(cfg.logoLs,40,400,150);
 let logoHtml='',logoBorderCss='';
 if(cfg.logoAsset){const f=path.resolve(dir,cfg.logoAsset);if(!within(dir,f)||!fs.existsSync(f))throw Error('Logo 图片不存在：'+cfg.logoAsset);const b=LOGO_BORDER_PRESETS[cfg.logoBorder];logoBorderCss=(lbw>0&&b?b.css+';border-width:'+lbw+'px;':'border:none;')+'border-radius:'+lr+'px;padding:'+lp+'px;';logoHtml='<div id="ole_logo_wrap"><img id="ole_logo" src="'+dataUri(f)+'" alt=""></div>';}
 const layoutCss=(px_,py_,pw_,ph_,lx_,ly_,ls_)=>'#ole_hud{position:absolute;left:'+px_+'%;top:'+py_+'%;width:'+pw_+'%;transform:translate(-50%,-50%);}#ole_progress_track{position:relative;width:100%;height:'+ph_+'px;background:rgba(255,255,255,.14);border-radius:999px;overflow:hidden;}'+(logoHtml?'#ole_logo_wrap{position:absolute;left:'+lx_+'%;top:'+ly_+'%;transform:translate(-50%,-50%);max-width:70%;}#ole_logo{display:block;box-sizing:border-box;width:'+ls_+'px;height:auto;max-height:'+ls_+'px;object-fit:contain;'+logoBorderCss+';}':'');
 return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'
 +'html,body{margin:0;padding:0;width:100%;height:100%;}'
 +'#loader{position:fixed;inset:0;overflow:hidden;background:'+loaderBg+';}'
 +layoutCss(x,y,w,h,lx,ly,ls)
 +'@media (orientation:landscape){'+layoutCss(xl,yl,wl,hl,lxl,lyl,lsl)+'}'
 +'[data-ole-progress-fill]{display:block;width:0%;height:100%;background:linear-gradient(90deg,#4da3ff,#7cc4ff);border-radius:999px;}'
 +'#ole_percent{margin-top:9px;text-align:center;color:#fff;font:600 14px/1.4 sans-serif;letter-spacing:.5px;text-shadow:0 1px 3px rgba(0,0,0,.45);}'
 +'</style></head><body><div id="loader" data-ole-loader-root>'+logoHtml
 +'<div id="ole_hud"><div id="ole_progress_track"><div data-ole-progress-fill></div></div><div id="ole_percent" data-ole-progress-text>0%</div></div>'
 +'</div></body></html>';
}
const read=n=>fs.readFileSync(path.join(ROOT,n),'utf8');
function scripts(html){const out=[];const doc=parseDocument(html,{withStartIndices:true,withEndIndices:true});function visit(n){if(n.name==='script'){const a=html.indexOf('>',n.startIndex)+1,b=html.toLowerCase().lastIndexOf('</script',n.endIndex);out.push({start:n.startIndex,end:n.endIndex+1,body:html.slice(a,b),attrs:n.attribs});}else(n.children||[]).forEach(visit);}visit(doc);return out;}
function strip(html){const i=html.indexOf(START),j=html.indexOf(END);if(i>=0){if(j<i)throw Error('旧 Loader 标记不完整，未写入。');html=html.slice(0,i>0&&html[i-1]==='\n'?i-1:i)+html.slice(j+END.length);}
 // Remove only extension-owned head prepaint nodes so repeat wrapping is byte-stable.
 html=html.replace(/<meta\s+name=[\"']theme-color[\"'][^>]*data-ole-prepaint=[\"']1[\"'][^>]*>/ig,'').replace(/<style\s+id=[\"']__ole_prepaint[\"'][^>]*>[\s\S]*?<\/style>/ig,'');
 // Both old and current payloads contain exactly the original full Super HTML script.
 let edits=[];for(const s of scripts(html)){
  if(['__ole_super_payload','__ole_game_payload'].includes(s.attrs.id))edits.push([s.start,s.end,'<script type="text/javascript">'+s.body+'</script>']);
  else if(['__ole_super_payload_trigger','__ole_worker_source'].includes(s.attrs.id))edits.push([s.start>0&&html[s.start-1]==='\n'?s.start-1:s.start,s.end,'']);
 }
 for(const [a,b,v]of edits.sort((x,y)=>y[0]-x[0]))html=html.slice(0,a)+v+html.slice(b);
 return html;
}
function payloadInfo(code){code=code.replace(/\r\n?/g,'\n');const m=/window\.__zip\s*=\s*(["'])([A-Za-z0-9+/=]+)\1\s*;/.exec(code);if(!m)throw Error('未识别到 Super HTML 的 window.__zip 数据。');
 const zipStart=m.index+m[0].indexOf(m[2]),zipEnd=zipStart+m[2].length,libraryStart=m.index+m[0].length;
 const libraryEnd=code.indexOf('window.super_html_channel',libraryStart);if(libraryEnd<0||!/JSZip/.test(code.slice(libraryStart,Math.min(libraryStart+2000,libraryEnd))))throw Error('此 Super HTML 启动结构未经过适配，停止包装；原文件未改动。');
 const call=/super_load\s*\(\s*\)\s*;?\s*$/.exec(code);if(!call)throw Error('找不到 Super HTML 末尾的启动调用，未改动渠道文件。');
 return{assignmentStart:m.index,zipStart,zipEnd,libraryStart,libraryEnd,callStart:call.index,callEnd:call.index+call[0].length,zipChars:m[2].length,zipHash:hash(m[2])};
}
function resolveRules(cfg,dir){return(cfg.rules||[]).map(rule=>{const r=JSON.parse(JSON.stringify(rule));if(r.imageAsset){const f=path.resolve(dir,r.imageAsset);if(!within(dir,f)||!fs.existsSync(f))throw Error('替换图片不存在：'+r.imageAsset);r.image=dataUri(f);}delete r.imageAsset;return r;});}
function cssBlock(css,selector){const re=new RegExp('(?:^|})\\s*'+selector+'\\s*\\{','im'),m=re.exec(css);if(!m)return'';let i=m.index+m[0].lastIndexOf('{')+1,depth=1,j=i;for(;j<css.length&&depth;j++){if(css[j]==='{')depth++;else if(css[j]==='}')depth--;}return depth?'' : css.slice(i,j-1);}
function prop(block,name){const re=new RegExp('(?:^|;)\\s*'+String(name).replace(/[.*+?^${}()|[\]\\]/g,'\\\\$&')+'\\s*:\\s*([^;]+)','i'),m=re.exec(block||'');return m?m[1].trim():'';}
function templatePaint(raw,cfg){const base=/^#[a-f0-9]{3,8}$/i.test(cfg.background||'')?cfg.background:'#0b4c69';const styles=(String(raw).match(/<style\b[^>]*>[\s\S]*?<\/style>/gi)||[]).map(x=>x.replace(/^<style\b[^>]*>|<\/style>$/gi,'')).join('\n');const vars={};for(const m of styles.matchAll(/:root\s*\{([\s\S]*?)\}/gi))for(const v of m[1].matchAll(/(--[\w-]+)\s*:\s*([^;{}]+?)(?:\s*;|\s*$)/g))vars[v[1]]=v[2].trim();const resolve=v=>{let out=String(v||'');for(let n=0;n<8;n++){let changed=false;out=out.replace(/var\(\s*(--[\w-]+)\s*\)/g,(all,k)=>{const r=vars[k]||all;if(r!==all)changed=true;return r;});if(!changed)break;}return out.trim();};const safe=v=>{v=resolve(v);return !v||/[<>{}]|javascript\s*:/i.test(v)?'':v;};let block=cssBlock(styles,'#loader')||cssBlock(styles,'\\[data-ole-loader-root\\]')||cssBlock(styles,'html\\s*,\\s*body')||cssBlock(styles,'body');let bg=safe(prop(block,'background'));if(!bg){const img=safe(prop(block,'background-image')),col=safe(prop(block,'background-color'));bg=img&&img!=='none'?(col&&col!=='transparent'?col+' '+img:img):(col||base);}if(!bg)bg=base;const after=cssBlock(styles,'#loader::after')||cssBlock(styles,'#loader:after')||cssBlock(styles,'\\[data-ole-loader-root\\]::after')||'';let overlay=safe(prop(after,'background'))||safe(prop(after,'background-image'));if(/url\(/i.test(overlay))overlay='';return{base,paint:bg,overlay};}
function templateDocument(raw,cfg,dir,editor=false,token='preview'){
 let html=raw;const tc={token,editor,rules:resolveRules(cfg,dir),progressSelector:cfg.progressSelector||'',percentSelector:cfg.percentSelector||'',statusSelector:cfg.statusSelector||'',statusText:cfg.statusText||'',readyStatusText:cfg.readyStatusText||'',progressMode:cfg.progressMode||'width'},paint=templatePaint(raw,cfg),builtin=cfg.templateMode==='external'?null:builtinBackground(cfg,dir);
 const inner=cfg.templateMode==='external'
  // 外部 HTML 模板原样使用：不注入任何内部底色（否则 !important 会改写模板自己的背景）。
  // 节点保留为空标记——loader.js 的 directVisual() 依赖 __ole_inner_prepaint 判断 iframe 文档就绪。
  ?'<style id="__ole_inner_prepaint"></style>'
  :'<style id="__ole_inner_prepaint">html,body{background:'+(builtin?builtin.value:paint.paint)+'!important;background-color:'+(builtin?builtin.base:paint.base)+'!important;}</style>';
 const early=inner+'<script>window.__OLE_TEMPLATE_CONFIG__='+jsonScript(tc)+';\n'+read('template-bridge.js').replace(/<\/script/gi,'<\\/script')+'</script>';
 html=injectHead(html,early);
 const combined=[String(cfg.customCss||''),builtinCss(cfg,dir)].filter(Boolean).join('\n');
 if(combined)html=beforeClose(html,'head','<style id="__ole_custom_css">'+combined.replace(/<\/style/gi,'<\\/style')+'</style>');
 if(editor)html=beforeClose(html,'body','<script>'+read('editor-bridge.js').replace(/<\/script/gi,'<\\/script')+'</script>');
 return html;
}
function wrapHtml(input,raw,cfg={},dir='.'){
 const original=strip(input);const candidates=scripts(original).filter(s=>/window\.__zip\s*=/.test(s.body));if(candidates.length!==1)throw Error('需要恰好一个 Super HTML 游戏包，检测到 '+candidates.length+' 个。');const s=candidates[0],meta=payloadInfo(s.body);
 const token=hash(raw+JSON.stringify(cfg)).slice(0,24),html=templateDocument(raw,cfg,dir,false,token);
 // Same data-image URI is stored once in the output, including repeated defaults inside template JS.
 const pool=[],ids=new Map();const compact=html.replace(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g,uri=>{let id=ids.get(uri);if(id===undefined){id=pool.length;pool.push(uri);ids.set(uri,id);}return '__OLE_IMAGE_POOL_'+id+'__';});
 const paint=templatePaint(raw,cfg),builtin=cfg.templateMode==='external'?null:builtinBackground(cfg,dir),minRaw=Number(cfg.minDisplayMs),fadeRaw=Number(cfg.fadeMs),minDisplayMs=Math.max(0,Math.min(30000,Number.isFinite(minRaw)?minRaw:1500)),fadeMs=Math.max(0,Math.min(10000,Number.isFinite(fadeRaw)?fadeRaw:500)),options={token,worker:cfg.worker!==false,payload:meta,images:pool,paint:builtin?builtin.value:paint.paint,overlay:paint.overlay||'',baseBackground:builtin?builtin.base:paint.base,minDisplayMs,fadeMs,preloadGameBeforeFade:cfg.preloadGameBeforeFade!==false};
 const baseBg=builtin?builtin.base:paint.base,paintBg=builtin?builtin.value:paint.paint,overlayBg=paint.overlay||'none';
 const markup=START+'\n<style>#__cocos_outer_loader{position:fixed;inset:0;z-index:2147483647;overflow:hidden;background:'+paintBg+';background-color:'+baseBg+';background-position:center;background-size:cover;background-repeat:no-repeat;opacity:1;transition:opacity '+fadeMs+'ms ease;pointer-events:auto;}#__cocos_outer_loader::before{content:"";position:absolute;inset:0;z-index:0;pointer-events:none;background:'+overlayBg+';background-position:center;background-size:cover;background-repeat:no-repeat;}#__ole_template_frame{display:block;position:absolute;inset:0;z-index:1;width:100%;height:100%;border:0;background:transparent;opacity:1;pointer-events:none;}#__ole_template_frame.__ole_interactive{pointer-events:auto;}#__ole_present_guard{display:block;position:absolute;inset:0;z-index:2;pointer-events:none;background:'+paintBg+';background-color:'+baseBg+';background-position:center;background-size:cover;background-repeat:no-repeat;}#__ole_present_guard::after{content:"";position:absolute;inset:0;background:'+overlayBg+';background-position:center;background-size:cover;background-repeat:no-repeat;}#__ole_present_guard[hidden]{display:none!important;}#__ole_error{display:none;position:absolute;z-index:3;bottom:0;left:0;right:0;padding:18px;white-space:pre-wrap;color:#fff;background:#842524;font:14px/1.5 sans-serif;}#__ole_error[hidden]{display:none!important;}#__ole_error.__ole_show{display:block!important;}</style>\n'+
 '<div id="__cocos_outer_loader" aria-label="正在加载"><iframe id="__ole_template_frame" title="加载界面" allow="autoplay"></iframe><div id="__ole_present_guard"></div><div id="__ole_error" hidden></div></div>\n'+
 '<script id="__ole_template_source" type="application/json">'+jsonScript(compact)+'</script>\n'+
 // Worker source is intentionally placed before the boot script. It is small, so this does not delay
 // first paint, and it removes a parser race where the loader could start before a late worker node existed.
 '<script id="__ole_worker_source" type="text/plain">'+read('unzip-worker.js')+'</script>\n'+
 '<script id="__ole_script" data-ole-version="0.6.21">window.__OLE_CONFIG__='+jsonScript(options)+';\n'+read('loader.js').replace(/<\/script/gi,'<\\/script')+'\n'+read('super-boot.js').replace(/<\/script/gi,'<\\/script')+'</script>\n'+END;
 // Keep the multi-megabyte game payload at the original Super HTML script position so it never blocks
 // the loader's first paint. Runtime boot now waits for this node instead of assuming the parser is done.
 let out=original.slice(0,s.start)+'<script id="__ole_game_payload" type="text/plain">'+s.body+'</script>'+original.slice(s.end);
 // Critical prepaint guard: the original Cocos page commonly paints #333 before body markup is reached on refresh.
 // Keep the document background identical to the loader base color from the first possible paint.
 const prepaint='<meta name="theme-color" content="'+baseBg+'" data-ole-prepaint="1"><style id="__ole_prepaint">html,body{background:'+paintBg+'!important;background-color:'+baseBg+'!important;background-position:center!important;background-size:cover!important;background-repeat:no-repeat!important;}</style>';
 out=injectHead(out,prepaint);
 if(!/<body\b[^>]*>/i.test(out))throw Error('渠道文件没有 body，未包装。');out=out.replace(/<body\b[^>]*>/i,m=>m+'\n'+markup);
 const check=payloadInfo(scripts(out).find(x=>x.attrs.id==='__ole_game_payload').body);if(check.zipHash!==meta.zipHash)throw Error('压缩游戏数据校验不一致，中止写入。');
 return{html:out,report:{version:'0.6.21',inputBytes:Buffer.byteLength(input),baseBytes:Buffer.byteLength(original),outputBytes:Buffer.byteLength(out),wrapperBytes:Buffer.byteLength(out)-Buffer.byteLength(original),zipChars:meta.zipChars,zipHash:meta.zipHash,uniqueImages:pool.length,templateBytes:Buffer.byteLength(raw),worker:options.worker}};
}
function wrapFile(file,raw,cfg,dir){const input=fs.readFileSync(file,'utf8'),result=wrapHtml(input,raw,cfg,dir);const backups=path.join(dir,'backups');fs.mkdirSync(backups,{recursive:true});const backup=path.join(backups,path.basename(file)+'.'+hash(input).slice(0,16)+'.bak');if(!fs.existsSync(backup))atomic(backup,input);atomic(file,result.html);const r={file,backup,...result.report};atomic(path.join(dir,'last-build-report.json'),JSON.stringify(r,null,2));return r;}
module.exports={strip,scripts,payloadInfo,templateDocument,resolveRules,wrapHtml,wrapFile,builtinCss,builtinBackground,builtinStandaloneHtml,PROGRESS_PRESETS,BACKGROUND_PRESETS,BUILTIN_IMAGES,LOGO_BORDER_PRESETS,PROGRESS_PRESET_KEYS,BACKGROUND_PRESET_KEYS,BUILTIN_IMAGE_KEYS,LOGO_BORDER_KEYS};
