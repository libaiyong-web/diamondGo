'use strict';

// 多语言页签（移植 multi-lang-tool 面板）
// 输入英文（每行一条）→ 只翻译新增语句 → 一键写入 lanData.ts

const LANGS = ['EN', 'DE', 'FR', 'ES', 'PT', 'PL', 'NL', 'TR', 'AR', 'ZH-TW', 'ZH', 'JA', 'KO', 'RU', 'VN', 'ID', 'HI', 'BN', 'UR', 'MS', 'IT'];
const LANG_ZH = {
    EN: '英语', DE: '德语', FR: '法语', ES: '西班牙语', PT: '葡萄牙语', PL: '波兰语',
    NL: '荷兰语', TR: '土耳其语', AR: '阿拉伯语', 'ZH-TW': '繁体中文', ZH: '简体中文',
    JA: '日语', KO: '韩语', RU: '俄语', VN: '越南语', ID: '印尼语', HI: '印地语',
    BN: '孟加拉语', UR: '乌尔都语', MS: '马来语', IT: '意大利语'
};

exports.html = `
<div class="ptb-root-pt">
  <div class="ptb-card">
    <div class="ptb-title">多语言翻译</div>
    <div class="ptb-desc">输入英文（每行一条）→ 自动翻译新增语句并直接写入 lanData.ts（无需手动添加）</div>
  </div>
  <div class="mlt-body">
    <div class="mlt-main">
      <div class="mlt-sec">① 输入英文文本（每行一条）</div>
      <textarea id="mlt-input" placeholder="示例：&#10;Start Game&#10;Game Over&#10;Score 100"></textarea>
      <div class="mlt-actions">
        <button id="mlt-translate" class="ptb-btn ptb-btn-primary">开始翻译</button>
        <span id="mlt-status" class="ptb-status"></span>
      </div>
      <div id="mlt-progress-wrap" class="ptb-progress-wrap">
        <div class="ptb-progress-track">
          <div id="mlt-progress-bar" class="ptb-progress-bar" style="width: 0%;"></div>
        </div>
        <span id="mlt-progress-text" class="mlt-progress-text">0%</span>
      </div>
      <div class="mlt-sec">② 翻译结果（KEY 默认取英文，所有单元格可编辑）</div>
      <div class="mlt-table-wrap">
        <table id="mlt-table" class="mlt-table">
          <thead>
            <tr>
              <th class="mlt-col-key">KEY</th>
              ${LANGS.map((l) => `<th class="mlt-col-lang">${l}<em>${LANG_ZH[l]}</em></th>`).join('')}
            </tr>
          </thead>
          <tbody></tbody>
        </table>
      </div>
    </div>
    <div class="mlt-side">
      <div class="mlt-sec">③ 目标 lanData.ts（自动扫描）</div>
      <div id="mlt-file-path" class="mlt-file-path">扫描中…</div>
      <div class="mlt-actions">
        <button id="mlt-select-file" class="ptb-btn">手动选择</button>
        <button id="mlt-add" class="ptb-btn">手动重新写入</button>
      </div>
      <div class="mlt-sec">④ 结果日志</div>
      <pre id="mlt-log" class="ptb-log" style="flex:1;max-height:none"></pre>
    </div>
  </div>
</div>`;

exports.style = `
.mlt-body { display: flex; flex: 1; min-height: 0; gap: 14px; height: calc(100% - 60px); }
.mlt-main { flex: 1; display: flex; flex-direction: column; min-width: 0; }
.mlt-side { width: 300px; display: flex; flex-direction: column; min-width: 0; border-left: 1px solid #2e3238; padding-left: 14px; }
.mlt-sec { font-weight: 600; color: #9aa4ae; margin: 8px 0 6px; flex-shrink: 0; }
#mlt-input {
  width: 100%; height: 90px; box-sizing: border-box; resize: vertical;
  background: #262a30; border: 1px solid #3a4047; border-radius: 3px;
  color: #e0e2e5; padding: 8px; font-size: 13px; outline: none; flex-shrink: 0;
}
#mlt-input:focus { border-color: #4d90fe; }
.mlt-actions { display: flex; align-items: center; gap: 8px; margin: 8px 0; flex-shrink: 0; }
.mlt-progress-text { flex: 0 0 auto; min-width: 84px; text-align: right; color: #9aa4ae; font-size: 11px; }
#mlt-progress-bar.mlt-done { background: linear-gradient(90deg, #2ea043, #56d364); }
.mlt-table-wrap { flex: 1; overflow: auto; border: 1px solid #33373d; border-radius: 3px; background: #222529; min-height: 0; }
.mlt-table { border-collapse: collapse; width: max-content; min-width: 100%; }
.mlt-table th, .mlt-table td { border: 1px solid #33373d; padding: 0; }
.mlt-table th {
  position: sticky; top: 0; z-index: 1; background: #2b2f35; color: #aeb6bf;
  font-weight: 600; padding: 5px 6px; text-align: center;
}
.mlt-table th em { display: block; font-style: normal; color: #6b7280; font-weight: 400; font-size: 10px; }
.mlt-col-key { min-width: 170px; }
.mlt-table td { background: #222529; }
.mlt-cell {
  width: 110px; box-sizing: border-box; border: none; background: transparent;
  color: #dfe2e6; padding: 4px 6px; font-size: 12px; outline: none;
}
.mlt-cell:focus { background: #2b3037; }
.mlt-cell-key { width: 170px; font-weight: 600; }
.mlt-file-path {
  flex: 0 0 auto; padding: 8px; background: #262a30; border: 1px solid #3a4047;
  border-radius: 3px; color: #b9c0c8; font-size: 11px; word-break: break-all;
  margin-bottom: 8px; min-height: 32px;
}
`;

