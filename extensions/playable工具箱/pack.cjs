'use strict';
// Run from the game project, never from the toolbox directory.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const project=require('./lib/project'), policy=require('./lib/compliance');
const root=process.cwd(), dir=process.argv[2]||'web-mobile';
const channels=['unity','applovin','google','mintegral'];
async function run(){
    if(!/^[^/\\:]+$/.test(dir)||dir.startsWith('.'))throw Error('仅传入 build 下的构建目录名');
    const src=path.join(root,'build',dir);
    for(const name of ['index.html','index.js','application.js','src/system.bundle.js'])
        if(!fs.existsSync(path.join(src,name)))throw Error('缺少 Cocos Web Mobile 文件: '+name);
    global.Editor={Project:{path:root}};
    const pack=require('./lib/htmlpack'), cfg=project.config(root);
    const urls=project.validate(pack.resolveJumpUrls({...pack.getConf(),project:''}));
    const stage=fs.mkdtempSync(path.join(root,'build','.playable-'));
    try {
        const dest=path.join(stage,'build','web-mobile');
        fs.mkdirSync(path.dirname(dest));
        fs.cpSync(src,dest,{recursive:true,filter:f=>{
            if(fs.lstatSync(f).isSymbolicLink())throw Error('构建目录不能含符号链接: '+f);
            return !path.basename(f).startsWith('.');
        }});
        fs.writeFileSync(path.join(stage,'playable.config.json'),JSON.stringify({...urls,readyAttribute:cfg.readyAttribute}));
        for(const name of ['settings/outer-loader-editor','LOGO.png']){
            const f=path.join(root,name);
            if(fs.existsSync(f))fs.cpSync(f,path.join(stage,name),{recursive:true});
        }
        Editor.Project.path=stage;
        const result=await pack.methods.packChannels('web-mobile',channels);
        if(!result.success || result.artifacts?.length!==channels.length)throw Error(result.message||'渠道包不完整');
        const out=path.join(stage,'out'), specs=[],report=[];
        fs.mkdirSync(out);
        for(const channel of channels){
            const artifact=result.artifacts.find(a=>a.channel===channel);
            const data=fs.readFileSync(artifact.outPath),html=data.toString();
            project.inspect(html,channel);
            for(const u of [urls.googlePlayUrl,urls.appstoreUrl])if(!html.includes(u))throw Error('商店地址不匹配');
            const bytes=channel==='google'?require('./lib/exporter').makeZip([{name:'index.html',data}]):data;
            policy.limits(channel,bytes.length);
            const name={unity:'Unity.html',applovin:'AppLovin.html',google:'Google.zip',mintegral:'MTG.html'}[channel];
            const file=path.join(out,name);
            fs.writeFileSync(file,bytes);
            const saved=fs.readFileSync(file);
            if(!saved.equals(bytes)) throw Error('文件写入后不一致');
            if(channel==='google'){
                const end=saved.length-22;
                const offset=30+saved.readUInt16LE(26)+saved.readUInt16LE(28);
                if(saved.readUInt32LE(end)!==0x06054b50 || saved.readUInt16LE(end+10)!==1 ||
                    saved.toString('utf8',30,offset)!=='index.html' ||
                    !require('node:zlib').inflateRawSync(saved.subarray(offset,offset+saved.readUInt32LE(18))).equals(data))
                    throw Error('Google ZIP 结构或解压内容错误');
            }
            specs.push({channel,file,html,url:urls.googlePlayUrl});
            report.push({name,bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')});
        }
        const scenario=process.argv[3]?require(path.resolve(root,process.argv[3])):{};
        if(process.argv[3] && (!scenario.end || !scenario.cta)) throw Error('测试脚本必须提供 end 和 cta');
        await require('./lib/browser-check.cjs')(specs,scenario);
        fs.writeFileSync(path.join(out,'checks.json'),JSON.stringify({version:require('./package.json').version,
            browser:'passed',gameScenario:!!scenario.cta,report},null,2));
        const release=path.join(root,'build','Playable',new Date().toISOString().replace(/[:.]/g,'-'));
        fs.mkdirSync(path.dirname(release),{recursive:true});
        fs.renameSync(out,release);
        console.log('检查通过：'+release);
    } finally {
        Editor.Project.path=root;
        fs.rmSync(stage,{recursive:true,force:true});
    }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
