'use strict';

// 一键导出页签：原样移植 build_tool 渠道导出面板
// 从 build/渠道包（优先）/ build/super-html 收集渠道产物，
// 按 .html/.zip 后缀配置导出到 build/<项目名>交付/<构建名>/
// 构建名自动识别（构建发布里的「游戏名称」），用于多迭代区分

const { runBuild } = require('../../lib/exporter');

exports.html = `
<div class="container">
    <h2 class="title">构建导出工具</h2>
    <div class="toolbar">
        <label class="select-all-label">
            <input type="checkbox" id="select-all"> 全选/取消全选
        </label>
        <span id="export-build-name" class="build-name">构建名称识别中...</span>
    </div>
    <div id="channel-grid" class="channel-grid"></div>
    <div class="action-bar">
        <button id="export-btn">一键导出</button>
        <p id="status-text"></p>
    </div>
</div>`;

exports.style = `
.container {
    display: flex;
    flex-direction: column;
    height: 100%;
    padding: 16px;
    box-sizing: border-box;
    overflow: hidden;
}
.title {
    font-size: 16px;
    margin: 0 0 12px 0;
    color: var(--color-normal-contrast-weakest);
}
.toolbar {
    margin-bottom: 8px;
    display: flex;
    align-items: center;
    gap: 16px;
}
.select-all-label {
    font-size: 13px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--color-normal-contrast-weak);
}
.build-name {
    font-size: 12px;
    color: #4d9fff;
}
.channel-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px 16px;
    flex: 1;
    overflow-y: auto;
    padding: 4px 0;
}
.channel-item {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 8px;
    border-radius: 4px;
    background: var(--color-normal-fill-emphasis);
    font-size: 13px;
}
.channel-item:hover {
    background: var(--color-normal-fill-emphasis);
    filter: brightness(1.2);
}
.channel-item .chk-channel { flex-shrink: 0; }
.channel-item .channel-name {
    flex: 1;
    cursor: pointer;
    user-select: none;
    color: var(--color-normal-contrast-weakest);
}
.ext-group {
    display: flex;
    gap: 4px;
    align-items: center;
    flex-shrink: 0;
}
.ext-group label {
    font-size: 12px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 2px;
    color: var(--color-normal-contrast-weak);
}
.ext-group input[type="checkbox"] { margin: 0; }
.action-bar {
    display: flex;
    align-items: center;
    gap: 16px;
    margin-top: 12px;
    padding-top: 12px;
    border-top: 1px solid var(--color-normal-border-emphasis);
}
#export-btn {
    padding: 10px 40px;
    font-size: 15px;
    cursor: pointer;
    background: #09bb07;
    color: #fff;
    border: none;
    border-radius: 6px;
    transition: opacity 0.2s;
    white-space: nowrap;
}
#export-btn:hover { opacity: 0.85; }
#export-btn:active { opacity: 0.7; }
#status-text { font-size: 13px; flex: 1; }
.status-running { color: #f0ad4e; }
.status-success { color: #09bb07; }
.status-error { color: #d9534f; }
`;

