# RULES · 工程与代码红线

> 研发流程与权限见 `AI_START.md`，框架能力见 `FRAMEWORK.md`。

## 一、绝对禁止

- 文本直接修改 `.scene` / `.prefab` / `.meta` 或手改 UUID
- 用 `@ts-ignore` 掩盖可修复的类型问题
- 把业务玩法写进 `Framework/`，或让 `Framework/` 反向 `import` `Game/`
- 在业务组件中用 `@property(Prefab)` 直接拖预制体（统一走 `GamePrefabID` + `GameConfig` / `PrefabPoolManager`）
- 业务代码直接调用 `game.on / emit` 或使用散落的字符串消息名
- 硬编码玩法数值，或用 `getChildByName` / `getChildByPath` / 按名递归找节点（也不写「留空按名兜底」）
- 用 `node.name` 判断玩法元素类型（统一用组件或枚举识别）
- 运行时 `new Node` 凭空造业务节点（框架底层如音效通道除外；一次性实体用 `instantiate(GameConfig.instance.getPrefab(id))`，高周转棋子/特效走 `PrefabPoolManager`）

## 二、分层与入口

- 单向依赖：`Game → Framework`。本局玩法只写在 `assets/Scripts/Game/`。
- 框架入口：`GameConfig.instance`（`@executionOrder(-100)` 最先初始化）→ `xxxManager`。
- Game 入口：各 Game 管理器与 `PlayableUI` 用 `static instance`，调用方使用 `?.` 安全访问。
- `GameEnum.ts` 中的 `GAME_MESSAGE` / `GAME_PREFAB` 区段可按局增删枚举值，必须保留区段注释标记。
- Framework 不包含结束界面 / CTA / Logo，这些统一归 Game 层 `PlayableUI`。

## 三、跨节点引用规则

- **只允许父向子孙引用，深度不超过 3 层（子 / 孙 / 曾孙）**。
- 禁止拖拽：兄弟节点、父级节点、旁支分支、其他系统根节点。
- 跨模块/跨分支通信一律走 `GameEvents` 或对方管理器的 `static instance`。
- 列 MCP 绑定清单前必须自查此条，不合规则先调整节点层级再绑定。

## 四、编码与 Inspector 规范

- 命名：类 `PascalCase`，方法/变量 `camelCase`，私有成员 `_` 前缀。
- 所有可调数值走 `@property`、`PlayableGameConfig` 或 `GameConfig`。
- `@property` 必须带中文 `displayName` 与 `tooltip`。
- 字段较多时使用 `group: { id: '1', name: '分组名' }` 折叠分类；同类共用同一 `id`/`name`，新增字段归入已有组（参考 `PlayableUI`、`GameAudioManager`）。
- 动态按名选节点一律改为 `@property` 数组或映射表。
- 改动必要且完整：不扩范围，不写未被要求的预留接口。

## 五、生命周期、事件与预制体

- **生命周期**：事件监听必须在 `onEnable`/`onDisable` 或 `onLoad`/`onDestroy` 中成对注册注销（同一函数引用与 `target`），不要把监听只放 `start()`；`onDestroy`/`onDisable` 只做清理（置空单例、注销、停 Tween），禁止启动新业务流程或访问已销毁节点。
- **新增事件（走 `GameEvents.on/off/emit`）**：
  1. `GameEnum.ts` 的 `GameMessage`（`GAME_MESSAGE` 区段）加枚举；
  2. `GameEvents.ts` 的 `GameEventMap` 登记载荷类型（无参填 `void`）；
  3. 业务组件对称 `on` / `off`。
- **新增预制体**：
  1. `GameEnum.ts` 的 `GamePrefabID`（`GAME_PREFAB` 区段）加 ID；
  2. 在场景 `GameConfig` 的「预制体配置」中绑定预制体与预热数；
  3. 运行时通过 `GameConfig.instance.getPrefab(id)` 或 `prefabPoolManager.getItemByPoolName(id)` 获取。
- **益智交互铁律**：消除、下落、翻转等异步演出期间必须成对调用 `InputLock.lock()` / `unlock()` 防连点。

## 通用交付
新关卡使用 [单关通用 HTML 流程](../Tools/通用HTML.md)，SDK 桥接只在通用包环境启用。不得恢复本地四渠道导出。
