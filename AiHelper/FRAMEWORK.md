# FRAMEWORK · 2D 益智试玩框架（稳定层）

Cocos Creator 3.8.6 · 2D 益智试玩通用模板（`playable_Puzzle_example`）。本局玩法规格见 `GAME_SPEC.md`。

---

## 一、目录结构

```text
assets/
├── resources/            # 01_Prefabs / 02_Models / 03_Textures / 04_Materials / 06_VFX / 07_Shader / 08_Audio
├── Scripts/
│   ├── Framework/        # 稳定层，业务中立，禁止 import Game
│   │   ├── Manager/      # GameManager / UIManager / PrefabPoolManager / AudioManager
│   │   ├── Tools/        # 可复用工具与组件（见下表）
│   │   └── oops.ts       # 渠道包商店地址与 super_html 桥接
│   └── Game/             # 实例层：本局益智玩法、配置、音频与试玩 UI
└── scene.scene
```

---

## 二、核心架构要点

- **`GameConfig`**（`@executionOrder(-100)`）：中心单例，持有 `gameManager`、`prefabPoolManager`、`uiManager`、`audioManager`（运行时底层，不挂场景），维护屏幕逻辑尺寸（`realWidth` / `realHeight` / `isPortraitScreen`）、游戏状态（`LOADING → GUIDE → START → END`）及 `prefabConfigs` 缓存。
- **状态驱动**：`GameManager` 只负责横竖屏适配与 `PlayableSDK.hideLoadingBar()`；局内状态流转统一由 Game 层主管理器（`PuzzleGameManager`）驱动。
- **试玩界面（Game 层）**：`PlayableUI` 挂在 `Canvas` 上，负责结束页弹窗动画、胜负按钮切换、结算音效触发、`reportGameEnd`、任意点击跳商店，以及 Google 渠道自动隐藏常驻 CTA（`ctaRootNode`）。
- **SDK 与打包同源**：商店地址统一配置在 `Framework/oops.ts`（保持 `static xxxUrl: string = "..."` 格式供 `playable工具箱` 实时读取）；业务代码统一调用 `PlayableSDK`（已自动桥接 `super_html`、`myc_playable`、`playableAnalytics`、Facebook、Wechat）。

---

## 三、Framework 可复用能力速查

| 能力 | 路径 | 用途与要点 |
|------|------|------------|
| `GameEvents` | `Tools/GameEvents.ts` | 类型化 `on/off/emit`，配合 `GameEventMap`；框架内置 `SCREEN_RESIZE` |
| `GameManager` | `Manager/GameManager.ts` | 监听 `canvas-resize`，竖屏 `FIXED_WIDTH` / 横屏 `FIXED_HEIGHT`，派发 `SCREEN_RESIZE` |
| `UIManager` | `Manager/UIManager.ts` | 2D 特效层容器 `effectNode` 与下载按钮回调 `onDownloadClick` |
| `PrefabPoolManager` | `Manager/PrefabPoolManager.ts` | 基于 `GamePrefabID` 的 2D 节点对象池，按 `GameConfig` 预热，回收自动重置 `UIOpacity` |
| `AudioManager` | `Manager/AudioManager.ts` | 不挂场景；BGM 播放、首次触摸自动解锁续播、全局静音、前后台暂停恢复 |
| `AudioChannels` | `Tools/AudioChannels.ts` | `SFXChannel` / `OverlapSFXChannel` / `RestartSFXChannel`，接入全局静音与 `destroy()` |
| `GameUtils` | `Tools/GameUtils.ts` | 随机数、延迟起点安全二阶贝塞尔、果冻弹出、连点安全 `qTanEffect`、`shakeNode2D`、`nodeChildrenSort` |
| `InputLock` | `Tools/InputLock.ts` | 引用计数式全局输入锁（`lock` / `unlock` / `isLocked` / `reset`），防连点 |
| `BoardFit2D` | `Tools/BoardFit2D.ts` | 2D 棋盘横竖屏自适应组件，监听 `SCREEN_RESIZE` 按安全边距等比缩放居中 |
| `GuideHand2D` | `Tools/GuideHand2D.ts` | 2D 引导手势（点击脉冲 / 两点拖拽）与无操作闲置提示计时器 |
| `PlayableSDK` / `oops` | `Tools/PlayableSDK.ts`、`oops.ts` | 多平台试玩广告 SDK、进度/重试/结束上报与商店跳转 |

---

## 四、从本模板开新项目 / 同步框架边界

| 同步框架时可覆盖 | 必须保留（按项目独立） |
|------------------|------------------------|
| `assets/Scripts/Framework/` | `assets/Scripts/Game/` |
| `AiHelper/AI_START.md`、`RULES.md`、`FRAMEWORK.md` | `AiHelper/GAME_SPEC.md`、`log.jsonl`、场景与本局资源 |
| 框架通用资源（如有） | `GameEnum.ts` 中的 `GAME_MESSAGE` / `GAME_PREFAB` 区段与 `oops.ts` 商店地址 |

开新项目必查：在 `assets/Scripts/Framework/oops.ts` 填写新项目的 `googleUrl` / `appstoreUrl`。
