'use strict';
const fs = require('fs');
const path = require('path');
const {encoder, walk} = require('../../Tools/prepare-webp.cjs');
const project = path.resolve(__dirname, '../..');
exports.throwError = true;

// This runs after Creator emits the bundles and before onAfterBuild consumers.
// In 3.8.8 ImageAsset.extnames[0] is PNG and extnames[4] is WebP.
async function optimize(dest, cache, policy) {
    const encode = encoder(cache, policy);
    if (!encode) return;
    const assets = path.join(fs.realpathSync(dest), 'assets');
    if (fs.lstatSync(assets).isSymbolicLink() || fs.realpathSync(assets) === fs.realpathSync(path.join(project,'assets')))
        throw Error('Expected Web Mobile build output');
    const changes = [];
    let count = 0, before = 0, after = 0, hits = 0;
    for (const file of walk(assets)) {
        if (!file.endsWith('.png')) continue;
        const parts = path.relative(assets,file).split(path.sep);
        if (parts.length !== 4 || parts[1] !== 'native') continue;
        const [bundle,,folder,name] = parts;
        const json = path.join(assets,bundle,'import',folder,name.slice(0,-4)+'.json');
        // Skip packed or custom imports whose format cannot be updated independently.
        if (!fs.existsSync(json)) continue;
        const original = fs.readFileSync(json,'utf8');
        const data = JSON.parse(original);
        if (data[3]?.[0] !== 'cc.ImageAsset' || data[5]?.[0]?.fmt !== '0') continue;
        const png = fs.readFileSync(file);
        const {encoded,hit} = await encode(png);
        count++;
        hits += Number(hit);
        before += png.length;
        if (policy.keepSmaller && encoded.length >= png.length) {
            after += png.length;
            continue;
        }
        const webp = file.slice(0,-4)+'.webp';
        if (fs.existsSync(webp)) throw Error('WebP already exists: '+webp);
        data[5][0].fmt = '4';
        changes.push({file,webp,json,original,updated:JSON.stringify(data),encoded,png});
        after += encoded.length;
    }
    // Replace JSON via rename so hard-linked Creator cache files stay unchanged.
    const applied = [];
    try {
        for (const item of changes) {
            fs.writeFileSync(item.webp,item.encoded,{flag:'wx'});
            applied.push(item);
            fs.writeFileSync(item.json+'.webp-tmp',item.updated,{flag:'wx'});
            fs.renameSync(item.json+'.webp-tmp',item.json);
            fs.unlinkSync(item.file);
        }
    } catch (error) {
        for (const item of applied.reverse()) {
            if (!fs.existsSync(item.file)) fs.writeFileSync(item.file,item.png);
            if (fs.readFileSync(item.json,'utf8') === item.updated) fs.writeFileSync(item.json,item.original);
            fs.unlinkSync(item.webp);
        }
        throw error;
    }
    console.log('[Diamond WebP] '+changes.length+'/'+count+' PNG, '+before+' -> '+after+' bytes, cache hits: '+hits);
    if (!count) console.warn('[Diamond WebP] No individual PNG imports found. Check bundle settings.');
    return {count,converted:changes.length,before,after,hits};
}

exports.onAfterCompressSettings = async function(options,result) {
    if (options.platform !== 'web-mobile') return;
    const policy = JSON.parse(fs.readFileSync(path.join(project,'Tools/image-compression.json')));
    if (!policy.enabled) return;
    if (options.md5Cache) throw Error('[Diamond WebP] 请关闭 MD5 Cache 或禁用 WebP 压缩');
    await optimize(result.dest,path.join(project,'build/.记录/generic/webp-cache'),policy);
};
exports.optimize = optimize;
