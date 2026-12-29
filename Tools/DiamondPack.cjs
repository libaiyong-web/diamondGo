'use strict';
const fs=require('node:fs'),path=require('node:path');
const [csv,out,...extra]=process.argv.slice(2);
if(!/^(?:[1-9][0-9]?|100)(,(?:[1-9][0-9]?|100)){0,3}$/.test(csv)||new Set(csv.split(',')).size!==csv.split(',').length||!out||!out.endsWith('.html')||extra.length){
 console.error('Usage: node Tools/DiamondPack.cjs 5,2,1,4 output.html (1–4 unique IDs from 1–100)'); process.exit(2);
}
const base=path.resolve(__dirname,'../build/.记录/DiamondPack/base.html');
if(!fs.existsSync(base))throw Error('Run bash Tools/DiamondBuild.sh first');
if(path.resolve(out)===base)throw Error('Cannot replace preview base');
const ids=csv.split(',').map(Number);
const src=fs.readFileSync(base,'utf8');
if(csv.split(',').some(id=>Number(id)>20)&&!src.includes('<!-- DIAMOND_STAGES=100 -->')) throw Error('当前底包仅支持前 20 关，请先运行 bash Tools/DiamondBuild.sh 更新底包');
if(!/<head\b[^>]*>/i.test(src)||!src.includes('OLE_CHANNEL_SPLASH_START'))throw Error('Invalid base');
const html=src.replace(/<head\b[^>]*>/i,m=>m+'<script>window.__DIAMOND_ORDER__=['+csv+'];</script>');
fs.mkdirSync(path.dirname(out),{recursive:true});
const tmp=out+'.'+process.pid+'.tmp';
fs.writeFileSync(tmp,html,{flag:'wx'});fs.renameSync(tmp,out);
console.log(JSON.stringify({levels:ids,path:path.resolve(out),bytes:fs.statSync(out).size}));
