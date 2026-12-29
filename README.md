# Diamond Go · 大炮拼豆试玩广告

Cocos Creator **3.8.8** · Web Mobile · 入口 [assets/scene.scene](assets/scene.scene)。内置第 1～100 关，可选 1～4 个不同关卡，按指定顺序导出一个试玩广告。

## 预览

1. 用 Creator 3.8.8 打开项目，等待资源导入，打开入口场景并启动浏览器预览。
2. 浏览器左上角「选关」可直达 1～100 关、上一关、下一关、重开或恢复连续预览。窄屏点击「选关」展开。菜单仅在 Creator 开发预览中显示。也可在实际预览地址后加 `?stage=100` 试玩单关，或 `?levels=5,2,1,4` 连玩。无参数时按 1～100 关运行。已导出的选关包以打包顺序为准。
3. [assets/LevelPreviews](assets/LevelPreviews) 中的 100 个预制体仅供编辑器查看布局。运行时读取 [关卡 JSON](assets/resources/03_Textures/FirstStage)，改预制体不会改变玩法。

## 资源目录

- `assets/resources/03_Textures`：FirstStage 只存关卡 JSON（兼容管理网站）；Gems、Placed、Tiles、Trays、Obstacles、SpinePages、UI 按用途分类。颜色 12 的五张贴图来自 Unity release/1.0.0，现有关卡未使用。
- `assets/resources/08_Audio/DiamondSfx.json`：压缩音效库；`assets/resources/Spine43`：骨骼与图集数据。
- `assets/LevelPreviews`：每 10 关一组，仅编辑器使用，引用运行时贴图的 SpriteFrame。需要重新生成时执行 `python3 Tools/LevelPreviews.py --regenerate`，会覆盖布局，不用于日常刷新。
- `ArtSource`：原始素材留档，不随运行时资源加载。

## 构建与交付

从 20 关版本升级后，旧底包不能导出第 21～100 关。须先重建底包；管理网站目录和已下载文件不会随源码变更自动扩充。

在 macOS 项目根目录执行。需要 Node.js 22、rsync 和安装在 `/Applications/Cocos/Creator/3.8.8` 的 Creator。工程已包含 [playable工具箱 2.1.0](extensions/playable工具箱/README.md) 及 [funplay-cocos-mcp 0.5.1](extensions/funplay-cocos-mcp/README_CN.md)。工具箱随附当前机器的运行依赖，不要直接运行 npm ci 覆盖；跨平台使用时请核对 sharp 等原生依赖的系统和架构。构建脚本在试玩目录下创建工程副本，不直接裁剪源码。

```bash
# 修改代码、素材或关卡后先重建底包
bash Tools/DiamondBuild.sh
# 示例：第 17 关单关预览
node Tools/DiamondPack.cjs 17 build/单关试玩/DiamondGo-Level17.html
# 示例：按 1 → 2 → 3 导出四渠道
node Tools/DiamondChannels.cjs 1,2,3 build/四渠道/Level01-03 all
```

- [网站接入及单关批量导出](Tools/DiamondPack.md) · [渠道参数](Tools/DiamondChannels.md)。网站与本机共用底包和渠道脚本。已下载的旧文件不会自动更新。
- AppLovin、Unity、Mintegral 交付单 HTML；Google 交付含 index.html 的 ZIP。目标每个成品不超过 4,000,000 字节，发布前复核实际大小。
- 商店链接见 [playable.config.json](playable.config.json)。Android 使用 Diamond Go 的 Google Play 地址，**iOS 暂用同一地址**；正式 iOS 链接提供后替换并重新导出。
- 交付目录只留成品。底包、校验和、日志及本地备份放在 build/.记录/，不提交 Git。原始素材包、真机录像、Android SDK 另行保管；现有关卡运行资源已在 assets 中。

## 回归检查

验证第 1 关双色教学、第 2 关多托盘连点、第 5 关起的结算、第 17 关安装按钮，以及冰块和问号关卡。检查横竖屏、引导、托盘上限、音效、震动降级和多语言。预览点击安装只提示，不跳商店；投放包另用渠道环境验证 SDK。桌面模拟不代表手机帧率或实际震感。

开发前阅读 [项目约定](AGENTS.md)、[协作流程](AiHelper/AI_START.md) 和 [玩法规格](AiHelper/GAME_SPEC.md)。

## 仓库来源

原仓库由李白勇创建。当前 Cocos Creator 工程直接放在仓库根目录，不再使用旧的 `cocosProj/` 子目录。
