'use strict';
const {fs,path,atomic,hash,dataUri,within}=require('./common');const {Store}=require('./store');const compiler=require('./compiler'),injector=require('./injector');const http=require('http'),crypto=require('crypto');
let store,server,previewSessions=new Map(),buildStarted=0;
function current(){const project=process.env.OLE_PROJECT||Editor.Project.path;if(!store||store.project!==path.resolve(project))store=new Store(project);return store;}
async function select(title,directory=false,filters){const r=await Editor.Dialog.select({title,path:current().project,multi:false,properties:directory?['openDirectory']:['openFile'],filters});return r?.filePaths?.[0]||'';}
function status(){const s=current(),c=s.read();let bytes=0;try{const f=path.resolve(s.dir,c.templateFile||'missing');if(within(s.dir,f))bytes=fs.statSync(f).size;}catch{}return{config:c,bytes,storage:s.dir,version:'0.6.21'};}
async function previewServer(){if(server)return server.address().port;server=http.createServer((req,res)=>{const u=new URL(req.url,'http://127.0.0.1');const m=/^\/([a-f0-9]{32})\/index\.html$/.exec(u.pathname),entry=m&&previewSessions.get(m[1]);res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');if(!entry){res.writeHead(404);res.end();return;}try{const s=current();const raw=entry.cfg.templateMode==='external'?s.html(entry.cfg):injector.builtinStandaloneHtml(entry.cfg,s.dir);const doc=injector.templateDocument(raw,entry.cfg,s.dir,true,m[1]);res.setHeader('Content-Type','text/html;charset=utf-8');res.end(doc);}catch(e){res.writeHead(500);res.end('预览失败：'+e.message);}});await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});server.unref();return server.address().port;}
function scanHtml(root,depth=0){if(depth>4||!fs.existsSync(root))return[];return fs.readdirSync(root,{withFileTypes:true}).flatMap(d=>{const f=path.join(root,d.name);if(d.isSymbolicLink())return[];if(d.isDirectory())return scanHtml(f,depth+1);return/\.html?$/i.test(d.name)?[f]:[];});}
function wrapOutputs(dest,manual=false){const s=current(),c=s.read();if(!c.enabled)return{skipped:true,reason:'外层加载已关闭',files:[]};const raw=c.templateMode==='external'?s.html(c):injector.builtinStandaloneHtml(c,s.dir);let files=[];
 if(dest&&fs.existsSync(dest)&&fs.statSync(dest).isFile())files=[path.resolve(dest)];else{
  // A known build destination only: never crawl the project assets, arbitrary dist or release directories.
  const roots=new Set();if(dest&&path.basename(dest)==='super-html')roots.add(dest);if(dest)roots.add(path.join(dest,'super-html'));if(dest)roots.add(path.join(path.dirname(dest),'super-html'));if(!dest)roots.add(path.join(s.project,'build','super-html'));
  for(const root of roots)files.push(...scanHtml(root));
 }
 files=[...new Set(files)].filter(f=>manual||!buildStarted||fs.statSync(f).mtimeMs>=buildStarted-2000);
 const reports=[];for(const f of files){const text=fs.readFileSync(f,'utf8');if(!/window\.__zip\s*=/.test(text))continue;reports.push(injector.wrapFile(f,raw,c,s.dir));}
 if(!reports.length)console.warn('[outer-loader-editor] 未发现本次 Super HTML 渠道输出；可使用“包装已有渠道 HTML”。');else console.log('[outer-loader-editor] 已完成最终渠道包装：'+reports.length+' 个；最短显示'+Math.round(Number.isFinite(Number(c.minDisplayMs))?Number(c.minDisplayMs):1500)+'ms，渐出'+Math.round(Number.isFinite(Number(c.fadeMs))?Number(c.fadeMs):500)+'ms，加载页期间提前运行='+(c.preloadGameBeforeFade!==false?'开':'关（首帧冻结切换）')+'。');return{files:reports.map(r=>r.file),reports};
}
exports.methods={
 openPanel(){Editor.Panel.open('playable-toolbox');},getState:status,
 saveConfig(config){return{config:current().write(config)};},
 async importHtml(){const f=await select('选择外部加载页 HTML',false,[{name:'HTML',extensions:['html','htm']}]);if(!f)return{canceled:true};current().import(f,path.dirname(f));return status();},
 async importDirectory(){const dir=await select('选择已构建的前端目录',true);if(!dir)return{canceled:true};const f=compiler.findEntry(dir);current().import(f,path.dirname(f));return status();},
 refreshTemplate(){current().refresh();return status();},
 async chooseImage(){const f=await select('选择替换图片',false,[{name:'图片',extensions:['png','jpg','jpeg','webp','gif','svg','avif','ico']}]);if(!f)return{canceled:true};return{asset:current().image(f),preview:dataUri(f)};},
 async preparePreview(config){const c=config||current().read(),s=current();if(c.templateMode==='external')s.html(c);else injector.builtinStandaloneHtml(c,s.dir);const token=crypto.randomBytes(16).toString('hex'),port=await previewServer();previewSessions.set(token,{cfg:c});while(previewSessions.size>4)previewSessions.delete(previewSessions.keys().next().value);return{token,url:'http://127.0.0.1:'+port+'/'+token+'/index.html',rules:injector.resolveRules(c,s.dir)};},
 resolveRules(config){return{rules:injector.resolveRules(config||current().read(),current().dir)};},
 builtinCss(config){const c=config||current().read();return{css:injector.builtinCss(c,current().dir)};},
 async builtinAssets(){const dir=path.join(__dirname,'assets','builtin'),thumbs=path.join(__dirname,'assets','thumbs');const T=f=>{const p=path.join(thumbs,f);return fs.existsSync(p)?dataUri(p):'';};
  const out=[];if(fs.existsSync(dir))for(const f of fs.readdirSync(dir).sort()){const m=/^(.*)\.jpe?g$/i.exec(f);if(!m)continue;const key=m[1];out.push({key,name:(injector.BUILTIN_IMAGES[key]||{}).name||key,thumb:T('bg-'+key+'.jpg')||dataUri(path.join(dir,f))});}
  const progress=[{key:'',name:'默认渐变'}].concat(Object.entries(injector.PROGRESS_PRESETS).map(([key,p])=>({key,name:p.name}))).map(x=>({...x,thumb:T('progress-'+(x.key||'default')+'.png')}));
  const backgrounds=[{key:'custom',name:'自定义',thumb:T('bg-custom.png')},{key:'',name:'默认深蓝',thumb:T('bg-default.png')}].concat(Object.entries(injector.BACKGROUND_PRESETS).map(([key,b])=>({key,name:b.name,thumb:T('bg-'+key+'.png')})));
  const borders=[{key:'',name:'无边框'}].concat(Object.entries(injector.LOGO_BORDER_PRESETS).map(([key,b])=>({key,name:b.name}))).map(x=>({...x,thumb:T('border-'+(x.key||'none')+'.png')}));
  return{assets:out,progress,backgrounds,borders};},
 beginBuild(){buildStarted=Date.now();return{ok:true};},
 wrapSuperHtmlOutputs(dest){try{return wrapOutputs(dest,false);}catch(e){console.error('[outer-loader-editor] 最终包装失败，原文件保留：'+e.message);throw e;}},
 async wrapExisting(){
  // 直接修改 build/渠道包/ 下所有渠道包（不再弹文件选择框）：
  // 把「开屏效果」配置的启动页批量注入到每个 .html（幂等，改配置后重新点即可更新）
  // 手动包装不受「构建最终渠道包时自动包装」开关限制（force）；未执行时把真实原因抛给页脚显示
  const { injectChannelSplash } = require('./channel-wrap');
  const r = injectChannelSplash(current().project, { force: true });
  if (r.skipped) throw new Error(r.reason || '未执行任何包装');
  if (!r.ok) throw new Error('渠道包开屏注入不完整：'+r.count+'/'+r.total+'。'+r.files.filter(f=>f.error).map(f=>f.error).slice(0,3).join('；'));
  return { files: r.files.filter(f => f.ok).map(f => f.file) };
 },
 openFolder(){var t=current().dir;try{var el=require('electron');var sh=el&&(el.shell||(el.remote&&el.remote.shell));if(sh&&typeof sh.openPath==='function'){sh.openPath(t);return;}}catch(e){}try{var cp=require('child_process');var c=process.platform==='win32'?'explorer':(process.platform==='darwin'?'open':'xdg-open');cp.spawn(c,[t],{detached:true,stdio:'ignore'}).unref();}catch(e2){}},
 readReport(){const f=path.join(current().dir,'last-build-report.json');return fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')):null;}
};
exports.load=function(){current();};exports.unload=function(){server?.close();server=null;previewSessions.clear();};
exports._test={status,wrapOutputs};
