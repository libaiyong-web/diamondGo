/**
 * 引用计数式全局输入锁（纯静态工具，无需挂载节点）。
 * 用于益智玩法动画演出期间（消除、下落、翻转、结算切换等）屏蔽玩家交互，
 * 支持多个并发演出各自成对 lock/unlock，避免提前解锁导致状态错乱。
 */
export class InputLock {
    private static _count: number = 0;

    /** 当前是否处于锁定状态 */
    public static get isLocked(): boolean {
        return InputLock._count > 0;
    }

    /** 加一层输入锁 */
    public static lock(): void {
        InputLock._count++;
    }

    /** 释放一层输入锁（不会低于 0） */
    public static unlock(): void {
        if (InputLock._count > 0) {
            InputLock._count--;
        }
    }

    /** 清空所有输入锁（开局、重玩、进入结束页时调用） */
    public static reset(): void {
        InputLock._count = 0;
    }
}
