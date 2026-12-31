# GAME_SPEC · 当前玩法规格书（实例层）

> Cocos Creator 3.8.8 Web Mobile。内置 100 关，每关独立导出一个通用 HTML。构建方法见 [README](../README.md)。

## 一、玩法与反馈

- 默认启用精简顶栏（DiamondRound.ts 的 compactTopUI），只显示居中的白色钻石、进度条和百分比。隐藏关卡文字、三个调试按钮、倍速及昼夜按钮，并关闭对应点击区域。以下顶栏按钮说明仅适用于完整模式。

- 默认动作速度为 1.5 倍。完整模式下顶栏左侧倍速按钮默认显示 com_btn_speedx2，点击切换到原速 com_btn_speedx1，再次点击恢复 1.5 倍。收集、瞄准、发射间隔、宝石飞行及炮塔回正共用动作计时，切关保留选择。昼夜切换、通关波浪与结算等待保持原速。

- 当剩余颜色数不超过空炮塔数，且每色剩余 1 至 9 颗时，diamondAlert 连续保持 5 秒后，仅棋盘上的未完成钻石循环播放 gem_tips。钻石落位才扣减对应颜色数量。选中整批钻石时立即移除该批扫光。条件失效、结算或重开时取消计时并清除全部扫光。

- 每次进关将 isDange 重置为 false。所有炮塔出现且均有弹药，且没有宝石从棋盘飞向托盘、没有任何炮塔正在发射时，才可从 false 变为 true。发射从起手瞄准持续到最后一发落位，包含连发间隔。收集和发射本身不解除已有危险状态。进入危险状态时播放 anim_fx_encourage 的 choose_carefully。任一炮塔射出最后一颗钻石后设为 false，等概率播放 back_on_track、great_job、nice_save 之一。状态切换时立即替换旧动作，进入危险状态播放一次 warning.mp3，解除危险状态播放一次 ingame_cheer，进关初始化和状态不变时不播放。

- 每次进关（含重试和切关）延迟 500 毫秒后按关卡 difficulty 播放一次 anim_fx_hard。2 播放 lv1「困难」，3 播放 lv2「极难」，其他值跳过。等待和播放期间冻结关卡计时并禁用棋盘点击。提示结束后才开始计算原有的开场延迟。

- PlayableGameConfig.showResultButtons 默认关闭。开启后关卡信息上方从左到右为「过关」「失败」「下关」。过关按选关顺序推进，最后一关进入最终结算。失败直接展示失败结算。下关按实际编号加一，不触发通关，若跳到选关列表内则同步选关进度，否则保留原列表位置。第 100 关或包内缺少相邻关卡时下关置灰。结算时三按钮隐藏。

- 横竖屏都保持棋盘在上、发射器和托盘在下。按设计坐标，顶栏上移 20 像素，棋盘和炮塔托盘一起上移 50 像素。顶栏百分比按本关已落位数占需填格总数的比例向下取整，完整模式另显示实际关卡编号。昼夜开关从日间待机开始，点击时背景随动画在日间纯色 #A5ADDE 与夜间纯色 #383757 之间渐变，过渡期间忽略重复点击。暂停图标隐藏。无底部锁位。画布按实际输出像素等比缩放，密度上限 3 倍，长边最多 4096 像素，手机端另限制约 280 万像素。棋盘缓存按主画布像素对齐，开场缩放结束后按原尺寸合成。普通关卡从开场起缓存棋盘轮廓、阴影和底格，取走和落位时更新变化的宝石格，切关和调整布局时重建缓存。待机按约 30 帧刷新，操作和飞行动画仍以 60 帧为目标。
- 第 1 关先点黄再点蓝，黄色收集期间就能点蓝；两组就位后确认并发射。第 2～100 关按同色连通区域收集，允许收集期间连续点击；已匹配格、空格和未解锁格不参与。每个托盘 4×5，库存与在途合计最多 20 颗，已分配的目标不能重复占用。
- 问号由相邻收集揭开，冰块按落位数量解锁。第 31 关起有玻璃罩：罩外同色落位使顶层罩计数递减，归零后解除。第 51 关起有草地，使用 anim_fx_leaf 的 idle 动画，gem 插槽内绘制当前宝石，宽高均为格子的 93%。每颗宝石起飞后，对应草地单独待机 0.5 秒，再播放 out 消失。第 50、100 关为五托盘。第 2～100 关优先提示底色与有库存炮塔相同的可收集格。多种可选颜色等概率抽取，同一局面保持提示不变，排除立即卡死的操作。没有匹配时沿用原路线或重新规划。第 1 关保留固定教学。每关前 3 步在棋盘空闲且有可用提示时立即显示手指，第 4 步起在动作结束后等待 idleHintDelay（默认 3 秒）。只计有效收集操作，重试和切关清零。满盘无路可走时失败。失败页与胜利页共用布局，保留各自结果文案，仅显示免费安装按钮，不提供重试。按钮显示 0.2 秒后首次触发 shack，之后每 2.5 秒触发一次。按钮和文字绕中心依次缩放至 1.2、0.9、1.1、1 倍，每段 0.1 秒，点击范围同步缩放。仅开发预览可按选关顺序连续切换；交付包完成本关即结算，最终胜利页不提供重玩。
- 开局先展示完整图案再打乱，不播放开局音效。通关阈值按本关 difficulty 设置（1 为 60%，2 为 50%，3 为 20%，缺失或未知时取 60%）。落位进度达到或超过本关阈值时立即按“过关”处理，播放通关音效并进入下一关或最终胜利页，不等待剩余宝石落位或完整通关演出。最终胜利页直接显示并保留通关音效 level_pass_fresh。局内评价和结算均不播放彩带动画或撒花音效。Good 等评价共用 3 秒冷却，声音和特效一起抑制。
- 震动仅在浏览器允许时尝试。收集、落位轻震；无空托盘、破冰、单色完成加强；第 5 关起波浪回落触发。避免重叠，不支持或拒绝时不阻塞玩法。实际震感取决于系统及广告容器。
- 胜利页使用 Diamond Go 图标、标题、多语言文案和安装按钮，简中为「解锁更多精美图案」「免费安装」。预览不跳商店，渠道包走 SDK。颜色以 ArtSource/Official 的宝石图鉴和 JSON 为准，保留 Spine 许可。

