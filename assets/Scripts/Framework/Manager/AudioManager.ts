import { AudioClip, AudioSource, Game, game, input, Input, Node } from 'cc';
import { setGlobalSfxMuted } from '../Tools/AudioChannels';

/**
 * 框架音频底层：管理 BGM AudioSource、首次用户交互自动解锁续播、全局静音与前后台暂停恢复。
 * 不挂场景、不序列化 clip；具体音效由 Game 层（GameAudioManager）管理。
 */
export class AudioManager {
    private _host: Node | null = null;
    private _bgmSource: AudioSource | null = null;
    private _bgmClip: AudioClip | null = null;
    private _bgmVolume: number = 0.5;
    private _wantPlayBgm: boolean = false;
    private _isMuted: boolean = false;
    private _boundEvents: boolean = false;

    public get isMuted(): boolean {
        return this._isMuted;
    }

    /** 把播放器绑到宿主节点（通常是本局音频组件所在节点）。重复绑定同一节点是安全的。 */
    bind(host: Node): void {
        if (this._host === host && this._bgmSource?.isValid) return;
        this.unbind();

        this._host = host;
        this._bgmSource = host.getComponent(AudioSource) ?? host.addComponent(AudioSource);
        this._bgmSource.loop = true;
        this._bgmSource.volume = this._isMuted ? 0 : this._bgmVolume;

        this._registerSystemEvents();
    }

    /** 播放背景音乐（若浏览器策略拦截，将在首次用户触摸时自动续播） */
    playBGM(clip: AudioClip | null, volume: number): void {
        if (!clip || !this._bgmSource) return;
        this._bgmClip = clip;
        this._bgmVolume = Math.max(0, Math.min(1, volume));
        this._wantPlayBgm = true;

        this._bgmSource.volume = this._isMuted ? 0 : this._bgmVolume;
        if (this._isMuted) return;

        if (this._bgmSource.clip !== clip) {
            this._bgmSource.clip = clip;
        }
        if (!this._bgmSource.playing) {
            this._bgmSource.play();
        }
    }

    stopBGM(): void {
        this._wantPlayBgm = false;
        this._bgmSource?.stop();
    }

    setBGMVolume(volume: number): void {
        this._bgmVolume = Math.max(0, Math.min(1, volume));
        if (this._bgmSource) {
            this._bgmSource.volume = this._isMuted ? 0 : this._bgmVolume;
        }
    }

    /** 全局静音开关（同步作用于 BGM 与所有 AudioChannels 音效通道） */
    setMuted(muted: boolean): void {
        this._isMuted = muted;
        setGlobalSfxMuted(muted);
        if (!this._bgmSource) return;

        if (muted) {
            this._bgmSource.volume = 0;
            if (this._bgmSource.playing) {
                this._bgmSource.pause();
            }
        } else {
            this._bgmSource.volume = this._bgmVolume;
            if (this._wantPlayBgm && this._bgmClip && !this._bgmSource.playing) {
                this._bgmSource.clip = this._bgmClip;
                this._bgmSource.play();
            }
        }
    }

    unbind(): void {
        this._unregisterSystemEvents();
        this._host = null;
        this._bgmSource = null;
        this._bgmClip = null;
        this._wantPlayBgm = false;
    }

    private _registerSystemEvents(): void {
        if (this._boundEvents) return;
        this._boundEvents = true;
        input.on(Input.EventType.TOUCH_START, this._onFirstUserInteract, this);
        game.on(Game.EVENT_HIDE, this._onAppHide, this);
        game.on(Game.EVENT_SHOW, this._onAppShow, this);
    }

    private _unregisterSystemEvents(): void {
        if (!this._boundEvents) return;
        this._boundEvents = false;
        input.off(Input.EventType.TOUCH_START, this._onFirstUserInteract, this);
        game.off(Game.EVENT_HIDE, this._onAppHide, this);
        game.off(Game.EVENT_SHOW, this._onAppShow, this);
    }

    /** 首次触摸后尝试解锁并续播被浏览器策略拦截的 BGM */
    private _onFirstUserInteract(): void {
        if (!this._wantPlayBgm || this._isMuted || !this._bgmSource || !this._bgmClip) return;
        if (!this._bgmSource.playing) {
            this._bgmSource.clip = this._bgmClip;
            this._bgmSource.volume = this._bgmVolume;
            this._bgmSource.play();
        }
    }

    private _onAppHide(): void {
        if (this._bgmSource?.playing) {
            this._bgmSource.pause();
        }
    }

    private _onAppShow(): void {
        if (this._wantPlayBgm && !this._isMuted && this._bgmSource && this._bgmClip && !this._bgmSource.playing) {
            this._bgmSource.play();
        }
    }
}
