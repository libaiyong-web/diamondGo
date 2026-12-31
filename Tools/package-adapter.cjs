'use strict';
const fs = require('node:fs'), path = require('node:path'), child = require('node:child_process'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), { payload, resourceBytes } = require('./adapter-format.cjs');
const zlib = require('node:zlib');
const root = path.resolve(__dirname, '..'), sha = value => crypto.createHash('sha256').update(value).digest('hex');
function replaceOnce(html, needle, replacement) {
    assert.equal(html.split(needle).length, 2, '插件输出契约变化: ' + needle.slice(0, 80));
    return html.replace(needle, () => replacement);
}
function pack(build = path.join(root, 'build/web-mobile'), output = path.join(root, 'dist/DiamondGo.html'), configFile = path.join(__dirname, 'playable-config.json')) {
    build = path.resolve(build);output = path.resolve(output);
    assert(/\.html$/i.test(output), '输出必须为 .html');
    assert(!fs.existsSync(output) && !fs.existsSync(output.replace(/\.html$/i, '.manifest.json')), '产物已存在，请另选输出路径');
    const config = JSON.parse(fs.readFileSync(path.resolve(configFile)));
    const settings = JSON.parse(fs.readFileSync(path.join(build, 'src/settings.json')));
    assert(['3.8.8'].includes(settings.CocosEngine));
    fs.mkdirSync(path.dirname(output), { recursive: true });
    const stage = fs.mkdtempSync(path.join(path.dirname(output), 'adapter-')), input = path.join(stage, 'build/web-mobile');
    fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify({ name: 'DiamondGo' }));
    fs.cpSync(build, input, { recursive: true, filter: file => !path.basename(file).startsWith('.') && !file.endsWith('.map') });
    if (settings.splashScreen) { settings.splashScreen.totalTime = 0;delete settings.splashScreen.logo;delete settings.splashScreen.background; }
    fs.writeFileSync(path.join(input, 'src/settings.json'), JSON.stringify(settings));
    const result = child.spawnSync(process.execPath, [path.join(__dirname, 'adapter-worker.cjs'), stage], {
        cwd: root, encoding: 'utf8', timeout: 120000, maxBuffer: 8 * 1024 * 1024,
    });
    fs.writeFileSync(path.join(stage, 'adapter.log'), (result.stdout || '') + (result.stderr || ''));
    if (result.error) throw result.error;
    assert.equal(result.status, 0, '插件封装失败: ' + result.stderr);
    let html = fs.readFileSync(path.join(stage, 'build/playable/DiamondGo.html'), 'utf8');
    assert(html.includes('window.__playableAdapter') && html.includes('window.__playablePatchedURL'), '模板 HTML 适配未完成');
    // 保持插件的 zlib 容器协议和资源字节，仅提高压缩等级；合并可能分块的容器。
    const packed = zlib.deflateSync(JSON.stringify(payload(html).dictionary), { level: 9 }).toString('base64');
    let containers = 0;
    html = html.replace(/<script\b[^>]*data-id="adapter-zip-\d+"[^>]*>[\s\S]*?<\/script>/g,
        () => containers++ ? '' : '<script data-id="adapter-zip-0">window.__adapter_zip__="' + packed + '";</script>');
    assert(containers > 0, '插件未生成压缩资源容器');
    // 插件模板保留了两个空图标 URL；通用单文件不依赖这些浏览器图标。
    html = html.replace(/<link\b[^>]*rel="apple-touch-icon(?:-precomposed)?"[^>]*>/g, '');
    const safe = text => text.replace(/<\/script/gi, '<\\/script');
    const descriptions = {};
    const configuration = Object.entries(config).map(([key, value]) => key === 'CustomGameData'
        ? 'window.CustomGameData=window.CustomGameData||{};\n' + Object.entries(value).map(([name, entry]) =>
            'window.CustomGameData.' + name + '=' + JSON.stringify(entry) + '; // ' + (descriptions[name] || '')).join('\n') + '\n'
        : 'window.' + key + '=' + JSON.stringify(value) + ';').join('\n');
    // SystemJS 与 WASM 共用绝对基址；广告 WebView 的 about:blank 不能解析相对模块 URL。
    html = replaceOnce(html, '<head>', '<head><link rel="icon" href="data:,"><base href="https://playable.invalid/"><script>window.__playableLoadingManaged=true;' + safe(configuration) + '</script>');
    html = replaceOnce(html, 'prepareLoad.then(()=>{__adapter_init_cc(),__adapter_init_plugins(),System.import("./"+__adapter_get_path("index")).catch(e=>{console.error(e)})})',
        'return prepareLoad.then(()=>{__adapter_init_cc();__adapter_init_plugins();return System.import("./"+__adapter_get_path("index"))})');
    const startup = fs.readFileSync(path.join(__dirname, 'templates', 'adapter-startup.js'), 'utf8');
    const logoPath='assets/resources/03_Textures/UI/diamond_end_icon.png';
    const snapshot=path.resolve(build,'../..');
    const report=path.join(snapshot,'image-optimization.json');
    const imageOptimization=fs.existsSync(report) ? JSON.parse(fs.readFileSync(report)) : {images:[]};
    const icon=imageOptimization.images.find(image=>image.source===logoPath);
    const logo=fs.readFileSync(icon ? path.join(snapshot,icon.output) : path.join(root,logoPath));
    if(icon) assert.equal(sha(logo),icon.sha256,'Loading logo differs from optimized image');
    const loadingLogo={source:logoPath,sha256:sha(logo),bytes:logo.length,format:icon?.output.endsWith('.webp')?'webp':'png'};
    const loading = replaceOnce(fs.readFileSync(path.join(__dirname, 'templates', 'loading-screen.html'), 'utf8'),
        '__DIAMONDGO_LOGO__', 'data:image/' + loadingLogo.format + ';base64,' + logo.toString('base64'));
    html = replaceOnce(html, '<script data-id="adapter-main">',
        loading + '<script>' + safe(startup) + '</script><script data-id="adapter-main">');
    assert(!/window\.mraid|mraid[.]js|PlayableStoreLinks|apps[.]apple[.]com|play[.]google[.]com|data-pm-download-adapted|function supermagic\s*\(/i.test(html), '通用导出不能预注入渠道接口');
    html = require('./store-bridge.cjs').withStore(html);
    assert(!/window\.mraid|PlayableStoreLinks|PlayableToolbox|super_html|ALPlayableAnalytics|luna:ready/i.test(html));
    const { dictionary, format, compressedBytes } = payload(html), expected = new Map();
    function walk(dir) {
        for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
            assert(!item.isSymbolicLink(), '构建内不接受符号链接');
            const file = path.join(dir, item.name);
            if (item.isDirectory()) { walk(file);continue; }
            if (['.ico', '.html', '.css'].includes(path.extname(file))) continue;
            const name = path.relative(input, file).split(path.sep).join('/');
            let bytes = fs.readFileSync(file);
            if (name.endsWith('.js')) bytes = Buffer.from(bytes.toString('utf8').replace(/XMLHttpRequest/g, 'adapterFetch'));
            if (name === 'src/settings.json') {
                const value = JSON.parse(bytes);value.plugins = { jsList: [], ...value.plugins };value.plugins.jsList = [];
                bytes = Buffer.from(JSON.stringify(value));
            }
            expected.set(name, bytes);
        }
    }
    walk(input);

    assert.deepEqual(Object.keys(dictionary).sort(), [...expected.keys()].sort(), '打包资源集合不一致');
    const resources = Object.entries(dictionary).map(([name, value]) => {
        const bytes = resourceBytes(name, value);assert(bytes.equals(expected.get(name)), '资源字节不一致: ' + name);
        return { name, bytes: bytes.length, sha256: sha(bytes) };
    });
    const packedHashes = new Set(resources.map(resource=>resource.sha256));
    for (const image of imageOptimization.images) {
        if (image.output.endsWith('.webp'))
            assert(packedHashes.has(image.sha256), 'Missing WebP in packed resources: '+image.output);
    }
    const manifest = { engine: settings.CocosEngine, adapter: JSON.parse(fs.readFileSync(path.join(root, 'Tools/vendor/playable-ads-adapter/provenance.json'))),
        config, file: path.basename(output), format, bytes: Buffer.byteLength(html), sha256: sha(html), compressedBytes,
        under5MB: Buffer.byteLength(html) < 5000000, compression: { algorithm: 'deflate', level: 9 }, imageOptimization, resources,
        loadingLogo };
    fs.writeFileSync(output, html, { flag: 'wx' });
    fs.writeFileSync(output.replace(/\.html$/i, '.manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
    fs.rmSync(stage, { recursive: true });
    return { output, bytes: manifest.bytes, sha256: manifest.sha256, resources: resources.length, under5MB: manifest.under5MB };
}
module.exports = { pack, replaceOnce };
if (require.main === module) console.log(JSON.stringify(pack(...process.argv.slice(2))));
