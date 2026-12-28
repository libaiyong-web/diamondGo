"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.analyzeEngineModules = analyzeEngineModules;
const fs_extra_1 = require("fs-extra");
const path_1 = require("path");
/**
 * 引擎裁剪分析
 * 1. 在 cc.js 里搜索类注册字符串（反序列化用途，压缩后仍保留）判断模块是否打进包
 * 2. 扫描项目脚本(.ts/.js)与场景/预制体(.scene/.prefab)判断是否使用
 * 3. 读 settings/v2/packages/engine.json 的功能裁剪配置，交叉判定：
 *    - 在包内 + 有引用 = 使用中
 *    - 在包内 + 无引用 + 配置勾了 = 可裁剪
 *    - 在包内 + 无引用 + 配置没勾 = 被依赖带入（其他已启用模块引用了它的类，手动裁剪无效）
 *    - 不在包内 + 配置勾了 = 配置未生效，需重新构建
 */
/** 树形分类顺序（对齐 Cocos Creator 功能裁剪面板） */
const CATEGORY_ORDER = ['基础', '图形后端', '2D', '3D', '动画', '特效', '媒体/网络'];
exports.CATEGORY_ORDER = CATEGORY_ORDER;
/**
 * required: 引擎基础依赖，勾掉会破坏项目，仅供展示不建议裁剪
 */
