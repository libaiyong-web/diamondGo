'use strict';

// HTML 渠道包页签：把构建产物打包为全部渠道的单文件 HTML（Brotli + Blob）
// 左侧自动列出 build/ 下所有 web-mobile* 构建产物，点选即用（选中项持久化）；
// 渠道整理导出（.html/.zip 勾选 → build/<项目名>交付/<构建名>/）在「一键导出」页签完成

// 全部渠道（与 lib/htmlpack.js 默认渠道表一致；google 额外含横屏/竖屏变体）
const ALL_CHANNELS = [
    'applovin', 'appier', 'adikteev', 'bigo', 'chartboost', 'common', 'facebook',
    'gdt', 'google', 'google_landscape', 'google_portrait', 'inmobi', 'ironsource',
    'kwai', 'liftoff', 'mintegral', 'moloco', 'nefta', 'news', 'pangle',
    'remerge', 'snapchat_portrait', 'tiktok', 'unity', 'vungle', 'yandex'
];

exports.html = `
<div class="pth-wrap">
  <div class="pth-side">
    <div class="pth-side-title">构建产物（点选）</div>
    <div id="pth-build-list" class="pth-build-list"></div>
    <button id="pth-refresh" class="ptb-btn" style="margin-top:8px;width:100%">刷新列表</button>
  </div>
  <div class="pth-main">
    <div class="ptb-card">
      <div class="ptb-title">HTML 渠道包</div>
      <div class="ptb-desc">左侧点选构建产物 → 打包为<b>全部渠道</b>的单文件 HTML（Brotli 压缩 + Blob 加载，内置 mraid/SDK 对接）→ build/渠道包/。谷歌渠道会同时打包自适应/横屏/竖屏三份。渠道整理导出请用「一键导出」页签。</div>
      <div class="ptb-row">
        <div class="ptb-field"><span>项目（备用）</span><select id="pth-project" class="ptb-input" style="width:150px"></select></div>
        <div class="ptb-field"><span>当前构建产物</span><input id="pth-build-name" class="ptb-input" type="text" readonly style="width:170px;background:#1d2126"></div>
        <div class="ptb-field"><span>Brotli 质量</span><input id="pth-quality" class="ptb-input" type="number" min="1" max="11" style="width:60px"></div>
        <div class="ptb-field"><span>Android 跳转地址</span><input id="pth-gp" class="ptb-input" type="text" style="width:220px" placeholder="google play url"></div>
        <div class="ptb-field"><span>iOS 跳转地址</span><input id="pth-as" class="ptb-input" type="text" style="width:220px" placeholder="appstore url"></div>
      </div>
      <div class="ptb-row">
        <button id="pth-save" class="ptb-btn">保存配置</button>
        <button id="pth-oneclick" class="ptb-btn ptb-btn-primary">一键打包全部</button>
        <button id="pth-pack" class="ptb-btn">打包选中构建</button>
        <button id="pth-open-dir" class="ptb-btn">打开渠道包文件夹</button>
      </div>
      <div id="pth-progress" class="pth-progress" hidden>
        <div class="pth-progress-track"><div id="pth-progress-bar" class="pth-progress-bar"></div></div>
        <span id="pth-progress-text" class="pth-progress-text"></span>
      </div>
      <pre id="pth-log" class="ptb-log"></pre>
    </div>
  </div>
</div>`;

exports.style = `
.pth-wrap { display: flex; gap: 12px; height: 100%; box-sizing: border-box; }
.pth-side {
  width: 210px; flex-shrink: 0; overflow: auto;
  border-right: 1px solid #2e3238; padding-right: 10px; box-sizing: border-box;
}
.pth-side-title { font-weight: 600; color: #9aa4ae; margin-bottom: 8px; font-size: 12px; }
.pth-build-list { display: flex; flex-direction: column; gap: 4px; }
.pth-build-item {
  padding: 7px 10px; border-radius: 3px; cursor: pointer;
  background: #262a30; border: 1px solid #33373d;
}
.pth-build-item:hover { background: #2e343b; }
.pth-build-item.active { background: #1f3a5f; border-color: #4d9fff; }
.pth-build-item .pth-build-dir { font-size: 12px; color: #dfe2e6; word-break: break-all; display: flex; align-items: center; gap: 6px; }
.pth-build-item .pth-build-game { font-size: 11px; color: #8b939c; margin-top: 2px; word-break: break-all; }
.pth-badge {
  flex-shrink: 0; background: #2ea043; color: #fff;
  font-size: 10px; padding: 1px 7px; border-radius: 8px; white-space: nowrap;
}
.pth-build-empty { color: #6b7280; padding: 8px; font-size: 12px; }
.pth-main { flex: 1; min-width: 0; overflow: auto; }
.pth-progress { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
.pth-progress-track { flex: 1; height: 10px; background: #1d2126; border: 1px solid #33373d; border-radius: 5px; overflow: hidden; }
.pth-progress-bar { height: 100%; width: 0%; background: linear-gradient(90deg, #2f81f7, #4d9fff); transition: width .3s; }
.pth-progress-text { font-size: 11px; color: #9aa4ae; white-space: nowrap; }
`;

