import { _decorator, Component, instantiate, Node, Prefab, Tween, UIOpacity, Vec3 } from 'cc';
import { GamePrefabID } from '../Tools/GameEnum';
import { GameConfig } from '../Tools/GameConfig';

const { ccclass, property } = _decorator;

@ccclass('PrefabPoolManager')
export class PrefabPoolManager extends Component {

    private _pool: Record<string, Node[]> = {};

    @property({ type: [GamePrefabID], displayName: '需要放入节点池的预制体', tooltip: '启动时自动初始化对象池的预制体ID列表' })
    public prefabArray: GamePrefabID[] = [];

    protected start(): void {
        for (const prefabId of this.prefabArray) {
            if (prefabId === GamePrefabID.NONE) continue;
            const prefab = GameConfig.instance.getPrefab(prefabId);
            if (!prefab) {
                console.warn(`PrefabPoolManager: prefab "${prefabId}" not found in GameConfig, skipped.`);
                continue;
            }
            this.initPool(prefabId, prefab, this._warmupOf(prefabId));
        }
    }

    /** 预热数量写在 GameConfig 预制体配置上，没有这一项时不预创建。 */
    private _warmupOf(poolName: GamePrefabID): number {
        for (const item of GameConfig.instance.prefabConfigs) {
            if (item.prefabId !== poolName) continue;
            return Math.max(0, Math.floor(item.warmup));
        }
        return 0;
    }

    public initPool(poolName: GamePrefabID, prefab: Prefab, size: number = 0): void {
        if (!prefab) {
            console.warn(`PrefabPoolManager.initPool: prefab is null for pool "${poolName}", skipped.`);
            return;
        }
        if (this._pool[poolName] != null) return;

        const pool: Node[] = [];
        this._pool[poolName] = pool;

        for (let i = 0; i < size; i++) {
            const node = instantiate(prefab);
            node.active = false;
            node.setParent(this.node, false);
            pool.push(node);
        }
    }

    public getPoolSize(poolName: GamePrefabID): number {
        return this._pool[poolName]?.length ?? 0;
    }

    /** 从指定池获取实体节点 */
    public getItemByPoolName(poolName: GamePrefabID): Node | null {
        if (this._pool[poolName] == null) {
            this._pool[poolName] = [];
        }

        const pool = this._pool[poolName];
        if (pool.length > 0) {
            return pool.pop() ?? null;
        }

        const prefab = GameConfig.instance.getPrefab(poolName);
        if (!prefab) {
            console.error(`PrefabPoolManager: 池 "${poolName}" 已空且 GameConfig 中未注册该预制体，无法实例化`);
            return null;
        }
        const node = instantiate(prefab);
        node.active = false;
        return node;
    }

    /** 回收实体节点到指定池 */
    public recoverItemByPoolName(poolName: GamePrefabID, entity: Node, removeFromParent?: boolean): void {
        if (!entity?.isValid) return;
        if (this._pool[poolName] == null) {
            this._pool[poolName] = [];
        }

        const pool = this._pool[poolName];
        if (pool.indexOf(entity) === -1) {
            if (removeFromParent) entity.removeFromParent();
            pool.push(entity);
        }

        entity.active = false;
        Tween.stopAllByTarget(entity);
        const uiOpacity = entity.getComponent(UIOpacity);
        if (uiOpacity) {
            Tween.stopAllByTarget(uiOpacity);
            uiOpacity.opacity = 255;
        }
        entity.setParent(this.node, false);
        entity.setPosition(Vec3.ZERO);
        entity.setScale(1, 1, 1);
        entity.setRotationFromEuler(0, 0, 0);
    }

    public clear(poolName: GamePrefabID): void {
        const pool = this._pool[poolName];
        if (pool) {
            for (const node of pool) {
                if (node?.isValid) {
                    node.destroy();
                }
            }
        }
        delete this._pool[poolName];
    }
}
