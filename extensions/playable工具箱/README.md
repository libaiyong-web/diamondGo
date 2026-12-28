# 试玩工具箱 2.1 · Cocos Creator 3.8 Web Mobile

### 新项目安装
1. 将压缩包中的 `playable工具箱` 整个目录放入项目的 `extensions/`，重启 Creator 或重载扩展。不要多层嵌套、不要同时加载两个同名插件。更新旧版先保留项目配置，不要用旧插件的 conf 覆盖新项目。分发包含运行依赖及许可证，无需 npm install。命令行使用 Node 22、已安装的桌面 Chrome。
2. 在项目根目录（与 assets 同级）建 `playable.config.json`，填真实地址：
   ```json
   {"googlePlayUrl":"https://play.google.com/store/apps/details?id=你的应用包名","appstoreUrl":"https://apps.apple.com/us/app/id你的数字编号"}
   ```
   已有标准 oops.ts 则可省略配置。根配置中的任一地址存在时必须两项都有效，不会从其他项目补齐。旧面板另支持显式选项目；独立命令不使用该回退。
3. Creator 构建 Web Mobile（默认 build/web-mobile），在项目根运行：
   ```sh
   node "extensions/playable工具箱/pack.cjs" web-mobile
   ```
   目录名换成自己的实际构建名。仅处理构建副本。成功才写入 build/Playable/时间戳/，含 Unity.html、AppLovin.html、Google.zip、MTG.html 和 checks.json。不要把 checks.json 上传。面板的“渠道包”也有自动适配和静态检查，但不跑 Chrome；要浏览器门禁请用上面命令。已有项目专属命名、manifest、批处理流程不受替换。
### 最小游戏接入
将 examples/PlayableBridge.ts 放入项目脚本目录，或直接使用 window.PlayableToolbox。
- 首帧可操作时调用 PlayableBridge.ready()。默认也会检测 cc.director.getScene()；异步加载关卡需严格等待时，按 examples/playable.config.json 加 readyAttribute，再调用 ready() 或设置对应 HTML 属性为 1。
- 真实进度 PlayableBridge.progress(50)（0–100）；显示结算时调用 PlayableBridge.end('win')、end('lose') 或 end('neutral')。不要按时间伪造进度。AppLovin 宿主提供 ALPlayableAnalytics 时才发送事件。
- 仅在明确的下载按钮 CLICK 回调中同步调用 PlayableBridge.download()。不能绑定全屏、定时跳转或再调一次旧 SDK。常驻入口用 persistentCta 判断（仅 AppLovin），按游戏安全区布局。结算 CTA 居中，按钮大小与位置由项目控制。工具箱不自动改场景、生成按钮或推测胜负。
- MRAID 可见性、页面暂停、首交互音频、WebGL 失败和下载接口由运行时处理。WebGL 不可用或丢失时显示 HTML 备用页。体积 4.5 MB 预警、5 MB 限制，Unity 严格小于限制。
### 自动验收
默认命令检查四渠道桥接、外部脚本、成品大小、Google ZIP、模拟 SDK 首击、音频、前后台、横竖屏画布、外网请求和 WebGL 禁用后的备用按钮跳转。默认首击坐标为 390×760 中的 (17,100)，应为空白。无游戏脚本时 gameScenario=false，不表示实测了游戏结算或玩法。
要检查游戏内真实 CTA、结算打点及上下文丢失，可传入自己编写的可信 Node 脚本：
```sh
node "extensions/playable工具箱/pack.cjs" web-mobile Tools/scenario.cjs
```
脚本导出对象：blank 为竖屏空白点 [x,y]，outcome 为 win、lose 或 neutral；async end(page) 用 Playwright 触发实际结算并等待按钮出现，async cta(page) 点该按钮。可选 ready 为浏览器内无闭包的就绪判断函数。不可直接调用下载 API 代替点击。测试使用模拟 SDK，不能替代平台审核、真机或关卡可解性测试。

### MTG / Mintegral
内部渠道键 mintegral。投放用单 HTML（上限 5 MB）；Playturbo 检测页另用英文数字下划线同名 ZIP/HTML。不要把检测 ZIP 当成默认投放文件。
MTG 不注入自制开屏或关闭按钮。游戏可操作时 ready()，宿主 gameStart 放行，gameClose 停止；工具箱直接提供独立常驻下载按钮，游戏不要再显示第二个。显示真实结算和中立结束卡时调用 end，结束卡必须提供明确下载按钮；重玩调用 retry()。下载仅走 window.install()。