const MODULE_DEFS = [
    // ===== 基础 =====
    { key: 'profiler', category: '基础', name: '性能统计 Profiler', configKeys: ['profiler'], where: '功能裁剪 → 基础 → 性能统计（上线包建议关）', bundle: ['"Profiler"', 'isShowingStats'], code: [/Profiler/], scene: ['cc.Profiler'] },
    { key: 'occlusion', category: '基础', name: '遮挡查询', configKeys: ['occlusion-query'], where: '功能裁剪 → 基础 → 遮挡查询', bundle: ['OcclusionQuery', 'occlusionQuery'], code: [/occlusion/i], scene: [] },
    { key: 'geometry', category: '基础', name: '几何/调试渲染器', configKeys: ['geometry-renderer', 'debug-renderer'], where: '功能裁剪 → 基础 → 几何渲染器/调试渲染器', bundle: ['cc.GeometryRenderer', 'DebugRender'], code: [/GeometryRenderer/, /debugRenderer/i], scene: ['cc.GeometryRenderer'] },
    { key: 'tween', category: '基础', name: '缓动 Tween', configKeys: ['tween'], where: '功能裁剪 → 基础 → Tween', bundle: ['TweenSystem', 'actionManager'], code: [/\btween\s*\(/, /Tween/], scene: [] },
    { key: 'audio', category: '基础', name: '音频 AudioSource', configKeys: ['audio'], where: '功能裁剪 → 基础 → 音频', bundle: ['cc.AudioSource'], code: [/AudioSource/, /AudioClip/], scene: ['cc.AudioSource'] },
    // ===== 图形后端 =====
    { key: 'gfx-webgl', category: '图形后端', name: 'WebGL', configKeys: ['gfx-webgl'], where: 'Web 平台必选，不可裁剪', bundle: ['WebGLDevice'], code: [], scene: [], required: true },
    { key: 'gfx-webgl2', category: '图形后端', name: 'WebGL2', configKeys: ['gfx-webgl2'], where: '功能裁剪 → 图形后端 → WebGL2（部分低端机型兼容性差，可按需关）', bundle: ['WebGL2Device'], code: [], scene: [] },
    // ===== 2D =====
    { key: '2d', category: '2D', name: '基础 2D 功能', configKeys: ['2d'], where: '功能裁剪 → 2D → 基础 2D（UI/Sprite 依赖，一般不可裁）', bundle: ['cc.Sprite', 'cc.UITransform'], code: [/\bSprite\b/, /SpriteFrame/, /UITransform/], scene: ['cc.Sprite', 'cc.UITransform'], required: true },
    { key: 'sorting-2d', category: '2D', name: '2D 渲染排序', configKeys: ['sorting-2d'], where: '功能裁剪 → 2D → 2D渲染排序', bundle: ['cc.Sorting', 'SortingUtility'], code: [/\bSorting\b/, /sortingLayer/i], scene: ['cc.Sorting'] },
    { key: 'rich-text', category: '2D', name: '富文本', configKeys: ['rich-text'], where: '功能裁剪 → 2D → 富文本', bundle: ['cc.RichText'], code: [/RichText/], scene: ['cc.RichText'] },
    { key: 'mask', category: '2D', name: '遮罩', configKeys: ['mask'], where: '功能裁剪 → 2D → 遮罩', bundle: ['cc.Mask'], code: [/\bMask\b/], scene: ['cc.Mask'] },
    { key: 'graphics', category: '2D', name: '图形绘制', configKeys: ['graphics'], where: '功能裁剪 → 2D → 图形绘制', bundle: ['cc.Graphics'], code: [/\bGraphics\b/], scene: ['cc.Graphics'] },
    { key: 'ui-skew', category: '2D', name: '斜切', configKeys: ['ui-skew'], where: '功能裁剪 → 2D → 斜切', bundle: ['Skew', 'skewX'], code: [/\bskew/i], scene: [] },
    { key: 'affine-transform', category: '2D', name: '2D 仿射变换', configKeys: ['affine-transform'], where: '功能裁剪 → 2D → 2D仿射变换', bundle: ['affineTransform', 'Affine'], code: [/affineTransform|AffineTransform/], scene: [] },
    { key: 'ui', category: '2D', name: '用户界面', configKeys: ['ui'], where: '功能裁剪 → 2D → 用户界面（Button/Label/ScrollView 等，有 UI 就不可裁）', bundle: ['cc.Button', 'cc.Label', 'cc.ScrollView'], code: [/\bButton\b/, /\bLabel\b/, /ScrollView/, /EditBox/, /PageView/, /\bLayout\b/, /Toggle\b/, /Slider\b/, /ProgressBar/], scene: ['cc.Button', 'cc.Label', 'cc.ScrollView', 'cc.EditBox', 'cc.PageView'] },
    { key: 'intersection-2d', category: '2D', name: '2D 相交检测算法', configKeys: ['intersection-2d'], where: '功能裁剪 → 2D → 2D相交检测算法', bundle: ['Intersection2D', 'pointInPolygon'], code: [/Intersection2D/, /pointInPolygon/, /lineIntersect/i], scene: [] },
    { key: 'particle-2d', category: '2D', name: '2D 粒子系统', configKeys: ['particle-2d'], where: '功能裁剪 → 2D → 2D粒子系统', bundle: ['cc.ParticleSystem2D'], code: [/ParticleSystem2D/], scene: ['cc.ParticleSystem2D'] },
    { key: 'physics2d', category: '2D', name: '2D 物理系统', configKeys: ['physics-2d-box2d', 'physics-2d-builtin', 'physics-2d-box2d-jsb', 'physics-2d-box2d-wasm'], where: '功能裁剪 → 2D → 2D物理系统', bundle: ['cc.RigidBody2D', 'cc.Collider2D', 'cc.PhysicsSystem2D'], code: [/RigidBody2D/, /Collider2D/, /PhysicsSystem2D/], scene: ['cc.RigidBody2D', 'cc.Collider2D'] },
    { key: 'tiled', category: '2D', name: 'Tiled 地图', configKeys: ['tiled-map'], where: '功能裁剪 → 2D → Tiled地图', bundle: ['cc.TiledMap', 'cc.TiledLayer', 'cc.TiledTile'], code: [/TiledMap/, /TiledLayer/], scene: ['cc.TiledMap', 'cc.TiledLayer'] },
    { key: 'spine', category: '2D', name: 'Spine 动画', configKeys: ['spine-3.8', 'spine-4.2'], where: '功能裁剪 → 2D → Spine', bundle: ['sp.Skeleton', 'sp.SkeletonData'], code: [/[\bwW]\bsp\b\s*\./, /sp\.Skeleton/, /SpineAsset|sp\.AnimationState/], scene: ['sp.Skeleton', 'sp.SkeletonData'] },
    { key: 'dragonbones', category: '2D', name: '龙骨动画', configKeys: ['dragon-bones'], where: '功能裁剪 → 2D → 龙骨', bundle: ['dragonBones.ArmatureDisplay', 'dragonBones.DragonBonesAsset'], code: [/dragonBones/, /ArmatureDisplay/], scene: ['dragonBones.ArmatureDisplay'] },
    // ===== 3D =====
    { key: '3d', category: '3D', name: '基础 3D 功能', configKeys: ['3d'], where: '功能裁剪 → 3D → 基础 3D（相机/网格渲染等，3D 项目不可裁）', bundle: ['cc.MeshRenderer', 'cc.Camera'], code: [/MeshRenderer/, /\bCamera\b/], scene: ['cc.MeshRenderer'], required: true },
    { key: 'meshopt', category: '3D', name: '网格压缩 (meshopt)', configKeys: ['meshopt'], where: '功能裁剪 → 3D → 网格压缩（未开则不用带解码器）', bundle: ['meshopt', 'MeshoptDecoder'], code: [/meshopt/i], scene: [] },
    { key: 'primitive', category: '3D', name: '几何图元', configKeys: ['primitive'], where: '功能裁剪 → 3D → 几何图元（程序化生成 box/sphere 等）', bundle: ['primitives', 'createBox'], code: [/primitives\./, /utils\.Mesh/], scene: [] },
    { key: 'physics3d', category: '3D', name: '3D 物理系统', configKeys: ['physics-ammo', 'physics-bullet', 'physics-cannon', 'physics-physx', 'physics-builtin'], where: '功能裁剪 → 3D → 物理系统（或改为“空”）', bundle: ['cc.RigidBody', 'cc.CharacterController', 'cc.PhysicsMaterial', 'CCPhysicsSystem'], code: [/RigidBody/, /CharacterController/, /PhysicsMaterial/, /\bCollider\s*[<(]/], scene: ['cc.RigidBody', 'cc.Collider', 'cc.CharacterController', 'cc.PhysicsMaterial'] },
    { key: 'terrain', category: '3D', name: '地形', configKeys: ['terrain'], where: '功能裁剪 → 3D → 地形', bundle: ['cc.TerrainAsset', 'cc.TerrainCollider', 'cc.TerrainLayerInfo'], code: [/Terrain/], scene: ['cc.Terrain', 'cc.TerrainCollider'] },
    { key: 'lightprobe', category: '3D', name: '光照/反射探针', configKeys: ['light-probe'], where: '功能裁剪 → 3D → 光照探针', bundle: ['cc.LightProbeGroup', 'cc.ReflectionProbe', 'cc.LightProbeInfo'], code: [/LightProbe/, /ReflectionProbe/, /lightProbeInfo/], scene: ['cc.LightProbeGroup', 'cc.ReflectionProbe'] },
    // ===== 动画 =====
    { key: 'animation', category: '动画', name: '基础动画', configKeys: ['animation'], where: '功能裁剪 → 动画 → 基础动画（几乎所有项目都需要）', bundle: ['cc.Animation', 'cc.AnimationClip'], code: [/\bAnimation\b/, /AnimationClip/], scene: ['cc.Animation'], required: true },
    { key: 'skeletal', category: '动画', name: '骨骼动画', configKeys: ['skeletal-animation'], where: '功能裁剪 → 动画 → 骨骼动画（无骨骼模型可关）', bundle: ['cc.SkeletalAnimation', 'SkeletalAnimationBake'], code: [/SkeletalAnimation/], scene: ['cc.SkeletalAnimation'] },
    { key: 'marionette', category: '动画', name: 'Marionette 动画系统', configKeys: ['marionette', 'procedural-animation'], where: '功能裁剪 → 动画 → Marionette', bundle: ['cc.animation.Graph', 'cc.animation.StateMachine'], code: [/GraphReference|animGraph|StateMachine/], scene: ['cc.GraphReference', 'cc.animation.Graph'] },
    // ===== 特效 =====
    { key: 'particle', category: '特效', name: '3D 粒子系统', configKeys: ['particle'], where: '功能裁剪 → 特效 → 粒子系统', bundle: ['cc.ParticleSystem', 'cc.ParticleBasis'], code: [/ParticleSystem/, /createParticles/], scene: ['cc.ParticleSystem'] },
    { key: 'postprocess', category: '特效', name: '后处理', configKeys: ['custom-pipeline-post-process'], where: '功能裁剪 → 特效 → 后处理（或相机去勾选）', bundle: ['cc.PostProcess', 'cc.Bloom', 'cc.ColorGrading'], code: [/PostProcess/, /\bBloom\b/, /ColorGrading/], scene: ['cc.PostProcess', 'cc.Bloom'] },
    // ===== 媒体/网络 =====
    { key: 'video', category: '媒体/网络', name: '视频播放', configKeys: ['video'], where: '功能裁剪 → 媒体 → Video', bundle: ['cc.VideoPlayer'], code: [/VideoPlayer/, /VideoClip/], scene: ['cc.VideoPlayer'] },
    { key: 'webview', category: '媒体/网络', name: 'WebView', configKeys: ['webview'], where: '功能裁剪 → 媒体 → WebView', bundle: ['cc.WebView'], code: [/WebView/], scene: ['cc.WebView'] },
    { key: 'websocket', category: '媒体/网络', name: 'WebSocket', configKeys: ['websocket'], where: '功能裁剪 → 网络 → WebSocket（试玩包无需联网可关）', bundle: ['WebSocket'], code: [/\bWebSocket\b/], scene: [] },
];
/** 读取功能裁剪配置（settings/v2/packages/engine.json → includeModules） */
function loadIncludeModules(projectPath) {
    try {
        const p = path_1.join(projectPath, 'settings', 'v2', 'packages', 'engine.json');
        if (!fs_extra_1.existsSync(p))
            return null;
        const json = JSON.parse(fs_extra_1.readFileSync(p, 'utf-8'));
        const configs = (((json.modules || {}).configs) || {});
        const def = configs.defaultConfig || Object.values(configs)[0];
        const list = def && def.includeModules;
        return Array.isArray(list) ? new Set(list) : null;
    }
    catch (e) {
        console.warn('[EngineModules] 读取功能裁剪配置失败:', e);
        return null;
    }
}
/** 收集要扫描的项目文本（脚本 / 场景 / 预制体） */
function collectProjectText(projectPath) {
    const assetsDir = path_1.join(projectPath, 'assets');
    let codeText = '';
    let sceneText = '';
    const codeExts = new Set(['.ts', '.js', '.mjs']);
    const sceneExts = new Set(['.scene', '.prefab']);
    function walk(dir) {
        let entries;
        try {
            entries = fs_extra_1.readdirSync ? fs_extra_1.readdirSync(dir) : [];
        }
        catch (_a) {
            return;
        }
        for (const name of entries) {
            const full = path_1.join(dir, name);
            let st;
            try {
                st = fs_extra_1.statSync ? fs_extra_1.statSync(full) : null;
            }
            catch (_b) {
                continue;
            }
            if (!st)
                continue;
            if (st.isDirectory()) {
                if (name === 'node_modules')
                    continue;
                walk(full);
                continue;
            }
            const ext = path_1.extname ? path_1.extname(name).toLowerCase() : '';
            try {
                if (codeExts.has(ext))
                    codeText += fs_extra_1.readFileSync(full, 'utf-8');
                else if (sceneExts.has(ext))
                    sceneText += fs_extra_1.readFileSync(full, 'utf-8');
            }
            catch (_c) {
                // 跳过读取失败的文件
            }
        }
    }
    if (fs_extra_1.existsSync(assetsDir))
        walk(assetsDir);
    return { codeText, sceneText };
}
async function analyzeEngineModules(projectPath) {
    const buildDir = path_1.join(projectPath, 'build', 'web-mobile');
    const ccJsPath = path_1.join(buildDir, 'cocos-js', 'cc.js');
    // 容错：没构建过不报错，返回固定模块列表 + “未构建”提示（引擎模块列表本身是写死的，不依赖项目配置）
    const hasBuild = fs_extra_1.existsSync(ccJsPath);
    console.log('[EngineModules] ========== 开始引擎裁剪分析 ==========');
    console.log('[EngineModules] 项目路径:', projectPath, '| build/web-mobile/cc.js:', hasBuild ? '存在' : '不存在（未构建）');
    let ccjs = '';
    if (hasBuild) {
        try {
            ccjs = fs_extra_1.readFileSync(ccJsPath, 'utf-8');
        }
        catch (e) {
            console.warn('[EngineModules] 读取 cc.js 失败，降级为未构建模式:', e);
            ccjs = '';
        }
    }
    let codeText = '';
    let sceneText = '';
    try {
        const collected = collectProjectText(projectPath);
        codeText = collected.codeText;
        sceneText = collected.sceneText;
    }
    catch (e) {
        console.warn('[EngineModules] 扫描项目文本失败（继续）:', e);
    }
    console.log(`[EngineModules] cc.js ${(ccjs.length / 1024 / 1024).toFixed(2)} MB | 项目脚本 ${Math.round(codeText.length / 1024)} KB | 场景/预制体 ${Math.round(sceneText.length / 1024)} KB`);
    // 物理 wasm/asm 附属文件探测（bullet/ammo）
    let physLib = null;
    try {
        const cocosJsDir = path_1.join(buildDir, 'cocos-js');
        for (const f of fs_extra_1.readdirSync(cocosJsDir)) {
            if (/bullet|ammo/i.test(f)) {
                const sz = fs_extra_1.statSync(path_1.join(cocosJsDir, f)).size;
                if (!physLib || sz > physLib.size)
                    physLib = { name: f, size: sz };
            }
        }
    }
    catch (_a) { /* ignore */ }
    const includeModules = loadIncludeModules(projectPath);
    console.log(`[EngineModules] 功能裁剪配置: ${includeModules ? [...includeModules].join(', ') : '未读到 engine.json'}`);
    // 扫描项目里的 Pose Graph 资产（.poseGraph），它会把 Marionette 锁死
    let poseGraphAssets = 0;
    try {
        (function walkPG(dir) {
            for (const e of fs_extra_1.readdirSync(dir)) {
                const full = path_1.join(dir, e);
                let st;
                try { st = fs_extra_1.statSync(full); } catch (_a) { continue; }
                if (st.isDirectory()) { if (e !== 'node_modules') walkPG(full); }
                else if (e.toLowerCase().endsWith('.posegraph')) poseGraphAssets++;
            }
        })(path_1.join(projectPath, 'assets'));
    }
    catch (_b) { /* assets 不存在时忽略 */ }
    if (poseGraphAssets)
        console.log(`[EngineModules] 发现 ${poseGraphAssets} 个 Pose Graph 资产（依赖 Marionette）`);
    const rows = [];
    for (const def of MODULE_DEFS) {
        const inBundle = def.bundle.some(m => ccjs.indexOf(m) >= 0);
        let codeHits = 0;
        for (const re of def.code) {
            // 保留原有 flags（如 i）并补上 g 以统计出现次数；无 code 规则的模块跳过避免空正则全量匹配
            if (!re.source) continue;
            const flags = (re.flags || '');
            const m = codeText.match(new RegExp(re.source, flags.indexOf('g') >= 0 ? flags : flags + 'g'));
            codeHits += m ? m.length : 0;
        }
        let sceneHits = 0;
        for (const s of def.scene) {
            let idx = -1;
            while ((idx = sceneText.indexOf(s, idx + 1)) >= 0)
                sceneHits++;
        }
        const used = codeHits > 0 || sceneHits > 0;
        const configOn = includeModules ? def.configKeys.some(k => includeModules.has(k)) : null;
        let verdict = 'absent';
        let note = '';
        if (!hasBuild) {
            // 未构建：无法判断是否在包内，统一标记，提示用户先构建（模块列表照常展示）
            verdict = 'nobuild';
            note = '项目尚未构建 Web Mobile，无法判断是否在包内；构建后重新分析即可';
        }
        else if (inBundle) {
            if (used) {
                verdict = 'use';
            }
            else if (def.required) {
                // 引擎基础依赖：勾掉会破坏项目，不建议裁剪，仅展示状态（不重复计入可裁项）
                verdict = 'use';
                note = '引擎基础依赖，取消勾选会导致项目无法运行，保持现状即可';
            }
            else if (configOn === false) {
                // 配置里没勾但代码在包里：被其他已启用模块依赖带入，裁剪勾选无效
                verdict = 'dep';
                note = '功能裁剪已取消勾选，代码仍被其他启用模块依赖带入，属引擎层硬依赖，无需处理';
            }
            else {
                verdict = 'trim';
            }
        }
        else if (configOn === true) {
            verdict = 'stale';
            note = '配置已勾选但包内没有：改过功能裁剪后未重新构建，或该模块按需加载未触发';
        }
        rows.push({
            key: def.key, name: def.name, category: def.category || '其他', where: def.where,
            required: !!def.required,
            inBundle, configOn, codeHits, sceneHits, verdict, note,
        });
    }
    // 按树形分类顺序排列（基础 → 图形后端 → 2D → 3D → 动画 → 特效 → 媒体/网络）
    const orderMap = {};
    CATEGORY_ORDER.forEach((c, i) => { orderMap[c] = i; });
    rows.sort((a, b) => (orderMap[a.category] === undefined ? 99 : orderMap[a.category]) - (orderMap[b.category] === undefined ? 99 : orderMap[b.category]));
    // Marionette 专项：被 Pose Graph 功能力绑定时给出解锁步骤
    const marioRow = rows.find(r => r.key === 'marionette');
    if (marioRow && marioRow.verdict === 'trim') {
        const pgOn = includeModules && includeModules.has('procedural-animation');
        if (pgOn || poseGraphAssets > 0) {
            marioRow.note = `被 Pose Graph（姿态图）功能绑定，无法直接取消：${poseGraphAssets ? `项目中有 ${poseGraphAssets} 个姿态图资产需先删除；` : ''}再到「项目设置 → 实验功能」关闭“姿态图”，然后才能取消 Marionette 勾选`;
        }
    }
    // 3D 物理附加结论：如果打包了 bullet/ammo 库文件，单独提示
    const physRow = rows.find(r => r.key === 'physics3d');
    if (physRow && physLib) {
        physRow.extra = `物理库文件: ${physLib.name} (${(physLib.size / 1024).toFixed(1)} KB)`;
        physRow.extraBytes = physLib.size;
    }
    const trimmable = rows.filter(r => r.verdict === 'trim');
    console.log('[EngineModules] 可裁剪模块:', trimmable.length ? trimmable.map(r => r.name).join(', ') : '无');
    console.log('[EngineModules] 被依赖带入:', rows.filter(r => r.verdict === 'dep').map(r => r.name).join(', ') || '无');
    console.log('[EngineModules] ========== 分析完成 ==========');
    return { rows, trimCount: trimmable.length, hasBuild, analyzedAt: Date.now() };
}
