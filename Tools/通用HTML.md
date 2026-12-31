# Diamond Go 通用单关交付

本地仅生成通用 HTML；公司 Playable 平台负责标准化和渠道导出。第 1 关样包已由用户确认通过标准化。该结果不代表其他关卡或重建版本已验收。

## 操作

需要 macOS、Python 3、Node 22.2+（zlib.crc32）、Creator 3.8.8。可用 COCOS_CREATOR 指向同版本可执行文件。双击入口只读取 assets/scene.scene，先在 Creator 的 PlayableGameConfig 设置「当前关卡（单关打包）」并保存。浏览器选关不写回；无有效字段时请显式指定，不自动改场景。

    bash Tools/deliver.sh --levels 1
    bash Tools/deliver.sh --levels 1-5
    bash Tools/deliver.sh --levels 1,3,5
    bash Tools/deliver.sh --all

范围 1–100，去重，每关一份，非连关。generic.py 在试玩目录下创建隔离副本，level_pack.py 仅修改副本。DiamondBuild.json、DiamondLean.cjs 为仍依赖的构建配置和 Spine 适配，不可直接删除。按关保留 JSON、引导路径、颜色、障碍物；atlas-trim.cjs 在副本裁掉未用皮肤像素，保留图集尺寸、旋转和边缘。新增资源或关卡机制时同时检查动态加载、UUID、图集皮肤及依赖表。构建或校验失败停止，临时目录随上下文释放。

## 构建时图片压缩

`Tools/deliver.sh` 在单关裁剪后、Creator 构建前调用 `Tools/prepare-webp.cjs`，只操作临时副本。使用 Creator 自带的 sharp，保留原图尺寸、透明通道和资源 UUID，同时更新图集页名。加载页复用压缩后的结算图标。已有 WebP 不重复编码。

编辑器直接构建 Web Mobile 时，项目扩展 `extensions/diamond-webp` 在 `onAfterCompressSettings` 处理生成的独立 PNG 和对应的 ImageAsset 索引，供后续 `onAfterBuild` 读取。首次安装后重新打开工程，保持当前发布模式和 MD5 Cache 关闭，构建日志应出现 `[Diamond WebP]` 和转换数量。若没有日志，检查扩展管理器的项目扩展是否启用了 Diamond WebP。该扩展不调用渠道工具，不修改源素材。合并到共享 JSON 的图片会跳过。

`Tools/image-compression.json` 默认开启。设 `enabled` 为 false 可关闭。默认有损质量 `quality` 为 85，`alphaQuality` 固定为 100，`effort` 为 6。默认 `keepSmaller` 为 true，仅在 WebP 更小时替换。不要为了通过体积校验自动降低画质。

缓存位于 `build/.记录/generic/webp-cache/`，按源内容、编码参数和编码库版本区分。交付清单的 `imageOptimization` 记录逐图大小、哈希和缓存命中。运行 `python3 -B Tools/qa/webp.py` 可在临时副本检查关卡裁剪后的转换、UUID、透明度、图集引用和缓存，不生成 HTML。交付前还需验证画质、资源加载与完整交互。

## 规范与验收

- 每批全部通过再逐文件替换，未选择关卡不动。build/通用HTML/ 仅允许 DiamondGo-L001.html 这类成品，不写日志、隐藏文件、备份或时间子目录。每份严格 <5,000,000 字节，目标 <4 MB。记录在 build/.记录/generic/Lxxx/。
- 离线检查：node Tools/qa/generic.cjs build/通用HTML/DiamondGo-L001.html。校验单关参数、资源字典、禁用接口、加载统计和 SHA256。检查 manifest.json 和 SHA256.txt，超限查看最大资源，不降画质。
- 使用指定隔离 Chrome DevTools MCP 断网测试 file URL。首帧就绪后卸载加载页，LOADING/LOADED/DISPLAYED 各一次；实测操作、声音开关、结算、下载、控制台和网络。检查 360×640、390×845、360×800、800×450、768×1024、1024×768 及旋转。第 1 关仅两步收集，以结算 CTA 为准；常驻 CTA 需另外验证第三次有效操作。
- Tools/store-links.json 配置本游戏 Google Play。appstoreUrl 为 null 表示暂用 Google 地址，正式 iOS 地址提供后再填。模板以通用事件上报，不接入渠道 SDK。宿主 supermagic 优先，普通浏览器从真实点击打开商店。
- 公司平台验收必须人工上传。导出 AppLovin、Unity、Google、Mintegral 后，按真实需求将 P/T/C/E/G/J/L/D/M/X 与 demand 填到 delivery_names.json 的 levels 中（键为关卡号字符串），不虚构默认值。用 python3 Tools/import_channels.py build/通用HTML 平台导出.zip 归档。按参考平台约定核验关卡、渠道和压缩载荷，保留原字节，按日期/需求编号/Lxxx 分类；文件名含扩展名 ≤100 字符。不匹配时停下核对实际平台格式，禁止改包。该入口仍需真实包验证。
- 旧网站兼容入口 DiamondPack.cjs 仅读取已交付的单关 HTML；DiamondChannels.cjs 仅返回停用提示，不再生成四渠道。旧站没有升级为公司平台，不支持通过旧站拼接连关。
