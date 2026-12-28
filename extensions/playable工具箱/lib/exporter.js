var fs = require('fs');
var path = require('path');
var zlib = require('zlib');

// 所有渠道列表（按两列布局排序）
const ALL_CHANNELS = [
    'adikteev',   'appier',     'applovin',   'bigo',
    'chartboost', 'common',     'facebook',   'gdt',
    'google',     'inmobi',     'ironsource', 'kwai',
    'liftoff',    'mintegral',  'moloco',     'nefta',
    'news',       'pangle',     'snapchat',   'tiktok',
    'unity',      'vungle',     'yandex',     'remerge',
];

// 默认后缀配置
const DEFAULT_EXTENSIONS = {
    'adikteev':     ['.zip'],
    'applovin':     ['.html'],
    'facebook':     ['.zip'],
    'google':       ['.zip'],
    'inmobi':       ['.zip'],
    'ironsource':   ['.html'],
    'liftoff':      ['.zip'],
    'mintegral':    ['.html'],
    'moloco':       ['.html'],
    'snapchat':     ['.zip'],
    'tiktok':       ['.zip'],
    'unity':        ['.html'],
    'remerge':      ['.zip'],
};

// 数据源目录（按顺序查找，先 渠道包 后 super-html）
function sourceFolders() {
    return [
        path.join(Editor.Project.path, 'build', '渠道包'),
        path.join(Editor.Project.path, 'build', 'super-html'),
    ];
}

/**
 * 获取所有渠道列表
 */
function getAllChannels() {
    return ALL_CHANNELS;
}

/**
 * 获取默认渠道配置
 * @returns {Object} { channelName: ['.html', '.zip'] }
 */
function getDefaultConfig() {
    const config = {};
    ALL_CHANNELS.forEach(ch => {
        config[ch] = DEFAULT_EXTENSIONS[ch] || [];
    });
    return config;
}

// CRC32（Node >= 20.15 内置 zlib.crc32）
const crc32Table = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        t[n] = c >>> 0;
    }
    return t;
})();

function crc32(buf) {
    if (typeof zlib.crc32 === 'function') return zlib.crc32(buf) >>> 0;
    let c = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) c = crc32Table[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
}

// 手写 zip 容器（DEFLATE），files: [{ name, data: Buffer }]
function makeZip(files) {
    const chunks = [];
    const central = [];
    let offset = 0;
    for (const f of files) {
        const nameBuf = Buffer.from(f.name, 'utf8');
        const raw = zlib.deflateRawSync(f.data);
        const crc = crc32(f.data);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);       // version needed
        local.writeUInt16LE(0x0800, 6);   // flags: UTF-8 文件名
        local.writeUInt16LE(8, 8);        // method: deflate
        local.writeUInt16LE(0, 10);       // time
        local.writeUInt16LE(0, 12);       // date
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(raw.length, 18);
        local.writeUInt32LE(f.data.length, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        local.writeUInt16LE(0, 28);
        chunks.push(local, nameBuf, raw);

        const cen = Buffer.alloc(46);
        cen.writeUInt32LE(0x02014b50, 0);
        cen.writeUInt16LE(20, 4);
        cen.writeUInt16LE(20, 6);
        cen.writeUInt16LE(0x0800, 8);
        cen.writeUInt16LE(8, 10);
        cen.writeUInt32LE(crc, 16);
        cen.writeUInt32LE(raw.length, 20);
        cen.writeUInt32LE(f.data.length, 24);
        cen.writeUInt16LE(nameBuf.length, 28);
        cen.writeUInt32LE(offset, 42);
        central.push(Buffer.concat([cen, nameBuf]));
        offset += 30 + nameBuf.length + raw.length;
    }
    const cd = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(cd.length, 12);
    end.writeUInt32LE(offset, 16);
    end.writeUInt16LE(0, 20);
    return Buffer.concat([...chunks, cd, end]);
}

/**
 * 在数据源目录中定位渠道产物目录（html-studio 优先，super-html 回退）
 */
function findChannelDir(channelName) {
    for (const root of sourceFolders()) {
        const dir = path.join(root, channelName);
        if (fs.existsSync(dir) && fs.readdirSync(dir).some(f => /\.(html|zip)$/i.test(f))) return dir;
    }
    return null;
}

/**
 * 执行构建导出
 * 源: build/html-studio/{channel}/ 或 build/super-html/{channel}/ 下的 {迭代名}_{channel}[变体].{html,zip}
 *     （多个迭代的渠道包共存，文件名前缀即迭代名）
 * 导出: build/{projectName}交付/{迭代名}/{迭代名}_{channel}[变体].{ext}
 *     - 按文件自身的迭代前缀归类到各自迭代文件夹，多迭代共存互不影响
 *     - 同一迭代重复导出会先清空该迭代文件夹（幂等）；其他迭代不受影响
 * 按面板选中的格式导出：要 zip 而源是 html 时，现场把 html 压成 zip（内含 index.html）
 * @param {Object} folderExtensions - 渠道后缀配置 { channelName: ['.html', '.zip'] }
 * @param {string} [buildName] - 已废弃：迭代名从源文件名前缀自动识别
 */
