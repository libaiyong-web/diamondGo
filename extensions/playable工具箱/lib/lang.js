'use strict';

// 多语言翻译模块（移植自 multi-lang-tool）
// 输入英文 → Bing 网页免费翻译成 21 种语言 → 写入 lanData.ts

const fs = require('fs');
const path = require('path');
const https = require('https');

// lanData.ts 中的语言标识 -> 翻译接口使用的语言代码
const LANGS = {
    'EN': 'en',
    'DE': 'de',
    'FR': 'fr',
    'ES': 'es',
    'PT': 'pt',
    'PL': 'pl',
    'NL': 'nl',
    'TR': 'tr',
    'AR': 'ar',
    'ZH-TW': 'zh-TW',
    'ZH': 'zh-CN',
    'JA': 'ja',
    'KO': 'ko',
    'RU': 'ru',
    'VN': 'vi',
    'ID': 'id',
    'HI': 'hi',
    'BN': 'bn',
    'UR': 'ur',
    'MS': 'ms',
    'IT': 'it'
};

// 查找 lanData.ts 时跳过这些目录
const SKIP_DIRS = new Set([
    'node_modules', 'library', 'temp', 'build', 'extensions', 'profiles',
    'settings', 'local', 'logs', 'dist', 'native', '.git', '.svn', '.hg',
    '.idea', '.vscode'
]);

function httpsGet(url, timeout = 15000, extraHeaders = {}) {
    return new Promise((resolve, reject) => {
        const req = https.get(url, {
            headers: Object.assign({
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
            }, extraHeaders)
        }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
        });
        req.setTimeout(timeout, () => req.destroy(new Error('request timeout')));
        req.on('error', reject);
    });
}

// HTTPS POST 请求
function httpsPost(url, data, timeout = 15000, extraHeaders = {}, form = false) {
    return new Promise((resolve, reject) => {
        const urlObj = new URL(url);
        const postData = form
            ? Object.keys(data).map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(data[k])).join('&')
            : JSON.stringify(data);
        const options = {
            hostname: urlObj.hostname,
            port: urlObj.port || 443,
            path: urlObj.pathname + urlObj.search,
            method: 'POST',
            headers: Object.assign({
                'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json',
                'Content-Length': Buffer.byteLength(postData),
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
            }, extraHeaders)
        };

        const req = https.request(options, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
        });

        req.setTimeout(timeout, () => req.destroy(new Error('request timeout')));
        req.on('error', reject);
        req.write(postData);
        req.end();
    });
}

// Bing 网页翻译会话（token 有效期 1 小时，缓存复用）
let bingSession = null;

// 获取 Bing 翻译会话：访问翻译页拿 cookie + token + IG（无需密钥）
async function getBingSession(timeout = 15000) {
    if (bingSession && bingSession.expireAt > Date.now()) {
        return bingSession;
    }

    const cookies = {};
    const saveCookies = (res) => {
        for (const c of (res.headers['set-cookie'] || [])) {
            const eq = c.indexOf('=');
            if (eq > 0) cookies[c.substring(0, eq).trim()] = c.substring(eq + 1).split(';')[0].trim();
        }
    };
    const cookieStr = () => Object.keys(cookies).map((k) => k + '=' + cookies[k]).join('; ');

    // 第一步：访问 www.bing.com/translator（会 302 到 cn.bing.com）
    const headers = {};
    let res = await httpsGet('https://www.bing.com/translator', timeout, headers);
    saveCookies(res);
    if (res.status === 302 && res.headers.location) {
        const pageUrl = new URL(res.headers.location, 'https://www.bing.com').href;
        headers.Cookie = cookieStr();
        res = await httpsGet(pageUrl, timeout, headers);
        saveCookies(res);
    }

    // 第二步：从页面提取 key(时间戳) / token(32位字符串) / IG
    const m = res.body.match(/params_AbusePreventionHelper\s*=\s*\[(\d+),"([^"]+)"/);
    const igm = res.body.match(/IG:"([^"]+)"/);
    if (!m || !igm) {
        throw new Error('bing token not found');
    }

    bingSession = {
        key: m[1],
        token: m[2],
        ig: igm[1],
        cookie: cookieStr(),
        expireAt: Date.now() + 50 * 60 * 1000 // 提前 10 分钟刷新
    };
    return bingSession;
}

