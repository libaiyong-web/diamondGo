const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {payload,resourceBytes}=require('../adapter-format.cjs');
const file=process.argv[2],level=Number(file.match(/DiamondGo-L(\d{3})\.html$/)[1]);
const buf=fs.readFileSync(file), html=buf.toString();
assert(buf.length<5000000);
assert.deepEqual([...html.matchAll(/CustomGameData\.levelId\s*=\s*(\d+)/g)].map(m=>+m[1]),[level]);
assert.equal((html.match(/trackAnalytics\(['"]LOADING['"]\)/g)||[]).length,1);
assert(html.includes(require('../store-links.json').googleUrl));
const forbidden=/window\.mraid|PlayableStoreLinks|ALPlayableAnalytics|PlayableToolbox|__ole_channel_splash|super_html|__DIAMOND_ORDER__|playablePolicy|luna:ready|com\.nimblemind\.bus\./i;
assert(!forbidden.test(html));
const ids=new Set();
for(const [key,value] of Object.entries(payload(html).dictionary)){
 if(!/\.(js|json)$/.test(key))continue;
 const s=resourceBytes(key,value).toString();
 assert(!forbidden.test(s),key);
 for(const m of s.matchAll(/FirstStage\/stage(\d+)\b/g)) ids.add(+m[1]);
}
assert.deepEqual([...ids],[level]);
console.log(level,buf.length,crypto.createHash('sha256').update(buf).digest('hex'));
