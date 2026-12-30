// Run only on the disposable Creator build copy.
const fs=require('fs'),path=require('path');
const dir=fs.realpathSync(process.argv[2]);
if(!path.basename(dir).startsWith('.DiamondGoPack.')) throw Error('Expected build copy');
process.chdir(dir);
const file='settings/v2/packages/engine.json', settings=JSON.parse(fs.readFileSync(file));
const omit=new Set('3d physics physics-2d physics-ammo physics-2d-box2d spine spine-3.8 terrain primitive skeletal-animation marionette dragon-bones particle particle-2d light-probe tiled-map video webview websocket profiler'.split(' '));
for(const config of Object.values(settings.modules.configs)){
 for(const k of omit) if(config.cache?.[k])config.cache[k]._value=false;
 if(config.includeModules)config.includeModules=config.includeModules.filter(k=>!omit.has(k));
}
fs.writeFileSync(file,JSON.stringify(settings));
const rig='assets/Scripts/Game/Spine43/Rig.ts';
const src=fs.readFileSync(rig,'utf8').replace('sp, resources','resources').replace("'Spine43/'+name, sp.SkeletonData","'Spine43/'+name+'_data', TextAsset").replace('data.skeletonJson','JSON.parse(data.text)');
if(!src.includes("name+'_data'")||!src.includes('JSON.parse(data.text)'))throw Error('Unexpected rig loader');
fs.writeFileSync(rig,src);
for(const n of ['hand','cannon','evaluate','night','grass/anim_fx_leaf','hardnessAlert/anim_fx_hard','dange/anim_fx_encourage','diamondAlert/anim_fx_gem_tips']){
 const base='assets/resources/Spine43/'+n;
 if(n==='grass/anim_fx_leaf'||n==='dange/anim_fx_encourage'||n==='diamondAlert/anim_fx_gem_tips'){
  fs.renameSync(base+'.atlas',base+'.txt');
  fs.rmSync(base+'.atlas.meta',{force:true});
 }
 fs.renameSync(base+'.json',base+'_data.txt');
 fs.rmSync(base+'.json.meta',{force:true});
}
for(const item of ['03_Textures/Diamond01']){
 for(const suffix of ['','.meta'])fs.rmSync('assets/resources/'+item+suffix,{recursive:true,force:true});
}