function runBuild(folderExtensions, buildName) {
    const projectName = JSON.parse(fs.readFileSync(path.join(Editor.Project.path, 'package.json'), 'utf-8')).name;
    const deliveryRoot = path.join(Editor.Project.path, 'build', `${projectName}交付`);

    console.log(`目标文件夹: ${deliveryRoot}`);

    // 收集所有要导出的产物（按渠道勾选）
    const jobs = []; // { channelName, baseName, prefix, ext, src }
    Object.keys(folderExtensions).forEach(channelName => {
        const allowedExtensions = folderExtensions[channelName];
        if (!allowedExtensions || allowedExtensions.length === 0) {
            console.log(`跳过渠道: ${channelName} - 未选择后缀`);
            return;
        }
        const srcChannelDir = findChannelDir(channelName);
        if (!srcChannelDir) {
            console.log(`跳过渠道: ${channelName} - 未找到产物目录 (html-studio / super-html 均无)`);
            return;
        }

        const files = fs.readdirSync(srcChannelDir).filter(f => /\.(html|zip)$/i.test(f) && fs.statSync(path.join(srcChannelDir, f)).isFile());
        files.forEach(file => {
            const fileExt = path.extname(file).toLowerCase();
            const baseName = path.basename(file, fileExt);
            const channelMarker = `_${channelName}`;
            const idx = baseName.indexOf(channelMarker);
            if (idx === -1) {
                console.log(`  跳过: ${file} - 文件名格式不匹配 (找不到 _${channelName})`);
                return;
            }
            const prefix = baseName.slice(0, idx);
            if (!prefix) {
                console.log(`  跳过: ${file} - 前缀为空`);
                return;
            }
            jobs.push({ channelName, baseName, prefix, ext: fileExt, src: path.join(srcChannelDir, file) });
        });
    });

    if (!jobs.length) {
        console.log('没有可导出的产物');
        return;
    }

    // 清空受影响的迭代文件夹（同前缀 = 同迭代，重复导出幂等；其他迭代不受影响）
    const prefixes = [...new Set(jobs.map(j => j.prefix))];
    for (const p of prefixes) {
        const dir = path.join(deliveryRoot, p);
        if (fs.existsSync(dir)) {
            rmDirAll(dir, false);
            console.log(`清空迭代文件夹: ${p}/`);
        }
    }

    // 导出：平铺在各自迭代文件夹内，文件名 = 迭代名_渠道[变体].ext（zip 包内为 index.html）
    for (const job of jobs) {
        const { channelName, baseName, prefix, ext, src } = job;
        folderExtensions[channelName].forEach(wantExt => {
            const targetPath = path.join(deliveryRoot, prefix, `${baseName}${wantExt}`);
            fs.mkdirSync(path.dirname(targetPath), { recursive: true });
            if (ext === wantExt) {
                fs.copyFileSync(src, targetPath);
                console.log(`  拷贝: ${baseName}${ext} → ${prefix}/${baseName}${wantExt}`);
            } else if (wantExt === '.zip' && ext === '.html') {
                // 源是 html，目标是 zip：压缩成 zip，内含 index.html
                const zipBuf = makeZip([{ name: 'index.html', data: fs.readFileSync(src) }]);
                if (channelName === 'google') require('./compliance').limits(channelName,zipBuf.length);
                fs.writeFileSync(targetPath, zipBuf);
                console.log(`  压缩: ${baseName}.html → ${prefix}/${baseName}.zip (内含 index.html)`);
            } else if (wantExt === '.html' && ext === '.zip') {
                console.log(`  跳过: ${baseName} - 源是 zip 无法转出 html（未实现解压）`);
            }
        });
    }

    console.log('导出完成');

    // 导出后自动把打点事件注入到交付目录（清单为空时跳过）
    try {
        const tr = require('./trackEvents').injectChannels(Editor.Project.path);
        if (!tr.skipped && tr.total > 0) console.log(`打点事件已注入 ${tr.count}/${tr.total} 个交付文件`);
    } catch (e) {
        console.warn('打点事件注入失败（不影响导出）:', e.message);
    }
}

// 递归删除目录
function rmDirAll(dirPath, removeSelf) {
    if (!fs.existsSync(dirPath)) return;

    const files = fs.readdirSync(dirPath);
    files.forEach(file => {
        const filePath = path.join(dirPath, file);
        const stat = fs.statSync(filePath);
        if (stat.isDirectory()) {
            rmDirAll(filePath, true);
        } else {
            fs.unlinkSync(filePath);
        }
    });

    if (removeSelf) {
        fs.rmdirSync(dirPath);
    }
}

module.exports = { makeZip, runBuild, getAllChannels, getDefaultConfig };
