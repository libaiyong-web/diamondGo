import { game } from 'cc';
import { GameMessage } from './GameEnum';

/**
 * 游戏事件参数映射：事件名 -> 该事件回调接收的参数类型。
 *
 * 约定：
 *   - 无参事件映射为 `void`；
 *   - 带参事件映射为对应载荷类型。
 *
 * 新增事件时在此登记类型，调用方即可获得编译期参数校验。
 */
export interface GameEventMap {
    // ── Framework 事件 ──
    /** 屏幕尺寸变化（无参） */
    [GameMessage.SCREEN_RESIZE]: void;

    // ── Game 事件 ──
    // 新增本局玩法事件时在此补充载荷类型
}

type GameEventKey = keyof GameEventMap;

/** 依据事件参数类型推导回调签名：void 事件无参，其余事件接收一个载荷参数 */
type EventHandler<K extends GameEventKey> =
    GameEventMap[K] extends void ? () => void : (payload: GameEventMap[K]) => void;

/** emit 时的参数列表：void 事件无参，其余事件需传一个载荷 */
type EmitArgs<K extends GameEventKey> =
    GameEventMap[K] extends void ? [] : [payload: GameEventMap[K]];

/**
 * 类型安全的游戏事件总线封装。
 */
export const GameEvents = {
    /**
     * 注册事件监听。
     * @param type    事件名（须在 GameEventMap 中登记）
     * @param handler 回调函数，参数类型随事件自动推导
     * @param target  回调 this 指向（组件销毁/禁用时须用同一 target 注销）
     */
    on<K extends GameEventKey>(type: K, handler: EventHandler<K>, target?: object): void {
        game.on(type, handler as (...args: unknown[]) => void, target);
    },

    /**
     * 注销事件监听。`handler` 引用与 `target` 必须与注册时完全一致。
     */
    off<K extends GameEventKey>(type: K, handler: EventHandler<K>, target?: object): void {
        game.off(type, handler as (...args: unknown[]) => void, target);
    },

    /**
     * 派发事件。参数类型随事件自动推导：无参事件不接受载荷，带参事件必须传载荷。
     */
    emit<K extends GameEventKey>(type: K, ...args: EmitArgs<K>): void {
        game.emit(type, ...args);
    },
};