exports.ready = function (ctx) {
    const q = ctx.q;
    const log = ctx.makeLogger('#pth-log');

    // 版本号（与扩展管理器显示一致；不一致说明主进程未重载，功能会错位）
    let PKG_VERSION = '';
    try { PKG_VERSION = require('../../package.json').version; } catch (e) { }

    let selectedDir = '';
    let selectedGame = '';

    // 渲染左侧构建产物列表并恢复上次选中项
    const loadBuildList = async () => {
        const listEl = q('#pth-build-list');
        if (!listEl) return;
        listEl.innerHTML = '';
        let builds = [];
        let savedDir = '';
        let loadError = '';
        try {
            builds = await Editor.Message.request('playable-toolbox', 'html-list-builds') || [];
            const cfg = await Editor.Message.request('playable-toolbox', 'html-get-conf');
            savedDir = (cfg && cfg.buildDir) || '';
        } catch (e) {
            loadError = e.message || String(e);
            log('读取构建列表失败: ' + loadError);
        }

        // 请求失败（如扩展未重载导致消息未注册）必须把真实原因显示出来，不能误报“未发现”
        if (loadError) {
            const err = document.createElement('div');
            err.className = 'pth-build-empty';
            err.style.color = '#ffb0ac';
            err.textContent = loadError.indexOf('Message does not exist') !== -1
                ? '扩展消息未注册：请在扩展管理器重新载入 playable-toolbox（或重启 Creator）后点「刷新列表」'
                : ('加载失败: ' + loadError);
            listEl.appendChild(err);
            return;
        }

        if (!builds.length) {
            const empty = document.createElement('div');
            empty.className = 'pth-build-empty';
            empty.textContent = '未发现 web-mobile* 构建产物，请先在构建发布面板构建。';
            listEl.appendChild(empty);
            return;
        }

        // 上次选中项仍存在则恢复，否则默认选最新
        selectedDir = builds.some((b) => b.dir === savedDir) ? savedDir : builds[0].dir;

        for (const b of builds) {
            const item = document.createElement('div');
            item.className = 'pth-build-item' + (b.dir === selectedDir ? ' active' : '');
            item.dataset.dir = b.dir;

            const dirEl = document.createElement('div');
            dirEl.className = 'pth-build-dir';
            const dirText = document.createElement('span');
            dirText.textContent = 'build/' + b.dir;
            dirEl.appendChild(dirText);
            if (b.packed) {
                // 该构建产物已打包过渠道（且之后未重新构建）
                const badge = document.createElement('span');
                badge.className = 'pth-badge';
                badge.textContent = '已构建';
                dirEl.appendChild(badge);
            }
            item.appendChild(dirEl);

            const gameEl = document.createElement('div');
            gameEl.className = 'pth-build-game';
            gameEl.textContent = b.gameName && b.gameName !== b.dir ? ('游戏名称: ' + b.gameName) : ' ';
            item.appendChild(gameEl);

            item.addEventListener('click', async () => {
                if (selectedDir === b.dir) return;
                selectedDir = b.dir;
                listEl.querySelectorAll('.pth-build-item').forEach((el) => {
                    el.classList.toggle('active', el.dataset.dir === selectedDir);
                });
                selectedGame = b.gameName || b.dir;
                const nameInput = q('#pth-build-name');
                if (nameInput) nameInput.value = selectedGame;
                // 持久化选中项（只改 buildDir，其余配置保留）
                try {
                    await Editor.Message.request('playable-toolbox', 'html-save-conf', { buildDir: selectedDir });
                    log('已选择构建产物: build/' + selectedDir);
                } catch (e) {
                    log('✘ 保存选择失败: ' + e.message);
                }
            });

            listEl.appendChild(item);
        }

        // 显示当前选中项的名称
        const active = builds.find((b) => b.dir === selectedDir);
        selectedGame = active ? (active.gameName || active.dir) : '';
        const nameInput = q('#pth-build-name');
        if (nameInput) nameInput.value = selectedGame || '（未识别）';
    };
    loadBuildList();
    q('#pth-refresh').addEventListener('click', loadBuildList);

    const loadConf = async () => {
        try {
            const cfg = await Editor.Message.request('playable-toolbox', 'html-get-conf');
            log('工具箱版本: v' + (PKG_VERSION || '?') + '（若与扩展管理器显示不一致，请重新载入扩展）');
            // 项目下拉（来自渠道检查的 商店地址.json）；选中后自动填跳转地址
            const projects = await Editor.Message.request('playable-toolbox', 'html-store-projects') || {};
            const sel = q('#pth-project');
            if (sel) {
                sel.innerHTML = '';
                const placeholder = document.createElement('option');
                placeholder.value = '';
                placeholder.textContent = '— 选择项目 —';
                sel.appendChild(placeholder);
                for (const id of Object.keys(projects)) {
                    const opt = document.createElement('option');
                    opt.value = id;
                    opt.textContent = projects[id].name || id;
                    sel.appendChild(opt);
                }
                sel.value = (cfg && cfg.project) || '';
                if (sel.value !== (cfg && cfg.project)) sel.value = ''; // 配置里的项目已不存在
                sel.addEventListener('change', () => {
                    const p = projects[sel.value];
                    if (p) {
                        q('#pth-gp').value = p.googleUrl || '';
                        q('#pth-as').value = p.appleUrl || '';
                    }
                });
            }
            q('#pth-quality').value = (cfg && cfg.quality != null) ? cfg.quality : 11;
            // 跳转地址：永远实时读取，不读 conf 缓存（conf 里的旧地址是上个项目残留，不可信）
            const ju = await Editor.Message.request('playable-toolbox', 'html-jump-urls');
            const gpEl = q('#pth-gp'), asEl = q('#pth-as'), projEl = q('#pth-project');
            const setJump = (gp, as, tip) => {
                if (gpEl) { gpEl.value = gp; gpEl.readOnly = true; gpEl.style.background = '#1d2126'; gpEl.title = tip; }
                if (asEl) { asEl.value = as; asEl.readOnly = true; asEl.style.background = '#1d2126'; asEl.title = tip; }
                if (projEl) { projEl.disabled = ju && ju.source === 'oops.ts'; projEl.title = ju && ju.source === 'oops.ts' ? '跳转地址已自动读取自 oops.ts' : 'oops.ts 未找到，使用下方显式选择的备用项目地址'; }
            };
            if (ju && ju.source === 'oops.ts') {
                setJump(ju.urls.googlePlayUrl, ju.urls.appstoreUrl, '自动读取自 oops.ts（与游戏内跳转同源，每次打包实时读取）');
            } else if (ju && ju.source === 'project') {
                setJump(ju.urls.googlePlayUrl, ju.urls.appstoreUrl, '备用项目地址（未找到 oops.ts；请在上方下拉框确认项目）');
            } else {
                setJump('', '', '未找到 oops.ts 的跳转地址，也未选择备用项目；打包前请先在左侧下拉框选项目');
            }
        } catch (e) {
            log('读取配置失败: ' + e.message);
        }
    };
    loadConf();

    q('#pth-save').addEventListener('click', async () => {
        const res = await Editor.Message.request('playable-toolbox', 'html-save-conf', {
            channels: ALL_CHANNELS.slice(),
            project: q('#pth-project') ? q('#pth-project').value : '',
            quality: Number(q('#pth-quality').value) || 11
            // 注意：不保存跳转地址——它永远实时读 oops.ts，写进 conf 就成了跨项目脏缓存
        });
        log(res && res.ok ? '✔ 配置已保存（全部 ' + ALL_CHANNELS.length + ' 个渠道）' : '✘ 保存失败');
    });

    // 一键打包：左侧构建产物列表挨个打包全部渠道，带进度条
    const progress = {
        show(on) { const p = q('#pth-progress'); if (p) p.hidden = !on; },
        set(done, total, label) {
            const bar = q('#pth-progress-bar'), txt = q('#pth-progress-text'), p = q('#pth-progress');
            if (p) p.hidden = false;
            if (bar) bar.style.width = (total ? Math.round(done / total * 100) : 0) + '%';
            if (txt) txt.textContent = label;
        },
    };
    q('#pth-oneclick').addEventListener('click', async () => {
        const btn = q('#pth-oneclick'), packBtn = q('#pth-pack');
        if (btn.disabled) return;
        btn.disabled = true;
        if (packBtn) packBtn.disabled = true;
        const t0 = Date.now();
        try {
            const builds = (await Editor.Message.request('playable-toolbox', 'html-list-builds')) || [];
            if (!builds.length) {
                log('左侧构建产物列表为空，请先在构建发布面板完成 web-mobile 构建。');
                return;
            }
            log('⏳ 一键打包：共 ' + builds.length + ' 个构建产物，挨个打包全部渠道...');
            let ok = 0, fail = 0;
            for (let i = 0; i < builds.length; i++) {
                const b = builds[i];
                progress.set(i, builds.length, '打包中 ' + (i + 1) + '/' + builds.length + '：build/' + b.dir);
                log('▶ [' + (i + 1) + '/' + builds.length + '] build/' + b.dir + (b.gameName ? '（' + b.gameName + '）' : '') + ' ...');
                try {
                    const r = await Editor.Message.request('playable-toolbox', 'html-pack', b.dir);
                    if (r && r.success) {
                        ok++;
                        log('  ✔ ' + r.count + ' 个渠道 → ' + r.outRoot);
                    } else {
                        fail++;
                        log('  ✘ ' + ((r && r.message) || '失败'));
                    }
                } catch (e) {
                    fail++;
                    log('  ✘ ' + e.message);
                }
            }
            progress.set(builds.length, builds.length, '完成：' + ok + ' 成功 / ' + fail + ' 失败，耗时 ' + Math.round((Date.now() - t0) / 1000) + ' 秒');
            log('✔ 一键打包结束：' + ok + ' 个成功，' + fail + ' 个失败，总耗时 ' + Math.round((Date.now() - t0) / 1000) + ' 秒 → build/渠道包/');
            loadBuildList();
            setTimeout(() => progress.show(false), 6000);
        } catch (e) {
            log('✘ 一键打包失败: ' + e.message);
            progress.show(false);
        } finally {
            btn.disabled = false;
            if (packBtn) packBtn.disabled = false;
        }
    });

    q('#pth-pack').addEventListener('click', async () => {
        const btn = q('#pth-pack');
        btn.disabled = true;
        log('开始打包全部渠道 v' + PKG_VERSION + '（build/' + (selectedDir || 'web-mobile') + ' → build/渠道包/）...');
        try {
            // 打包前把渠道列表重置为全部渠道（保留 buildDir 选择；跳转地址不落数，实时读 oops.ts）
            await Editor.Message.request('playable-toolbox', 'html-save-conf', {
                channels: ALL_CHANNELS.slice(),
                project: q('#pth-project') ? q('#pth-project').value : '',
                quality: Number(q('#pth-quality').value) || 11
            });
            const res = await Editor.Message.request('playable-toolbox', 'html-pack');
            if (res && res.success) {
                log('✔ 打包完成: ' + res.count + ' 个渠道 → ' + res.outRoot);
                // 图片转 WebP 结果（含失败原因，一眼看出有没有生效）
                const w = res.imageWebp;
                if (w && w.error) log('⚠ 图片转 WebP 未生效: ' + w.error);
                else if (w && w.converted > 0) log('✔ 图片转 WebP: ' + w.converted + ' 张，' + (w.origKB || 0).toFixed(1) + ' KB → ' + ((w.origKB || 0) - (w.savedKB || 0)).toFixed(1) + ' KB，节省 ' + (w.savedKB || 0).toFixed(1) + ' KB' + (w.skipped ? '（另 ' + w.skipped + ' 张不比原图小，已跳过）' : ''));
                else if (!w) log('⚠ 未获取到转换结果：请在扩展管理器重新载入 playable-toolbox 后重试');
                else log('图片转 WebP: 0 张（webp 不比原图小，或无 png/jpg）');
                log('  需要交付整理（.html/.zip）请到「一键导出」页签。');
                loadBuildList(); // 刷新「已构建」标识
            } else {
                log('✘ ' + ((res && res.message) || '打包失败'));
            }
        } catch (e) {
            log('✘ 打包失败: ' + e.message);
        }
        btn.disabled = false;
    });

    // 打开渠道包输出文件夹
    q('#pth-open-dir').addEventListener('click', async () => {
        try {
            const r = await Editor.Message.request('playable-toolbox', 'html-open-out-dir');
            if (r && r.ok) log('已打开文件夹: ' + r.path);
            else log('✘ 打开文件夹失败: ' + ((r && r.msg) || '未知错误'));
        } catch (e) {
            log('✘ 打开文件夹失败: ' + e.message);
        }
    });
};