## 二、当前场景结构（`assets/scene.scene`）

- `GameConfig`：挂 `GameConfig`（`@executionOrder(-100)`）、`PlayableGameConfig`（`@executionOrder(-90)`）
- `MainGame`：挂 `GameManager`
  - `MainGame/Managers`：`PrefabPoolManager`、`AudioManager`（挂 `GameAudioManager`）、`PuzzleGameManager`
- `Canvas`：挂 `UITransform`、`Canvas`、`Widget`、`UIManager`、`PlayableUI`（`ctaRootNode` → `Canvas/logo`）
  - `Camera`（唯一 2D 主相机，`ClearFlags = SOLID_COLOR`）
  - `GameRoot`（2D 棋盘/玩法根节点，已挂 `BoardFit2D`）
  - `UIRoot`（局内 HUD / 提示 / 引导层，可按需建节点挂 `GuideHand2D`）
  - `Effect`（2D 特效层，绑在 `UIManager.effectNode`）
  - `logo`（框架占位，运行时隐藏）
  - `ui_fail`（结束界面 `winBtn` / `wonBtn`，默认隐藏）

---

## 三、Game 层模块

| 模块 | 路径 | 职责 |
|------|------|------|
| `PlayableGameConfig` | `Game/Config/PlayableGameConfig.ts` | 试玩配置（自动转化步数、失败重试、闲置提示延迟及后续关卡数值） |
| `PuzzleGameManager` | `Game/Manager/PuzzleGameManager.ts` | 主流程，驱动 Manager/DiamondRound.ts（GameRoot 运行时 Sprite + Web Canvas 动态纹理，接管 BoardFit2D 和 Widget 布局）（`startGame` / `completeGuide` / `recordStep` / `retryGame` / `triggerWin` / `triggerLose`） |
| `ColorStage` | `Game/Manager/ColorStage.ts` | 收集、目标预留、库存、提示路线与死局判断 |
| `DiamondRound` | `Game/Manager/DiamondRound.ts` | 关卡调度、画布绘制、交互、震动与结算 |
| `DiamondIce` | `Game/Manager/DiamondIce.ts` | 冰块计数和碎裂表现 |
| `DiamondSound` | `Game/Manager/DiamondSound.ts` | 音效、静音、评价冷却 |
| `PlayableUI` | `Game/UI/PlayableUI.ts` | 多语言、进度、CTA 和 SDK 结算 |

## 四、本局消息与预制体 ID

- **消息**：当前仅使用框架内置 `SCREEN_RESIZE`（无新增本局消息）。
- **预制体 ID**：`GameConfig.prefabConfigs` 与 `PrefabPoolManager.prefabArray` 均为空，仅保留 `GamePrefabID.NONE` 占位。

---

## 五、跨会话待办手工（做完即删）

- 无

## 通用交付
新关卡使用 [单关通用 HTML 流程](../Tools/通用HTML.md)，SDK 桥接只在通用包环境启用。不得恢复本地四渠道导出。
