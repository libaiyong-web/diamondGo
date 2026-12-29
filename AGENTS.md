# DiamondGo 试玩开发

## 自动浏览器验证

遇到卡顿、加载慢、白屏、请求异常，或修改影响加载、渲染、交互、资源或预览时，主动读取并执行 `~/.codex/skills/playable-perf/SKILL.md`，调用 Chrome DevTools MCP（`chrome-devtools`），无需用户点名。纯文档、静态咨询、无关变更或用户明确不运行时跳过。

- 常规改动完成后，在隔离 Chrome 中复测受影响路径，检查控制台和网络；性能优化先录基线，再同条件复测。
- 从 Cocos 或本地服务确认预览地址；按改动验证开局、有效操作、进度变化、重试或结算。区分开发预览和投放包，不自动打包。
- 回复说明实测结果及未测项。工具或预览不可用时说明阻塞，不把静态检查当实测。不因此发布、覆盖导出或修改额外文件。

## 项目约定
每次先读 AiHelper/AI_START.md。玩法以本工程 AiHelper/GAME_SPEC.md 为准，不沿用其他项目的关卡、商店链接或 CTA 触发条件。
网页自动化只用 chrome-devtools MCP（Chrome for Testing + --isolated）。如必须独立启动 Playwright 或 Puppeteer，只用 executablePath="/Users/lowe/.codex/cft/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"，使用独立临时用户目录，测试后关闭自建实例。不可用时报告，不回退到日常 Chrome 或使用其用户数据。

## 打包交付
默认按 [通用 HTML 规范](Tools/通用HTML.md) 走 Tools/deliver.sh，一关一文件，仅输出到 build/通用HTML/，严格小于 5,000,000 字节。先全批通过校验再逐个替换。日志、清单、SHA256 存 build/.记录/generic/。只裁剪隔离副本，不自动保存场景。禁止本地渠道转换、自动上传或网站同步。旧本地渠道流程已停用。禁止重新引入旧工具箱、重复加载页或渠道专属 SDK。

## 颜色标准
关卡、预制体和新素材以 ArtSource/Official/DiamondGo_宝石图鉴.html 为准，对照表为同目录 DiamondGo_colors.json。0 是空位，1–34 按图鉴编号匹配，不从高光或阴影取色。
