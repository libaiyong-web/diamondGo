# Diamond Go · 大炮拼豆试玩广告

Cocos Creator **3.8.8** · Web Mobile · 入口 [assets/scene.scene](assets/scene.scene)。内置第 1～100 关，本地按关导出独立通用 HTML。

## 预览

1. 用 Creator 3.8.8 打开项目，等待资源导入，打开入口场景并启动浏览器预览。
2. 浏览器左上角「选关」可直达 1～100 关、上一关、下一关、重开或恢复连续预览。窄屏点击「选关」展开。菜单仅在 Creator 开发预览中显示。也可在实际预览地址后加 `?stage=100` 试玩单关，或 `?levels=5,2,1,4` 连玩。无参数时按 1～100 关运行。通用交付包固定为所导出的单关，不接受 URL 改关。
3. [assets/LevelPreviews](assets/LevelPreviews) 中的 100 个预制体仅供编辑器查看布局。运行时读取 [关卡 JSON](assets/resources/03_Textures/FirstStage)，改预制体不会改变玩法。

## 目录导航

| 位置 | 用途 |
|---|---|
| [玩法规格](AiHelper/GAME_SPEC.md) / [框架](AiHelper/FRAMEWORK.md) / [开发规范](AiHelper/RULES.md) | 玩法、架构与修改边界 |
| assets/Scripts/Game、Framework | 游戏逻辑和平台无关的框架层 |
| preview-template | 仅 Creator 预览使用的选关界面 |
| Tools/ImportLevels.py、LevelPreviews.py | 导入正式关卡与生成编辑器预览 |
| Tools/templates、vendor、qa | 加载模板、固定版适配器和离线校验 |
| build/通用HTML、build/.记录 | 交付成品与内部记录分离 |

## 资源目录

- `assets/resources/03_Textures`：FirstStage 只存关卡 JSON（兼容管理网站）；Gems、Placed、Tiles、Trays、Obstacles、SpinePages、UI 按用途分类。颜色 12 的五张贴图来自 Unity release/1.0.0，现有关卡未使用。
- `assets/resources/08_Audio/DiamondSfx.json`：压缩音效库；`assets/resources/Spine43`：骨骼与图集数据。
- `assets/LevelPreviews`：每 10 关一组，仅编辑器使用，引用运行时贴图的 SpriteFrame。需要重新生成时执行 `python3 Tools/LevelPreviews.py --regenerate`，会覆盖布局，不用于日常刷新。
- `ArtSource`：原始素材留档，不随运行时资源加载。

## 构建与交付

使用 Creator 3.8.8。在工程根目录执行 `bash Tools/deliver.sh --levels 1`，或保存当前关卡字段后双击「单关打包.command」。通用包输出到 `build/通用HTML/DiamondGo-L001.html`。手动上传公司平台，四渠道不在本地生成。参见[打包操作、交付和验收规范](Tools/通用HTML.md)。

批量示例：`bash Tools/deliver.sh --levels 1,3,5`、`bash Tools/deliver.sh --levels 1-5`、`bash Tools/deliver.sh --all`。每关独立输出；原网站只支持读取现成单关，不再负责投放。商店配置在 [store-links.json](Tools/store-links.json)，iOS 暂用 Android 地址。

## 回归检查

验证第 1 关双色教学、第 2 关多托盘连点、第 5 关起的结算、第 17 关安装按钮，以及冰块和问号关卡。检查横竖屏、引导、托盘上限、音效、震动降级和多语言。预览点击安装只提示，不跳商店；投放包另用渠道环境验证 SDK。桌面模拟不代表手机帧率或实际震感。

开发前阅读 [项目约定](AGENTS.md)、[协作流程](AiHelper/AI_START.md) 和 [玩法规格](AiHelper/GAME_SPEC.md)。

## 仓库来源

原仓库由李白勇创建。当前 Cocos Creator 工程直接放在仓库根目录，不再使用旧的 `cocosProj/` 子目录。
