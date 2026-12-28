"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const fs_extra_1 = require("fs-extra");
const path_1 = require("path");
const vue_1 = require("vue");
const panelDataMap = new WeakMap();
// 直接 require 分析模块，绕过 IPC 消息（避免 "Message does not exist" 和序列化问题）
let analysisModule = null;
try {
    analysisModule = require('../../analysis/index.js');
    console.log('[ResourceScanner] 分析模块加载成功');
}
catch (e) {
    console.error('[ResourceScanner] 分析模块加载失败:', e);
}
// 图片压缩模块（面板通过 window.__playableXxx 直接调用，同样绕开 IPC）
let imageCompressor = null;
try {
    imageCompressor = require('../../analysis/imageCompressor.js');
    console.log('[ResourceScanner] 图片压缩模块加载成功');
}
catch (e) {
    console.error('[ResourceScanner] 图片压缩模块加载失败:', e);
}
// 引擎裁剪分析模块（纯 JS 模块，扫描 cc.js 类注册判断可裁剪项）
let engineModules = null;
try {
    engineModules = require('../../analysis/engineModules.js');
    console.log('[ResourceScanner] 引擎裁剪模块加载成功');
}
catch (e) {
    console.error('[ResourceScanner] 引擎裁剪模块加载失败:', e);
}
// 字体瘦身模块（harfbuzz 子集化，只保留项目实际用到的字形）
let fontCompressor = null;
try {
    fontCompressor = require('../../analysis/fontCompressor.js');
    console.log('[ResourceScanner] 字体瘦身模块加载成功');
}
catch (e) {
    console.error('[ResourceScanner] 字体瘦身模块加载失败:', e);
}
const wrap = (label, fn) => {
    try {
        const data = fn();
        return Promise.resolve(data).then((v) => ({ ok: true, data: v }), (e) => {
            console.error(`[ResourceScanner] ${label} 失败:`, e);
            return { ok: false, error: (e && e.message) || '未知错误' };
        });
    }
    catch (e) {
        console.error(`[ResourceScanner] ${label} 失败:`, e);
        return Promise.resolve({ ok: false, error: (e && e.message) || '未知错误' });
    }
};
// ===== 图片相关能力（面板模板里 thumbnail / imageResolution / 压缩预览 / 确认替换 依赖这四个） =====
window.__playableImageThumbnail = (fullPath, ext) => {
    if (!imageCompressor)
        return Promise.resolve('');
    return imageCompressor.readImageThumbnail(fullPath, ext);
};
window.__playableImageResolution = (fullPath, ext) => {
    if (!imageCompressor)
        return { width: 0, height: 0 };
    return imageCompressor.readImageResolution(fullPath, ext);
};
window.__playablePreviewCompress = (fullPath, ext, scalePercent, options) => wrap('预览压缩', () => imageCompressor.previewCompress(fullPath, ext, scalePercent, options));
window.__playableMeasureCompress = (fullPath, ext) => wrap('实测压缩', () => imageCompressor.measureCompressedSize(fullPath, ext));
window.__playableConfirmCompress = (fullPath) => wrap('确认压缩', () => imageCompressor.confirmCompressImage(fullPath));
// 转格式（PNG ↔ JPG）：预览 + 确认两步，确认时写新文件/.meta 改名保留 uuid/删旧文件
window.__playablePreviewConvert = (fullPath, ext, targetExt, options) => wrap('转格式预览', () => imageCompressor.previewConvert(fullPath, ext, targetExt, options));
window.__playableConfirmConvert = (fullPath) => wrap('确认转格式', () => imageCompressor.confirmConvertImage(fullPath));
// 一键批量压缩（默认策略）：图片 mozjpeg 自动降质寻优，无收益自动跳过不写文件
window.__playableBatchCompressImage = (fullPath, ext) => wrap('一键压缩图片', () => imageCompressor.compressToDefault(fullPath, ext));
// 音频压缩模块（ffmpeg.wasm，首次使用时才加载引擎）
let audioCompressor = null;
try {
    audioCompressor = require('../../analysis/audioCompressor.js');
    console.log('[ResourceScanner] 音频压缩模块加载成功');
}
catch (e) {
    console.error('[ResourceScanner] 音频压缩模块加载失败:', e);
}
function needAudio() {
    if (!audioCompressor)
        throw new Error('音频压缩模块未加载，请查看控制台错误');
    return audioCompressor;
}
// ===== 音频相关能力 =====
window.__playableAudioProbe = (fullPath) => wrap('音频信息', () => needAudio().probeAudio(fullPath));
window.__playableAudioPeaks = (fullPath, buckets) => wrap('音频波形', () => needAudio().getAudioPeaks(fullPath, buckets));
window.__playableAudioPreviewCompress = (fullPath, options) => wrap('音频预览压缩', () => needAudio().previewCompress(fullPath, options));
// 列表批量实测：按默认策略压一次（不写文件、不进确认缓存）
window.__playableMeasureAudio = (fullPath, options) => wrap('音频默认策略实测', () => needAudio().measureCompressedSize(fullPath, options));
window.__playableAudioConfirmCompress = (fullPath) => wrap('音频确认替换', () => needAudio().confirmCompress(fullPath));
// 一键批量压缩（默认策略）：降码率/单声道，无收益跳过，原件自动备份
window.__playableBatchCompressAudio = (fullPath) => wrap('一键压缩音频', () => needAudio().compressWithDefault(fullPath));
// ===== 引擎裁剪分析 =====
window.__playableEngineAnalyze = (projectPath) => {
    if (!engineModules)
        return Promise.resolve({ ok: false, error: '引擎裁剪模块未加载，请查看控制台错误' });
    return wrap('引擎裁剪分析', () => engineModules.analyzeEngineModules(projectPath));
};
// ===== 字体瘦身（harfbuzz 子集化） =====
window.__playableFontCollect = (projectPath, options) => {
    if (!fontCompressor)
        return Promise.resolve({ ok: false, error: '字体瘦身模块未加载，请查看控制台错误' });
    return wrap('采集字体字符', () => fontCompressor.collectProjectChars(projectPath, options));
};
window.__playableFontPreview = (fontPath, text) => {
    if (!fontCompressor)
        return Promise.resolve({ ok: false, error: '字体瘦身模块未加载，请查看控制台错误' });
    return wrap('字体瘦身预览', () => fontCompressor.previewSubset(fontPath, text));
};
window.__playableFontApply = (fontPath, text) => {
    if (!fontCompressor)
        return Promise.resolve({ ok: false, error: '字体瘦身模块未加载，请查看控制台错误' });
    return wrap('字体瘦身应用', () => fontCompressor.applySubset(fontPath, text));
};
window.__playableAudioEngineStatus = () => {
    try {
        return { ok: true, ready: !!(audioCompressor && audioCompressor.isEngineReady()) };
    }
    catch (e) {
        return { ok: false, error: (e && e.message) || '未知错误' };
    }
};
window.__playableRunAnalysis = async (projectPath, onProgress) => {
    console.log('[ResourceScanner] ========== 开始扫描 ==========');
    console.log('[ResourceScanner] 项目路径:', projectPath);
    if (!analysisModule) {
        console.error('[ResourceScanner] 分析模块未加载，无法扫描');
        return { success: false, error: '分析模块未加载，请查看控制台错误日志' };
    }
    try {
        const data = await analysisModule.runAnalysis(projectPath, onProgress);
        console.log('[ResourceScanner] 扫描成功, 包体:', data.totalKB.toFixed(1) + ' KB / ' + data.limitKB + ' KB, 文件数:', data.fileCount);
        return { success: true, data };
    }
    catch (e) {
        console.error('[ResourceScanner] 扫描失败, 完整错误:', e);
        console.error('[ResourceScanner] 错误堆栈:', e && e.stack);
        return { success: false, error: (e && e.message) || '未知错误' };
    }
};
module.exports = Editor.Panel.define({
    listeners: {
        show() { console.log('show'); },
        hide() { console.log('hide'); },
    },
    template: (0, fs_extra_1.readFileSync)((0, path_1.join)(__dirname, '../../../static/template/default/index.html'), 'utf-8'),
    style: (0, fs_extra_1.readFileSync)((0, path_1.join)(__dirname, '../../../static/style/default/index.css'), 'utf-8'),
    $: { app: '#app' },
    methods: {
        hello() { console.log('hello'); },
    },
    ready() {
        if (this.$.app) {
            // 读取 Vue 组件定义
            const scannerHtml = (0, fs_extra_1.readFileSync)((0, path_1.join)(__dirname, '../../../static/template/vue/scanner.html'), 'utf-8');
            // 从 <script> 标签中提取 Vue 组件选项
            let componentOptions = null;
            const scriptMatch = scannerHtml.match(/<script>([\s\S]*?)<\/script>/);
            if (scriptMatch) {
                try {
                    console.log('[ResourceScanner] ========== 开始解析 Vue 组件 ==========');
                    const scriptContent = scriptMatch[1];
                    console.log('[ResourceScanner] 脚本长度:', scriptContent.length);
                    // 检查是否有 export default
                    if (scriptContent.includes('export default')) {
                        console.log('[ResourceScanner] 检测到 export default，正在提取...');
                        // 去掉 "export default" 前缀（包括前面的所有空白字符）
                        const withoutExport = scriptContent.replace(/^[\s\S]*?export\s+default\s+/, '');
                        console.log('[ResourceScanner] 移除 export 后长度:', withoutExport.length);
                        // 检查是否以 { 开头
                        const firstChar = withoutExport.trim().charAt(0);
                        console.log('[ResourceScanner] 第一个字符:', firstChar);
                        if (firstChar === '{') {
                            // 找到匹配的 } 结束位置
                            let braceCount = 0;
                            let foundStart = false;
                            let endPos = 0;
                            for (let i = 0; i < withoutExport.length; i++) {
                                const char = withoutExport[i];
                                if (char === '{') {
                                    braceCount++;
                                    foundStart = true;
                                }
                                else if (char === '}') {
                                    braceCount--;
                                    if (braceCount === 0 && foundStart) {
                                        endPos = i + 1;
                                        break;
                                    }
                                }
                            }
                            const objContent = withoutExport.substring(0, endPos);
                            console.log('[ResourceScanner] 提取的对象内容长度:', objContent.length);
                            console.log('[ResourceScanner] 内容前 100 字符:', objContent.substring(0, 100));
                            // 将 Editor 作为参数传入
                            try {
                                const func = new Function('Editor', 'return ' + objContent);
                                componentOptions = func(Editor);
                                console.log('[ResourceScanner] ✓ Vue 组件创建成功');
                                // 提取 HTML 模板部分（<script> 标签之前的内容）
                                const htmlTemplate = scannerHtml.substring(0, scannerHtml.indexOf('<script>'));
                                componentOptions.template = htmlTemplate;
                            }
                            catch (e2) {
                                console.error('[ResourceScanner] ✗ new Function() 执行失败:', e2);
                                console.error('[ResourceScanner] 尝试执行的代码片段:', objContent.substring(0, 500));
                                console.error('[ResourceScanner] 错误堆栈:', e2 && e2.stack);
                            }
                        }
                        else {
                            console.error('[ResourceScanner] ✗ 移除 export 后不以 { 开头');
                        }
                    }
                    else {
                        console.log('[ResourceScanner] 未检测到 export default，尝试直接解析');
                        const func = new Function(scriptContent);
                        componentOptions = func();
                    }
                }
                catch (e) {
                    console.error('[ResourceScanner] ✗ 解析 Vue 组件失败:', e);
                    console.error('[ResourceScanner] 错误堆栈:', e && e.stack);
                }
            }
            if (!componentOptions) {
                console.warn('[ResourceScanner] ⚠ 无法提取组件，使用默认模板');
                componentOptions = { template: '<div>组件加载失败</div>' };
            }
            // 创建 Vue app
            console.log('[ResourceScanner] 正在创建 Vue App...');
            const app = (0, vue_1.createApp)(componentOptions);
            app.config.compilerOptions.isCustomElement = (tag) => tag.startsWith('ui-');
            app.mount(this.$.app);
            panelDataMap.set(this, app);
            console.log('[ResourceScanner] ========== Vue App 挂载完成 ==========');
        }
    },
    beforeClose() { },
    close() {
        const app = panelDataMap.get(this);
        if (app) {
            app.unmount();
        }
    },
});
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiaW5kZXguanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyIuLi8uLi8uLi9zb3VyY2UvcGFuZWxzL2RlZmF1bHQvaW5kZXgudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6Ijs7QUFBQSx1Q0FBd0M7QUFDeEMsK0JBQTRCO0FBQzVCLDZCQUFzRDtBQUN0RCxNQUFNLFlBQVksR0FBRyxJQUFJLE9BQU8sRUFBWSxDQUFDO0FBRTdDLGdFQUFnRTtBQUNoRSxJQUFJLGNBQWMsR0FBUSxJQUFJLENBQUM7QUFDL0IsSUFBSSxDQUFDO0lBQ0QsY0FBYyxHQUFHLE9BQU8sQ0FBQyx5QkFBeUIsQ0FBQyxDQUFDO0lBQ3BELE9BQU8sQ0FBQyxHQUFHLENBQUMsNEJBQTRCLENBQUMsQ0FBQztBQUM5QyxDQUFDO0FBQUMsT0FBTyxDQUFDLEVBQUUsQ0FBQztJQUNULE9BQU8sQ0FBQyxLQUFLLENBQUMsNkJBQTZCLEVBQUUsQ0FBQyxDQUFDLENBQUM7QUFDcEQsQ0FBQztBQUVELGtEQUFrRDtBQUNsRCxJQUFJLGVBQWUsR0FBUSxJQUFJLENBQUM7QUFDaEMsSUFBSSxDQUFDO0lBQ0QsZUFBZSxHQUFHLE9BQU8sQ0FBQyxtQ0FBbUMsQ0FBQyxDQUFDO0lBQy9ELE9BQU8sQ0FBQyxHQUFHLENBQUMsOEJBQThCLENBQUMsQ0FBQztBQUNoRCxDQUFDO0FBQUMsT0FBTyxDQUFDLEVBQUUsQ0FBQztJQUNULE9BQU8sQ0FBQyxLQUFLLENBQUMsK0JBQStCLEVBQUUsQ0FBQyxDQUFDLENBQUM7QUFDdEQsQ0FBQztBQUVELHVDQUF1QztBQUN2QyxJQUFJLGFBQWEsR0FBUSxJQUFJLENBQUM7QUFDOUIsSUFBSSxDQUFDO0lBQ0QsYUFBYSxHQUFHLE9BQU8sQ0FBQyxpQ0FBaUMsQ0FBQyxDQUFDO0lBQzNELE9BQU8sQ0FBQyxHQUFHLENBQUMsOEJBQThCLENBQUMsQ0FBQztBQUNoRCxDQUFDO0FBQUMsT0FBTyxDQUFDLEVBQUUsQ0FBQztJQUNULE9BQU8sQ0FBQyxLQUFLLENBQUMsK0JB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QUMsQ0FBQyxDQUFDO29CQUNyRCxPQUFPLENBQUMsS0FBSyxDQUFDLHlCQUF5QixFQUFFLENBQUMsSUFBSSxDQUFDLENBQUMsS0FBSyxDQUFDLENBQUM7Z0JBQzNELENBQUM7WUFDTCxDQUFDO1lBRUQsSUFBSSxDQUFDLGdCQUFnQixFQUFFLENBQUM7Z0JBQ3BCLE9BQU8sQ0FBQyxJQUFJLENBQUMsbUNBQW1DLENBQUMsQ0FBQztnQkFDbEQsZ0JBQWdCLEdBQUcsRUFBRSxRQUFRLEVBQUUsbUJBQW1CLEVBQUUsQ0FBQztZQUN6RCxDQUFDO1lBRUQsYUFBYTtZQUNiLE9BQU8sQ0FBQyxHQUFHLENBQUMsbUNBQW1DLENBQUMsQ0FBQztZQUNqRCxNQUFNLEdBQUcsR0FBRyxJQUFBLGVBQVMsRUFBQyxnQkFBZ0IsQ0FBQyxDQUFDO1lBQ3hDLEdBQUcsQ0FBQyxNQUFNLENBQUMsZUFBZSxDQUFDLGVBQWUsR0FBRyxDQUFDLEdBQVcsRUFBRSxFQUFFLENBQUMsR0FBRyxDQUFDLFVBQVUsQ0FBQyxLQUFLLENBQUMsQ0FBQztZQUNwRixHQUFHLENBQUMsS0FBSyxDQUFDLElBQUksQ0FBQyxDQUFDLENBQUMsR0FBRyxDQUFDLENBQUM7WUFDdEIsWUFBWSxDQUFDLEdBQUcsQ0FBQyxJQUFJLEVBQUUsR0FBRyxDQUFDLENBQUM7WUFDNUIsT0FBTyxDQUFDLEdBQUcsQ0FBQyxzREFBc0QsQ0FBQyxDQUFDO1FBQ3hFLENBQUM7SUFDTCxDQUFDO0lBQ0QsV0FBVyxLQUFLLENBQUM7SUFDakIsS0FBSztRQUNELE1BQU0sR0FBRyxHQUFHLFlBQVksQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLENBQUM7UUFDbkMsSUFBSSxHQUFHLEVBQUUsQ0FBQztZQUFDLEdBQUcsQ0FBQyxPQUFPLEVBQUUsQ0FBQztRQUFDLENBQUM7SUFDL0IsQ0FBQztDQUNKLENBQUMsQ0FBQyIsInNvdXJjZXNDb250ZW50IjpbImltcG9ydCB7IHJlYWRGaWxlU3luYyB9IGZyb20gJ2ZzLWV4dHJhJztcclxuaW1wb3J0IHsgam9pbiB9IGZyb20gJ3BhdGgnO1xyXG5pbXBvcnQgeyBjcmVhdGVBcHAsIEFwcCwgZGVmaW5lQ29tcG9uZW50IH0gZnJvbSAndnVlJztcclxuY29uc3QgcGFuZWxEYXRhTWFwID0gbmV3IFdlYWtNYXA8YW55LCBBcHA+KCk7XHJcblxyXG4vLyDnm7TmjqUgcmVxdWlyZSDliIbmnpDmqKHlnZfvvIznu5Xov4cgSVBDIOa2iOaBr++8iOmBv+WFjSBcIk1lc3NhZ2UgZG9lcyBub3QgZXhpc3RcIiDlkozluo/liJfljJbpl67popjvvIlcclxubGV0IGFuYWx5c2lzTW9kdWxlOiBhbnkgPSBudWxsO1xyXG50cnkge1xyXG4gICAgYW5hbHlzaXNNb2R1bGUgPSByZXF1aXJlKCcuLi8uLi9hbmFseXNpcy9pbmRleC5qcycpO1xyXG4gICAgY29uc29sZS5sb2coJ1tSZXNvdXJjZVNjYW5uZXJdIOWIhuaekOaooeWdl+WKoOi9veaIkOWKnycpO1xyXG59IGNhdGNoIChlKSB7XHJcbiAgICBjb25zb2xlLmVycm9yKCdbUmVzb3VyY2VTY2FubmVyXSDliIbmnpDmqKHlnZfliqDovb3lpLHotKU6JywgZSk7XHJcbn1cclxuXHJcbi8vIOWbvueJh+WOi+e8qeaooeWdl++8iOmdouadv+mAmui/hyB3aW5kb3cuX19wbGF5YWJsZVh4eCDnm7TmjqXosIPnlKjvvIzlkIzmoLfnu5XlvIAgSVBD77yJXHJcbmxldCBpbWFnZUNvbXByZXNzb3I6IGFueSA9IG51bGw7XHJcbnRyeSB7XHJcbiAgICBpbWFnZUNvbXByZXNzb3IgPSByZXF1aXJlKCcuLi8uLi9hbmFseXNpcy9pbWFnZUNvbXByZXNzb3IuanMnKTtcclxuICAgIGNvbnNvbGUubG9nKCdbUmVzb3VyY2VTY2FubmVyXSDlm77niYfljovnvKnmqKHlnZfliqDovb3miJDlip8nKTtcclxufSBjYXRjaCAoZSkge1xyXG4gICAgY29uc29sZS5lcnJvcignW1Jlc291cmNlU2Nhbm5lcl0g5Zu+54mH5Y6L57yp5qih5Z2X5Yqg6L295aSx6LSlOicsIGUpO1xyXG59XHJcblxyXG4vLyDlvJXmk47oo4HliarliIbmnpDmqKHlnZfvvIjnuq8gSlMg5qih5Z2X77yM5omr5o+PIGNjLmpzIOexu+azqOWGjOWIpOaWreWPr+ijgeWJqumhue+8iVxyXG5sZXQgZW5naW5lTW9kdWxlczogYW55ID0gbnVsbDtcclxudHJ5IHtcclxuICAgIGVuZ2luZU1vZHVsZXMgPSByZXF1aXJlKCcuLi8uLi9hbmFseXNpcy9lbmdpbmVNb2R1bGVzLmpzJyk7XHJcbiAgICBjb25zb2xlLmxvZygnW1Jlc291cmNlU2Nhbm5lcl0g5byV5pOO6KOB5Ymq5qih5Z2X5Yqg6L295oiQ5YqfJyk7XHJcbn0gY2F0Y2ggKGUpIHtcclxuICAgIGNvbnNvbGUuZXJyb3IoJ1tSZXNvdXJjZVNjYW5uZXJdIOW8leaTjuijgeWJquaooeWdl+WKoOi9veWksei0pTonLCBlKTtcclxufVxyXG5cclxuLy8g5a2X5L2T55im6Lqr5qih5Z2X77yIaGFyZmJ1enog5a2Q6ZuG5YyW77yM5Y+q5L+d55WZ6aG555uu5a6e6ZmF55So5Yiw55qE5a2X5b2i77yJXHJcbmxldCBmb250Q29tcHJlc3NvcjogYW55ID0gbnVsbDtcclxudHJ5IHtcclxuICAgIGZvbnRDb21wcmVzc29yID0gcmVxdWlyZSgnLi4vLi4vYW5hbHlzaXMvZm9udENvbXByZXNzb3IuanMnKTtcclxuICAgIGNvbnNvbGUubG9nKCdbUmVzb3VyY2VTY2FubmVyXSDlrZfkvZPnmKbouqvmqKHlnZfliqDovb3miJDlip8nKTtcclxufSBjYXRjaCAoZSkge1xyXG4gICAgY29uc29sZS5lcnJvcignW1Jlc291cmNlU2Nhbm5lcl0g5a2X5L2T55im6Lqr5qih5Z2X5Yqg6L295aSx6LSlOicsIGUpO1xyXG59XHJcblxyXG5jb25zdCB3cmFwID0gKGxhYmVsOiBzdHJpbmcsIGZuOiAoKSA9PiBhbnkpID0+IHtcclxuICAgIHRyeSB7XHJcbiAgICAgICAgY29uc3QgZGF0YSA9IGZuKCk7XHJcbiAgICAgICAgcmV0dXJuIFByb21pc2UucmVzb2x2ZShkYXRhKS50aGVuKFxyXG4gICAgICAgICAgICAodjogYW55KSA9PiAoeyBvazogdHJ1ZSwgZGF0YTogdiB9KSxcclxuICAgICAgICAgICAgKGU6IGFueSkgPT4ge1xyXG4gICAgICAgICAgICAgICAgY29uc29sZS5lcnJvcihgW1Jlc291cmNlU2Nhbm5lcl0gJHtsYWJlbH0g5aSx6LSlOmAsIGUpO1xyXG4gICAgICAgICAgICAgICAgcmV0dXJuIHsgb2s6IGZhbHNlLCBlcnJvcjogKGUgJiYgZS5tZXNzYWdlKSB8fCAn5pyq55+l6ZSZ6K+vJyB9O1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgKTtcclxuICAgIH0gY2F0Y2ggKGU6IGFueSkge1xyXG4gICAgICAgIGNvbnNvbGUuZXJyb3IoYFtSZXNvdXJjZVNjYW5uZXJdICR7bGFiZWx9IOWksei0pTpgLCBlKTtcclxuICAgICAgICByZXR1cm4gUHJvbWlzZS5yZXNvbHZlKHsgb2s6IGZhbHNlLCBlcnJvcjogKGUgJiYgZS5tZXNzYWdlKSB8fCAn5pyq55+l6ZSZ6K+vJyB9KTtcclxuICAgIH1cclxufTtcclxuXHJcbi8vID09PT09IOWbvueJh+ebuOWFs+iDveWKm++8iOmdouadv+aooeadv+mHjCB0aHVtYm5haWwgLyBpbWFnZVJlc29sdXRpb24gLyDljovnvKnpooTop4ggLyDnoa7orqTmm7/mjaIg5L6d6LWW6L+Z5Zub5Liq77yJID09PT09XHJcbih3aW5kb3cgYXMgYW55KS5fX3BsYXlhYmxlSW1hZ2VUaHVtYm5haWwgPSAoZnVsbFBhdGg6IHN0cmluZywgZXh0OiBzdHJpbmcpID0+IHtcclxuICAgIGlmICghaW1hZ2VDb21wcmVzc29yKSByZXR1cm4gUHJvbWlzZS5yZXNvbHZlKCcnKTtcclxuICAgIHJldHVybiBpbWFnZUNvbXByZXNzb3IucmVhZEltYWdlVGh1bWJuYWlsKGZ1bGxQYXRoLCBleHQpO1xyXG59O1xyXG5cclxuKHdpbmRvdyBhcyBhbnkpLl9fcGxheWFibGVJbWFnZVJlc29sdXRpb24gPSAoZnVsbFBhdGg6IHN0cmluZywgZXh0OiBzdHJpbmcpID0+IHtcclxuICAgIGlmICghaW1hZ2VDb21wcmVzc29yKSByZXR1cm4geyB3aWR0aDogMCwgaGVpZ2h0OiAwIH07XHJcbiAgICByZXR1cm4gaW1hZ2VDb21wcmVzc29yLnJlYWRJbWFnZVJlc29sdXRpb24oZnVsbFBhdGgsIGV4dCk7XHJcbn07XHJcblxyXG4od2luZG93IGFzIGFueSkuX19wbGF5YWJsZVByZXZpZXdDb21wcmVzcyA9IChmdWxsUGF0aDogc3RyaW5nLCBleHQ6IHN0cmluZywgc2NhbGVQZXJjZW50OiBudW1iZXIsIG9wdGlvbnM/OiBhbnkpID0+XHJcbiAgICB3cmFwKCfpooTop4jljovnvKknLCAoKSA9PiBpbWFnZUNvbXByZXNzb3IucHJldmlld0NvbXByZXNzKGZ1bGxQYXRoLCBleHQsIHNjYWxlUGVyY2VudCwgb3B0aW9ucykpO1xyXG5cclxuKHdpbmRvdyBhcyBhbnkpLl9fcGxheWFibGVNZWFzdXJlQ29tcHJlc3MgPSAoZnVsbFBhdGg6IHN0cmluZywgZXh0OiBzdHJpbmcpID0+XHJcbiAgICB3cmFwKCflrp7mtYvljovnvKknLCAoKSA9PiBpbWFnZUNvbXByZXNzb3IubWVhc3VyZUNvbXByZXNzZWRTaXplKGZ1bGxQYXRoLCBleHQpKTtcclxuXHJcbih3aW5kb3cgYXMgYW55KS5fX3BsYXlhYmxlQ29uZmlybUNvbXByZXNzID0gKGZ1bGxQYXRoOiBzdHJpbmcpID0+XHJcbiAgICB3cmFwKCfnoa7orqTljovnvKknLCAoKSA9PiBpbWFnZUNvbXByZXNzb3IuY29uZmlybUNvbXByZXNzSW1hZ2UoZnVsbFBhdGgpKTtcclxuXHJcbi8vIOi9rOagvOW8j++8iFBORyDihpQgSlBH77yJ77ya6aKE6KeIICsg56Gu6K6k5Lik5q2l77yM56Gu6K6k5pe25YaZ5paw5paH5Lu2Ly5tZXRhIOaUueWQjeS/neeVmSB1dWlkL+WIoOaXp+aWh+S7tlxyXG4od2luZG93IGFzIGFueSkuX19wbGF5YWJsZVByZXZpZXdDb252ZXJ0ID0gKGZ1bGxQYXRoOiBzdHJpbmcsIGV4dDogc3RyaW5nLCB0YXJnZXRFeHQ6IHN0cmluZywgb3B0aW9ucz86IGFueSkgPT5cclxuICAgIHdyYXAoJ+i9rOagvOW8j+mihOiniCcsICgpID0+IGltYWdlQ29tcHJlc3Nvci5wcmV2aWV3Q29udmVydChmdWxsUGF0aCwgZXh0LCB0YXJnZXRFeHQsIG9wdGlvbnMpKTtcclxuXHJcbih3aW5kb3cgYXMgYW55KS5fX3BsYXlhYmxlQ29uZmlybUNvbnZlcnQgPSAoZnVsbFBhdGg6IHN0cmluZykgPT5cclxuICAgIHdyYXAoJ+ehruiupOi9rOagvOW8jycsICgpID0+IGltYWdlQ29tcHJlc3Nvci5jb25maXJtQ29udmVydEltYWdlKGZ1bGxQYXRoKSk7XHJcblxyXG4vLyDkuIDplK7mibnph4/ljovnvKnvvIjpu5jorqTnrZbnlaXvvInvvJrlm77niYcgbW96anBlZyDoh6rliqjpmY3otKjlr7vkvJjvvIzml6DmlLbnm4roh6rliqjot7Pov4fkuI3lhpnmlofku7ZcclxuKHdpbmRvdyBhcyBhbnkpLl9fcGxheWFibGVCYXRjaENvbXByZXNzSW1hZ2UgPSAoZnVsbFBhdGg6IHN0cmluZywgZXh0OiBzdHJpbmcpID0+XHJcbiAgICB3cmFwKCfkuIDplK7ljovnvKnlm77niYcnLCAoKSA9PiBpbWFnZUNvbXByZXNzb3IuY29tcHJlc3NUb0RlZmF1bHQoZnVsbFBhdGgsIGV4dCkpO1xyXG5cclxuLy8g6Z+z6aKR5Y6L57yp5qih5Z2X77yIZmZtcGVnLndhc23vvIzpppbmrKHkvb/nlKjml7bmiY3liqDovb3lvJXmk47vvIlcclxubGV0IGF1ZGlvQ29tcHJlc3NvcjogYW55ID0gbnVsbDtcclxudHJ5IHtcclxuICAgIGF1ZGlvQ29tcHJlc3NvciA9IHJlcXVpcmUoJy4uLy4uL2FuYWx5c2lzL2F1ZGlvQ29tcHJlc3Nvci5qcycpO1xyXG4gICAgY29uc29sZS5sb2coJ1tSZXNvdXJjZVNjYW5uZXJdIOmfs+mikeWOi+e8qeaooeWdl+WKoOi9veaIkOWKnycpO1xyXG59IGNhdGNoIChlKSB7XHJcbiAgICBjb25zb2xlLmVycm9yKCdbUmVzb3VyY2VTY2FubmVyXSDpn7PpopHljovnvKnmqKHlnZfliqDovb3lpLHotKU6JywgZSk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIG5lZWRBdWRpbygpOiBhbnkge1xyXG4gICAgaWYgKCFhdWRpb0NvbXByZXNzb3IpIHRocm93IG5ldyBFcnJvcign6Z+z6aKR5Y6L57yp5qih5Z2X5pyq5Yqg6L2977yM6K+35p+l55yL5o6n5Yi25Y+w6ZSZ6K+vJyk7XHJcbiAgICByZXR1cm4gYXVkaW9Db21wcmVzc29yO1xyXG59XHJcblxyXG4vLyA9PT09PSDpn7PpopHnm7jlhbPog73lipsgPT09PT1cclxuKHdpbmRvdyBhcyBhbnkpLl9fcGxheWFibGVBdWRpb1Byb2JlID0gKGZ1bGxQYXRoOiBzdHJpbmcpID0+XHJcbiAgICB3cmFwKCfpn7PpopHkv6Hmga8nLCAoKSA9PiBuZWVkQXVkaW8oKS5wcm9iZUF1ZGlvKGZ1bGxQYXRoKSk7XHJcblxyXG4od2luZG93IGFzIGFueSkuX19wbGF5YWJsZUF1ZGlvUGVha3MgPSAoZnVsbFBhdGg6IHN0cmluZywgYnVja2V0cz86IG51bWJlcikgPT5cclxuICAgIHdyYXAoJ+mfs+mikeazouW9oicsICgpID0+IG5lZWRBdWRpbygpLmdldEF1ZGlvUGVha3MoZnVsbFBhdGgsIGJ1Y2tldHMpKTtcclxuXHJcbih3aW5kb3cgYXMgYW55KS5fX3BsYXlhYmxlQXVkaW9QcmV2aWV3Q29tcHJlc3MgPSAoZnVsbFBhdGg6IHN0cmluZywgb3B0aW9uczogYW55KSA9PlxyXG4gICAgd3JhcCgn6Z+z6aKR6aKE6KeI5Y6L57ypJywgKCkgPT4gbmVlZEF1ZGlvKCkucHJldmlld0NvbXByZXNzKGZ1bGxQYXRoLCBvcHRpb25zKSk7XHJcblxyXG4vLyDliJfooajmibnph4/lrp7mtYvvvJrmjInpu5jorqTnrZbnlaXljovkuIDmrKHvvIjkuI3lhpnmlofku7bjgIHkuI3ov5vnoa7orqTnvJPlrZjvvIlcclxuKHdpbmRvdyBhcyBhbnkpLl9fcGxheWFibGVNZWFzdXJlQXVkaW8gPSAoZnVsbFBhdGg6IHN0cmluZywgb3B0aW9ucz86IGFueSkgPT5cclxuICAgIHdyYXAoJ+mfs+mikem7mOiupOetlueVpeWunua1iycsICgpID0+IG5lZWRBdWRpbygpLm1lYXN1cmVDb21wcmVzc2VkU2l6ZShmdWxsUGF0aCwgb3B0aW9ucykpO1xyXG5cclxuKHdpbmRvdyBhcyBhbnkpLl9fcGxheWFibGVBdWRpb0NvbmZpcm1Db21wcmVzcyA9IChmdWxsUGF0aDogc3RyaW5nKSA9PlxyXG4gICAgd3JhcCgn6Z+z6aKR56Gu6K6k5pu/5o2iJywgKCkgPT4gbmVlZEF1ZGlvKCkuY29uZmlybUNvbXByZXNzKGZ1bGxQYXRoKSk7XHJcblxyXG4vLyDkuIDplK7mibnph4/ljovnvKnvvIjpu5jorqTnrZbnlaXvvInvvJrpmY3noIHnjocv5Y2V5aOw6YGT77yM5peg5pS255uK6Lez6L+H77yM5Y6f5Lu26Ieq5Yqo5aSH5Lu9XHJcbih3aW5kb3cgYXMgYW55KS5fX3BsYXlhYmxlQmF0Y2hDb21wcmVzc0F1ZGlvID0gKGZ1bGxQYXRoOiBzdHJpbmcpID0+XHJcbiAgICB3cmFwKCfkuIDplK7ljovnvKnpn7PpopEnLCAoKSA9PiBuZWVkQXVkaW8oKS5jb21wcmVzc1dpdGhEZWZhdWx0KGZ1bGxQYXRoKSk7XHJcblxyXG4vLyA9PT09PSDlvJXmk47oo4HliarliIbmnpAgPT09PT1cclxuKHdpbmRvdyBhcyBhbnkpLl9fcGxheWFibGVFbmdpbmVBbmFseXplID0gKHByb2plY3RQYXRoOiBzdHJpbmcpID0+IHtcclxuICAgIGlmICghZW5naW5lTW9kdWxlcykgcmV0dXJuIFByb21pc2UucmVzb2x2ZSh7IG9rOiBmYWxzZSwgZXJyb3I6ICflvJXmk47oo4HliarmqKHlnZfmnKrliqDovb3vvIzor7fmn6XnnIvmjqfliLblj7DplJnor68nIH0pO1xyXG4gICAgcmV0dXJuIHdyYXAoJ+W8leaTjuijgeWJquWIhuaekCcsICgpID0+IGVuZ2luZU1vZHVsZXMuYW5hbHl6ZUVuZ2luZU1vZHVsZXMocHJvamVjdFBhdGgpKTtcclxufTtcclxuXHJcbi8vID09PT09IOWtl+S9k+eYpui6q++8iGhhcmZidXp6IOWtkOmbhuWMlu+8iSA9PT09PVxyXG4od2luZG93IGFzIGFueSkuX19wbGF5YWJsZUZvbnRDb2xsZWN0ID0gKHByb2plY3RQYXRoOiBzdHJpbmcsIG9wdGlvbnM/OiBhbnkpID0+IHtcclxuICAgIGlmICghZm9udENvbXByZXNzb3IpIHJldHVybiBQcm9taXNlLnJlc29sdmUoeyBvazogZmFsc2UsIGVycm9yOiAn5a2X5L2T55im6Lqr5qih5Z2X5pyq5Yqg6L2977yM6K+35p+l55yL5o6n5Yi25Y+w6ZSZ6K+vJyB9KTtcclxuICAgIHJldHVybiB3cmFwKCfph4fpm4blrZfkvZPlrZfnrKYnLCAoKSA9PiBmb250Q29tcHJlc3Nvci5jb2xsZWN0UHJvamVjdENoYXJzKHByb2plY3RQYXRoLCBvcHRpb25zKSk7XHJcbn07XHJcblxyXG4od2luZG93IGFzIGFueSkuX19wbGF5YWJsZUZvbnRQcmV2aWV3ID0gKGZvbnRQYXRoOiBzdHJpbmcsIHRleHQ6IHN0cmluZykgPT4ge1xyXG4gICAgaWYgKCFmb250Q29tcHJlc3NvcikgcmV0dXJuIFByb21pc2UucmVzb2x2ZSh7IG9rOiBmYWxzZSwgZXJyb3I6ICflrZfkvZPnmKbouqvmqKHlnZfmnKrliqDovb3vvIzor7fmn6XnnIvmjqfliLblj7DplJnor68nIH0pO1xyXG4gICAgcmV0dXJuIHdyYXAoJ+Wtl+S9k+eYpui6q+mihOiniCcsICgpID0+IGZvbnRDb21wcmVzc29yLnByZXZpZXdTdWJzZXQoZm9udFBhdGgsIHRleHQpKTtcclxufTtcclxuXHJcbih3aW5kb3cgYXMgYW55KS5fX3BsYXlhYmxlRm9udEFwcGx5ID0gKGZvbnRQYXRoOiBzdHJpbmcsIHRleHQ6IHN0cmluZykgPT4ge1xyXG4gICAgaWYgKCFmb250Q29tcHJlc3NvcikgcmV0dXJuIFByb21pc2UucmVzb2x2ZSh7IG9rOiBmYWxzZSwgZXJyb3I6ICflrZfkvZPnmKbouqvmqKHlnZfmnKrliqDovb3vvIzor7fmn6XnnIvmjqfliLblj7DplJnor68nIH0pO1xyXG4gICAgcmV0dXJuIHdyYXAoJ+Wtl+S9k+eYpui6q+W6lOeUqCcsICgpID0+IGZvbnRDb21wcmVzc29yLmFwcGx5U3Vic2V0KGZvbnRQYXRoLCB0ZXh0KSk7XHJcbn07XHJcblxyXG4od2luZG93IGFzIGFueSkuX19wbGF5YWJsZUF1ZGlvRW5naW5lU3RhdHVzID0gKCkgPT4ge1xyXG4gICAgdHJ5IHtcclxuICAgICAgICByZXR1cm4geyBvazogdHJ1ZSwgcmVhZHk6ICEhKGF1ZGlvQ29tcHJlc3NvciAmJiBhdWRpb0NvbXByZXNzb3IuaXNFbmdpbmVSZWFkeSgpKSB9O1xyXG4gICAgfSBjYXRjaCAoZTogYW55KSB7XHJcbiAgICAgICAgcmV0dXJuIHsgb2s6IGZhbHNlLCBlcnJvcjogKGUgJiYgZS5tZXNzYWdlKSB8fCAn5pyq55+l6ZSZ6K+vJyB9O1xyXG4gICAgfVxyXG59O1xyXG5cclxuKHdpbmRvdyBhcyBhbnkpLl9fcGxheWFibGVSdW5BbmFseXNpcyA9IGFzeW5jIChwcm9qZWN0UGF0aDogc3RyaW5nLCBvblByb2dyZXNzPzogKHRhc2s6IHN0cmluZywgcDogbnVtYmVyKSA9PiB2b2lkKSA9PiB7XHJcbiAgICBjb25zb2xlLmxvZygnW1Jlc291cmNlU2Nhbm5lcl0gPT09PT09PT09PSDlvIDlp4vmiavmj48gPT09PT09PT09PScpO1xyXG4gICAgY29uc29sZS5sb2coJ1tSZXNvdXJjZVNjYW5uZXJdIOmhueebrui3r+W+hDonLCBwcm9qZWN0UGF0aCk7XHJcbiAgICBpZiAoIWFuYWx5c2lzTW9kdWxlKSB7XHJcbiAgICAgICAgY29uc29sZS5lcnJvcignW1Jlc291cmNlU2Nhbm5lcl0g5YiG5p6Q5qih5Z2X5pyq5Yqg6L2977yM5peg5rOV5omr5o+PJyk7XHJcbiAgICAgICAgcmV0dXJuIHsgc3VjY2VzczogZmFsc2UsIGVycm9yOiAn5YiG5p6Q5qih5Z2X5pyq5Yqg6L2977yM6K+35p+l55yL5o6n5Yi25Y+w6ZSZ6K+v5pel5b+XJyB9O1xyXG4gICAgfVxyXG4gICAgdHJ5IHtcclxuICAgICAgICBjb25zdCBkYXRhID0gYXdhaXQgYW5hbHlzaXNNb2R1bGUucnVuQW5hbHlzaXMocHJvamVjdFBhdGgsIG9uUHJvZ3Jlc3MpO1xyXG4gICAgICAgIGNvbnNvbGUubG9nKCdbUmVzb3VyY2VTY2FubmVyXSDmiavmj4/miJDlip8sIOWMheS9kzonLCBkYXRhLnRvdGFsS0IudG9GaXhlZCgxKSArICcgS0IgLyAnICsgZGF0YS5saW1pdEtCICsgJyBLQiwg5paH5Lu25pWwOicsIGRhdGEuZmlsZUNvdW50KTtcclxuICAgICAgICByZXR1cm4geyBzdWNjZXNzOiB0cnVlLCBkYXRhIH07XHJcbiAgICB9IGNhdGNoIChlOiBhbnkpIHtcclxuICAgICAgICBjb25zb2xlLmVycm9yKCdbUmVzb3VyY2VTY2FubmVyXSDmiavmj4/lpLHotKUsIOWujOaVtOmUmeivrzonLCBlKTtcclxuICAgICAgICBjb25zb2xlLmVycm9yKCdbUmVzb3VyY2VTY2FubmVyXSDplJnor6/loIbmoIg6JywgZSAmJiBlLnN0YWNrKTtcclxuICAgICAgICByZXR1cm4geyBzdWNjZXNzOiBmYWxzZSwgZXJyb3I6IChlICYmIGUubWVzc2FnZSkgfHwgJ+acquefpemUmeivrycgfTtcclxuICAgIH1cclxufTtcclxuXHJcbm1vZHVsZS5leHBvcnRzID0gRWRpdG9yLlBhbmVsLmRlZmluZSh7XHJcbiAgICBsaXN0ZW5lcnM6IHtcclxuICAgICAgICBzaG93KCkgeyBjb25zb2xlLmxvZygnc2hvdycpOyB9LFxyXG4gICAgICAgIGhpZGUoKSB7IGNvbnNvbGUubG9nKCdoaWRlJyk7IH0sXHJcbiAgICB9LFxyXG4gICAgdGVtcGxhdGU6IHJlYWRGaWxlU3luYyhqb2luKF9fZGlybmFtZSwgJy4uLy4uLy4uL3N0YXRpYy90ZW1wbGF0ZS9kZWZhdWx0L2luZGV4Lmh0bWwnKSwgJ3V0Zi04JyksXHJcbiAgICBzdHlsZTogcmVhZEZpbGVTeW5jKGpvaW4oX19kaXJuYW1lLCAnLi4vLi4vLi4vc3RhdGljL3N0eWxlL2RlZmF1bHQvaW5kZXguY3NzJyksICd1dGYtOCcpLFxyXG4gICAgJDogeyBhcHA6ICcjYXBwJyB9LFxyXG4gICAgbWV0aG9kczoge1xyXG4gICAgICAgIGhlbGxvKCkgeyBjb25zb2xlLmxvZygnaGVsbG8nKTsgfSxcclxuICAgIH0sXHJcbiAgICByZWFkeSgpIHtcclxuICAgICAgICBpZiAodGhpcy4kLmFwcCkge1xyXG4gICAgICAgICAgICAvLyDor7vlj5YgVnVlIOe7hOS7tuWumuS5iVxyXG4gICAgICAgICAgICBjb25zdCBzY2FubmVySHRtbCA9IHJlYWRGaWxlU3luYyhqb2luKF9fZGlybmFtZSwgJy4uLy4uLy4uL3N0YXRpYy90ZW1wbGF0ZS92dWUvc2Nhbm5lci5odG1sJyksICd1dGYtOCcpO1xyXG5cclxuICAgICAgICAgICAgLy8g5LuOIDxzY3JpcHQ+IOagh+etvuS4reaPkOWPliBWdWUg57uE5Lu26YCJ6aG5XHJcbiAgICAgICAgICAgIGxldCBjb21wb25lbnRPcHRpb25zOiBhbnkgPSBudWxsO1xyXG4gICAgICAgICAgICBjb25zdCBzY3JpcHRNYXRjaCA9IHNjYW5uZXJIdG1sLm1hdGNoKC88c2NyaXB0PihbXFxzXFxTXSo/KTxcXC9zY3JpcHQ+Lyk7XHJcbiAgICAgICAgICAgIGlmIChzY3JpcHRNYXRjaCkge1xyXG4gICAgICAgICAgICAgICAgdHJ5IHtcclxuICAgICAgICAgICAgICAgICAgICBjb25zb2xlLmxvZygnW1Jlc291cmNlU2Nhbm5lcl0gPT09PT09PT09PSDlvIDlp4vop6PmnpAgVnVlIOe7hOS7tiA9PT09PT09PT09Jyk7XHJcbiAgICAgICAgICAgICAgICAgICAgY29uc3Qgc2NyaXB0Q29udGVudCA9IHNjcmlwdE1hdGNoWzFdO1xyXG4gICAgICAgICAgICAgICAgICAgIGNvbnNvbGUubG9nKCdbUmVzb3VyY2VTY2FubmVyXSDohJrmnKzplb/luqY6Jywgc2NyaXB0Q29udGVudC5sZW5ndGgpO1xyXG4gICAgICAgICAgICAgICAgICAgIFxyXG4gICAgICAgICAgICAgICAgICAgIC8vIOajgOafpeaYr+WQpuaciSBleHBvcnQgZGVmYXVsdFxyXG4gICAgICAgICAgICAgICAgICAgIGlmIChzY3JpcHRDb250ZW50LmluY2x1ZGVzKCdleHBvcnQgZGVmYXVsdCcpKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIGNvbnNvbGUubG9nKCdbUmVzb3VyY2VTY2FubmVyXSDmo4DmtYvliLAgZXhwb3J0IGRlZmF1bHTvvIzmraPlnKjmj5Dlj5YuLi4nKTtcclxuICAgICAgICAgICAgICAgICAgICAgICAgXHJcbiAgICAgICAgICAgICAgICAgICAgICAgIC8vIOWOu+aOiSBcImV4cG9ydCBkZWZhdWx0XCIg5YmN57yA77yI5YyF5ous5YmN6Z2i55qE5omA5pyJ56m655m95a2X56ym77yJXHJcbiAgICAgICAgICAgICAgICAgICAgICAgIGNvbnN0IHdpdGhvdXRFeHBvcnQgPSBzY3JpcHRDb250ZW50LnJlcGxhY2UoL15bXFxzXFxTXSo/ZXhwb3J0XFxzK2RlZmF1bHRcXHMrLywgJycpO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICBjb25zb2xlLmxvZygnW1Jlc291cmNlU2Nhbm5lcl0g56e76ZmkIGV4cG9ydCDlkI7plb/luqY6Jywgd2l0aG91dEV4cG9ydC5sZW5ndGgpO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICBcclxuICAgICAgICAgICAgICAgICAgICAgICAgLy8g5qOA5p+l5piv5ZCm5LulIHsg5byA5aS0XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIGNvbnN0IGZpcnN0Q2hhciA9IHdpdGhvdXRFeHBvcnQudHJpbSgpLmNoYXJBdCgwKTtcclxuICAgICAgICAgICAgICAgICAgICAgICAgY29uc29sZS5sb2coJ1tSZXNvdXJjZVNjYW5uZXJdIOesrOS4gOS4quWtl+espjonLCBmaXJzdENoYXIpO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICBcclxuICAgICAgICAgICAgICAgICAgICAgICAgaWYgKGZpcnN0Q2hhciA9PT0gJ3snKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICAvLyDmib7liLDljLnphY3nmoQgfSDnu5PmnZ/kvY3nva5cclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgIGxldCBicmFjZUNvdW50ID0gMDtcclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgIGxldCBmb3VuZFN0YXJ0ID0gZmFsc2U7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICBsZXQgZW5kUG9zID0gMDtcclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgIGZvciAobGV0IGkgPSAwOyBpIDwgd2l0aG91dEV4cG9ydC5sZW5ndGg7IGkrKykge1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIGNvbnN0IGNoYXIgPSB3aXRob3V0RXhwb3J0W2ldO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIGlmIChjaGFyID09PSAneycpIHtcclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgYnJhY2VDb3VudCsrO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICBmb3VuZFN0YXJ0ID0gdHJ1ZTtcclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICB9IGVsc2UgaWYgKGNoYXIgPT09ICd9Jykge1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICBicmFjZUNvdW50LS07XHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIGlmIChicmFjZUNvdW50ID09PSAwICYmIGZvdW5kU3RhcnQpIHtcclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIGVuZFBvcyA9IGkgKyAxO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgYnJlYWs7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICBjb25zdCBvYmpDb250ZW50ID0gd2l0aG91dEV4cG9ydC5zdWJzdHJpbmcoMCwgZW5kUG9zKTtcclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgIGNvbnNvbGUubG9nKCdbUmVzb3VyY2VTY2FubmVyXSDmj5Dlj5bnmoTlr7nosaHlhoXlrrnplb/luqY6Jywgb2JqQ29udGVudC5sZW5ndGgpO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgY29uc29sZS5sb2coJ1tSZXNvdXJjZVNjYW5uZXJdIOWGheWuueWJjSAxMDAg5a2X56ymOicsIG9iakNvbnRlbnQuc3Vic3RyaW5nKDAsIDEwMCkpO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgXHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICAvLyDlsIYgRWRpdG9yIOS9nOS4uuWPguaVsOS8oOWFpVxyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgdHJ5IHtcclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICBjb25zdCBmdW5jID0gbmV3IEZ1bmN0aW9uKCdFZGl0b3InLCAncmV0dXJuICcgKyBvYmpDb250ZW50KTtcclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICBjb21wb25lbnRPcHRpb25zID0gZnVuYyhFZGl0b3IpO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIGNvbnNvbGUubG9nKCdbUmVzb3VyY2VTY2FubmVyXSDinJMgVnVlIOe7hOS7tuWIm+W7uuaIkOWKnycpO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIFxyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIC8vIOaPkOWPliBIVE1MIOaooeadv+mDqOWIhu+8iDxzY3JpcHQ+IOagh+etvuS5i+WJjeeahOWGheWuue+8iVxyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIGNvbnN0IGh0bWxUZW1wbGF0ZSA9IHNjYW5uZXJIdG1sLnN1YnN0cmluZygwLCBzY2FubmVySHRtbC5pbmRleE9mKCc8c2NyaXB0PicpKTtcclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICBjb21wb25lbnRPcHRpb25zLnRlbXBsYXRlID0gaHRtbFRlbXBsYXRlO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgfSBjYXRjaCAoZTI6IGFueSkge1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIGNvbnNvbGUuZXJyb3IoJ1tSZXNvdXJjZVNjYW5uZXJdIOKclyBuZXcgRnVuY3Rpb24oKSDmiafooYzlpLHotKU6JywgZTIpO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIGNvbnNvbGUuZXJyb3IoJ1tSZXNvdXJjZVNjYW5uZXJdIOWwneivleaJp+ihjOeahOS7o+eggeeJh+autTonLCBvYmpDb250ZW50LnN1YnN0cmluZygwLCA1MDApKTtcclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICBjb25zb2xlLmVycm9yKCdbUmVzb3VyY2VTY2FubmVyXSDplJnor6/loIbmoIg6JywgZTIgJiYgZTIuc3RhY2spO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAgICAgICAgICAgICB9IGVsc2Uge1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgY29uc29sZS5lcnJvcignW1Jlc291cmNlU2Nhbm5lcl0g4pyXIOenu+mZpCBleHBvcnQg5ZCO5LiN5LulIHsg5byA5aS0Jyk7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgICAgICB9IGVsc2Uge1xyXG4gICAgICAgICAgICAgICAgICAgICAgICBjb25zb2xlLmxvZygnW1Jlc291cmNlU2Nhbm5lcl0g5pyq5qOA5rWL5YiwIGV4cG9ydCBkZWZhdWx077yM5bCd6K+V55u05o6l6Kej5p6QJyk7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIGNvbnN0IGZ1bmMgPSBuZXcgRnVuY3Rpb24oc2NyaXB0Q29udGVudCk7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIGNvbXBvbmVudE9wdGlvbnMgPSBmdW5jKCk7XHJcbiAgICAgICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAgICAgfSBjYXRjaCAoZTogYW55KSB7XHJcbiAgICAgICAgICAgICAgICAgICAgY29uc29sZS5lcnJvcignW1Jlc291cmNlU2Nhbm5lcl0g4pyXIOino+aekCBWdWUg57uE5Lu25aSx6LSlOicsIGUpO1xyXG4gICAgICAgICAgICAgICAgICAgIGNvbnNvbGUuZXJyb3IoJ1tSZXNvdXJjZVNjYW5uZXJdIOmUmeivr+WghuagiDonLCBlICYmIGUuc3RhY2spO1xyXG4gICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICB9XHJcblxyXG4gICAgICAgICAgICBpZiAoIWNvbXBvbmVudE9wdGlvbnMpIHtcclxuICAgICAgICAgICAgICAgIGNvbnNvbGUud2FybignW1Jlc291cmNlU2Nhbm5lcl0g4pqgIOaXoOazleaPkOWPlue7hOS7tu+8jOS9v+eUqOm7mOiupOaooeadvycpO1xyXG4gICAgICAgICAgICAgICAgY29tcG9uZW50T3B0aW9ucyA9IHsgdGVtcGxhdGU6ICc8ZGl2Pue7hOS7tuWKoOi9veWksei0pTwvZGl2PicgfTtcclxuICAgICAgICAgICAgfVxyXG5cclxuICAgICAgICAgICAgLy8g5Yib5bu6IFZ1ZSBhcHBcclxuICAgICAgICAgICAgY29uc29sZS5sb2coJ1tSZXNvdXJjZVNjYW5uZXJdIOato+WcqOWIm+W7uiBWdWUgQXBwLi4uJyk7XHJcbiAgICAgICAgICAgIGNvbnN0IGFwcCA9IGNyZWF0ZUFwcChjb21wb25lbnRPcHRpb25zKTtcclxuICAgICAgICAgICAgYXBwLmNvbmZpZy5jb21waWxlck9wdGlvbnMuaXNDdXN0b21FbGVtZW50ID0gKHRhZzogc3RyaW5nKSA9PiB0YWcuc3RhcnRzV2l0aCgndWktJyk7XHJcbiAgICAgICAgICAgIGFwcC5tb3VudCh0aGlzLiQuYXBwKTtcclxuICAgICAgICAgICAgcGFuZWxEYXRhTWFwLnNldCh0aGlzLCBhcHApO1xyXG4gICAgICAgICAgICBjb25zb2xlLmxvZygnW1Jlc291cmNlU2Nhbm5lcl0gPT09PT09PT09PSBWdWUgQXBwIOaMgui9veWujOaIkCA9PT09PT09PT09Jyk7XHJcbiAgICAgICAgfVxyXG4gICAgfSxcclxuICAgIGJlZm9yZUNsb3NlKCkgeyB9LFxyXG4gICAgY2xvc2UoKSB7XHJcbiAgICAgICAgY29uc3QgYXBwID0gcGFuZWxEYXRhTWFwLmdldCh0aGlzKTtcclxuICAgICAgICBpZiAoYXBwKSB7IGFwcC51bm1vdW50KCk7IH1cclxuICAgIH0sXHJcbn0pO1xyXG4iXX0=