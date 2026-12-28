import { _decorator, CCInteger, Component, Prefab } from 'cc';
import { GamePrefabID, GameState } from './GameEnum';
import { GameManager } from '../Manager/GameManager';
import { PrefabPoolManager } from '../Manager/PrefabPoolManager';
import { UIManager } from '../Manager/UIManager';
import { AudioManager } from '../Manager/AudioManager';

const { ccclass, property, executionOrder } = _decorator;

@ccclass('PrefabConfigItem')
export class PrefabConfigItem {
    @property({ type: GamePrefabID, displayName: '预制体ID', tooltip: '预制体唯一ID，业务代码通过该ID获取', override: true })
    public prefabId: GamePrefabID = GamePrefabID.NONE;

    @property({ type: Prefab, displayName: '预制体', tooltip: '对应的预制体资源', override: true })
    public prefab: Prefab | null = null;

    @property({ type: CCInteger, displayName: '预热数量', tooltip: '放进对象池时预先创建的个数。0 表示进池但先不创建', override: true })
    public warmup: number = 0;
}

@ccclass('GameConfig')
@executionOrder(-100)
export class GameConfig extends Component {

    private static _instance: GameConfig | null = null;

    public static get instance(): GameConfig {
        if (!GameConfig._instance) {
            throw new Error('GameConfig instance is not initialized yet.');
        }
        return GameConfig._instance;
    }

    @property({ type: [PrefabConfigItem], displayName: '预制体配置', tooltip: '通过预制体ID映射到具体预制体', group: { id: '1', name: '预制体配置' } })
    public prefabConfigs: PrefabConfigItem[] = [];

    private _prefabMap: Map<string, Prefab> = new Map();

    @property({ type: () => GameManager, displayName: '游戏管理器', tooltip: '游戏主管理器', group: { id: '2', name: '管理器' } })
    public gameManager: GameManager | null = null;

    @property({ type: () => PrefabPoolManager, displayName: '预制体池管理器', tooltip: '对象池管理器', group: { id: '2', name: '管理器' } })
    public prefabPoolManager: PrefabPoolManager | null = null;

    @property({ type: () => UIManager, displayName: 'UI管理器', tooltip: 'UI管理器', group: { id: '2', name: '管理器' } })
    public uiManager: UIManager | null = null;

    /** 音频底层（运行时创建，不拖场景节点）。clip 由 Game 层 bind。 */
    private _audioManager: AudioManager = new AudioManager();

    public get audioManager(): AudioManager {
        return this._audioManager;
    }

    /** 适配后的实际设计逻辑高度 */
    public realHeight: number = 0;
    /** 适配后的实际设计逻辑宽度 */
    public realWidth: number = 0;
    /** 当前是否为竖屏 */
    public isPortraitScreen: boolean = false;

    private _gameState: GameState = GameState.LOADING;

    protected onLoad(): void {
        if (GameConfig._instance && GameConfig._instance !== this) {
            this.destroy();
            return;
        }

        GameConfig._instance = this;
        this.buildCache();
        this.setCurGameState(GameState.LOADING);
    }

    protected onDestroy(): void {
        if (GameConfig._instance === this) {
            GameConfig._instance = null;
        }
    }

    public buildCache(): void {
        this._prefabMap.clear();
        for (const item of this.prefabConfigs) {
            if (!item.prefabId || item.prefabId === GamePrefabID.NONE || !item.prefab) continue;
            this._prefabMap.set(item.prefabId, item.prefab);
        }
    }

    public getPrefab(prefabId: GamePrefabID): Prefab | null {
        return this._prefabMap.get(prefabId) ?? null;
    }

    public getCurGameState(): GameState {
        return this._gameState;
    }

    public setCurGameState(state: GameState): void {
        if (this._gameState === state) return;
        this._gameState = state;
    }
}
