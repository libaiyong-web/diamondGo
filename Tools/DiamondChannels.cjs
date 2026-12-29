'use strict';
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'), cache=process.env.DIAMOND_CACHE||path.join(root,'build/.记录/DiamondPack');
global.Editor={Project:{path:root}};
const lib=path.join(root,'extensions/playable工具箱/lib');
const pack=require(lib+'/htmlpack'),policy=require(lib+'/compliance'),project=require(lib+'/project');
const {makeZip}=require(lib+'/exporter'),{buildSplashFragment}=require(lib+'/ole/channel-wrap');
const channels=['unity','applovin','google','mintegral'];
async function main(){
 const [csv,dir,choice='all',...rest]=process.argv.slice(2);
 if(!/^(?:[1-9][0-9]?|100)(,(?:[1-9][0-9]?|100)){0,3}$/.test(csv)||new Set(csv.split(',')).size!==csv.split(',').length||!dir||rest.length||!(choice==='all'||channels.includes(choice)))throw Error('node Tools/DiamondChannels.cjs 5 output-dir [all|unity|applovin|google|mintegral]');
 const urls=project.validate(pack.resolveJumpUrls(pack.getConf()));
if(csv.split(',').some(id=>Number(id)>20)&&!fs.readFileSync(path.join(cache,'base.html'),'utf8').includes('<!-- DIAMOND_STAGES=100 -->')) throw Error('当前底包仅支持前 20 关，请先运行 bash Tools/DiamondBuild.sh 更新底包');
 const work=fs.realpathSync(fs.readFileSync(path.join(cache,'workdir'),'utf8').trim());
 const dest=path.join(work,'build/web-mobile');
 const loader=path.join(root,'settings/outer-loader-editor');
 const splash=buildSplashFragment(require(loader+'/config.json'),loader);
 const license=fs.readFileSync(path.join(root,'Tools/Spine43/package/LICENSE'),'utf8');
 const key=crypto.createHash('sha256').update(JSON.stringify([work,urls,project.config(root)])).update(fs.readFileSync(require.resolve('./DiamondCompact.cjs'))).update(splash).update(license).update(fs.readFileSync(__filename)).update(fs.readFileSync(path.join(cache,'base.html'))).digest('hex');
 const db=path.join(cache,'channels-'+key);
 if(!fs.existsSync(db)){
  const temp=fs.mkdtempSync(path.join(cache,'preparing-'));
  try{
   const copy=path.join(temp,'web-mobile');fs.cpSync(dest,copy,{recursive:true});
   const r=await pack.onAfterBuild({name:'DiamondGo',selectedChannels:channels,deferCompact:true},{dest:copy});
   if(!r.success||r.count!==4)throw Error(r.message||'Channel compilation failed');
   const bases=path.join(temp,'bases');fs.mkdirSync(bases);
   for(const {channel,outPath} of r.artifacts){
    let html=fs.readFileSync(outPath,'utf8');
    if(channel!=='mintegral')html=html.replace(/<body\b[^>]*>/i,m=>m+splash);
    html=await policy.compact(html,channel);
    if(channel!=='google')html=require('./DiamondCompact.cjs')(html);
    fs.writeFileSync(path.join(bases,channel+'.html'),html+'\n<!--\n'+license+'\n-->');
   }
   if(!fs.existsSync(db))fs.renameSync(bases,db);
  }finally{fs.rmSync(temp,{recursive:true,force:true});}
 }
 const files=[];
 for(const ch of choice==='all'?channels:[choice]){
  const src=fs.readFileSync(path.join(db,ch+'.html'),'utf8');
  const html=src.replace(/<head\b[^>]*>/i,m=>m+'<script>window.__DIAMOND_ORDER__=['+csv+'];</script>');
  if(html===src)throw Error('Missing head');
  project.inspect(html,ch);
  const data=ch==='google'?makeZip([{name:'index.html',data:Buffer.from(html)}]):Buffer.from(html);
  policy.limits(ch,data.length);
  const file=path.resolve(dir,'DiamondGo-'+csv.replaceAll(',','-')+'-'+ch+(ch==='google'?'.zip':'.html'));
  files.push({file,data});
 }
 fs.mkdirSync(dir,{recursive:true});
 for(const {file,data} of files){
  const tmp=file+'.'+process.pid+'.tmp';fs.writeFileSync(tmp,data,{flag:'wx'});fs.renameSync(tmp,file);
 }
 console.log(JSON.stringify(files.map(({file,data})=>({file,bytes:data.length}))));
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
