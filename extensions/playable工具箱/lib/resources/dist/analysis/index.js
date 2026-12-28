"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PLAYABLE_LIMIT_KB = void 0;
exports.runAnalysis = runAnalysis;
const webMobileScanner_1 = require("./webMobileScanner");
const modelInfo_1 = require("./modelInfo");
const zlib_1 = require("zlib");
const crypto_1 = require("crypto");
const fs_extra_1 = require("fs-extra");
const path_1 = require("path");
/**
 * 统一分析入口
 * 只扫描 build/web-mobile* 构建产物，按 模型/图片/JSON/其它 四个维度统计占比
 * 试玩包体上限 5000 KB
 */
exports.PLAYABLE_LIMIT_KB = 5000;
// 模型源文件扩展名：贴图列表剔除内嵌贴图子资产（它们映射回的源是模型文件）
const MODEL_SRC_EXT_RE = /\.(fbx|gltf|glb|dae|obj|3ds|dxf)$/i;
/* ==================== super-html 打包模型 ====================
 * 以下模型对照真实产物（build/super-html 下各渠道的 html 单文件）逐条目反推校准，误差 < 0.5%：
 * 1. 二进制资源（bin/png/jpg/mp3/ttf/webp…）打包时被转成 base64 文本再进 zip，
 *    base64 先膨胀 4/3 再 deflate，最终比直接 deflate 二进制大 2%~3%
 *    —— 旧模型漏掉这一步，是预估偏低 3% 的主因
 * 2. 文本类（js/json/css/html…）原样 deflate
 * 3. zip 每条开销 ≈ 本地头 30B + 中央目录 46B + 文件名×2（本地头与中央目录各存一份）
 *    小文件会被合并进 __res 单流、目录条目、注入的 @src/cc.adapter.js 等杂项在此项内抵消
 * 4. 整包 base64：4 * ceil(zip/3)
 * 5. base64 之外的模板 + 运行时（渠道 SDK 包装、内联 index.html/style.css）实测 100~101.5 KB，取 105 KB 留余量
 */
const TEXT_EXT = new Set(['js', 'json', 'css', 'html', 'htm', 'txt', 'map', 'xml', 'gltf', 'svg']);
// 同类判定：只有“构建产物类型 == 项目源文件类型”时，替换源文件才是安全且可逆的
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tga', 'ico']);
const AUDIO_EXT = new Set(['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac']);
const PACK_DEFLATE_FACTOR = 1.005; // jszip(pako) 流式 deflate + dataURI 前缀带来的额外开销
const ZIP_ENTRY_BASE = 76; // 每个文件的 zip 结构开销（字节）
const ZIP_EOCD = 22; // 整包 EOCD 记录
const HTML_RUNTIME_KB = 105; // base64 之外的运行时/模板开销
const CATEGORY_META = {
    model: { label: '模型', color: '#5b8ff9' },
    image: { label: '图片', color: '#5ad8a6' },
    audio: { label: '音乐', color: '#ff9d4d' },
    json: { label: 'JSON/JS', color: '#f6bd16' },
    font: { label: '字体', color: '#9270ca' },
};
function sortBySize(files) {
    return [...files].sort((a, b) => b.size - a.size);
}
/**
 * 图片内容真实格式检测（只读文件头魔数）：
 * 导出期 super-html 会把 png/jpg 的「内容」转成 WebP 但保留原扩展名，
 * 分析时用内容魔数区分，避免把 WebP 当 PNG 统计/建议压缩
 */
function detectActualImageExt(buf, fallbackExt) {
    if (buf && buf.length > 12) {
        if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP')
            return 'webp';
        if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47)
            return 'png';
        if (buf[0] === 0xFF && buf[1] === 0xD8)
            return 'jpg';
    }
    return fallbackExt;
}
/**
 * 让出一次事件循环。
 * runAnalysis 内部全是同步重活（遍历目录 / readFileSync / deflate），
 * 不主动交还控制权的话浏览器无法重绘，进度条会“卡在 0%”。
 */
function tick() {
    return new Promise(resolve => setTimeout(resolve, 0));
}
/**
 * 实测 build/super-html 下的单文件产物（用户已经导出过就直接量真实体积，比任何模型都准）
 * - 只采信 mtime 不早于 web-mobile 构建产物的文件，避免拿到上一次构建的旧产物
 * - 只取 .html（.zip 是整包再压一遍的另一种交付格式，不适用于单文件包体判定）
 * - 剔除体积远超模型预估的调试产物（如 common 未压缩版），剩下的取最大值
 */
function measureSuperHtmlProducts(projectPath, newerThanMs, modelKB) {
    const root = (0, path_1.join)(projectPath, 'build', 'super-html');
    if (!(0, fs_extra_1.existsSync)(root))
        return null;
    const products = [];
    function walk(dir) {
        let entries;
        try {
            entries = (0, fs_extra_1.readdirSync)(dir);
        }
        catch (_a) {
            return;
        }
        for (const entry of entries) {
            const full = (0, path_1.join)(dir, entry);
            let st;
            try {
                st = (0, fs_extra_1.statSync)(full);
            }
            catch (_b) {
                continue;
            }
            if (st.isDirectory()) {
                walk(full);
            }
            else if (/\.html$/i.test(entry)) {
                // 允许 1 分钟内的时钟误差
                if (st.mtimeMs + 60000 < newerThanMs)
                    continue;
                products.push({ size: st.size, file: (0, path_1.relative)(projectPath, full) });
            }
        }
    }
    walk(root);
    if (products.length === 0)
        return null;
    // 未压缩调试版产物（common 等非 minified 版本）会明显大于真实交付体积，按模型预估剔离
    const ceiling = modelKB * 1024 * 1.35;
    const valid = products.filter(p => p.size <= ceiling);
    const skipped = products.length - valid.length;
    const pool = valid.length > 0 ? valid : products;
    let best = pool[0];
    for (const p of pool) {
        if (p.size > best.size)
            best = p;
    }
    return { sizeKB: best.size / 1024, relPath: best.file, count: pool.length, skipped };
}
/**
 * 渠道包实测：从 build/渠道包/applovin/ 下找一个单文件 HTML，其文件大小即真实交付包体
 * （单文件渠道包已内含全部资源与引擎，无需再模型估算；只认本次构建之后打包的文件）
 */
function measureChannelPackage(projectPath, newerThanMs) {
    const dir = (0, path_1.join)(projectPath, 'build', '渠道包', 'applovin');
    if (!(0, fs_extra_1.existsSync)(dir))
        return null;
    let best = null;
    let entries;
    try {
        entries = (0, fs_extra_1.readdirSync)(dir);
    }
    catch (_a) {
        return null;
    }
    for (const entry of entries) {
        if (!/\.html$/i.test(entry))
            continue;
        const full = (0, path_1.join)(dir, entry);
        let st;
        try {
            st = (0, fs_extra_1.statSync)(full);
        }
        catch (_b) {
            continue;
        }
        if (!st.isFile())
            continue;
        // 允许 1 分钟内的时钟误差：只认本次构建之后打包的渠道包
        if (st.mtimeMs + 60000 < newerThanMs)
            continue;
        if (!best || st.size > best.size)
            best = { size: st.size, file: (0, path_1.relative)(projectPath, full) };
    }
    return best ? { sizeKB: best.size / 1024, relPath: best.file, count: 1, skipped: 0 } : null;
}
// 参与引用扫描的项目文本扩展名：场景/预制体/动画/材质里以 __uuid__ 全格式记录资源引用，
// 代码脚本可能用 uuid 字符串加载，spine/atlas/plist 用名字引用（一并读进来无害）
const REF_TEXT_EXTS = new Set(['scene', 'prefab', 'anim', 'mat', 'mtl', 'effect', 'ts', 'js', 'json', 'plist', 'atlas', 'label', 'pac']);
/**
 * 把项目 assets 下所有「可能包含资源引用」的文本文件拼接成一个大字符串（引用 haystack）。
 * 之后对每张图片的 uuid 做 indexOf 即可判断是否被引用，避免逐 uuid 逐文件重复读盘。
 */
function buildReferenceHaystack(projectPath) {
    const assetsDir = (0, path_1.join)(projectPath, 'assets');
    let haystack = '';
    if (!(0, fs_extra_1.existsSync)(assetsDir))
        return haystack;
    function walk(dir) {
        let entries;
        try {
            entries = (0, fs_extra_1.readdirSync)(dir);
        }
        catch (e) {
            return;
        }
        for (const entry of entries) {
            if (entry.endsWith('.meta') || entry.startsWith('.'))
                continue;
            const full = (0, path_1.join)(dir, entry);
            let st;
            try {
                st = (0, fs_extra_1.statSync)(full);
            }
            catch (e) {
                continue;
            }
            if (st.isDirectory()) {
                walk(full);
            }
            else if (st.isFile() && st.size <= 8 * 1024 * 1024) {
                const ext = (0, path_1.extname)(entry).slice(1).toLowerCase();
                if (!REF_TEXT_EXTS.has(ext))
                    continue;
                try {
                    haystack += (0, fs_extra_1.readFileSync)(full, 'utf-8') + '\n';
                }
                catch (e) {
                    // 单个文件读失败不影响整体
                }
            }
        }
    }
    walk(assetsDir);
    return haystack;
}
/**
 * 未使用资源检测：
 * 已打包进 web-mobile 的图片，若项目文本（scene/prefab/anim/mat/代码等）中找不到
 * 其 uuid 引用 → 判定「未使用」。它们能进包通常是因为躺在 resources 动态加载目录
 * （resources 打包时全量收录），若代码确实按路径加载了则不能删，所以单独标注。
 */
function detectUnusedImages(projectPath, files) {
    const candidates = files.filter(f => f.category === 'image' && f.uuid && f.projectRelPath
        && !MODEL_SRC_EXT_RE.test(f.projectPath || '')); // 剔除 FBX/gltf 内嵌贴图子资产（映射回的是模型文件）
    if (candidates.length === 0)
        return [];
    const haystack = buildReferenceHaystack(projectPath);
    const unused = [];
    for (const f of candidates) {
        if (haystack.indexOf(f.uuid) >= 0)
            continue; // 项目里有引用，不算未使用
        f.dynamicBundle = /(^|\/)resources(\/|$)/.test(f.projectRelPath);
        f.unusedNote = f.dynamicBundle
            ? '项目文本中无 uuid 引用（位于 resources 动态加载目录，若代码按路径加载了则不要删）'
            : '项目文本（scene/prefab/anim/mat/代码）中无 uuid 引用，删除后重新构建可减包';
        unused.push(f);
    }
    console.log(`[ResourceAnalyzer] 未使用资源检测: ${candidates.length} 张打包图片中 ${unused.length} 张在项目里无任何引用`);
    return unused;
}
/**
 * 执行分析（只扫描 build/web-mobile* 目录）
 */
