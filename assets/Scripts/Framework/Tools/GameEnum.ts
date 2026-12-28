import { ccenum } from 'cc';

/** 游戏当前状态 */
export enum GameState {
    /** 游戏加载 */
    LOADING = 0,
    /** 游戏引导 */
    GUIDE = 1,
    /** 游戏进行中 */
    START = 2,
    /** 游戏结束 */
    END = 3,
}
ccenum(GameState);

/** 游戏消息类型 */
export enum GameMessage {

    // === FRAMEWORK_MESSAGE_BEGIN ===
    /** 屏幕/画布尺寸变化（横竖屏自适应完成后派发） */
    SCREEN_RESIZE = 'SCREEN_RESIZE',
    // === FRAMEWORK_MESSAGE_END ===

    // === GAME_MESSAGE_BEGIN ===
    // 本局解谜玩法事件写在此区段内，并同步在 GameEvents.ts 的 GameEventMap 中登记载荷类型
    // === GAME_MESSAGE_END ===

}
ccenum(GameMessage);

/** 预制体 ID */
export enum GamePrefabID {

    // === FRAMEWORK_PREFAB_BEGIN ===
    /** 空占位，供编辑器下拉 */
    NONE = 'NONE',
    // === FRAMEWORK_PREFAB_END ===

    // === GAME_PREFAB_BEGIN ===
    // 本局解谜玩法预制体 ID 写在此区段内，并在场景 GameConfig 预制体配置中绑定
    // === GAME_PREFAB_END ===

}
ccenum(GamePrefabID);
