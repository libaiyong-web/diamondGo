'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto');
function hash(s){return crypto.createHash('sha256').update(s).digest('hex');}
function atomic(file,data){fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=file+'.ole-'+process.pid+'-'+Date.now()+'.tmp';try{fs.writeFileSync(tmp,data);fs.renameSync(tmp,file);}finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}}
function within(root,file){const r=path.relative(path.resolve(root),path.resolve(file));return !r.startsWith('..'+path.sep)&&r!=='..'&&!path.isAbsolute(r);}
function escapeAttr(s){return String(s).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');}
function jsonScript(v){return JSON.stringify(v).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');}
function beforeClose(html,tag,text){const re=new RegExp('</'+tag+'\\s*>','i');return re.test(html)?html.replace(re,()=>text+'\n</'+tag+'>'):html+text;}
function injectHead(html,text){if(/<head\b[^>]*>/i.test(html))return html.replace(/<head\b[^>]*>/i,m=>m+text);if(/<html\b[^>]*>/i.test(html))return html.replace(/<html\b[^>]*>/i,m=>m+'<head>'+text+'</head>');return '<!doctype html><html><head>'+text+'</head><body>'+html+'</body></html>';}
const mimeMap={'.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.jpeg':'image/jpeg','.svg':'image/svg+xml','.gif':'image/gif','.avif':'image/avif','.ico':'image/x-icon','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.otf':'font/otf','.mp3':'audio/mpeg','.ogg':'audio/ogg','.wav':'audio/wav','.mp4':'video/mp4','.webm':'video/webm','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.css':'text/css','.html':'text/html','.wasm':'application/wasm'};
const mime=f=>mimeMap[path.extname(f).toLowerCase()]||'application/octet-stream';
const dataUri=f=>'data:'+mime(f)+';base64,'+fs.readFileSync(f).toString('base64');
module.exports={fs,path,hash,atomic,within,escapeAttr,jsonScript,beforeClose,injectHead,mime,dataUri};