// Bing 网页翻译（免费接口，无需密钥）
async function bingWebTranslate(text, target, timeout) {
    // 失败时重新获取会话再重试一次（token 可能失效）
    for (let attempt = 0; attempt < 2; attempt++) {
        const session = await getBingSession(timeout);
        // Bing 语言代码：zh-CN -> zh-Hans，zh-TW -> zh-Hant
        const bingTarget = target === 'zh-CN' ? 'zh-Hans'
            : target === 'zh-TW' ? 'zh-Hant' : target;
        const { status, body } = await httpsPost(
            'https://cn.bing.com/ttranslatev3?isVertical=1&&IG=' + session.ig + '&IID=translator.5027',
            {
                fromLang: 'en',
                text: text,
                to: bingTarget,
                token: session.token,
                key: session.key,
                tryFetchingGenderDebiasedTranslations: 'true'
            },
            timeout,
            {
                'Cookie': session.cookie,
                'Origin': 'https://cn.bing.com',
                'Referer': 'https://cn.bing.com/translator',
                'X-Requested-With': 'XMLHttpRequest'
            },
            true // form 格式
        );
        if (status !== 200) throw new Error('bing http ' + status);
        const json = JSON.parse(body);
        // 205 = token 失效，重新获取会话重试
        if (json && json.statusCode === 205) {
            bingSession = null;
            if (attempt === 0) continue;
            throw new Error('bing token invalid');
        }
        if (!json || !json[0] || !json[0].translations || !json[0].translations[0]) {
            throw new Error('bing invalid response: ' + body.substring(0, 120));
        }
        return json[0].translations[0].text.trim();
    }
    throw new Error('bing web translate failed');
}

// 验证翻译结果是否有效
function isValidTranslation(original, translated, targetLang) {
    if (!translated || !translated.trim()) return false;

    const t = translated.trim();
    const o = original.trim();

    // 检查是否是常见的错误消息
    const errorPatterns = [
        /please select/i,
        /translation failed/i,
        /rate limit/i,
        /too many requests/i,
        /service unavailable/i,
        /^\d+$/,  // 纯数字
    ];

    for (const pattern of errorPatterns) {
        if (pattern.test(t)) {
            console.warn('[playable-toolbox] 检测到错误翻译:', t);
            return false;
        }
    }

    // 翻译结果和原文完全相同且目标语言不是源语言，可能是翻译失败（短文本除外）
    if (t === o && targetLang !== 'en') {
        if (o.length > 3) {
            console.warn('[playable-toolbox] 翻译结果与原文相同，可能失败:', o, targetLang);
            return false;
        }
    }

    return true;
}

// 带重试的翻译函数
async function translateWithRetry(text, target, maxRetries = 3) {
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            const delay = 600 * attempt; // 递增延迟：600ms, 1200ms, 1800ms
            if (attempt > 1) {
                console.log(`[playable-toolbox] 第 ${attempt} 次尝试翻译:`, text, target, `(延迟 ${delay}ms)`);
                await new Promise(resolve => setTimeout(resolve, delay));
            }

            const result = await bingWebTranslate(text, target, 15000 + (attempt - 1) * 3000);

            if (result && isValidTranslation(text, result, target)) {
                return result;
            }
        } catch (e) {
            console.warn(`[playable-toolbox] 第 ${attempt} 次尝试失败:`, text, target, e.message);
            if (attempt === maxRetries) {
                throw e;
            }
        }
    }
    throw new Error('所有重试都失败了');
}

async function translateOne(text, target, retryCount = 0) {
    // 目标语言和源语言相同（都是英文），直接返回原文
    if (target === 'en') {
        return text;
    }

    try {
        const result = await translateWithRetry(text, target, 3);
        return result;
    } catch (e) {
        console.warn('[playable-toolbox] 翻译失败，降级返回原文:', text, target, e.message);
        return text;
    }
}

// 并发控制：同时最多 N 个任务（避免触发 Bing 限流）
async function mapLimit(items, limit, fn) {
    const results = new Array(items.length);
    let idx = 0;
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (idx < items.length) {
            const i = idx++;
            results[i] = await fn(items[i]);
        }
    }));
    return results;
}

// 递归查找项目内所有 lanData.ts
function findLanFiles() {
    const root = Editor.Project.path;
    const files = [];
    const walk = (dir) => {
        let items;
        try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
        for (const it of items) {
            if (it.isFile() && it.name === 'lanData.ts') {
                files.push(path.join(dir, it.name));
            } else if (it.isDirectory() && !SKIP_DIRS.has(it.name)) {
                walk(path.join(dir, it.name));
            }
        }
    };
    walk(root);
    return files.map((f) => ({
        absPath: f,
        relPath: path.relative(root, f).split(path.sep).join('/')
    }));
}

