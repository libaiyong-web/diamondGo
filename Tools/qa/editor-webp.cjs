'use strict';
// Execute with Creator in ELECTRON_RUN_AS_NODE mode on an existing uncompressed Web Mobile build.
const fs = require('fs'), path = require('path'), assert = require('assert').strict;
const {walk} = require('../prepare-webp.cjs');
const hooks = require('../../extensions/diamond-webp/hooks.js');
const policy = require('../image-compression.json');
const source = path.resolve(__dirname,'../../build/web-mobile');
async function check() {
    const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(),'diamond-webp-'));
    try {
        const dest = path.join(tmp,'web-mobile'), cache = path.join(tmp,'cache');
        const pngs = [...walk(path.join(source,'assets'))].filter(f=>f.endsWith('.png'));
        assert(pngs.length);
        for (let run=0;run<2;run++) {
            fs.cpSync(source,dest,{recursive:true});
            const result = await hooks.optimize(dest,cache,policy);
            assert.equal(result.count,pngs.length);
            assert(result.after<result.before);
            if (run) assert.equal(result.hits,pngs.length);
            for (const sourceFile of pngs) {
                const file = path.join(dest,path.relative(source,sourceFile));
                const json = file.replace('/native/','/import/').replace(/\.png$/,'.json');
                const fmt = JSON.parse(fs.readFileSync(json))[5][0].fmt;
                const converted = !fs.existsSync(file);
                assert.equal(fmt,converted?'4':'0');
                if (converted) assert.equal(fs.readFileSync(file.slice(0,-4)+'.webp').toString('ascii',8,12),'WEBP');
            }
            fs.rmSync(dest,{recursive:true});
        }
    } finally { fs.rmSync(tmp,{recursive:true}); }
}
check().catch(e=>{console.error(e);process.exitCode=1});
