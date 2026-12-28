import { _decorator, AudioClip, Component } from 'cc';
import { AudioManager } from '../../Framework/Manager/AudioManager';
import { OverlapSFXChannel, SFXChannel } from '../../Framework/Tools/AudioChannels';
import { GameConfig } from '../../Framework/Tools/GameConfig';

const { ccclass, property } = _decorator;

/**
 * 本局 2D 解谜音频管理器（Game 层）：BGM 与解谜常用音效（含胜利/失败结算音）。
 * BGM、首次触摸自动解锁、全局静音与前后台暂停恢复走 {@link GameConfig.audioManager}；
 * clip 在编辑器按需绑定，未绑定时静默跳过。
 */
@ccclass('GameAudioManager')
export class GameAudioManager extends Component {

    public static instance: GameAudioManager | null = null;

    @property({ type: AudioClip, displayName: '背景音乐', group: { id: '1', name: '背景音乐' } })
    public bgmClip: AudioClip | null = null;

    @property({ displayName: 'BGM音量', group: { id: '1', name: '背景音乐' } })
    public bgmVolume: number = 0.5;

    @property({ type: AudioClip, displayName: '点击音效', group: { id: '2', name: '解谜音效' } })
    public sfxClick: AudioClip | null = null;

    @property({ displayName: '点击音量', group: { id: '2', name: '解谜音效' } })
    public clickVolume: number = 1;

    @property({ type: AudioClip, displayName: '正确音效', group: { id: '2', name: '解谜音效' } })
    public sfxCorrect: AudioClip | null = null;

    @property({ displayName: '正确音量', group: { id: '2', name: '解谜音效' } })
    public correctVolume: number = 1;

    @property({ type: AudioClip, displayName: '错误音效', group: { id: '2', name: '解谜音效' } })
    public sfxWrong: AudioClip | null = null;

    @property({ displayName: '错误音量', group: { id: '2', name: '解谜音效' } })
    public wrongVolume: number = 1;

    @property({ type: AudioClip, displayName: '胜利音效', group: { id: '3', name: '结算音效' } })
    public sfxWin: AudioClip | null = null;

    @property({ displayName: '胜利音量', group: { id: '3', name: '结算音效' } })
    public winVolume: number = 1;

    @property({ type: AudioClip, displayName: '失败音效', group: { id: '3', name: '结算音效' } })
    public sfxFail: AudioClip | null = null;

    @property({ displayName: '失败音量', group: { id: '3', name: '结算音效' } })
    public failVolume: number = 1;

    private _engine: AudioManager | null = null;
    private _chClick = new OverlapSFXChannel();
    private _chCorrect = new SFXChannel();
    private _chWrong = new SFXChannel();
    private _chWin = new SFXChannel();
    private _chFail = new SFXChannel();

    public get isMuted(): boolean {
        return this._engine?.isMuted ?? false;
    }

    protected onLoad(): void {
        if (GameAudioManager.instance && GameAudioManager.instance !== this) {
            this.destroy();
            return;
        }
        GameAudioManager.instance = this;

        this._engine = GameConfig.instance.audioManager;
        this._engine.bind(this.node);

        this._chClick.init(this.node, 'SFX_Click', this.clickVolume);
        this._chCorrect.init(this.node, 'SFX_Correct', this.correctVolume);
        this._chWrong.init(this.node, 'SFX_Wrong', this.wrongVolume);
        this._chWin.init(this.node, 'SFX_Win', this.winVolume);
        this._chFail.init(this.node, 'SFX_Fail', this.failVolume);

        this.playBGM();
    }

    protected onDestroy(): void {
        if (GameAudioManager.instance === this) {
            GameAudioManager.instance = null;
        }
        this._chClick.destroy();
        this._chCorrect.destroy();
        this._chWrong.destroy();
        this._chWin.destroy();
        this._chFail.destroy();
        this._engine?.unbind();
        this._engine = null;
    }

    protected update(dt: number): void {
        this._chCorrect.update(dt);
        this._chWrong.update(dt);
        this._chWin.update(dt);
        this._chFail.update(dt);
    }

    public setMuted(muted: boolean): void {
        this._engine?.setMuted(muted);
    }

    public playBGM(): void {
        this._engine?.playBGM(this.bgmClip, this.bgmVolume);
    }

    public stopBGM(): void {
        this._engine?.stopBGM();
    }

    public playClick(): void {
        this._chClick.setVolume(this.clickVolume);
        this._chClick.play(this.sfxClick);
    }

    public playCorrect(): void {
        this._chCorrect.setVolume(this.correctVolume);
        this._chCorrect.play(this.sfxCorrect);
    }

    public playWrong(): void {
        this._chWrong.setVolume(this.wrongVolume);
        this._chWrong.play(this.sfxWrong);
    }

    public playWin(): void {
        this._chWin.setVolume(this.winVolume);
        this._chWin.play(this.sfxWin);
    }

    public playFail(): void {
        this._chFail.setVolume(this.failVolume);
        this._chFail.play(this.sfxFail);
    }
}
