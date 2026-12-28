import { DiamondRound } from './DiamondRound';
import { _decorator, Component, EventTouch, input, Input } from 'cc';
import { GameConfig } from '../../Framework/Tools/GameConfig';
import { GameMessage, GameState } from '../../Framework/Tools/GameEnum';
import { GameEvents } from '../../Framework/Tools/GameEvents';
import { InputLock } from '../../Framework/Tools/InputLock';
import { PlayableSDK } from '../../Framework/Tools/PlayableSDK';
import { PlayableGameConfig } from '../Config/PlayableGameConfig';
import { PlayableUI } from '../UI/PlayableUI';

const { ccclass } = _decorator;

/**
 * 2D 解谜主流程管理器骨架（Game 层）。
 * 负责驱动解谜局内生命周期（引导 / 开局 / 步数与进度上报 / 重试 / 胜负结算 / 屏幕适配响应），
 * 具体玩法模块按需接入。
 */
@ccclass('PuzzleGameManager')
export class PuzzleGameManager extends Component {

    public static instance: PuzzleGameManager | null = null;

    private _round: DiamondRound | null = null;
    private _touch(e: EventTouch) { this._round?.tap(e.getUILocation()); }
    protected update(dt: number) { this._round?.tick(dt); }

    private _stepCount: number = 0;

    /** 当前累计有效操作步数 */
    public get stepCount(): number {
        return this._stepCount;
    }

    protected onLoad(): void {
        if (PuzzleGameManager.instance && PuzzleGameManager.instance !== this) {
            this.destroy();
            return;
        }
        PuzzleGameManager.instance = this;
    }

    protected onEnable(): void {
        input.on(Input.EventType.TOUCH_END, this._touch, this);
        GameEvents.on(GameMessage.SCREEN_RESIZE, this._onScreenResize, this);
    }

    protected onDisable(): void {
        input.off(Input.EventType.TOUCH_END, this._touch, this);
        GameEvents.off(GameMessage.SCREEN_RESIZE, this._onScreenResize, this);
    }

    protected onDestroy(): void {
        this._round?.dispose();
        if (PuzzleGameManager.instance === this) {
            PuzzleGameManager.instance = null;
        }
    }

    protected start(): void {
        this._round = new DiamondRound(
            () => this.recordStep(), () => this.triggerWin(), current => this.retryGame(current));
        this.startGame(false);
    }

    /**
     * 开始一局解谜（后续关卡初始化入口）。
     * @param withGuide 是否先进入开局引导状态（GameState.GUIDE）
     */
    public startGame(withGuide: boolean = false): void {
        PlayableUI.instance?.resetCTA();
        this._round?.reset();
        this._stepCount = 0;
        InputLock.reset();
        GameConfig.instance.setCurGameState(withGuide ? GameState.GUIDE : GameState.START);
        PlayableUI.progress(0);
    }

    /** 开局引导完成后切入正式游玩状态 */
    public completeGuide(): void {
        if (GameConfig.instance.getCurGameState() === GameState.GUIDE) {
            GameConfig.instance.setCurGameState(GameState.START);
        }
    }

    /**
     * 记录一次玩家有效操作步数并可选上报进度（0 ~ 1）。
     * 若 PlayableGameConfig.autoJumpAfterSteps > 0 且已达上限，将自动触发结束页转化。
     */
    public recordStep(progress01?: number): void {
        if (GameConfig.instance.getCurGameState() === GameState.END) return;

        this._stepCount++;
        if (this._stepCount === 3) PlayableUI.instance?.showCTA();
        if (progress01 !== undefined) {
            PlayableUI.progress(Math.max(0, Math.min(1, progress01)) * 100);
        }

        const limit = PlayableGameConfig.instance.autoJumpAfterSteps;
        if (limit > 0 && this._stepCount >= limit) {
            this.triggerWin();
        }
    }

    /** 重玩当前关卡（具体重置棋盘逻辑由玩法模块扩展） */
    public retryGame(current = false): void {
        (window as any).PlayableToolbox?.retry?.();
        PlayableSDK.reportGameRetry();
        if (current) {
            this._stepCount = 0;
            PlayableUI.instance?.resetCTA();
            InputLock.reset();
            GameConfig.instance.setCurGameState(GameState.START);
            this._round?.retryStage();
            return;
        }
        this.startGame(false);
    }

    /** 触发胜利结算并展示胜利结束页 */
    public triggerWin(): void {
        if (GameConfig.instance.getCurGameState() === GameState.END) return;
        PlayableUI.progress(100);
        PlayableUI.instance?.showEndScreen(true);
    }

    /** 触发失败结算并展示失败结束页 */
    public triggerLose(): void {
        if (GameConfig.instance.getCurGameState() === GameState.END) return;
        PlayableUI.instance?.showEndScreen(false);
    }

    /** 横竖屏尺寸变化回调（后续可在此调整棋盘/画布布局） */
    private _onScreenResize(): void {
        this._round?.resize();
    }
}
