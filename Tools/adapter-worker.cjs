'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const vendor = path.resolve(__dirname, 'vendor/playable-ads-adapter');
const provenance = JSON.parse(fs.readFileSync(path.join(vendor, 'provenance.json')));
const core = path.join(vendor, provenance.core);
if (crypto.createHash('sha256').update(fs.readFileSync(core)).digest('hex') !== provenance.sha256)
    throw Error('Playable adapter core differs from pinned provenance');
for (const [name, record] of Object.entries(provenance.template))
    if (crypto.createHash('sha256').update(fs.readFileSync(path.join(vendor, name))).digest('hex') !== record.sha256)
        throw Error('Playable template differs from pinned provenance: ' + name);
const stage = path.resolve(process.argv[2]);
global.Editor = { Project: { path: stage } };
const template = require(path.join(vendor, 'inject-custom-game-data.js'));
const options = { platform: 'web-mobile', buildPath: path.join(stage, 'build') };
template.patchWebMobileSplash(options);
if (fs.readdirSync(path.join(stage,'build/web-mobile/cocos-js')).some(n=>n.startsWith('spine.'))) template.patchWebMobileSpineLoader(options);
// 固定 1.3.10 的串行导出约定：负 length 只跳过渠道步骤，通用单文件仍生成。
require(core).exec3xAdapter({ buildFolderPath: options.buildPath, adapterBuildConfig: {
    buildPlatform: 'web-mobile', exportChannels: { length: -1 }, tinify: false, isZip: true, enableSplash: false,
} }, { mode: 'serial' }).then(() => template.run()).catch(error => { console.error(error); process.exitCode = 1; });