async function runAnalysis(projectPath, onProgress) {
    const startTime = Date.now();
    const progress = (task, p) => { if (onProgress)
        onProgress(task, p); };
    // 1. 扫描 web-mobile 构建产物（不存在会抛出异常，提示先构建）
    progress('扫描构建产物', 8);
    await tick();
    const scan = (0, webMobileScanner_1.scanWebMobileBuild)(projectPath);
    // 2. 建立 uuid → 源路径映射，把构建产物定位回项目资源（路径/定位/替换都基于项目源文件）
    progress('建立源路径映射', 20);
    await tick();
    const uuidMap = (0, webMobileScanner_1.buildProjectUuidMap)(projectPath);
    const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
    const pathPrefix = projectPath.replace(/\\/g, '/');
    let mappedCount = 0;
    let subAssetCount = 0;
    for (let fi = 0; fi < scan.files.length; fi++) {
        const f = scan.files[fi];
        // 每 40 个文件交还一次控制权，让进度条能重绘
        if (fi % 40 === 0) {
            progress('建立源路径映射', 20 + (fi / Math.max(scan.files.length, 1)) * 10);
            await tick();
        }
        f.projectPath = '';
        f.projectRelPath = '';
        f.uuid = '';
        f.replaceable = false;
        f.replaceNote = '未能映射回项目源资源，只能处理 assets 下的源文件';
        const m = (f.name + ' ' + f.path).match(UUID_RE);
        if (m && uuidMap[m[0]]) {
            f.uuid = m[0];
            f.projectPath = uuidMap[m[0]];
            f.projectRelPath = uuidMap[m[0]].replace(/\\/g, '/').replace(pathPrefix + '/', '');
            // 项目里源文件的大小（原大小列优先显示它，映射不到再回退构建产物大小）
            try { f.srcSize = (0, fs_extra_1.statSync)(f.projectPath).size; } catch (_d) { f.srcSize = 0; }
            mappedCount++;
            // 子资产（uuid@subId）会映射到父资产：如 FBX 内嵌贴图构建后是 xxx@7f2d4.png，
            // 源却是 .fbx —— 拿它当压缩目标会把模型写坏，所以要求产物与源同类型才允许替换
            const srcExt = (0, path_1.extname)(f.projectPath).slice(1).toLowerCase();
            const sameKind = f.ext === srcExt
                || (IMAGE_EXT.has(f.ext) && IMAGE_EXT.has(srcExt))
                || (AUDIO_EXT.has(f.ext) && AUDIO_EXT.has(srcExt));
            if (sameKind) {
                f.replaceable = true;
                f.replaceNote = '';
            }
            else {
                f.replaceNote = '构建产物是 .' + f.ext + '，映射到的源文件是 .' + (srcExt || '?')
                    + '（子资产/内嵌资源，如 FBX 内嵌贴图），不能就地替换';
                subAssetCount++;
            }
        }
    }
    console.log(`[ResourceAnalyzer] 源路径映射: ${mappedCount}/${scan.files.length} 个文件已定位到项目资源${subAssetCount ? ', 其中 ' + subAssetCount + ' 个为子资产（不可就地替换）' : ''}`);
    // 4. 用源文件路径重新解析模型几何信息（顶点数/面数）
    //    原因：build/web-mobile 中模型是 .bin 格式，parseModelGeometry 只支持 .fbx/.gltf/.glb
    //    通过 uuid 映射反查到原始 .fbx/.gltf 路径后，再用 parseModelGeometry 解析
    //    对于 .fbx 文件，优先从 .meta 文件的 subMetas 中读取 gltf-mesh 的 triangleCount
    progress('解析模型几何信息', 32);
    await tick();
    let geoParsedCount = 0;
    let modelFileCount = 0;
    for (let fi = 0; fi < scan.files.length; fi++) {
        const f = scan.files[fi];
        // 模型解析（读 .meta / 解析 fbx）较慢，定期交还控制权并推进进度
        if (fi % 20 === 0) {
            progress('解析模型几何信息', 32 + (fi / Math.max(scan.files.length, 1)) * 13);
            await tick();
        }
        if (f.category !== 'model')
            continue;
        modelFileCount++;
        console.log(`[ResourceScanner] [DEBUG] 模型文件 ${f.name}: projectPath='${f.projectPath}', ext=${f.ext}, projectRelPath='${f.projectRelPath}'`);
        if (!f.projectPath || !(0, fs_extra_1.existsSync)(f.projectPath)) {
            console.log(`[ResourceScanner] [DEBUG] ⚠️ ${f.name} 跳过：projectPath 为空或文件不存在`);
            continue;
        }
        // 只处理 .fbx/.gltf/.glb 源文件，跳过 .bin 子资产
        const srcExt = (0, path_1.extname)(f.projectPath).slice(1).toLowerCase();
        if (!['fbx', 'gltf', 'glb'].includes(srcExt)) {
            console.log(`[ResourceScanner] [DEBUG] ⚠️ ${f.name} 跳过：源文件是 .${srcExt}，不是模型源文件`);
            continue;
        }
        let geoInfo = null;
        // 优先从 .meta 文件读取几何信息（.fbx 文件）
        if (srcExt === 'fbx') {
            const metaPath = f.projectPath + '.meta';
            if ((0, fs_extra_1.existsSync)(metaPath)) {
                try {
                    const meta = JSON.parse((0, fs_extra_1.readFileSync)(metaPath, 'utf-8'));
                    const subMetas = meta.subMetas || {};
                    // 从 .bin 文件名中提取 subId（如 d0c5fa94...@e1f70.bin → e1f70）
                    const subIdMatch = f.name.match(/@([a-f0-9]+)\.bin$/i);
                    const subId = subIdMatch ? subIdMatch[1] : null;
                    if (subId && subMetas[subId]) {
                        // 单个子网格：只显示该子网格的面数（与属性检查器一致）
                        const subMeta = subMetas[subId];
                        if (subMeta.importer === 'gltf-mesh' && subMeta.userData) {
                            const triangleCount = subMeta.userData.triangleCount || 0;
                            geoInfo = {
                                vertices: 0,
                                triangles: triangleCount,
                                meshes: [{
                                        name: subMeta.name || `mesh-${subId}`,
                                        vertices: 0,
                                        triangles: triangleCount,
                                    }],
                            };
                            console.log(`[ResourceScanner] [DEBUG] 从 .meta 读取 ${f.name} (subId=${subId}): triangles=${triangleCount}`);
                        }
                    }
                    else {
                        // 无 subId 或找不到对应条目：累加所有子网格的面数（整个模型）
                        let totalTriangles = 0;
                        const meshes = [];
                        for (const [id, subMeta] of Object.entries(subMetas)) {
                            if (subMeta.importer === 'gltf-mesh' && subMeta.userData) {
                                const triangleCount = subMeta.userData.triangleCount || 0;
                                totalTriangles += triangleCount;
                                meshes.push({
                                    name: subMeta.name || `mesh-${id}`,
                                    vertices: 0,
                                    triangles: triangleCount,
                                });
                            }
                        }
                        if (totalTriangles > 0) {
                            geoInfo = {
                                vertices: 0,
                                triangles: totalTriangles,
                                meshes,
                            };
                            console.log(`[ResourceScanner] [DEBUG] 从 .meta 读取 ${f.name} (全模型): triangles=${totalTriangles}`);
                        }
                    }
                }
                catch (e) {
                    console.log(`[ResourceScanner] [DEBUG] ⚠️ ${f.name} 读取 .meta 异常: ${(e && e.message) || e}`);
                }
            }
        }
        // 如果 .meta 没读到，尝试用 parseModelGeometry 解析源文件（.gltf/.glb 或文本 .fbx）
        if (!geoInfo) {
            try {
                geoInfo = (0, modelInfo_1.parseModelGeometry)(f.projectPath);
            }
            catch (e) {
                console.log(`[ResourceScanner] [DEBUG] ⚠️ ${f.name} parseModelGeometry 异常: ${(e && e.message) || e}`);
            }
        }
        if (geoInfo && (geoInfo.vertices > 0 || geoInfo.triangles > 0)) {
            f.geometryInfo = geoInfo;
            geoParsedCount++;
            console.log(`[ResourceScanner] ✅ 模型 ${f.name} (源: ${f.projectPath}): ${(0, modelInfo_1.formatGeometryInfo)(geoInfo)}`);
        }
        else {
            console.log(`[ResourceScanner] ⚠️ 模型 ${f.name} 几何信息解析无数据 (源: ${f.projectPath})`);
        }
    }
    console.log(`[ResourceAnalyzer] 几何信息解析完成：${geoParsedCount}/${modelFileCount} 个模型`);
    // 3.5 未使用资源检测：打包进包里但项目里无引用的图片（多在 resources 目录白占体积）
    progress('未使用资源检测', 45);
    await tick();
    const unusedFiles = detectUnusedImages(projectPath, scan.files);
    // 3. super-html 打包模拟：逐文件走真实打包流程（二进制转 base64 → deflate → zip 条目开销）
    //    这是整个扫描最耗时的一步，进度条主要靠它跑完 45%~85%
    progress('压缩测算中', 45);
    await tick();
    const packedByCategory = {};
    const rawByCategory = {};
    const jsonChunks = [];
    const md5Groups = {}; // 重复资源检测：md5 -> 构建产物列表
    let simZipSize = 0;
    let jsonRawSize = 0;
    let buildMTimeMs = 0;
    // 图片内容真实格式统计：webpContent = 扩展名 png/jpg 但内容已是 WebP（导出期转换生效）；
    // pngContent = 内容仍是 png/jpg（增量构建遗留文件，转换未覆盖）
    let imageWebpCount = 0;
    let imagePngContentCount = 0;
    const packTotal = scan.files.length;
    for (let fi = 0; fi < packTotal; fi++) {
        const f = scan.files[fi];
        // 逐文件 deflate，每 15 个交还一次控制权并刷新进度
        if (fi % 15 === 0) {
            progress('压缩测算中', 45 + (fi / Math.max(packTotal, 1)) * 40);
            await tick();
        }
        let buf;
        try {
            buf = (0, fs_extra_1.readFileSync)(f.fullPath);
        }
        catch (e) {
            console.warn('[ResourceAnalyzer] 读取构建产物失败, 按原始大小估算:', f.path, e);
            buf = Buffer.alloc(f.size);
        }
        try {
            buildMTimeMs = Math.max(buildMTimeMs, (0, fs_extra_1.statSync)(f.fullPath).mtimeMs);
        }
        catch (_a) {
            // 忽略单个文件的 stat 失败
        }
        // 图片内容真实格式检测（导出期 WebP 转换后，扩展名不可信）
        if (f.category === 'image' && (f.ext === 'png' || f.ext === 'jpg' || f.ext === 'jpeg')) {
            f.actualExt = detectActualImageExt(buf, f.ext);
            if (f.actualExt === 'webp')
                imageWebpCount++;
            else
                imagePngContentCount++;
        }
        // 重复资源检测：对 ≥1KB 的构建产物计算 MD5（内容完全相同才判重复，打包时它们就是重复体积）
        if (f.size >= 1024) {
            try {
                f.md5 = (0, crypto_1.createHash)('md5').update(buf).digest('hex');
                (md5Groups[f.md5] || (md5Groups[f.md5] = [])).push(f);
            }
            catch (e) {
                // 单个文件哈希失败不影响整体
            }
        }
        // 二进制资源在 super-html 里会被转成 base64 文本再压缩（deflate 后仍比直接压二进制大 2%~3%）
        const isText = TEXT_EXT.has(f.ext);
        let content;
        try {
            content = isText ? buf : Buffer.from(buf.toString('base64'));
        }
        catch (_b) {
            content = buf;
        }
        let deflated;
        try {
            deflated = (0, zlib_1.deflateRawSync)(content, { level: 6 }).length;
        }
        catch (_c) {
            deflated = content.length;
        }
        const contentSize = Math.min(Math.round(deflated * PACK_DEFLATE_FACTOR), content.length);
        const entrySize = contentSize + ZIP_ENTRY_BASE + f.path.length * 2;
        f.packedSize = entrySize;
        simZipSize += entrySize;
        packedByCategory[f.category] = (packedByCategory[f.category] || 0) + entrySize;
        rawByCategory[f.category] = (rawByCategory[f.category] || 0) + f.size;
        if (f.category === 'json') {
            jsonRawSize += buf.length;
            jsonChunks.push(buf);
        }
    }
    // 3.6 重复资源分组：MD5 相同 = 内容完全一致，只保留一份，其余是纯浪费的包体
    const duplicateGroups = [];
    for (const md5 of Object.keys(md5Groups)) {
        const group = md5Groups[md5];
        if (group.length < 2)
            continue;
        group.sort((a, b) => (b.packedSize || b.size) - (a.packedSize || a.size)); // 打包后最大的排第一，作为保留项
        const totalSize = group.reduce((s, f2) => s + f2.size, 0);
        const packedSaveable = group.reduce((s, f2) => s + (f2.packedSize || f2.size), 0) - (group[0].packedSize || group[0].size);
        duplicateGroups.push({ md5, count: group.length, size: totalSize, totalSize, packedSaveable, files: group });
    }
    duplicateGroups.sort((a, b) => b.packedSaveable - a.packedSaveable);
    const duplicateExtraFiles = duplicateGroups.reduce((s, g) => s + g.count - 1, 0);
    const duplicatePackedSaveable = duplicateGroups.reduce((s, g) => s + g.packedSaveable, 0);
    if (duplicateGroups.length > 0) {
        console.log(`[ResourceAnalyzer] 重复资源: ${duplicateGroups.length} 组 / 冗余 ${duplicateExtraFiles} 个文件, 打包后可省 ${(duplicatePackedSaveable * 4 / 3 / 1024).toFixed(1)} KB`);
    }
    // JSON/JS 整体 gzip（仅供 JSON 页签参考，不参与包体判定）
    let jsonCompressedSize = 0;
    try {
        if (jsonChunks.length > 0) {
            jsonCompressedSize = (0, zlib_1.gzipSync)(Buffer.concat(jsonChunks), { level: 9 }).length;
        }
        console.log(`[ResourceAnalyzer] JSON+JS 整体压缩估算: 原始 ${(jsonRawSize / 1024).toFixed(1)} KB → 压缩后 ${(jsonCompressedSize / 1024).toFixed(1)} KB (压缩率 ${jsonRawSize > 0 ? ((1 - jsonCompressedSize / jsonRawSize) * 100).toFixed(1) : 0}%)`);
    }
    catch (e) {
        console.error('[ResourceAnalyzer] JSON/JS 压缩估算失败:', e);
        jsonCompressedSize = jsonRawSize;
    }
    // 4. zip → 整包 base64 → 叠加运行时；真实包体优先取 build/渠道包/applovin/ 的单文件 HTML，
    //    其次 super-html 导出产物实测，都没有才用模型预估
    const base64Size = Math.ceil(simZipSize / 3) * 4 + ZIP_EOCD;
    const superHtmlModelKB = base64Size / 1024 + HTML_RUNTIME_KB;
    const measuredChannel = measureChannelPackage(projectPath, buildMTimeMs);
    const measured = measuredChannel || measureSuperHtmlProducts(projectPath, buildMTimeMs, superHtmlModelKB);
    const superHtmlKB = measured ? measured.sizeKB : superHtmlModelKB;
    console.log(`[ResourceAnalyzer] super-html 打包模型: zip≈${(simZipSize / 1024).toFixed(1)} KB, base64≈${(base64Size / 1024).toFixed(1)} KB, +运行时 ${HTML_RUNTIME_KB} KB → 预估 ${superHtmlModelKB.toFixed(1)} KB`);
    if (measuredChannel) {
        console.log(`[ResourceAnalyzer] 渠道包实测（applovin 单文件 HTML）: ${measuredChannel.relPath} = ${measuredChannel.sizeKB.toFixed(1)} KB（真实交付体积）`);
    }
    else if (measured) {
        console.log(`[ResourceAnalyzer] super-html 实测产物: ${measured.relPath} = ${measured.sizeKB.toFixed(1)} KB（${measured.count} 个渠道取最大值${measured.skipped ? ', 另剔除 ' + measured.skipped + ' 个未压缩调试产物' : ''}）, 模型误差 ${((superHtmlModelKB - measured.sizeKB) / measured.sizeKB * 100).toFixed(2)}%`);
    }
    else {
        console.log('[ResourceAnalyzer] 未找到渠道包/super-html 导出产物, 采用模型预估');
    }
    // 5. 饼图：按各类资源打包后（base64+deflate+zip开销）对整包的实际贡献统计，切片之和≈整包
    progress('统计各分类占比', 88);
    await tick();
    const totalSize = scan.totalSize;
    const packedTotal = Object.keys(packedByCategory).reduce((s, k) => s + packedByCategory[k], 0);
    const pie = Object.keys(CATEGORY_META).map(key => {
        const size = packedByCategory[key] || 0;
        return {
            key,
            label: CATEGORY_META[key].label,
            color: CATEGORY_META[key].color,
            size,
            rawSize: rawByCategory[key] || 0,
            percent: packedTotal > 0 ? size / packedTotal * 100 : 0,
        };
    });
    console.log('[ResourceAnalyzer] 饼图数据(打包后):', pie.map(p => p.label + '=' + (p.size * 4 / 3 / 1024).toFixed(1) + 'KB(' + p.percent.toFixed(1) + '%)').join(', '));
    console.log(`[ResourceAnalyzer] 包体估算: 原始 ${(totalSize / 1024).toFixed(1)} KB → zip ${(simZipSize / 1024).toFixed(1)} KB → 打包 ${(superHtmlKB).toFixed(1)} KB`);
    // 6. 各分类完整文件列表（按大小降序，供 Tab 页详细展示）
    progress('整理文件列表', 94);
    await tick();
    const result = {
        buildDir: scan.buildDir,
        fileCount: scan.fileCount,
        totalSize: scan.totalSize,
        totalKB: scan.totalSize / 1024,
        estimatedKB: simZipSize / 1024,
        superHtmlKB,
        superHtmlModelKB,
        superHtmlMeasured: !!measured,
        superHtmlSource: measured ? measured.relPath : '',
        superHtmlChannels: measured ? measured.count : 0,
        superHtmlSkipped: measured ? measured.skipped : 0,
        jsonRawSize,
        jsonCompressedSize,
        imageWebpCount,
        imagePngContentCount,
        limitKB: exports.PLAYABLE_LIMIT_KB,
        underLimit: superHtmlKB <= exports.PLAYABLE_LIMIT_KB, // 达标判定以 super-html 打包体积（实测优先）为准
        pie,
        modelFiles: sortBySize(scan.byCategory.model || []),
        // 贴图列表剔除模型子资产：FBX/gltf 内嵌贴图构建后是 <模型uuid>@xxx.png，
        // 按源路径映射会指向 .fbx/.gltf 模型文件，它们无法就地压缩（replaceable=false），
        // 列在贴图页签只会重复刷屏误导（包体占比统计不受影响，仍按构建产物计）
        imageFiles: sortBySize((scan.byCategory.image || []).filter(f => !MODEL_SRC_EXT_RE.test(f.projectPath || ''))),
        audioFiles: sortBySize(scan.byCategory.audio || []),
        jsonFiles: sortBySize(scan.byCategory.json || []),
        fontFiles: sortBySize(scan.byCategory.font || []),
        // 未使用资源（打包进包体但项目里无引用的图片，按打包后占用降序）
        unusedFiles: unusedFiles.sort((a, b) => (b.packedSize || b.size) - (a.packedSize || a.size)),
        unusedCount: unusedFiles.length,
        unusedPackedSize: unusedFiles.reduce((s, f2) => s + (f2.packedSize || f2.size), 0),
        // 重复资源分组（MD5 完全一致，按打包后可省降序）
        duplicateGroups,
        duplicateGroupCount: duplicateGroups.length,
        duplicateExtraFiles,
        duplicatePackedSaveable,
    };
    progress('完成', 100);
    console.log(`[ResourceAnalyzer] 分析完成, 耗时 ${Date.now() - startTime}ms, 包体原始 ${result.totalKB.toFixed(1)} KB / zip ${result.estimatedKB.toFixed(1)} KB / 打包 ${result.superHtmlKB.toFixed(1)} KB (${result.superHtmlMeasured ? '实测' : '预估'}) / 上限 ${exports.PLAYABLE_LIMIT_KB} KB`);
    // JSON 序列化兜底，确保所有数据可通过 IPC 结构化克隆传输
    return JSON.parse(JSON.stringify(result));
}
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiaW5kZXguanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyIuLi8uLi9zb3VyY2UvYW5hbHlzaXMvaW5kZXgudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6Ijs7O0FBc0tBLGtDQXFUQztBQTNkRCx5REFBd0Y7QUFDeEYsMkNBQXFFO0FBQ3JFLCtCQUFnRDtBQUNoRCx1Q0FBMkU7QUFDM0UsK0JBQStDO0FBRS9DOzs7O0dBSUc7QUFFVSxRQUFBLGlCQUFpQixHQUFHLElBQUksQ0FBQztBQUV0Qzs7Ozs7Ozs7OztHQVVHO0FBQ0gsTUFBTSxRQUFRLEdBQUcsSUFBSSxHQUFHLENBQUMsQ0FBQyxJQUFJLEVBQUUsTUFBTSxFQUFFLEtBQUssRUFBRSxNQUFNLEVBQUUsS0FBSyxFQUFFLEtBQUssRUFBRSxLQUFLLEVBQUUsS0FBSyxFQUFFLE1BQU0sRUFBRSxLQUFLLENBQUMsQ0FBQyxDQUFDO0FBQ25HLDRDQUE0QztBQUM1QyxNQUFNLFNBQVMsR0FBRyxJQUFJLEdBQUcsQ0FBQyxDQUFDLEtBQUssRUFBRSxLQUFLLEVBQUUsTUFBTSxFQUFFLE1BQU0sRUFBRSxLQUFLLEVBQUUsS0FBSyxFQUFFLEtBQUssRUFBRSxLQUFLLENBQUMsQ0FBQyxDQUFDO0FBQ3RGLE1BQU0sU0FBUyxHQUFHLElBQUksR0FBRyxDQUFDLENBQUMsS0FBSyxFQUFFLEtBQUssRUFBRSxLQUFLLEVBQUUsS0FBSyxFQUFFLEtBQUssRUFBRSxNQUFNLENBQUMsQ0FBQyxDQUFDO0FBQ3ZFLE1BQU0sbUJBQW1CLEdBQUcsS0FBSyxDQUFDLENBQUcsNkNBQTZDO0FBQ2xGLE1BQU0sY0FBYyxHQUFHLEVBQUUsQ0FBQyxDQUFXLHFCQUFxQjtBQUMxRCxNQUFNLFFBQVEsR0FBRyxFQUFFLENBQUMsQ0FBaUIsYUFBYTtBQUNsRCxNQUFNLGVBQWUsR0FBRyxHQUFHLENBQUMsQ0FBUyxxQkFBcUI7QUE0QzFELE1BQU0sYUFBYSxHQUFxRDtJQUNwRSxLQUFLLEVBQUUsRUFBRSxLQUFLLEVBQUUsSUFBSSxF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QUUsQ0FBQztRQUNuRCxVQUFVLEVBQUUsVUFBVSxDQUFDLElBQUksQ0FBQyxVQUFVLENBQUMsS0FBSyxJQUFJLEVBQUUsQ0FBQztRQUNuRCxTQUFTLEVBQUUsVUFBVSxDQUFDLElBQUksQ0FBQyxVQUFVLENBQUMsSUFBSSxJQUFJLEVBQUUsQ0FBQztRQUNqRCxTQUFTLEVBQUUsVUFBVSxDQUFDLElBQUksQ0FBQyxVQUFVLENBQUMsSUFBSSxJQUFJLEVBQUUsQ0FBQztLQUNwRCxDQUFDO0lBRUYsUUFBUSxDQUFDLElBQUksRUFBRSxHQUFHLENBQUMsQ0FBQztJQUNwQixPQUFPLENBQUMsR0FBRyxDQUFDLCtCQUErQixJQUFJLENBQUMsR0FBRyxFQUFFLEdBQUcsU0FBUyxZQUFZLE1BQU0sQ0FBQyxPQUFPLENBQUMsT0FBTyxDQUFDLENBQUMsQ0FBQyxhQUFhLE1BQU0sQ0FBQyxXQUFXLENBQUMsT0FBTyxDQUFDLENBQUMsQ0FBQyxZQUFZLE1BQU0sQ0FBQyxXQUFXLENBQUMsT0FBTyxDQUFDLENBQUMsQ0FBQyxRQUFRLE1BQU0sQ0FBQyxpQkFBaUIsQ0FBQyxDQUFDLENBQUMsSUFBSSxDQUFDLENBQUMsQ0FBQyxJQUFJLFVBQVUseUJBQWlCLEtBQUssQ0FBQyxDQUFDO0lBRXpRLG1DQUFtQztJQUNuQyxPQUFPLElBQUksQ0FBQyxLQUFLLENBQUMsSUFBSSxDQUFDLFNBQVMsQ0FBQyxNQUFNLENBQUMsQ0FBQyxDQUFDO0FBQzlDLENBQUMiLCJzb3VyY2VzQ29udGVudCI6WyJpbXBvcnQgeyBzY2FuV2ViTW9iaWxlQnVpbGQsIGJ1aWxkUHJvamVjdFV1aWRNYXAsIEJ1aWxkRmlsZSB9IGZyb20gJy4vd2ViTW9iaWxlU2Nhbm5lcic7XHJcbmltcG9ydCB7IHBhcnNlTW9kZWxHZW9tZXRyeSwgZm9ybWF0R2VvbWV0cnlJbmZvIH0gZnJvbSAnLi9tb2RlbEluZm8nO1xyXG5pbXBvcnQgeyBnemlwU3luYywgZGVmbGF0ZVJhd1N5bmMgfSBmcm9tICd6bGliJztcclxuaW1wb3J0IHsgcmVhZEZpbGVTeW5jLCByZWFkZGlyU3luYywgc3RhdFN5bmMsIGV4aXN0c1N5bmMgfSBmcm9tICdmcy1leHRyYSc7XHJcbmltcG9ydCB7IGpvaW4sIHJlbGF0aXZlLCBleHRuYW1lIH0gZnJvbSAncGF0aCc7XHJcblxyXG4vKipcclxuICog57uf5LiA5YiG5p6Q5YWl5Y+jXHJcbiAqIOWPquaJq+aPjyBidWlsZC93ZWItbW9iaWxlKiDmnoTlu7rkuqfnianvvIzmjIkg5qih5Z6LL+WbvueJhy9KU09OL+WFtuWugyDlm5vkuKrnu7Tluqbnu5/orqHljaDmr5RcclxuICog6K+V546p5YyF5L2T5LiK6ZmQIDUwMDAgS0JcclxuICovXHJcblxyXG5leHBvcnQgY29uc3QgUExBWUFCTEVfTElNSVRfS0IgPSA1MDAwO1xyXG5cclxuLyogPT09PT09PT09PT09PT09PT09PT0gc3VwZXItaHRtbCDmiZPljIXmqKHlnosgPT09PT09PT09PT09PT09PT09PT1cclxuICog5Lul5LiL5qih5Z6L5a+554Wn55yf5a6e5Lqn54mp77yIYnVpbGQvc3VwZXItaHRtbCDkuIvlkITmuKDpgZPnmoQgaHRtbCDljZXmlofku7bvvInpgJDmnaHnm67lj43mjqjmoKHlh4bvvIzor6/lt64gPCAwLjUl77yaXHJcbiAqIDEuIOS6jOi/m+WItui1hOa6kO+8iGJpbi9wbmcvanBnL21wMy90dGYvd2VicOKApu+8ieaJk+WMheaXtuiiq+i9rOaIkCBiYXNlNjQg5paH5pys5YaN6L+bIHppcO+8jFxyXG4gKiAgICBiYXNlNjQg5YWI6Iao6IOAIDQvMyDlho0gZGVmbGF0Ze+8jOacgOe7iOavlOebtOaOpSBkZWZsYXRlIOS6jOi/m+WItuWkpyAyJX4zJVxyXG4gKiAgICDigJTigJQg5pen5qih5Z6L5ryP5o6J6L+Z5LiA5q2l77yM5piv6aKE5Lyw5YGP5L2OIDMlIOeahOS4u+WboFxyXG4gKiAyLiDmlofmnKznsbvvvIhqcy9qc29uL2Nzcy9odG1s4oCm77yJ5Y6f5qC3IGRlZmxhdGVcclxuICogMy4gemlwIOavj+adoeW8gOmUgCDiiYgg5pys5Zyw5aS0IDMwQiArIOS4reWkruebruW9lSA0NkIgKyDmlofku7blkI3DlzLvvIjmnKzlnLDlpLTkuI7kuK3lpK7nm67lvZXlkITlrZjkuIDku73vvIlcclxuICogICAg5bCP5paH5Lu25Lya6KKr5ZCI5bm26L+bIF9fcmVzIOWNlea1geOAgeebruW9leadoeebruOAgeazqOWFpeeahCBAc3JjL2NjLmFkYXB0ZXIuanMg562J5p2C6aG55Zyo5q2k6aG55YaF5oq15raIXHJcbiAqIDQuIOaVtOWMhSBiYXNlNjTvvJo0ICogY2VpbCh6aXAvMylcclxuICogNS4gYmFzZTY0IOS5i+WklueahOaooeadvyArIOi/kOihjOaXtu+8iOa4oOmBkyBTREsg5YyF6KOF44CB5YaF6IGUIGluZGV4Lmh0bWwvc3R5bGUuY3Nz77yJ5a6e5rWLIDEwMH4xMDEuNSBLQu+8jOWPliAxMDUgS0Ig55WZ5L2Z6YePXHJcbiAqL1xyXG5jb25zdCBURVhUX0VYVCA9IG5ldyBTZXQoWydqcycsICdqc29uJywgJ2NzcycsICdodG1sJywgJ2h0bScsICd0eHQnLCAnbWFwJywgJ3htbCcsICdnbHRmJywgJ3N2ZyddKTtcclxuLy8g5ZCM57G75Yik5a6a77ya5Y+q5pyJ4oCc5p6E5bu65Lqn54mp57G75Z6LID09IOmhueebrua6kOaWh+S7tuexu+Wei+KAneaXtu+8jOabv+aNoua6kOaWh+S7tuaJjeaYr+WuieWFqOS4lOWPr+mAhueahFxyXG5jb25zdCBJTUFHRV9FWFQgPSBuZXcgU2V0KFsncG5nJywgJ2pwZycsICdqcGVnJywgJ3dlYnAnLCAnZ2lmJywgJ2JtcCcsICd0Z2EnLCAnaWNvJ10pO1xyXG5jb25zdCBBVURJT19FWFQgPSBuZXcgU2V0KFsnbXAzJywgJ3dhdicsICdvZ2cnLCAnbTRhJywgJ2FhYycsICdmbGFjJ10pO1xyXG5jb25zdCBQQUNLX0RFRkxBVEVfRkFDVE9SID0gMS4wMDU7ICAgLy8ganN6aXAocGFrbykg5rWB5byPIGRlZmxhdGUgKyBkYXRhVVJJIOWJjee8gOW4puadpeeahOmineWkluW8gOmUgFxyXG5jb25zdCBaSVBfRU5UUllfQkFTRSA9IDc2OyAgICAgICAgICAgLy8g5q+P5Liq5paH5Lu255qEIHppcCDnu5PmnoTlvIDplIDvvIjlrZfoioLvvIlcclxuY29uc3QgWklQX0VPQ0QgPSAyMjsgICAgICAgICAgICAgICAgIC8vIOaVtOWMhSBFT0NEIOiusOW9lVxyXG5jb25zdCBIVE1MX1JVTlRJTUVfS0IgPSAxMDU7ICAgICAgICAgLy8gYmFzZTY0IOS5i+WklueahOi/kOihjOaXti/mqKHmnb/lvIDplIBcclxuXHJcbmV4cG9ydCBpbnRlcmZhY2UgUGllRGF0YUl0ZW0ge1xyXG4gICAga2V5OiBzdHJpbmc7ICAgICAgICAvLyBtb2RlbCB8IGltYWdlIHwganNvbiB8IG90aGVyXHJcbiAgICBsYWJlbDogc3RyaW5nOyAgICAgIC8vIOaYvuekuuWQjVxyXG4gICAgc2l6ZTogbnVtYmVyOyAgICAgICAvLyDlrZfoioJcclxuICAgIHJhd1NpemU6IG51bWJlcjsgICAgLy8g5omT5YyF5YmN5Y6f5aeL5a2X6IqCXHJcbiAgICBwZXJjZW50OiBudW1iZXI7ICAgIC8vIOeZvuWIhuavlCAoMH4xMDApXHJcbiAgICBjb2xvcjogc3RyaW5nOyAgICAgIC8vIOmlvOWbvuminOiJslxyXG59XHJcblxyXG5leHBvcnQgaW50ZXJmYWNlIFN1cGVySHRtbFByb2R1Y3Qge1xyXG4gICAgc2l6ZUtCOiBudW1iZXI7ICAgICAvLyDljZXmlofku7bkuqfniankvZPnp68gKEtCKVxyXG4gICAgcmVsUGF0aDogc3RyaW5nOyAgICAvLyDnm7jlr7npobnnm67ot6/lvoRcclxuICAgIGNvdW50OiBudW1iZXI7ICAgICAgLy8g5Y+C5LiO57uf6K6h55qE5rig6YGT5Lqn54mp5pWwXHJcbiAgICBza2lwcGVkOiBudW1iZXI7ICAgIC8vIOiiq+WJlOmZpOeahOW8guW4uOS6p+eJqeaVsO+8iOacquWOi+e8qeiwg+ivleeJiOetie+8iVxyXG59XHJcblxyXG5leHBvcnQgaW50ZXJmYWNlIFBsYXlhYmxlQW5hbHlzaXNSZXN1bHQge1xyXG4gICAgYnVpbGREaXI6IHN0cmluZztcclxuICAgIGZpbGVDb3VudDogbnVtYmVyO1xyXG4gICAgdG90YWxTaXplOiBudW1iZXI7ICAgICAgICAgIC8vIOWtl+iKglxyXG4gICAgdG90YWxLQjogbnVtYmVyO1xyXG4gICAgZXN0aW1hdGVkS0I6IG51bWJlcjsgICAgICAgIC8vIHppcCDljovnvKnlkI7kvZPnp68gKEtCKVxyXG4gICAgc3VwZXJIdG1sS0I6IG51bWJlcjsgICAgICAgIC8vIHN1cGVyLWh0bWwg5Y2V5paH5Lu25YyF5L2TIChLQinvvIzmnInnnJ/lrp7kuqfnianml7bkuLrlrp7mtYvlgLxcclxuICAgIHN1cGVySHRtbE1vZGVsS0I6IG51bWJlcjsgICAvLyDmqKHlnovpooTkvLAgKEtCKe+8jOWni+e7iOe7meWHulxyXG4gICAgc3VwZXJIdG1sTWVhc3VyZWQ6IGJvb2xlYW47IC8vIOaYr+WQpuadpeiHquecn+WunuS6p+eJqeWunua1i1xyXG4gICAgc3VwZXJIdG1sU291cmNlOiBzdHJpbmc7ICAgIC8vIOWunua1i+adpea6kOaWh+S7tu+8iOebuOWvuemhueebrui3r+W+hO+8iVxyXG4gICAgc3VwZXJIdG1sQ2hhbm5lbHM6IG51bWJlcjsgIC8vIOWunua1i+imhueblueahOa4oOmBk+S6p+eJqeaVsFxyXG4gICAgc3VwZXJIdG1sU2tpcHBlZDogbnVtYmVyOyAgIC8vIOWunua1i+aXtuWJlOmZpOeahOS6p+eJqeaVsFxyXG4gICAganNvblJhd1NpemU6IG51bWJlcjsgICAgICAgIC8vIEpTT04g5Y6f5aeL5oC75aSn5bCPICjlrZfoioIpXHJcbiAgICBqc29uQ29tcHJlc3NlZFNpemU6IG51bWJlcjsgLy8gSlNPTiDmlbTkvZPljovnvKnlkI7lpKflsI8gKOWtl+iKgilcclxuICAgIGltYWdlV2VicENvdW50OiBudW1iZXI7ICAgICAvLyDmnoTlu7rkuqfniankuK3lhoXlrrnlt7LmmK8gV2ViUCDnmoTlm77niYfmlbDvvIjlr7zlh7rmnJ/oh6rliqjovazmjaLnlJ/mlYjvvIlcclxuICAgIGltYWdlUG5nQ29udGVudENvdW50OiBudW1iZXI7IC8vIOWGheWuueS7jeaYryBwbmcvanBnIOeahOWbvueJh+aVsO+8iOWinumHj+aehOW7uumBl+eVmeaWh+S7tu+8iVxyXG4gICAgbGltaXRLQjogbnVtYmVyOyAgICAgICAgICAgIC8vIDUwMDBcclxuICAgIHVuZGVyTGltaXQ6IGJvb2xlYW47XHJcbiAgICBwaWU6IFBpZURhdGFJdGVtW107XHJcbiAgICBtb2RlbEZpbGVzOiBCdWlsZEZpbGVbXTtcclxuICAgIGltYWdlRmlsZXM6IEJ1aWxkRmlsZVtdO1xyXG4gICAgYXVkaW9GaWxlczogQnVpbGRGaWxlW107XHJcbiAgICBqc29uRmlsZXM6IEJ1aWxkRmlsZVtdO1xyXG4gICAgZm9udEZpbGVzOiBCdWlsZEZpbGVbXTtcclxufVxyXG5cclxuY29uc3QgQ0FURUdPUllfTUVUQTogUmVjb3JkPHN0cmluZywgeyBsYWJlbDogc3RyaW5nOyBjb2xvcjogc3RyaW5nIH0+ID0ge1xyXG4gICAgbW9kZWw6IHsgbGFiZWw6ICfmqKHlnosnLCBjb2xvcjogJyM1YjhmZjknIH0sXHJcbiAgICBpbWFnZTogeyBsYWJlbDogJ+WbvueJhycsIGNvbG9yOiAnIzVhZDhhNicgfSxcclxuICAgIGF1ZGlvOiB7IGxhYmVsOiAn6Z+z5LmQJywgY29sb3I6ICcjZmY5ZDRkJyB9LFxyXG4gICAganNvbjogeyBsYWJlbDogJ0pTT04vSlMnLCBjb2xvcjogJyNmNmJkMTYnIH0sXHJcbiAgICBmb250OiB7IGxhYmVsOiAn5a2X5L2TJywgY29sb3I6ICcjOTI3MGNhJyB9LFxyXG59O1xyXG5cclxuZnVuY3Rpb24gc29ydEJ5U2l6ZShmaWxlczogQnVpbGRGaWxlW10pOiBCdWlsZEZpbGVbXSB7XHJcbiAgICByZXR1cm4gWy4uLmZpbGVzXS5zb3J0KChhLCBiKSA9PiBiLnNpemUgLSBhLnNpemUpO1xyXG59XHJcblxyXG4vKipcclxuICog5Zu+54mH5YaF5a6555yf5a6e5qC85byP5qOA5rWL77yI5Y+q6K+75paH5Lu25aS06a2U5pWw77yJ77yaXHJcbiAqIOWvvOWHuuacnyBzdXBlci1odG1sIOS8muaKiiBwbmcvanBnIOeahOOAjOWGheWuueOAjei9rOaIkCBXZWJQIOS9huS/neeVmeWOn+aJqeWxleWQje+8jFxyXG4gKiDliIbmnpDml7bnlKjlhoXlrrnprZTmlbDljLrliIbvvIzpgb/lhY3mioogV2ViUCDlvZMgUE5HIOe7n+iuoS/lu7rorq7ljovnvKlcclxuICovXHJcbmZ1bmN0aW9uIGRldGVjdEFjdHVhbEltYWdlRXh0KGJ1ZjogQnVmZmVyLCBmYWxsYmFja0V4dDogc3RyaW5nKTogc3RyaW5nIHtcclxuICAgIGlmIChidWYgJiYgYnVmLmxlbmd0aCA+IDEyKSB7XHJcbiAgICAgICAgaWYgKGJ1Zi50b1N0cmluZygnYXNjaWknLCAwLCA0KSA9PT0gJ1JJRkYnICYmIGJ1Zi50b1N0cmluZygnYXNjaWknLCA4LCAxMikgPT09ICdXRUJQJykgcmV0dXJuICd3ZWJwJztcclxuICAgICAgICBpZiAoYnVmWzBdID09PSAweDg5ICYmIGJ1ZlsxXSA9PT0gMHg1MCAmJiBidWZbMl0gPT09IDB4NEUgJiYgYnVmWzNdID09PSAweDQ3KSByZXR1cm4gJ3BuZyc7XHJcbiAgICAgICAgaWYgKGJ1ZlswXSA9PT0gMHhGRiAmJiBidWZbMV0gPT09IDB4RDgpIHJldHVybiAnanBnJztcclxuICAgIH1cclxuICAgIHJldHVybiBmYWxsYmFja0V4dDtcclxufVxyXG5cclxuLyoqXHJcbiAqIOiuqeWHuuS4gOasoeS6i+S7tuW+queOr+OAglxyXG4gKiBydW5BbmFseXNpcyDlhoXpg6jlhajmmK/lkIzmraXph43mtLvvvIjpgY3ljobnm67lvZUgLyByZWFkRmlsZVN5bmMgLyBkZWZsYXRl77yJ77yMXHJcbiAqIOS4jeS4u+WKqOS6pOi/mOaOp+WItuadg+eahOivnea1j+iniOWZqOaXoOazlemHjee7mO+8jOi/m+W6puadoeS8muKAnOWNoeWcqCAwJeKAneOAglxyXG4gKi9cclxuZnVuY3Rpb24gdGljaygpOiBQcm9taXNlPHZvaWQ+IHtcclxuICAgIHJldHVybiBuZXcgUHJvbWlzZShyZXNvbHZlID0+IHNldFRpbWVvdXQocmVzb2x2ZSwgMCkpO1xyXG59XHJcblxyXG4vKipcclxuICog5a6e5rWLIGJ1aWxkL3N1cGVyLWh0bWwg5LiL55qE5Y2V5paH5Lu25Lqn54mp77yI55So5oi35bey57uP5a+85Ye66L+H5bCx55u05o6l6YeP55yf5a6e5L2T56ev77yM5q+U5Lu75L2V5qih5Z6L6YO95YeG77yJXHJcbiAqIC0g5Y+q6YeH5L+hIG10aW1lIOS4jeaXqeS6jiB3ZWItbW9iaWxlIOaehOW7uuS6p+eJqeeahOaWh+S7tu+8jOmBv+WFjeaLv+WIsOS4iuS4gOasoeaehOW7uueahOaXp+S6p+eJqVxyXG4gKiAtIOWPquWPliAuaHRtbO+8iC56aXAg5piv5pW05YyF5YaN5Y6L5LiA6YGN55qE5Y+m5LiA56eN5Lqk5LuY5qC85byP77yM5LiN6YCC55So5LqO5Y2V5paH5Lu25YyF5L2T5Yik5a6a77yJXHJcbiAqIC0g5YmU6Zmk5L2T56ev6L+c6LaF5qih5Z6L6aKE5Lyw55qE6LCD6K+V5Lqn54mp77yI5aaCIGNvbW1vbiDmnKrljovnvKnniYjvvInvvIzliankuIvnmoTlj5bmnIDlpKflgLxcclxuICovXHJcbmZ1bmN0aW9uIG1lYXN1cmVTdXBlckh0bWxQcm9kdWN0cyhwcm9qZWN0UGF0aDogc3RyaW5nLCBuZXdlclRoYW5NczogbnVtYmVyLCBtb2RlbEtCOiBudW1iZXIpOiBTdXBlckh0bWxQcm9kdWN0IHwgbnVsbCB7XHJcbiAgICBjb25zdCByb290ID0gam9pbihwcm9qZWN0UGF0aCwgJ2J1aWxkJywgJ3N1cGVyLWh0bWwnKTtcclxuICAgIGlmICghZXhpc3RzU3luYyhyb290KSkgcmV0dXJuIG51bGw7XHJcblxyXG4gICAgY29uc3QgcHJvZHVjdHM6IHsgc2l6ZTogbnVtYmVyOyBmaWxlOiBzdHJpbmcgfVtdID0gW107XHJcblxyXG4gICAgZnVuY3Rpb24gd2FsayhkaXI6IHN0cmluZykge1xyXG4gICAgICAgIGxldCBlbnRyaWVzOiBzdHJpbmdbXTtcclxuICAgICAgICB0cnkge1xyXG4gICAgICAgICAgICBlbnRyaWVzID0gcmVhZGRpclN5bmMoZGlyKTtcclxuICAgICAgICB9IGNhdGNoIHtcclxuICAgICAgICAgICAgcmV0dXJuO1xyXG4gICAgICAgIH1cclxuICAgICAgICBmb3IgKGNvbnN0IGVudHJ5IG9mIGVudHJpZXMpIHtcclxuICAgICAgICAgICAgY29uc3QgZnVsbCA9IGpvaW4oZGlyLCBlbnRyeSk7XHJcbiAgICAgICAgICAgIGxldCBzdDtcclxuICAgICAgICAgICAgdHJ5IHtcclxuICAgICAgICAgICAgICAgIHN0ID0gc3RhdFN5bmMoZnVsbCk7XHJcbiAgICAgICAgICAgIH0gY2F0Y2gge1xyXG4gICAgICAgICAgICAgICAgY29udGludWU7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgaWYgKHN0LmlzRGlyZWN0b3J5KCkpIHtcclxuICAgICAgICAgICAgICAgIHdhbGsoZnVsbCk7XHJcbiAgICAgICAgICAgIH0gZWxzZSBpZiAoL1xcLmh0bWwkL2kudGVzdChlbnRyeSkpIHtcclxuICAgICAgICAgICAgICAgIC8vIOWFgeiuuCAxIOWIhumSn+WGheeahOaXtumSn+ivr+W3rlxyXG4gICAgICAgICAgICAgICAgaWYgKHN0Lm10aW1lTXMgKyA2MDAwMCA8IG5ld2VyVGhhbk1zKSBjb250aW51ZTtcclxuICAgICAgICAgICAgICAgIHByb2R1Y3RzLnB1c2goeyBzaXplOiBzdC5zaXplLCBmaWxlOiByZWxhdGl2ZShwcm9qZWN0UGF0aCwgZnVsbCkgfSk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICB9XHJcbiAgICB9XHJcblxyXG4gICAgd2Fsayhyb290KTtcclxuICAgIGlmIChwcm9kdWN0cy5sZW5ndGggPT09IDApIHJldHVybiBudWxsO1xyXG5cclxuICAgIC8vIOacquWOi+e8qeiwg+ivleeJiOS6p+eJqe+8iGNvbW1vbiDnrYnpnZ4gbWluaWZpZWQg54mI5pys77yJ5Lya5piO5pi+5aSn5LqO55yf5a6e5Lqk5LuY5L2T56ev77yM5oyJ5qih5Z6L6aKE5Lyw5YmU56a7XHJcbiAgICBjb25zdCBjZWlsaW5nID0gbW9kZWxLQiAqIDEwMjQgKiAxLjM1O1xyXG4gICAgY29uc3QgdmFsaWQgPSBwcm9kdWN0cy5maWx0ZXIocCA9PiBwLnNpemUgPD0gY2VpbGluZyk7XHJcbiAgICBjb25zdCBza2lwcGVkID0gcHJvZHVjdHMubGVuZ3RoIC0gdmFsaWQubGVuZ3RoO1xyXG4gICAgY29uc3QgcG9vbCA9IHZhbGlkLmxlbmd0aCA+IDAgPyB2YWxpZCA6IHByb2R1Y3RzO1xyXG4gICAgbGV0IGJlc3QgPSBwb29sWzBdO1xyXG4gICAgZm9yIChjb25zdCBwIG9mIHBvb2wpIHtcclxuICAgICAgICBpZiAocC5zaXplID4gYmVzdC5zaXplKSBiZXN0ID0gcDtcclxuICAgIH1cclxuICAgIHJldHVybiB7IHNpemVLQjogYmVzdC5zaXplIC8gMTAyNCwgcmVsUGF0aDogYmVzdC5maWxlLCBjb3VudDogcG9vbC5sZW5ndGgsIHNraXBwZWQgfTtcclxufVxyXG5cclxuLyoqXHJcbiAqIOaJp+ihjOWIhuaekO+8iOWPquaJq+aPjyBidWlsZC93ZWItbW9iaWxlKiDnm67lvZXvvIlcclxuICovXHJcbmV4cG9ydCBhc3luYyBmdW5jdGlvbiBydW5BbmFseXNpcyhcclxuICAgIHByb2plY3RQYXRoOiBzdHJpbmcsXHJcbiAgICBvblByb2dyZXNzPzogKHRhc2s6IHN0cmluZywgcHJvZ3Jlc3M6IG51bWJlcikgPT4gdm9pZFxyXG4pOiBQcm9taXNlPFBsYXlhYmxlQW5hbHlzaXNSZXN1bHQ+IHtcclxuICAgIGNvbnN0IHN0YXJ0VGltZSA9IERhdGUubm93KCk7XHJcbiAgICBjb25zdCBwcm9ncmVzcyA9ICh0YXNrOiBzdHJpbmcsIHA6IG51bWJlcikgPT4geyBpZiAob25Qcm9ncmVzcykgb25Qcm9ncmVzcyh0YXNrLCBwKTsgfTtcclxuXHJcbiAgICAvLyAxLiDmiavmj48gd2ViLW1vYmlsZSDmnoTlu7rkuqfnianvvIjkuI3lrZjlnKjkvJrmipvlh7rlvILluLjvvIzmj5DnpLrlhYjmnoTlu7rvvIlcclxuICAgIHByb2dyZXNzKCfmiavmj4/mnoTlu7rkuqfniaknLCA4KTtcclxuICAgIGF3YWl0IHRpY2soKTtcclxuICAgIGNvbnN0IHNjYW4gPSBzY2FuV2ViTW9iaWxlQnVpbGQocHJvamVjdFBhdGgpO1xyXG5cclxuICAgIC8vIDIuIOW7uueriyB1dWlkIOKGkiDmupDot6/lvoTmmKDlsITvvIzmiormnoTlu7rkuqfnianlrprkvY3lm57pobnnm67otYTmupDvvIjot6/lvoQv5a6a5L2NL+abv+aNoumDveWfuuS6jumhueebrua6kOaWh+S7tu+8iVxyXG4gICAgcHJvZ3Jlc3MoJ+W7uueri+a6kOi3r+W+hOaYoOWwhCcsIDIwKTtcclxuICAgIGF3YWl0IHRpY2soKTtcclxuICAgIGNvbnN0IHV1aWRNYXAgPSBidWlsZFByb2plY3RVdWlkTWFwKHByb2plY3RQYXRoKTtcclxuICAgIGNvbnN0IFVVSURfUkUgPSAvWzAtOWEtZl17OH0tWzAtOWEtZl17NH0tWzAtOWEtZl17NH0tWzAtOWEtZl17NH0tWzAtOWEtZl17MTJ9L2k7XHJcbiAgICBjb25zdCBwYXRoUHJlZml4ID0gcHJvamVjdFBhdGgucmVwbGFjZSgvXFxcXC9nLCAnLycpO1xyXG4gICAgbGV0IG1hcHBlZENvdW50ID0gMDtcclxuICAgIGxldCBzdWJBc3NldENvdW50ID0gMDtcclxuICAgIGZvciAobGV0IGZpID0gMDsgZmkgPCBzY2FuLmZpbGVzLmxlbmd0aDsgZmkrKykge1xyXG4gICAgICAgIGNvbnN0IGYgPSBzY2FuLmZpbGVzW2ZpXTtcclxuICAgICAgICAvLyDmr48gNDAg5Liq5paH5Lu25Lqk6L+Y5LiA5qyh5o6n5Yi25p2D77yM6K6p6L+b5bqm5p2h6IO96YeN57uYXHJcbiAgICAgICAgaWYgKGZpICUgNDAgPT09IDApIHtcclxuICAgICAgICAgICAgcHJvZ3Jlc3MoJ+W7uueri+a6kOi3r+W+hOaYoOWwhCcsIDIwICsgKGZpIC8gTWF0aC5tYXgoc2Nhbi5maWxlcy5sZW5ndGgsIDEpKSAqIDEwKTtcclxuICAgICAgICAgICAgYXdhaXQgdGljaygpO1xyXG4gICAgICAgIH1cclxuICAgICAgICBmLnByb2plY3RQYXRoID0gJyc7XHJcbiAgICAgICAgZi5wcm9qZWN0UmVsUGF0aCA9ICcnO1xyXG4gICAgICAgIGYucmVwbGFjZWFibGUgPSBmYWxzZTtcclxuICAgICAgICBmLnJlcGxhY2VOb3RlID0gJ+acquiDveaYoOWwhOWbnumhueebrua6kOi1hOa6kO+8jOWPquiDveWkhOeQhiBhc3NldHMg5LiL55qE5rqQ5paH5Lu2JztcclxuICAgICAgICBjb25zdCBtID0gKGYubmFtZSArICcgJyArIGYucGF0aCkubWF0Y2goVVVJRF9SRSk7XHJcbiAgICAgICAgaWYgKG0gJiYgdXVpZE1hcFttWzBdXSkge1xyXG4gICAgICAgICAgICBmLnByb2plY3RQYXRoID0gdXVpZE1hcFttWzBdXTtcclxuICAgICAgICAgICAgZi5wcm9qZWN0UmVsUGF0aCA9IHV1aWRNYXBbbVswXV0ucmVwbGFjZSgvXFxcXC9nLCAnLycpLnJlcGxhY2UocGF0aFByZWZpeCArICcvJywgJycpO1xyXG4gICAgICAgICAgICBtYXBwZWRDb3VudCsrO1xyXG5cclxuICAgICAgICAgICAgLy8g5a2Q6LWE5Lqn77yIdXVpZEBzdWJJZO+8ieS8muaYoOWwhOWIsOeItui1hOS6p++8muWmgiBGQlgg5YaF5bWM6LS05Zu+5p6E5bu65ZCO5pivIHh4eEA3ZjJkNC5wbmfvvIxcclxuICAgICAgICAgICAgLy8g5rqQ5Y205pivIC5mYngg4oCU4oCUIOaLv+Wug+W9k+WOi+e8qeebruagh+S8muaKiuaooeWei+WGmeWdj++8jOaJgOS7peimgeaxguS6p+eJqeS4jua6kOWQjOexu+Wei+aJjeWFgeiuuOabv+aNolxyXG4gICAgICAgICAgICBjb25zdCBzcmNFeHQgPSBleHRuYW1lKGYucHJvamVjdFBhdGgpLnNsaWNlKDEpLnRvTG93ZXJDYXNlKCk7XHJcbiAgICAgICAgICAgIGNvbnN0IHNhbWVLaW5kID0gZi5leHQgPT09IHNyY0V4dFxyXG4gICAgICAgICAgICAgICAgfHwgKElNQUdFX0VYVC5oYXMoZi5leHQpICYmIElNQUdFX0VYVC5oYXMoc3JjRXh0KSlcclxuICAgICAgICAgICAgICAgIHx8IChBVURJT19FWFQuaGFzKGYuZXh0KSAmJiBBVURJT19FWFQuaGFzKHNyY0V4dCkpO1xyXG4gICAgICAgICAgICBpZiAoc2FtZUtpbmQpIHtcclxuICAgICAgICAgICAgICAgIGYucmVwbGFjZWFibGUgPSB0cnVlO1xyXG4gICAgICAgICAgICAgICAgZi5yZXBsYWNlTm90ZSA9ICcnO1xyXG4gICAgICAgICAgICB9IGVsc2Uge1xyXG4gICAgICAgICAgICAgICAgZi5yZXBsYWNlTm90ZSA9ICfmnoTlu7rkuqfnianmmK8gLicgKyBmLmV4dCArICfvvIzmmKDlsITliLDnmoTmupDmlofku7bmmK8gLicgKyAoc3JjRXh0IHx8ICc/JylcclxuICAgICAgICAgICAgICAgICAgICArICfvvIjlrZDotYTkuqcv5YaF5bWM6LWE5rqQ77yM5aaCIEZCWCDlhoXltYzotLTlm77vvInvvIzkuI3og73lsLHlnLDmm7/mjaInO1xyXG4gICAgICAgICAgICAgICAgc3ViQXNzZXRDb3VudCsrO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG4gICAgY29uc29sZS5sb2coYFtSZXNvdXJjZUFuYWx5emVyXSDmupDot6/lvoTmmKDlsIQ6ICR7bWFwcGVkQ291bnR9LyR7c2Nhbi5maWxlcy5sZW5ndGh9IOS4quaWh+S7tuW3suWumuS9jeWIsOmhueebrui1hOa6kCR7c3ViQXNzZXRDb3VudCA/ICcsIOWFtuS4rSAnICsgc3ViQXNzZXRDb3VudCArICcg5Liq5Li65a2Q6LWE5Lqn77yI5LiN5Y+v5bCx5Zyw5pu/5o2i77yJJyA6ICcnfWApO1xyXG5cclxuICAgIC8vIDQuIOeUqOa6kOaWh+S7tui3r+W+hOmHjeaWsOino+aekOaooeWei+WHoOS9leS/oeaBr++8iOmhtueCueaVsC/pnaLmlbDvvIlcclxuICAgIC8vICAgIOWOn+WboO+8mmJ1aWxkL3dlYi1tb2JpbGUg5Lit5qih5Z6L5pivIC5iaW4g5qC85byP77yMcGFyc2VNb2RlbEdlb21ldHJ5IOWPquaUr+aMgSAuZmJ4Ly5nbHRmLy5nbGJcclxuICAgIC8vICAgIOmAmui/hyB1dWlkIOaYoOWwhOWPjeafpeWIsOWOn+WniyAuZmJ4Ly5nbHRmIOi3r+W+hOWQju+8jOWGjeeUqCBwYXJzZU1vZGVsR2VvbWV0cnkg6Kej5p6QXHJcbiAgICAvLyAgICDlr7nkuo4gLmZieCDmlofku7bvvIzkvJjlhYjku44gLm1ldGEg5paH5Lu255qEIHN1Yk1ldGFzIOS4reivu+WPliBnbHRmLW1lc2gg55qEIHRyaWFuZ2xlQ291bnRcclxuICAgIHByb2dyZXNzKCfop6PmnpDmqKHlnovlh6DkvZXkv6Hmga8nLCAzMik7XHJcbiAgICBhd2FpdCB0aWNrKCk7XHJcbiAgICBsZXQgZ2VvUGFyc2VkQ291bnQgPSAwO1xyXG4gICAgbGV0IG1vZGVsRmlsZUNvdW50ID0gMDtcclxuICAgIGZvciAobGV0IGZpID0gMDsgZmkgPCBzY2FuLmZpbGVzLmxlbmd0aDsgZmkrKykge1xyXG4gICAgICAgIGNvbnN0IGYgPSBzY2FuLmZpbGVzW2ZpXTtcclxuICAgICAgICAvLyDmqKHlnovop6PmnpDvvIjor7sgLm1ldGEgLyDop6PmnpAgZmJ477yJ6L6D5oWi77yM5a6a5pyf5Lqk6L+Y5o6n5Yi25p2D5bm25o6o6L+b6L+b5bqmXHJcbiAgICAgICAgaWYgKGZpICUgMjAgPT09IDApIHtcclxuICAgICAgICAgICAgcHJvZ3Jlc3MoJ+ino+aekOaooeWei+WHoOS9leS/oeaBrycsIDMyICsgKGZpIC8gTWF0aC5tYXgoc2Nhbi5maWxlcy5sZW5ndGgsIDEpKSAqIDEzKTtcclxuICAgICAgICAgICAgYXdhaXQgdGljaygpO1xyXG4gICAgICAgIH1cclxuICAgICAgICBpZiAoZi5jYXRlZ29yeSAhPT0gJ21vZGVsJykgY29udGludWU7XHJcbiAgICAgICAgbW9kZWxGaWxlQ291bnQrKztcclxuICAgICAgICBjb25zb2xlLmxvZyhgW1Jlc291cmNlU2Nhbm5lcl0gW0RFQlVHXSDmqKHlnovmlofku7YgJHtmLm5hbWV9OiBwcm9qZWN0UGF0aD0nJHtmLnByb2plY3RQYXRofScsIGV4dD0ke2YuZXh0fSwgcHJvamVjdFJlbFBhdGg9JyR7Zi5wcm9qZWN0UmVsUGF0aH0nYCk7XHJcbiAgICAgICAgaWYgKCFmLnByb2plY3RQYXRoIHx8ICFleGlzdHNTeW5jKGYucHJvamVjdFBhdGgpKSB7XHJcbiAgICAgICAgICAgIGNvbnNvbGUubG9nKGBbUmVzb3VyY2VTY2FubmVyXSBbREVCVUddIOKaoO+4jyAke2YubmFtZX0g6Lez6L+H77yacHJvamVjdFBhdGgg5Li656m65oiW5paH5Lu25LiN5a2Y5ZyoYCk7XHJcbiAgICAgICAgICAgIGNvbnRpbnVlO1xyXG4gICAgICAgIH1cclxuICAgICAgICAvLyDlj6rlpITnkIYgLmZieC8uZ2x0Zi8uZ2xiIOa6kOaWh+S7tu+8jOi3s+i/hyAuYmluIOWtkOi1hOS6p1xyXG4gICAgICAgIGNvbnN0IHNyY0V4dCA9IGV4dG5hbWUoZi5wcm9qZWN0UGF0aCkuc2xpY2UoMSkudG9Mb3dlckNhc2UoKTtcclxuICAgICAgICBpZiAoIVsnZmJ4JywgJ2dsdGYnLCAnZ2xiJ10uaW5jbHVkZXMoc3JjRXh0KSkge1xyXG4gICAgICAgICAgICBjb25zb2xlLmxvZyhgW1Jlc291cmNlU2Nhbm5lcl0gW0RFQlVHXSDimqDvuI8gJHtmLm5hbWV9IOi3s+i/h++8mua6kOaWh+S7tuaYryAuJHtzcmNFeHR977yM5LiN5piv5qih5Z6L5rqQ5paH5Lu2YCk7XHJcbiAgICAgICAgICAgIGNvbnRpbnVlO1xyXG4gICAgICAgIH1cclxuICAgIFxyXG4gICAgICAgIGxldCBnZW9JbmZvID0gbnVsbDtcclxuICAgIFxyXG4gICAgICAgIC8vIOS8mOWFiOS7jiAubWV0YSDmlofku7bor7vlj5blh6DkvZXkv6Hmga/vvIguZmJ4IOaWh+S7tu+8iVxyXG4gICAgICAgIGlmIChzcmNFeHQgPT09ICdmYngnKSB7XHJcbiAgICAgICAgICAgIGNvbnN0IG1ldGFQYXRoID0gZi5wcm9qZWN0UGF0aCArICcubWV0YSc7XHJcbiAgICAgICAgICAgIGlmIChleGlzdHNTeW5jKG1ldGFQYXRoKSkge1xyXG4gICAgICAgICAgICAgICAgdHJ5IHtcclxuICAgICAgICAgICAgICAgICAgICBjb25zdCBtZXRhID0gSlNPTi5wYXJzZShyZWFkRmlsZVN5bmMobWV0YVBhdGgsICd1dGYtOCcpKTtcclxuICAgICAgICAgICAgICAgICAgICBjb25zdCBzdWJNZXRhcyA9IChtZXRhLnN1Yk1ldGFzIGFzIFJlY29yZDxzdHJpbmcsIGFueT4pIHx8IHt9O1xyXG5cclxuICAgICAgICAgICAgICAgICAgICAvLyDku44gLmJpbiDmlofku7blkI3kuK3mj5Dlj5Ygc3ViSWTvvIjlpoIgZDBjNWZhOTQuLi5AZTFmNzAuYmluIOKGkiBlMWY3MO+8iVxyXG4gICAgICAgICAgICAgICAgICAgIGNvbnN0IHN1YklkTWF0Y2ggPSBmLm5hbWUubWF0Y2goL0AoW2EtZjAtOV0rKVxcLmJpbiQvaSk7XHJcbiAgICAgICAgICAgICAgICAgICAgY29uc3Qgc3ViSWQgPSBzdWJJZE1hdGNoID8gc3ViSWRNYXRjaFsxXSA6IG51bGw7XHJcblxyXG4gICAgICAgICAgICAgICAgICAgIGlmIChzdWJJZCAmJiBzdWJNZXRhc1tzdWJJZF0pIHtcclxuICAgICAgICAgICAgICAgICAgICAgICAgLy8g5Y2V5Liq5a2Q572R5qC877ya5Y+q5pi+56S66K+l5a2Q572R5qC855qE6Z2i5pWw77yI5LiO5bGe5oCn5qOA5p+l5Zmo5LiA6Ie077yJXHJcbiAgICAgICAgICAgICAgICAgICAgICAgIGNvbnN0IHN1Yk1ldGEgPSBzdWJNZXRhc1tzdWJJZF07XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIGlmIChzdWJNZXRhLmltcG9ydGVyID09PSAnZ2x0Zi1tZXNoJyAmJiBzdWJNZXRhLnVzZXJEYXRhKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICBjb25zdCB0cmlhbmdsZUNvdW50ID0gc3ViTWV0YS51c2VyRGF0YS50cmlhbmdsZUNvdW50IHx8IDA7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICBnZW9JbmZvID0ge1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIHZlcnRpY2VzOiAwLFxyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIHRyaWFuZ2xlczogdHJpYW5nbGVDb3VudCxcclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICBtZXNoZXM6IFt7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIG5hbWU6IHN1Yk1ldGEubmFtZSB8fCBgbWVzaC0ke3N1YklkfWAsXHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIHZlcnRpY2VzOiAwLFxyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICB0cmlhbmdsZXM6IHRyaWFuZ2xlQ291bnQsXHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgfV0sXHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICB9O1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgY29uc29sZS5sb2coYFtSZXNvdXJjZVNjYW5uZXJdIFtERUJVR10g5LuOIC5tZXRhIOivu+WPliAke2YubmFtZX0gKHN1YklkPSR7c3ViSWR9KTogdHJpYW5nbGVzPSR7dHJpYW5nbGVDb3VudH1gKTtcclxuICAgICAgICAgICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAgICAgICAgIH0gZWxzZSB7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIC8vIOaXoCBzdWJJZCDmiJbmib7kuI3liLDlr7nlupTmnaHnm67vvJrntK/liqDmiYDmnInlrZDnvZHmoLznmoTpnaLmlbDvvIjmlbTkuKrmqKHlnovvvIlcclxuICAgICAgICAgICAgICAgICAgICAgICAgbGV0IHRvdGFsVHJpYW5nbGVzID0gMDtcclxuICAgICAgICAgICAgICAgICAgICAgICAgY29uc3QgbWVzaGVzOiB7IG5hbWU6IHN0cmluZzsgdmVydGljZXM6IG51bWJlcjsgdHJpYW5nbGVzOiBudW1iZXIgfVtdID0gW107XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIGZvciAoY29uc3QgW2lkLCBzdWJNZXRhXSBvZiBPYmplY3QuZW50cmllcyhzdWJNZXRhcykpIHtcclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgIGlmIChzdWJNZXRhLmltcG9ydGVyID09PSAnZ2x0Zi1tZXNoJyAmJiBzdWJNZXRhLnVzZXJEYXRhKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgY29uc3QgdHJpYW5nbGVDb3VudCA9IHN1Yk1ldGEudXNlckRhdGEudHJpYW5nbGVDb3VudCB8fCAwO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIHRvdGFsVHJpYW5nbGVzICs9IHRyaWFuZ2xlQ291bnQ7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgbWVzaGVzLnB1c2goe1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICBuYW1lOiBzdWJNZXRhLm5hbWUgfHwgYG1lc2gtJHtpZH1gLFxyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICB2ZXJ0aWNlczogMCxcclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgdHJpYW5nbGVzOiB0cmlhbmdsZUNvdW50LFxyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIH0pO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIGlmICh0b3RhbFRyaWFuZ2xlcyA+IDApIHtcclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgIGdlb0luZm8gPSB7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgdmVydGljZXM6IDAsXHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgdHJpYW5nbGVzOiB0b3RhbFRyaWFuZ2xlcyxcclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICBtZXNoZXMsXHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICB9O1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgY29uc29sZS5sb2coYFtSZXNvdXJjZVNjYW5uZXJdIFtERUJVR10g5LuOIC5tZXRhIOivu+WPliAke2YubmFtZX0gKOWFqOaooeWeiyk6IHRyaWFuZ2xlcz0ke3RvdGFsVHJpYW5nbGVzfWApO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAgICAgfSBjYXRjaCAoZTogYW55KSB7XHJcbiAgICAgICAgICAgICAgICAgICAgY29uc29sZS5sb2coYFtSZXNvdXJjZVNjYW5uZXJdIFtERUJVR10g4pqg77iPICR7Zi5uYW1lfSDor7vlj5YgLm1ldGEg5byC5bi4OiAkeyhlICYmIGUubWVzc2FnZSkgfHwgZX1gKTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgfVxyXG4gICAgICAgIH1cclxuICAgIFxyXG4gICAgICAgIC8vIOWmguaenCAubWV0YSDmsqHor7vliLDvvIzlsJ3or5XnlKggcGFyc2VNb2RlbEdlb21ldHJ5IOino+aekOa6kOaWh+S7tu+8iC5nbHRmLy5nbGIg5oiW5paH5pysIC5mYnjvvIlcclxuICAgICAgICBpZiAoIWdlb0luZm8pIHtcclxuICAgICAgICAgICAgdHJ5IHtcclxuICAgICAgICAgICAgICAgIGdlb0luZm8gPSBwYXJzZU1vZGVsR2VvbWV0cnkoZi5wcm9qZWN0UGF0aCk7XHJcbiAgICAgICAgICAgIH0gY2F0Y2ggKGU6IGFueSkge1xyXG4gICAgICAgICAgICAgICAgY29uc29sZS5sb2coYFtSZXNvdXJjZVNjYW5uZXJdIFtERUJVR10g4pqg77iPICR7Zi5uYW1lfSBwYXJzZU1vZGVsR2VvbWV0cnkg5byC5bi4OiAkeyhlICYmIGUubWVzc2FnZSkgfHwgZX1gKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgIH1cclxuICAgIFxyXG4gICAgICAgIGlmIChnZW9JbmZvICYmIChnZW9JbmZvLnZlcnRpY2VzID4gMCB8fCBnZW9JbmZvLnRyaWFuZ2xlcyA+IDApKSB7XHJcbiAgICAgICAgICAgIGYuZ2VvbWV0cnlJbmZvID0gZ2VvSW5mbztcclxuICAgICAgICAgICAgZ2VvUGFyc2VkQ291bnQrKztcclxuICAgICAgICAgICAgY29uc29sZS5sb2coYFtSZXNvdXJjZVNjYW5uZXJdIOKchSDmqKHlnosgJHtmLm5hbWV9ICjmupA6ICR7Zi5wcm9qZWN0UGF0aH0pOiAke2Zvcm1hdEdlb21ldHJ5SW5mbyhnZW9JbmZvKX1gKTtcclxuICAgICAgICB9IGVsc2Uge1xyXG4gICAgICAgICAgICBjb25zb2xlLmxvZyhgW1Jlc291cmNlU2Nhbm5lcl0g4pqg77iPIOaooeWeiyAke2YubmFtZX0g5Yeg5L2V5L+h5oGv6Kej5p6Q5peg5pWw5o2uICjmupA6ICR7Zi5wcm9qZWN0UGF0aH0pYCk7XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG4gICAgY29uc29sZS5sb2coYFtSZXNvdXJjZUFuYWx5emVyXSDlh6DkvZXkv6Hmga/op6PmnpDlrozmiJDvvJoke2dlb1BhcnNlZENvdW50fS8ke21vZGVsRmlsZUNvdW50fSDkuKrmqKHlnotgKTtcclxuXHJcbiAgICAvLyAzLiBzdXBlci1odG1sIOaJk+WMheaooeaLn++8mumAkOaWh+S7tui1sOecn+WunuaJk+WMhea1geeoi++8iOS6jOi/m+WItui9rCBiYXNlNjQg4oaSIGRlZmxhdGUg4oaSIHppcCDmnaHnm67lvIDplIDvvIlcclxuICAgIC8vICAgIOi/meaYr+aVtOS4quaJq+aPj+acgOiAl+aXtueahOS4gOatpe+8jOi/m+W6puadoeS4u+imgemdoOWug+i3keWujCA0NSV+ODUlXHJcbiAgICBwcm9ncmVzcygn5Y6L57yp5rWL566X5LitJywgNDUpO1xyXG4gICAgYXdhaXQgdGljaygpO1xyXG4gICAgY29uc3QgcGFja2VkQnlDYXRlZ29yeTogUmVjb3JkPHN0cmluZywgbnVtYmVyPiA9IHt9O1xyXG4gICAgY29uc3QgcmF3QnlDYXRlZ29yeTogUmVjb3JkPHN0cmluZywgbnVtYmVyPiA9IHt9O1xyXG4gICAgY29uc3QganNvbkNodW5rczogQnVmZmVyW10gPSBbXTtcclxuICAgIGxldCBzaW1aaXBTaXplID0gMDtcclxuICAgIGxldCBqc29uUmF3U2l6ZSA9IDA7XHJcbiAgICBsZXQgYnVpbGRNVGltZU1zID0gMDtcclxuICAgIC8vIOWbvueJh+WGheWuueecn+WunuagvOW8j+e7n+iuoe+8mndlYnBDb250ZW50ID0g5omp5bGV5ZCNIHBuZy9qcGcg5L2G5YaF5a655bey5pivIFdlYlDvvIjlr7zlh7rmnJ/ovazmjaLnlJ/mlYjvvInvvJtcclxuICAgIC8vIHBuZ0NvbnRlbnQgPSDlhoXlrrnku43mmK8gcG5nL2pwZ++8iOWinumHj+aehOW7uumBl+eVmeaWh+S7tu+8jOi9rOaNouacquimhueblu+8iVxyXG4gICAgbGV0IGltYWdlV2VicENvdW50ID0gMDtcclxuICAgIGxldCBpbWFnZVBuZ0NvbnRlbnRDb3VudCA9IDA7XHJcbiAgICBjb25zdCBwYWNrVG90YWwgPSBzY2FuLmZpbGVzLmxlbmd0aDtcclxuICAgIGZvciAobGV0IGZpID0gMDsgZmkgPCBwYWNrVG90YWw7IGZpKyspIHtcclxuICAgICAgICBjb25zdCBmID0gc2Nhbi5maWxlc1tmaV07XHJcbiAgICAgICAgLy8g6YCQ5paH5Lu2IGRlZmxhdGXvvIzmr48gMTUg5Liq5Lqk6L+Y5LiA5qyh5o6n5Yi25p2D5bm25Yi35paw6L+b5bqmXHJcbiAgICAgICAgaWYgKGZpICUgMTUgPT09IDApIHtcclxuICAgICAgICAgICAgcHJvZ3Jlc3MoJ+WOi+e8qea1i+eul+S4rScsIDQ1ICsgKGZpIC8gTWF0aC5tYXgocGFja1RvdGFsLCAxKSkgKiA0MCk7XHJcbiAgICAgICAgICAgIGF3YWl0IHRpY2soKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgbGV0IGJ1ZjogQnVmZmVyO1xyXG4gICAgICAgIHRyeSB7XHJcbiAgICAgICAgICAgIGJ1ZiA9IHJlYWRGaWxlU3luYyhmLmZ1bGxQYXRoKTtcclxuICAgICAgICB9IGNhdGNoIChlKSB7XHJcbiAgICAgICAgICAgIGNvbnNvbGUud2FybignW1Jlc291cmNlQW5hbHl6ZXJdIOivu+WPluaehOW7uuS6p+eJqeWksei0pSwg5oyJ5Y6f5aeL5aSn5bCP5Lyw566XOicsIGYucGF0aCwgZSk7XHJcbiAgICAgICAgICAgIGJ1ZiA9IEJ1ZmZlci5hbGxvYyhmLnNpemUpO1xyXG4gICAgICAgIH1cclxuICAgICAgICB0cnkge1xyXG4gICAgICAgICAgICBidWlsZE1UaW1lTXMgPSBNYXRoLm1heChidWlsZE1UaW1lTXMsIHN0YXRTeW5jKGYuZnVsbFBhdGgpLm10aW1lTXMpO1xyXG4gICAgICAgIH0gY2F0Y2gge1xyXG4gICAgICAgICAgICAvLyDlv73nlaXljZXkuKrmlofku7bnmoQgc3RhdCDlpLHotKVcclxuICAgICAgICB9XHJcblxyXG4gICAgICAgIC8vIOWbvueJh+WGheWuueecn+WunuagvOW8j+ajgOa1i++8iOWvvOWHuuacnyBXZWJQIOi9rOaNouWQju+8jOaJqeWxleWQjeS4jeWPr+S/oe+8iVxyXG4gICAgICAgIGlmIChmLmNhdGVnb3J5ID09PSAnaW1hZ2UnICYmIChmLmV4dCA9PT0gJ3BuZycgfHwgZi5leHQgPT09ICdqcGcnIHx8IGYuZXh0ID09PSAnanBlZycpKSB7XHJcbiAgICAgICAgICAgIGYuYWN0dWFsRXh0ID0gZGV0ZWN0QWN0dWFsSW1hZ2VFeHQoYnVmLCBmLmV4dCk7XHJcbiAgICAgICAgICAgIGlmIChmLmFjdHVhbEV4dCA9PT0gJ3dlYnAnKSBpbWFnZVdlYnBDb3VudCsrO1xyXG4gICAgICAgICAgICBlbHNlIGltYWdlUG5nQ29udGVudENvdW50Kys7XHJcbiAgICAgICAgfVxyXG5cclxuICAgICAgICAvLyDkuozov5vliLbotYTmupDlnKggc3VwZXItaHRtbCDph4zkvJrooqvovazmiJAgYmFzZTY0IOaWh+acrOWGjeWOi+e8qe+8iGRlZmxhdGUg5ZCO5LuN5q+U55u05o6l5Y6L5LqM6L+b5Yi25aSnIDIlfjMl77yJXHJcbiAgICAgICAgY29uc3QgaXNUZXh0ID0gVEVYVF9FWFQuaGFzKGYuZXh0KTtcclxuICAgICAgICBsZXQgY29udGVudDogQnVmZmVyO1xyXG4gICAgICAgIHRyeSB7XHJcbiAgICAgICAgICAgIGNvbnRlbnQgPSBpc1RleHQgPyBidWYgOiBCdWZmZXIuZnJvbShidWYudG9TdHJpbmcoJ2Jhc2U2NCcpKTtcclxuICAgICAgICB9IGNhdGNoIHtcclxuICAgICAgICAgICAgY29udGVudCA9IGJ1ZjtcclxuICAgICAgICB9XHJcbiAgICAgICAgbGV0IGRlZmxhdGVkOiBudW1iZXI7XHJcbiAgICAgICAgdHJ5IHtcclxuICAgICAgICAgICAgZGVmbGF0ZWQgPSBkZWZsYXRlUmF3U3luYyhjb250ZW50LCB7IGxldmVsOiA2IH0pLmxlbmd0aDtcclxuICAgICAgICB9IGNhdGNoIHtcclxuICAgICAgICAgICAgZGVmbGF0ZWQgPSBjb250ZW50Lmxlbmd0aDtcclxuICAgICAgICB9XHJcbiAgICAgICAgY29uc3QgY29udGVudFNpemUgPSBNYXRoLm1pbihNYXRoLnJvdW5kKGRlZmxhdGVkICogUEFDS19ERUZMQVRFX0ZBQ1RPUiksIGNvbnRlbnQubGVuZ3RoKTtcclxuICAgICAgICBjb25zdCBlbnRyeVNpemUgPSBjb250ZW50U2l6ZSArIFpJUF9FTlRSWV9CQVNFICsgZi5wYXRoLmxlbmd0aCAqIDI7XHJcblxyXG4gICAgICAgIGYucGFja2VkU2l6ZSA9IGVudHJ5U2l6ZTtcclxuICAgICAgICBzaW1aaXBTaXplICs9IGVudHJ5U2l6ZTtcclxuICAgICAgICBwYWNrZWRCeUNhdGVnb3J5W2YuY2F0ZWdvcnldID0gKHBhY2tlZEJ5Q2F0ZWdvcnlbZi5jYXRlZ29yeV0gfHwgMCkgKyBlbnRyeVNpemU7XHJcbiAgICAgICAgcmF3QnlDYXRlZ29yeVtmLmNhdGVnb3J5XSA9IChyYXdCeUNhdGVnb3J5W2YuY2F0ZWdvcnldIHx8IDApICsgZi5zaXplO1xyXG4gICAgICAgIGlmIChmLmNhdGVnb3J5ID09PSAnanNvbicpIHtcclxuICAgICAgICAgICAganNvblJhd1NpemUgKz0gYnVmLmxlbmd0aDtcclxuICAgICAgICAgICAganNvbkNodW5rcy5wdXNoKGJ1Zik7XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG5cclxuICAgIC8vIEpTT04vSlMg5pW05L2TIGd6aXDvvIjku4XkvpsgSlNPTiDpobXnrb7lj4LogIPvvIzkuI3lj4LkuI7ljIXkvZPliKTlrprvvIlcclxuICAgIGxldCBqc29uQ29tcHJlc3NlZFNpemUgPSAwO1xyXG4gICAgdHJ5IHtcclxuICAgICAgICBpZiAoanNvbkNodW5rcy5sZW5ndGggPiAwKSB7XHJcbiAgICAgICAgICAgIGpzb25Db21wcmVzc2VkU2l6ZSA9IGd6aXBTeW5jKEJ1ZmZlci5jb25jYXQoanNvbkNodW5rcyksIHsgbGV2ZWw6IDkgfSkubGVuZ3RoO1xyXG4gICAgICAgIH1cclxuICAgICAgICBjb25zb2xlLmxvZyhgW1Jlc291cmNlQW5hbHl6ZXJdIEpTT04rSlMg5pW05L2T5Y6L57yp5Lyw566XOiDljp/lp4sgJHsoanNvblJhd1NpemUgLyAxMDI0KS50b0ZpeGVkKDEpfSBLQiDihpIg5Y6L57yp5ZCOICR7KGpzb25Db21wcmVzc2VkU2l6ZSAvIDEwMjQpLnRvRml4ZWQoMSl9IEtCICjljovnvKnnjocgJHtqc29uUmF3U2l6ZSA+IDAgPyAoKDEgLSBqc29uQ29tcHJlc3NlZFNpemUgLyBqc29uUmF3U2l6ZSkgKiAxMDApLnRvRml4ZWQoMSkgOiAwfSUpYCk7XHJcbiAgICB9IGNhdGNoIChlKSB7XHJcbiAgICAgICAgY29uc29sZS5lcnJvcignW1Jlc291cmNlQW5hbHl6ZXJdIEpTT04vSlMg5Y6L57yp5Lyw566X5aSx6LSlOicsIGUpO1xyXG4gICAgICAgIGpzb25Db21wcmVzc2VkU2l6ZSA9IGpzb25SYXdTaXplO1xyXG4gICAgfVxyXG5cclxuICAgIC8vIDQuIHppcCDihpIg5pW05YyFIGJhc2U2NCDihpIg5Y+g5Yqg6L+Q6KGM5pe277yb6Iul5bey5pyJ5pys5qyh5p6E5bu655qEIHN1cGVyLWh0bWwg5a+85Ye65Lqn54mp77yM55u05o6l6YeH55So5a6e5rWL5YC8XHJcbiAgICBjb25zdCBiYXNlNjRTaXplID0gTWF0aC5jZWlsKHNpbVppcFNpemUgLyAzKSAqIDQgKyBaSVBfRU9DRDtcclxuICAgIGNvbnN0IHN1cGVySHRtbE1vZGVsS0IgPSBiYXNlNjRTaXplIC8gMTAyNCArIEhUTUxfUlVOVElNRV9LQjtcclxuICAgIGNvbnN0IG1lYXN1cmVkID0gbWVhc3VyZVN1cGVySHRtbFByb2R1Y3RzKHByb2plY3RQYXRoLCBidWlsZE1UaW1lTXMsIHN1cGVySHRtbE1vZGVsS0IpO1xyXG4gICAgY29uc3Qgc3VwZXJIdG1sS0IgPSBtZWFzdXJlZCA/IG1lYXN1cmVkLnNpemVLQiA6IHN1cGVySHRtbE1vZGVsS0I7XHJcbiAgICBjb25zb2xlLmxvZyhgW1Jlc291cmNlQW5hbHl6ZXJdIHN1cGVyLWh0bWwg5omT5YyF5qih5Z6LOiB6aXDiiYgkeyhzaW1aaXBTaXplIC8gMTAyNCkudG9GaXhlZCgxKX0gS0IsIGJhc2U2NOKJiCR7KGJhc2U2NFNpemUgLyAxMDI0KS50b0ZpeGVkKDEpfSBLQiwgK+i/kOihjOaXtiAke0hUTUxfUlVOVElNRV9LQn0gS0Ig4oaSIOmihOS8sCAke3N1cGVySHRtbE1vZGVsS0IudG9GaXhlZCgxKX0gS0JgKTtcclxuICAgIGlmIChtZWFzdXJlZCkge1xyXG4gICAgICAgIGNvbnNvbGUubG9nKGBbUmVzb3VyY2VBbmFseXplcl0gc3VwZXItaHRtbCDlrp7mtYvkuqfniak6ICR7bWVhc3VyZWQucmVsUGF0aH0gPSAke21lYXN1cmVkLnNpemVLQi50b0ZpeGVkKDEpfSBLQu+8iCR7bWVhc3VyZWQuY291bnR9IOS4qua4oOmBk+WPluacgOWkp+WAvCR7bWVhc3VyZWQuc2tpcHBlZCA/ICcsIOWPpuWJlOmZpCAnICsgbWVhc3VyZWQuc2tpcHBlZCArICcg5Liq5pyq5Y6L57yp6LCD6K+V5Lqn54mpJyA6ICcnfe+8iSwg5qih5Z6L6K+v5beuICR7KChzdXBlckh0bWxNb2RlbEtCIC0gbWVhc3VyZWQuc2l6ZUtCKSAvIG1lYXN1cmVkLnNpemVLQiAqIDEwMCkudG9GaXhlZCgyKX0lYCk7XHJcbiAgICB9IGVsc2Uge1xyXG4gICAgICAgIGNvbnNvbGUubG9nKCdbUmVzb3VyY2VBbmFseXplcl0g5pyq5om+5Yiw5pys5qyh5p6E5bu65ZCO55qEIHN1cGVyLWh0bWwg5a+85Ye65Lqn54mpLCDph4fnlKjmqKHlnovpooTkvLAnKTtcclxuICAgIH1cclxuXHJcbiAgICAvLyA1LiDppbzlm77vvJrmjInlkITnsbvotYTmupDmiZPljIXlkI7vvIhiYXNlNjQrZGVmbGF0ZSt6aXDlvIDplIDvvInlr7nmlbTljIXnmoTlrp7pmYXotKHnjK7nu5/orqHvvIzliIfniYfkuYvlkoziiYjmlbTljIVcclxuICAgIHByb2dyZXNzKCfnu5/orqHlkITliIbnsbvljaDmr5QnLCA4OCk7XHJcbiAgICBhd2FpdCB0aWNrKCk7XHJcbiAgICBjb25zdCB0b3RhbFNpemUgPSBzY2FuLnRvdGFsU2l6ZTtcclxuICAgIGNvbnN0IHBhY2tlZFRvdGFsID0gT2JqZWN0LmtleXMocGFja2VkQnlDYXRlZ29yeSkucmVkdWNlKChzLCBrKSA9PiBzICsgcGFja2VkQnlDYXRlZ29yeVtrXSwgMCk7XHJcbiAgICBjb25zdCBwaWU6IFBpZURhdGFJdGVtW10gPSBPYmplY3Qua2V5cyhDQVRFR09SWV9NRVRBKS5tYXAoa2V5ID0+IHtcclxuICAgICAgICBjb25zdCBzaXplID0gcGFja2VkQnlDYXRlZ29yeVtrZXldIHx8IDA7XHJcbiAgICAgICAgcmV0dXJuIHtcclxuICAgICAgICAgICAga2V5LFxyXG4gICAgICAgICAgICBsYWJlbDogQ0FURUdPUllfTUVUQVtrZXldLmxhYmVsLFxyXG4gICAgICAgICAgICBjb2xvcjogQ0FURUdPUllfTUVUQVtrZXldLmNvbG9yLFxyXG4gICAgICAgICAgICBzaXplLFxyXG4gICAgICAgICAgICByYXdTaXplOiByYXdCeUNhdGVnb3J5W2tleV0gfHwgMCxcclxuICAgICAgICAgICAgcGVyY2VudDogcGFja2VkVG90YWwgPiAwID8gc2l6ZSAvIHBhY2tlZFRvdGFsICogMTAwIDogMCxcclxuICAgICAgICB9O1xyXG4gICAgfSk7XHJcbiAgICBjb25zb2xlLmxvZygnW1Jlc291cmNlQW5hbHl6ZXJdIOmlvOWbvuaVsOaNrijmiZPljIXlkI4pOicsIHBpZS5tYXAocCA9PiBwLmxhYmVsICsgJz0nICsgKHAuc2l6ZSAqIDQgLyAzIC8gMTAyNCkudG9GaXhlZCgxKSArICdLQignICsgcC5wZXJjZW50LnRvRml4ZWQoMSkgKyAnJSknKS5qb2luKCcsICcpKTtcclxuICAgIGNvbnNvbGUubG9nKGBbUmVzb3VyY2VBbmFseXplcl0g5YyF5L2T5Lyw566XOiDljp/lp4sgJHsodG90YWxTaXplIC8gMTAyNCkudG9GaXhlZCgxKX0gS0Ig4oaSIHppcCAkeyhzaW1aaXBTaXplIC8gMTAyNCkudG9GaXhlZCgxKX0gS0Ig4oaSIOaJk+WMhSAkeyhzdXBlckh0bWxLQikudG9GaXhlZCgxKX0gS0JgKTtcclxuXHJcbiAgICAvLyA2LiDlkITliIbnsbvlrozmlbTmlofku7bliJfooajvvIjmjInlpKflsI/pmY3luo/vvIzkvpsgVGFiIOmhteivpue7huWxleekuu+8iVxyXG4gICAgcHJvZ3Jlc3MoJ+aVtOeQhuaWh+S7tuWIl+ihqCcsIDk0KTtcclxuICAgIGF3YWl0IHRpY2soKTtcclxuICAgIGNvbnN0IHJlc3VsdDogUGxheWFibGVBbmFseXNpc1Jlc3VsdCA9IHtcclxuICAgICAgICBidWlsZERpcjogc2Nhbi5idWlsZERpcixcclxuICAgICAgICBmaWxlQ291bnQ6IHNjYW4uZmlsZUNvdW50LFxyXG4gICAgICAgIHRvdGFsU2l6ZTogc2Nhbi50b3RhbFNpemUsXHJcbiAgICAgICAgdG90YWxLQjogc2Nhbi50b3RhbFNpemUgLyAxMDI0LFxyXG4gICAgICAgIGVzdGltYXRlZEtCOiBzaW1aaXBTaXplIC8gMTAyNCxcclxuICAgICAgICBzdXBlckh0bWxLQixcclxuICAgICAgICBzdXBlckh0bWxNb2RlbEtCLFxyXG4gICAgICAgIHN1cGVySHRtbE1lYXN1cmVkOiAhIW1lYXN1cmVkLFxyXG4gICAgICAgIHN1cGVySHRtbFNvdXJjZTogbWVhc3VyZWQgPyBtZWFzdXJlZC5yZWxQYXRoIDogJycsXHJcbiAgICAgICAgc3VwZXJIdG1sQ2hhbm5lbHM6IG1lYXN1cmVkID8gbWVhc3VyZWQuY291bnQgOiAwLFxyXG4gICAgICAgIHN1cGVySHRtbFNraXBwZWQ6IG1lYXN1cmVkID8gbWVhc3VyZWQuc2tpcHBlZCA6IDAsXHJcbiAgICAgICAganNvblJhd1NpemUsXHJcbiAgICAgICAganNvbkNvbXByZXNzZWRTaXplLFxyXG4gICAgICAgIGltYWdlV2VicENvdW50LFxyXG4gICAgICAgIGltYWdlUG5nQ29udGVudENvdW50LFxyXG4gICAgICAgIGxpbWl0S0I6IFBMQVlBQkxFX0xJTUlUX0tCLFxyXG4gICAgICAgIHVuZGVyTGltaXQ6IHN1cGVySHRtbEtCIDw9IFBMQVlBQkxFX0xJTUlUX0tCLCAvLyDovr7moIfliKTlrprku6Ugc3VwZXItaHRtbCDmiZPljIXkvZPnp6/vvIjlrp7mtYvkvJjlhYjvvInkuLrlh4ZcclxuICAgICAgICBwaWUsXHJcbiAgICAgICAgbW9kZWxGaWxlczogc29ydEJ5U2l6ZShzY2FuLmJ5Q2F0ZWdvcnkubW9kZWwgfHwgW10pLFxyXG4gICAgICAgIGltYWdlRmlsZXM6IHNvcnRCeVNpemUoc2Nhbi5ieUNhdGVnb3J5LmltYWdlIHx8IFtdKSxcclxuICAgICAgICBhdWRpb0ZpbGVzOiBzb3J0QnlTaXplKHNjYW4uYnlDYXRlZ29yeS5hdWRpbyB8fCBbXSksXHJcbiAgICAgICAganNvbkZpbGVzOiBzb3J0QnlTaXplKHNjYW4uYnlDYXRlZ29yeS5qc29uIHx8IFtdKSxcclxuICAgICAgICBmb250RmlsZXM6IHNvcnRCeVNpemUoc2Nhbi5ieUNhdGVnb3J5LmZvbnQgfHwgW10pLFxyXG4gICAgfTtcclxuXHJcbiAgICBwcm9ncmVzcygn5a6M5oiQJywgMTAwKTtcclxuICAgIGNvbnNvbGUubG9nKGBbUmVzb3VyY2VBbmFseXplcl0g5YiG5p6Q5a6M5oiQLCDogJfml7YgJHtEYXRlLm5vdygpIC0gc3RhcnRUaW1lfW1zLCDljIXkvZPljp/lp4sgJHtyZXN1bHQudG90YWxLQi50b0ZpeGVkKDEpfSBLQiAvIHppcCAke3Jlc3VsdC5lc3RpbWF0ZWRLQi50b0ZpeGVkKDEpfSBLQiAvIOaJk+WMhSAke3Jlc3VsdC5zdXBlckh0bWxLQi50b0ZpeGVkKDEpfSBLQiAoJHtyZXN1bHQuc3VwZXJIdG1sTWVhc3VyZWQgPyAn5a6e5rWLJyA6ICfpooTkvLAnfSkgLyDkuIrpmZAgJHtQTEFZQUJMRV9MSU1JVF9LQn0gS0JgKTtcclxuXHJcbiAgICAvLyBKU09OIOW6j+WIl+WMluWFnOW6le+8jOehruS/neaJgOacieaVsOaNruWPr+mAmui/hyBJUEMg57uT5p6E5YyW5YWL6ZqG5Lyg6L6TXHJcbiAgICByZXR1cm4gSlNPTi5wYXJzZShKU09OLnN0cmluZ2lmeShyZXN1bHQpKTtcclxufVxyXG4iXX0=