exports.ready = function (ctx) {
    const q = ctx.q;
    const PLUGIN = ctx.pkg;

    const $ = {};
    for (const id of ['input', 'translate', 'status', 'progressBar', 'progressText', 'table', 'filePath', 'selectFile', 'add']) {
        $[id] = q('#mlt-' + id.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()));
    }
    $.input = q('#mlt-input');
    $.translate = q('#mlt-translate');
    $.status = q('#mlt-status');
    $.progressBar = q('#mlt-progress-bar');
    $.progressText = q('#mlt-progress-text');
    $.table = q('#mlt-table');
    $.filePath = q('#mlt-file-path');
    $.selectFile = q('#mlt-select-file');
    $.add = q('#mlt-add');

    const log = ctx.makeLogger('#mlt-log');

    // 渲染翻译结果表格（行=词条 KEY，列=语言）
    const renderRows = (rows) => {
        const tbody = $.table.querySelector('tbody');
        if (!tbody) return;
        tbody.innerHTML = '';
        for (const row of rows) {
            const tr = document.createElement('tr');

            const keyTd = document.createElement('td');
            const keyInput = document.createElement('input');
            keyInput.className = 'mlt-cell mlt-cell-key';
            keyInput.value = row.key || '';
            keyInput.title = row.key || '';
            keyTd.appendChild(keyInput);
            tr.appendChild(keyTd);

            for (const l of LANGS) {
                const td = document.createElement('td');
                const inp = document.createElement('input');
                inp.className = 'mlt-cell';
                inp.value = (row.values && row.values[l]) || '';
                td.appendChild(inp);
                tr.appendChild(td);
            }
            tbody.appendChild(tr);
        }
    };

    // 从表格收集所有行数据（第一列是 KEY，后面各列依次对应 LANGS）
    const collectRows = () => {
        const rows = [];
        const trs = $.table.querySelectorAll('tbody tr');
        trs.forEach((tr) => {
            const inputs = tr.querySelectorAll('input');
            if (!inputs.length) return;
            const key = inputs[0].value.trim();
            if (!key) return;
            const values = {};
            for (let i = 1; i < inputs.length; i++) {
                values[LANGS[i - 1]] = inputs[i].value;
            }
            rows.push({ key, values });
        });
        return rows;
    };

    // 初始状态
    let selectedFile = null;

    // 自动加载已有条目并填充表格
    const loadEntriesToTable = async () => {
        try {
            const entries = await Editor.Message.request(PLUGIN, 'lang-load-entries', { filePath: selectedFile });
            if (entries && entries.length > 0) {
                const rows = entries.map((entry) => ({
                    key: entry.key,
                    values: entry.values || {},
                    isExisting: true
                }));
                renderRows(rows);
                log('✓ 已加载 ' + entries.length + ' 个已有条目到表格');
            }
        } catch (e) {
            log('⚠ 加载已有条目失败: ' + e.message);
        }
    };

    // 打开面板即自动扫描项目内的 lanData.ts
    (async () => {
        try {
            const files = await Editor.Message.request(PLUGIN, 'lang-find-files');
            if (!files || !files.length) {
                $.filePath.textContent = '未在项目中找到 lanData.ts，可点击「手动选择」指定';
                log('⚠ 自动扫描未找到 lanData.ts，请手动选择');
                return;
            }
            // 多个结果时优先 assets/ 下的
            let pick = files[0];
            if (files.length > 1) {
                const inAssets = files.find((f) => f.relPath.startsWith('assets/'));
                if (inAssets) pick = inAssets;
                log('发现 ' + files.length + ' 个 lanData.ts，已选用: ' + pick.relPath);
            }
            selectedFile = pick.absPath;
            $.filePath.textContent = pick.relPath;
            log('✓ 已自动定位 lanData.ts: ' + pick.relPath);
            await loadEntriesToTable();
        } catch (e) {
            log('⚠ 自动扫描失败: ' + e.message);
            $.filePath.textContent = '自动扫描失败，可点击「手动选择」指定';
        }
    })();

    // 手动选择（自动扫描失败时的兜底）
    $.selectFile.addEventListener('click', async () => {
        try {
            const result = await Editor.Dialog.select({
                title: '选择 lanData.ts 文件',
                path: Editor.Project.path,
                type: 'open-file',
                filters: [
                    { name: 'TypeScript Files', extensions: ['ts'] },
                    { name: 'All Files', extensions: ['*'] }
                ]
            });
            if (result && result.filePaths && result.filePaths.length) {
                const absPath = result.filePaths[0];
                if (!absPath.endsWith('lanData.ts')) {
                    log('⚠ 请选择名为 lanData.ts 的文件');
                    return;
                }
                selectedFile = absPath;
                const pathMod = require('path');
                const relPath = pathMod.relative(Editor.Project.path, absPath);
                $.filePath.textContent = relPath.split(pathMod.sep).join('/');
                log('已选择: ' + relPath.split(pathMod.sep).join('/'));
                await loadEntriesToTable();
            }
        } catch (e) {
            log('选择文件失败: ' + e.message);
        }
    });

    // 并发控制
    const mapLimit = (items, limit, fn) => {
        return new Promise((resolve) => {
            const results = new Array(items.length);
            let idx = 0;
            const worker = async () => {
                while (idx < items.length) {
                    const i = idx++;
                    results[i] = await fn(items[i]);
                }
            };
            const workers = [];
            for (let i = 0; i < Math.min(limit, items.length); i++) workers.push(worker());
            Promise.all(workers).then(() => resolve(results));
        });
    };

    // 更新翻译进度条
    const setProgress = (current, total, text, done) => {
        const pct = total > 0 ? Math.round(current / total * 100) : 0;
        $.progressBar.style.width = pct + '%';
        $.progressBar.classList.toggle('mlt-done', !!done);
        $.progressText.textContent = text || (pct + '%');
    };

    // 开始翻译（只翻译新增语句）
    $.translate.addEventListener('click', async () => {
        const text = $.input.value;
        const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
        if (!lines.length) {
            $.status.textContent = '请先输入英文文本';
            return;
        }

        // 验证所有行都是英文
        const nonEnglishLines = lines.filter((line) => /[\u4e00-\u9fa5]/.test(line));
        if (nonEnglishLines.length > 0) {
            log('⚠ 检测到非英文文本，请只输入英文');
            log('   非英文行: ' + nonEnglishLines.join(', '));
            $.status.textContent = '错误：只能输入英文';
            return;
        }

        // 获取目标文件中已存在的 KEY（用于跳过）
        let existingKeys = [];
        if (selectedFile) {
            try {
                const keys = await Editor.Message.request(PLUGIN, 'lang-get-keys', { filePath: selectedFile });
                existingKeys = keys || [];
                log('已加载 ' + existingKeys.length + ' 个已有 KEY，将只翻译新增语句');
            } catch (e) {
                log('⚠ 读取已有 KEY 失败，将翻译全部: ' + e.message);
            }
        } else {
            log('⚠ 未选择 lanData.ts 文件，将翻译全部语句');
        }

        const existingRows = collectRows();

        $.translate.disabled = true;
        $.status.textContent = '翻译中 0/' + lines.length;
        const totalUnits = lines.length * LANGS.length;
        setProgress(0, totalUnits, '准备中 0%');
        const newRows = [];
        const skippedKeys = [];
        const alreadyInTable = [];

        const tableKeysSet = new Set(existingRows.map((row) => row.key));

        const pending = [];
        let doneUnits = 0;
        const markSkip = (msg) => {
            doneUnits += LANGS.length;
            setProgress(doneUnits, totalUnits);
            $.status.textContent = msg;
        };
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];

            // 生成 KEY（保留标点，仅移除特殊字符）
            let key = line.replace(/[^a-zA-Z0-9\s!?,.]/g, '').trim();
            if (!key) {
                key = line.trim();
            }

            if (existingKeys.includes(key)) {
                skippedKeys.push(key);
                markSkip('跳过 ' + (i + 1) + '/' + lines.length + '（已存在: ' + key + '）');
                continue;
            }

            if (tableKeysSet.has(key)) {
                alreadyInTable.push(key);
                markSkip('跳过 ' + (i + 1) + '/' + lines.length + '（已在表格中: ' + key + '）');
                continue;
            }

            pending.push({ key: key, values: {} });
        }

        // 展开为逐语言任务，并发 5 个
        const tasks = [];
        pending.forEach((entry) => {
            LANGS.forEach((lang) => tasks.push({ entry, lang }));
        });
        await mapLimit(tasks, 5, async (task) => {
            try {
                const values = await Editor.Message.request(PLUGIN, 'lang-translate',
                    { text: task.entry.key, langs: [task.lang] });
                const v = values && values[task.lang];
                task.entry.values[task.lang] = (v && v.trim()) ? v : task.entry.key;
            } catch (e) {
                log('翻译失败: ' + task.entry.key + ' → ' + task.lang + ': ' + e.message);
                task.entry.values[task.lang] = task.entry.key;
            }
            doneUnits++;
            setProgress(doneUnits, totalUnits);
            $.status.textContent = '翻译中 ' + doneUnits + '/' + totalUnits + ' 语言';
        });
        newRows.push(...pending);

        const allRows = [...existingRows, ...newRows];
        renderRows(allRows);

        const statusParts = [];
        if (newRows.length > 0) statusParts.push('新增翻译 ' + newRows.length + ' 条');
        if (existingRows.length > 0) statusParts.push('保留已有 ' + existingRows.length + ' 条');
        if (skippedKeys.length > 0) statusParts.push('跳过已存在 ' + skippedKeys.length + ' 条');
        if (alreadyInTable.length > 0) statusParts.push('跳过已在表格 ' + alreadyInTable.length + ' 条');

        if (alreadyInTable.length || skippedKeys.length) {
            log('跳过 ' + (skippedKeys.length + alreadyInTable.length) + ' 条');
            if (skippedKeys.length) log('   - 已在 lanData.ts: ' + skippedKeys.join(', '));
            if (alreadyInTable.length) log('   - 已在表格中: ' + alreadyInTable.join(', '));
        }

        // 翻译完成 → 自动写入 lanData.ts（无需手动点按钮；写入时已存在的 KEY 会自动跳过）
        if (newRows.length > 0) {
            if (selectedFile) {
                $.status.textContent = '正在写入 lanData.ts ...';
                try {
                    const res = await Editor.Message.request(PLUGIN, 'lang-add-config', {
                        filePath: selectedFile,
                        entries: newRows
                    });
                    if (res && res.ok) {
                        log('✔ 已自动写入 lanData.ts（' + res.msg + '）');
                        if (res.failed && res.failed.length) log('   失败: ' + res.failed.join(', '));
                        statusParts.push('已自动写入 lanData.ts');
                    } else {
                        log('✘ 自动写入失败: ' + ((res && res.msg) || '未知错误') + '，可点「手动重新写入」重试');
                        statusParts.push('自动写入失败（可手动重试）');
                    }
                } catch (e) {
                    log('✘ 自动写入异常: ' + e.message + '，可点「手动重新写入」重试');
                    statusParts.push('自动写入异常（可手动重试）');
                }
            } else {
                log('⚠ 未定位到 lanData.ts，未自动写入；请手动选择文件后点「手动重新写入」');
                statusParts.push('未自动写入（未定位到 lanData.ts）');
            }
        }

        $.status.textContent = '完成：' + statusParts.join('，');
        setProgress(totalUnits, totalUnits, '完成 100%', true);
        $.translate.disabled = false;
    });

    // 添加到 lanData.ts
    $.add.addEventListener('click', async () => {
        const rows = collectRows();
        if (!rows.length) {
            log('没有可添加的数据（请先翻译，或检查 KEY 是否为空）');
            return;
        }
        if (!selectedFile) {
            log('请先选择目标文件');
            return;
        }
        $.add.disabled = true;
        try {
            const res = await Editor.Message.request(PLUGIN, 'lang-add-config', {
                filePath: selectedFile,
                entries: rows
            });
            if (res && res.ok) {
                log('✔ ' + res.msg);
                if (res.added && res.added.length) log('   新增: ' + res.added.join(', '));
                if (res.skipped && res.skipped.length) log('   跳过: ' + res.skipped.join(', '));
                if (res.failed && res.failed.length) log('   失败: ' + res.failed.join(', '));
            } else {
                log('✘ ' + ((res && res.msg) || '添加失败'));
            }
        } catch (e) {
            log('✘ 添加失败: ' + e.message);
        }
        $.add.disabled = false;
    });
};
