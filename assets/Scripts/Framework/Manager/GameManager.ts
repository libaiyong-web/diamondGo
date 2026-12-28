import { _decorator, Component, ResolutionPolicy, Size, view, screen } from 'cc';
import { PlayableSDK } from '../Tools/PlayableSDK';
import { GameConfig } from '../Tools/GameConfig';
import { GameMessage } from '../Tools/GameEnum';
import { GameEvents } from '../Tools/GameEvents';

const { ccclass } = _decorator;

/**
 * 框架主管理器：负责横竖屏自适应、派发 SCREEN_RESIZE 与首屏隐藏 Loading。
 * 局内状态流转（GUIDE / START / END）交由 Game 层主管理器统一驱动。
 */
@ccclass('GameManager')
export class GameManager extends Component {

    /** 视图缩放比例 */
    private _viewScale: number = 1;

    protected onEnable(): void {
        view.on('canvas-resize', this.resize, this);
    }

    protected onDisable(): void {
        view.off('canvas-resize', this.resize, this);
    }

    protected start(): void {
        this.scheduleOnce(this.resize);

        this.scheduleOnce(() => {
            PlayableSDK.hideLoadingBar();
        }, 0.1);
    }

    /** 游戏视图变化监听：横竖屏自动切换适配策略并派发 SCREEN_RESIZE */
    public resize(): void {
        const screenInPx: Size = screen.windowSize;
        const designSize: Size = view.getDesignResolutionSize();

        if (screenInPx.height > screenInPx.width) {
            // 竖屏：固定宽度
            view.setResolutionPolicy(ResolutionPolicy.FIXED_WIDTH);
            this._viewScale = screenInPx.width / designSize.width;
            GameConfig.instance.realWidth = designSize.width;
            GameConfig.instance.realHeight = screenInPx.height / this._viewScale;
            GameConfig.instance.isPortraitScreen = true;
        } else {
            // 横屏：固定高度
            view.setResolutionPolicy(ResolutionPolicy.FIXED_HEIGHT);
            this._viewScale = screenInPx.height / designSize.height;
            GameConfig.instance.realHeight = designSize.height;
            GameConfig.instance.realWidth = screenInPx.width / this._viewScale;
            GameConfig.instance.isPortraitScreen = false;
        }

        GameEvents.emit(GameMessage.SCREEN_RESIZE);
    }
}
