const fs=require('fs'),path=require('path')
const dir=fs.realpathSync(fs.readFileSync((process.env.DIAMOND_CACHE||process.cwd()+'/build/.记录/DiamondPack')+'/workdir','utf8').trim())
global.Editor={Project:{path:dir}}
const pack=require(process.cwd()+'/extensions/playable工具箱/lib/htmlpack.js')
async function run(){
const dest=dir+'/build/web-mobile'
const config=fs.readFileSync(dest+'/assets/resources/config.json','utf8')
for(const n of [...Array.from({length:100},(_,i)=>'stage'+(i+1)+'"'),'Spine43/cannon'])if(!config.includes(n))throw Error(n)
let r=await pack.onAfterBuild({name:'DiamondGo',selectedChannels:['common']},{dest})
if(!r.success)throw Error(r.message)
let html=fs.readFileSync(r.artifacts[0].outPath,'utf8')
if(!html.includes('window.super_html = {'))throw Error('Missing common runtime')
html=html.replace('window.super_html = {','window.trialInterface = {').replace(/super_html\.(google_play_url|appstore_url)/g,'trialInterface.$1')
const notice=fs.readFileSync('Tools/Spine43/package/LICENSE','utf8')
html=require('./DiamondCompact.cjs')(html)+'\n<!-- DIAMOND_STAGES=100 -->'
fs.writeFileSync((process.env.DIAMOND_CACHE||process.cwd()+'/build/.记录/DiamondPack')+'/raw.html',html+'\n<!--\n'+notice+'\n-->')
console.log(r.imageWebp)
}
run().catch(e=>{console.error(e);process.exitCode=1})
