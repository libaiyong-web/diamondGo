import { _decorator, Component, Vec3 } from 'cc';
import { GameConfig } from './GameConfig';
import { GameMessage } from './GameEnum';
import { GameEvents } from './GameEvents';

const { ccclass, property } = _decorator;

/**
 * 2D 棋盘/玩法根节点横竖屏自适应组件（框架级，可挂在 Canvas/GameRoot 或棋盘容器上）。
 * 监听 SCREEN_RESIZE，根据棋盘基准逻辑宽高与安全边距，自动等比缩放并居中节点，
 * 避免横屏上下裁切或竖屏撞到顶部 Logo / HUD。
 */
@ccclass('BoardFit2D')
export class BoardFit2D extends Component {

    @property({ displayName: '棋盘基准宽', tooltip: '棋盘内容在 1:1 缩放下的逻辑宽度', group: { id: '1', name: '棋盘尺寸' } })
    public boardWidth: number = 640;

    @property({ displayName: '棋盘基准高', tooltip: '棋盘内容在 1:1 缩放下的逻辑高度', group: { id: '1', name: '棋盘尺寸' } })
    public boardHeight: number = 640;

    @property({ displayName: '最大缩放', tooltip: '允许放大的上限，防止超宽/超长屏把棋盘撑得过大', group: { id: '1', name: '棋盘尺寸' } })
    public maxScale: number = 1.15;

    @property({ displayName: '竖屏顶部边距', tooltip: '竖屏时为顶部 Logo / HUD 预留的逻辑像素', group: { id: '2', name: '竖屏安全区' } })
    public portraitTop: number = 180;

    @property({ displayName: '竖屏底部边距', tooltip: '竖屏时为底部操作区预留的逻辑像素', group: { id: '2', name: '竖屏安全区' } })
    public portraitBottom: number = 120;

    @property({ displayName: '竖屏左右边距', tooltip: '竖屏时左右各预留的逻辑像素', group: { id: '2', name: '竖屏安全区' } })
    public portraitHorizontal: number = 40;

    @property({ displayName: '横屏顶部边距', tooltip: '横屏时顶部预留的逻辑像素', group: { id: '3', name: '横屏安全区' } })
    public landscapeTop: number = 80;

    @property({ displayName: '横屏底部边距', tooltip: '横屏时底部预留的逻辑像素', group: { id: '3', name: '横屏安全区' } })
    public landscapeBottom: number = 60;

    @property({ displayName: '横屏左右边距', tooltip: '横屏时左右各预留的逻辑像素（避开左上角 Logo / 侧边 UI）', group: { id: '3', name: '横屏安全区' } })
    public landscapeHorizontal: number = 180;

    protected onEnable(): void {
        GameEvents.on(GameMessage.SCREEN_RESIZE, this.fit, this);
    }

    protected onDisable(): void {
        GameEvents.off(GameMessage.SCREEN_RESIZE, this.fit, this);
    }

    protected start(): void {
        this.fit();
    }

    /** 立即按当前屏幕尺寸重算棋盘缩放与居中偏移 */
    public fit(): void {
        const cfg = GameConfig.instance;
        if (cfg.realWidth <= 0 || cfg.realHeight <= 0) return;
        if (this.boardWidth <= 0 || this.boardHeight <= 0) return;

        const isPortrait = cfg.isPortraitScreen;
        const padTop = isPortrait ? this.portraitTop : this.landscapeTop;
        const padBottom = isPortrait ? this.portraitBottom : this.landscapeBottom;
        const padH = isPortrait ? this.portraitHorizontal : this.landscapeHorizontal;

        const availW = Math.max(1, cfg.realWidth - padH * 2);
        const availH = Math.max(1, cfg.realHeight - padTop - padBottom);

        const scale = Math.min(availW / this.boardWidth, availH / this.boardHeight, this.maxScale);
        this.node.setScale(scale, scale, 1);

        // 安全区中心相对画布中心的垂直偏移
        const offsetY = (padBottom - padTop) * 0.5;
        this.node.setPosition(new Vec3(0, offsetY, 0));
    }
}