function escapeReg(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 生成一条 lanData.ts 配置块，如:
//   "KEY": {
//     "EN": "...",
//     ...
//   }
function buildBlock(key, values) {
    const keys = Object.keys(LANGS);
    const lines = ['  ' + JSON.stringify(key) + ': {'];
    keys.forEach((lang, i) => {
        const v = (values[lang] || '').trim();
        lines.push('    ' + JSON.stringify(lang) + ': ' + JSON.stringify(v) + (i === keys.length - 1 ? '' : ','));
    });
    lines.push('  }');
    return lines.join('\n');
}

// 把配置追加写入 lanData.ts（KEY 已存在则跳过）
function addConfig(filePath, entries) {
    if (!fs.existsSync(filePath)) {
        return { ok: false, msg: '文件不存在: ' + filePath };
    }
    let content = fs.readFileSync(filePath, 'utf8');
    const hasBOM = content.charCodeAt(0) === 0xFEFF;
    if (hasBOM) content = content.slice(1);

    const added = [];
    const skipped = [];
    const failed = [];

    for (const e of entries || []) {
        const key = String(e.key || '').trim();
        if (!key) { failed.push('(空KEY)'); continue; }
        const keyRe = new RegExp('["\']' + escapeReg(key) + '["\']\\s*:');
        if (keyRe.test(content)) { skipped.push(key); continue; }

        const block = buildBlock(key, e.values || {});
        // 空对象: export default { }
        const emptyRe = /export\s+default\s*\{\s*\}/;
        if (emptyRe.test(content)) {
            content = content.replace(emptyRe, 'export default {\n' + block + '\n}');
        } else {
            // 在文件末尾 "}" 前插入
            const idx = content.lastIndexOf('\n}');
            if (idx === -1) { failed.push(key + '(未找到插入点)'); continue; }
            content = content.slice(0, idx) + ',\n' + block + content.slice(idx);
        }
        added.push(key);
    }

    fs.writeFileSync(filePath, (hasBOM ? '\ufeff' : '') + content, 'utf8');

    // 若在 assets 下，刷新资源数据库让编辑器感知变化
    try {
        const rel = path.relative(Editor.Project.path, filePath).split(path.sep).join('/');
        if (rel.startsWith('assets')) {
            Editor.Message.request('asset-db', 'refresh-asset', 'db://' + rel).catch(() => { });
        }
    } catch (e) { /* ignore */ }

    return {
        ok: true,
        msg: '新增 ' + added.length + ' 条'
            + (skipped.length ? '，跳过 ' + skipped.length + ' 条（KEY 已存在）' : '')
            + (failed.length ? '，失败 ' + failed.length + ' 条' : ''),
        added, skipped, failed
    };
}

// ===== 对外方法（由 main.js 注册为消息）=====

/**
 * 翻译: 把一段英文翻译成多种语言
 * @param params { text: string, langs?: string[] }
 * @returns { [lang]: 翻译结果 }
 */
async function translate(params) {
    const text = String((params && params.text) || '').trim();
    if (!text) return {};
    const list = params && params.langs && params.langs.length
        ? params.langs : Object.keys(LANGS);
    const out = {};
    const values = await mapLimit(list, 5, async (key) => {
        return await translateOne(text, LANGS[key] || key);
    });
    list.forEach((key, i) => { out[key] = values[i]; });
    return out;
}

/**
 * 获取 lanData.ts 中已存在的所有 KEY
 * @param params { filePath: string }
 * @returns string[]
 */
function getExistingKeys(params) {
    try {
        const filePath = params && params.filePath;
        if (!filePath || !fs.existsSync(filePath)) return [];
        let content = fs.readFileSync(filePath, 'utf8');
        if (content.charCodeAt(0) === 0xFEFF) content = content.slice(1);
        const keys = [];
        const re = /["']([^"']+)["']\s*:\s*\{/g;
        let m;
        while ((m = re.exec(content))) {
            keys.push(m[1]);
        }
        return keys;
    } catch (e) {
        console.error('[playable-toolbox] 读取已有 KEY 失败:', e);
        return [];
    }
}

/**
 * 加载 lanData.ts 中所有条目（KEY + 所有语言的值）
 * @param params { filePath: string }
 * @returns [{ key, values: { [lang]: string } }]
 */
function loadAllEntries(params) {
    try {
        const filePath = params && params.filePath;
        if (!filePath || !fs.existsSync(filePath)) return [];

        let content = fs.readFileSync(filePath, 'utf8');
        if (content.charCodeAt(0) === 0xFEFF) content = content.slice(1);

        const entries = [];
        const entryRe = /["']([^"']+)["']\s*:\s*\{([^}]+)\}/g;
        let m;

        while ((m = entryRe.exec(content))) {
            const key = m[1];
            const blockContent = m[2];
            const values = {};

            const valueRe = /["']([A-Z]{2}(?:-[A-Z]{2})?)["']\s*:\s*["']([^"']*)["']/g;
            let langM;
            while ((langM = valueRe.exec(blockContent))) {
                values[langM[1]] = langM[2];
            }

            entries.push({ key, values });
        }

        console.log('[playable-toolbox] 加载', entries.length, '个多语言条目');
        return entries;
    } catch (e) {
        console.error('[playable-toolbox] 加载所有条目失败:', e);
        return [];
    }
}

/**
 * 把翻译结果写入 lanData.ts
 * @param params { filePath: string, entries: [{ key, values }] }
 */
function addConfigMessage(params) {
    try {
        return addConfig(params.filePath, params.entries);
    } catch (e) {
        console.error('[playable-toolbox] 添加配置失败:', e);
        return { ok: false, msg: '写入失败: ' + e.message };
    }
}

exports.translate = translate;
exports.findLanFiles = findLanFiles;
exports.getExistingKeys = getExistingKeys;
exports.loadAllEntries = loadAllEntries;
exports.addConfig = addConfigMessage;
exports.LANGS = LANGS;