exports.ready = function (ctx) {
    const q = ctx.q;
    const $ = {
        exportBtn: q('#export-btn'),
        statusText: q('#status-text'),
        channelGrid: q('#channel-grid'),
        selectAll: q('#select-all'),
    };

    // 构建名自动识别（构建发布里的「游戏名称」），导出时建同名子文件夹
    let buildName = '';
    (async () => {
        const el = q('#export-build-name');
        try {
            const info = await Editor.Message.request('playable-toolbox', 'html-detect-build');
            buildName = (info && info.name) || '';
            if (el) el.textContent = '构建名称: ' + (buildName || '（未识别到，直接放交付根目录）');
        } catch (e) {
            if (el) el.textContent = '构建名称识别失败';
        }
    })();

    // 渲染渠道网格（与 build_tool 原版一致的渠道与默认后缀配置）
    function renderChannelGrid() {
        const grid = $.channelGrid;
        if (!grid) return;
        grid.innerHTML = '';

        const channels = [
            'adikteev',   'appier',     'applovin',   'bigo',
            'chartboost', 'common',     'facebook',   'gdt',
            'google',     'inmobi',     'ironsource', 'kwai',
            'liftoff',    'mintegral',  'moloco',     'nefta',
            'news',       'pangle',     'snapchat_portrait', 'tiktok',
            'unity',      'vungle',     'yandex',     'remerge',
        ];
        const defaultExts = {
            'adikteev':     ['.zip'],
            'applovin':     ['.html'],
            'facebook':     ['.zip'],
            'google':       ['.zip'],
            'inmobi':       ['.zip'],
            'ironsource':   ['.html'],
            'liftoff':      ['.zip'],
            'mintegral':    ['.html'],
            'moloco':       ['.html'],
            'snapchat_portrait': ['.zip'],
            'tiktok':       ['.zip'],
            'unity':        ['.html'],
            'remerge':      ['.zip'],
        };

        channels.forEach(ch => {
            const exts = defaultExts[ch] || [];
            const item = document.createElement('div');
            item.className = 'channel-item';
            item.dataset.channel = ch;

            // 渠道主复选框
            const chkChannel = document.createElement('input');
            chkChannel.type = 'checkbox';
            chkChannel.className = 'chk-channel';
            chkChannel.dataset.channel = ch;
            chkChannel.checked = exts.length > 0;

            // 渠道名称
            const nameSpan = document.createElement('span');
            nameSpan.className = 'channel-name';
            nameSpan.textContent = ch;

            // 后缀选择组
            const extGroup = document.createElement('span');
            extGroup.className = 'ext-group';

            // .html 复选框
            const htmlLabel = document.createElement('label');
            const chkHtml = document.createElement('input');
            chkHtml.type = 'checkbox';
            chkHtml.className = 'chk-ext';
            chkHtml.dataset.channel = ch;
            chkHtml.dataset.ext = '.html';
            chkHtml.checked = exts.includes('.html');
            htmlLabel.appendChild(chkHtml);
            htmlLabel.appendChild(document.createTextNode('.html'));

            // .zip 复选框
            const zipLabel = document.createElement('label');
            const chkZip = document.createElement('input');
            chkZip.type = 'checkbox';
            chkZip.className = 'chk-ext';
            chkZip.dataset.channel = ch;
            chkZip.dataset.ext = '.zip';
            chkZip.checked = exts.includes('.zip');
            zipLabel.appendChild(chkZip);
            zipLabel.appendChild(document.createTextNode('.zip'));

            extGroup.appendChild(htmlLabel);
            extGroup.appendChild(zipLabel);

            item.appendChild(chkChannel);
            item.appendChild(nameSpan);
            item.appendChild(extGroup);
            grid.appendChild(item);
        });

        updateSelectAllState();
    }

    // 获取当前渠道配置
    function getConfig() {
        const config = {};
        const grid = $.channelGrid;
        if (!grid) return config;
        const items = grid.querySelectorAll('.channel-item');
        items.forEach(item => {
            const ch = item.dataset.channel;
            const chkChannel = item.querySelector('.chk-channel');
            if (!chkChannel || !chkChannel.checked) return;

            const exts = [];
            const extChecks = item.querySelectorAll('.chk-ext');
            extChecks.forEach(extChk => {
                if (extChk.checked) {
                    exts.push(extChk.dataset.ext);
                }
            });
            if (exts.length > 0) {
                config[ch] = exts;
            }
        });
        return config;
    }

    // 更新全选状态
    function updateSelectAllState() {
        const grid = $.channelGrid;
        if (!grid) return;
        const allChk = grid.querySelectorAll('.chk-channel');
        const checked = grid.querySelectorAll('.chk-channel:checked');
        const selectAll = $.selectAll;
        if (selectAll) {
            selectAll.checked = allChk.length > 0 && checked.length === allChk.length;
            selectAll.indeterminate = checked.length > 0 && checked.length < allChk.length;
        }
    }

    // 绑定事件（change/click 为 composed 事件，document 监听与原版一致）
    function bindEvents() {
        const grid = $.channelGrid;
        if (!grid) return;

        // 全选/取消全选
        if ($.selectAll) {
            $.selectAll.addEventListener('change', function () {
                const checked = this.checked;
                grid.querySelectorAll('.chk-channel').forEach(chk => {
                    chk.checked = checked;
                    const ch = chk.dataset.channel;
                    grid.querySelectorAll('.chk-ext[data-channel="' + ch + '"]').forEach(extChk => {
                        extChk.checked = checked;
                    });
                });
                updateSelectAllState();
            });
        }

        // 渠道主复选框 change → 联动后缀；后缀复选框 change → 更新主复选框
        document.addEventListener('change', function (e) {
            if (!e.target.classList) return;
            if (e.target.classList.contains('chk-channel')) {
                const ch = e.target.dataset.channel;
                grid.querySelectorAll('.chk-ext[data-channel="' + ch + '"]').forEach(extChk => {
                    extChk.checked = e.target.checked;
                });
                updateSelectAllState();
            } else if (e.target.classList.contains('chk-ext')) {
                const ch = e.target.dataset.channel;
                const item = e.target.closest('.channel-item');
                if (item) {
                    const chkChannel = item.querySelector('.chk-channel');
                    const htmlChk = item.querySelector('.chk-ext[data-channel="' + ch + '"][data-ext=".html"]');
                    const zipChk = item.querySelector('.chk-ext[data-channel="' + ch + '"][data-ext=".zip"]');
                    if (chkChannel) {
                        chkChannel.checked = (htmlChk && htmlChk.checked) || (zipChk && zipChk.checked);
                    }
                }
                updateSelectAllState();
            }
        });

        // 点击渠道名称切换主复选框
        document.addEventListener('click', function (e) {
            if (e.target.classList && e.target.classList.contains('channel-name')) {
                const item = e.target.closest('.channel-item');
                if (item) {
                    const chkChannel = item.querySelector('.chk-channel');
                    if (chkChannel) {
                        chkChannel.checked = !chkChannel.checked;
                        const event = new Event('change', { bubbles: true });
                        chkChannel.dispatchEvent(event);
                    }
                }
            }
        });

        // 一键导出（同步导出，与原版行为一致；按构建名建子文件夹）
        if ($.exportBtn) {
            $.exportBtn.addEventListener('click', () => {
                const statusText = $.statusText;
                if (statusText) {
                    statusText.textContent = '正在导出...';
                    statusText.className = 'status-running';
                }

                const config = getConfig();
                if (Object.keys(config).length === 0) {
                    if (statusText) {
                        statusText.textContent = '请至少选择一个渠道和后缀';
                        statusText.className = 'status-error';
                    }
                    return;
                }

                try {
                    console.log('[playable-toolbox] starting build with config:', JSON.stringify(config), 'buildName:', buildName);
                    runBuild(config, buildName);
                    console.log('[playable-toolbox] build completed');
                    if (statusText) {
                        statusText.textContent = '导出成功！见 build/' + require('path').basename(Editor.Project.path) + '交付/（按迭代名分文件夹）';
                        statusText.className = 'status-success';
                    }
                } catch (err) {
                    console.error('[playable-toolbox] build error:', err);
                    if (statusText) {
                        statusText.textContent = '导出失败: ' + (err.message || '未知错误');
                        statusText.className = 'status-error';
                    }
                }
            });
        }
    }

    renderChannelGrid();
    bindEvents();
};
