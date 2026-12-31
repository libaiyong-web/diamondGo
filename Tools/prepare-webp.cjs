'use strict';
// Only the disposable Creator project may be edited. Use Creator's own libvips.
const fs = require('fs'), path = require('path'), assert = require('assert').strict;
const sha = bytes => require('crypto').createHash('sha256').update(bytes).digest('hex');

function* walk(dir) {
    for (const item of fs.readdirSync(dir, {withFileTypes:true})) {
        const file = path.join(dir, item.name);
        assert(!item.isSymbolicLink(), 'Unexpected symlink: ' + file);
        if (item.isDirectory()) yield* walk(file);
        else yield file;
    }
}

function encoder(cache, policy) {
    assert(typeof policy.enabled === 'boolean' && typeof policy.keepSmaller === 'boolean');
    assert(Number.isInteger(policy.quality) && policy.quality >= 1 && policy.quality <= 100);
    assert(policy.alphaQuality === 100, 'Alpha must remain lossless');
    assert(Number.isInteger(policy.effort) && policy.effort >= 0 && policy.effort <= 6);
    if (!policy.enabled) return;
    const sharp = require(path.join(process.resourcesPath,'app.asar/node_modules/sharp'));
    const options = {quality:policy.quality, alphaQuality:100, effort:policy.effort};
    const version = JSON.stringify([sharp.versions, options]);
    fs.mkdirSync(cache, {recursive:true});
    const alpha = bytes => sharp(bytes).ensureAlpha().extractChannel('alpha').raw().toBuffer();
    return async original => {
        const sourceSha256 = sha(original);
        const key = path.join(cache,sha(version+sourceSha256)+'.webp');
        const hit = fs.existsSync(key);
        const encoded = hit ? fs.readFileSync(key) : await sharp(original).webp(options).toBuffer();
        const info = await sharp(encoded).metadata();
        assert(info.format === 'webp' && info.width === original.readUInt32BE(16)
            && info.height === original.readUInt32BE(20), 'Unexpected image size: '+sourceSha256);
        assert((await alpha(original)).equals(await alpha(encoded)), 'Alpha changed: '+sourceSha256);
        if (!hit) {
            const tmp = key+'.'+process.pid+'.'+require('crypto').randomBytes(6).toString('hex');
            fs.writeFileSync(tmp,encoded);
            fs.renameSync(tmp,key);
        }
        return {encoded, info, hit, sourceSha256};
    };
}

async function prepare(project, cache, policy = require('./image-compression.json')) {
    const root = fs.realpathSync(project);
    assert(path.basename(root).startsWith('.DiamondGoPack.') && fs.existsSync(path.join(root,'trial.json')),
        'Expected an isolated Diamond Go build copy');
    const encode = encoder(cache,policy);
    if (!encode) return;
    const files = [...walk(path.join(root,'assets'))], renamed = new Set(), images = [];
    for (const file of files.filter(f => /\.png$/i.test(f))) {
        const source = path.relative(root,file).split(path.sep).join('/');
        const original = fs.readFileSync(file);
        const {encoded, info, hit, sourceSha256} = await encode(original);
        const meta = JSON.parse(fs.readFileSync(file+'.meta'));
        const convert = !policy.keepSmaller || encoded.length < original.length;
        const dest = convert ? file.replace(/\.png$/i,'.webp') : file;
        const bytes = convert ? encoded : original;
        if (convert) {
            assert(meta.uuid && meta.files.includes('.png'), 'Unexpected image meta: '+source);
            meta.files = meta.files.map(ext => ext === '.png' ? '.webp' : ext);
            fs.writeFileSync(dest,bytes,{flag:'wx'});
            fs.writeFileSync(dest+'.meta',JSON.stringify(meta,null,2)+'\n',{flag:'wx'});
            fs.unlinkSync(file+'.meta');
            fs.unlinkSync(file);
            renamed.add(file);
        }
        images.push({source,uuid:meta.uuid,output:path.relative(root,dest).split(path.sep).join('/'),
            width:info.width,height:info.height,sourceBytes:original.length,bytes:bytes.length,
            sourceSha256,sha256:sha(bytes),alphaUnchanged:true,cacheHit:hit});
    }
    // DiamondLean stores atlas pages next to the atlas or in 03_Textures/SpinePages.
    const pages = path.join(root,'assets/resources/03_Textures/SpinePages');
    for (const file of files.filter(f => /\.(txt|atlas)$/.test(f) && !f.endsWith('_data.txt'))) {
        const text = fs.readFileSync(file,'utf8');
        const updated = text.replace(/^[^\r\n]+\.png(?=\r?\n[ \t]*size:)/gm, name => {
            const local = path.join(path.dirname(file),name);
            if (renamed.has(local) || (!fs.existsSync(local) && renamed.has(path.join(pages,name))))
                return name.slice(0,-4)+'.webp';
            return name;
        });
        if (updated !== text) fs.writeFileSync(file,updated);
    }
    const total = field => images.reduce((sum,image)=>sum+image[field],0);
    const report = {policy,images,sourceBytes:total('sourceBytes'),bytes:total('bytes')};
    fs.writeFileSync(path.join(root,'image-optimization.json'),JSON.stringify(report));
    console.log('WebP: '+renamed.size+'/'+images.length+', '+report.sourceBytes+' -> '+report.bytes+' bytes, cache hits: '+images.filter(i=>i.cacheHit).length);
    return report;
}
module.exports = {prepare, encoder, walk};
if (require.main === module) prepare(process.argv[2],process.argv[3]).catch(error=>{
    console.error(error); process.exitCode=1;
});
