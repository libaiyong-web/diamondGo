import { AudioClip, AudioSource, Node } from 'cc';

/**
 * 音效通道工具集（框架级，始终可用）
 *
 * 提供 3 种播放语义的音效通道，供 AudioManager 及各游戏按需选用：
 *   - SFXChannel        同一种音效播完才能再播（防止自我叠加成噪音）
 *   - OverlapSFXChannel 每次触发各自独立叠加播放（连续点击/连消音效更清脆）
 *   - RestartSFXChannel 新触发打断上一次从头重播，带保底时长防止碎音
 *
 * 每个通道内部自建一个子节点 + AudioSource，互不干扰。
 */

/** 任意音效两次播放的最短间隔（秒）。全局共用，BGM 不走通道。 */
const SFX_GLOBAL_COOLDOWN = 0.05;
let _lastSfxAt = -Infinity;
let _globalMuted = false;

/** 设置全局音效静音状态（由 AudioManager 统一维护） */
export function setGlobalSfxMuted(muted: boolean): void {
    _globalMuted = muted;
}

/** 查询全局音效是否静音 */
export function isGlobalSfxMuted(): boolean {
    return _globalMuted;
}

/** 0.05 秒内已有音效则返回 false，调用方直接放弃本次播放。 */
function consumeSfxCooldown(): boolean {
    const now = performance.now() / 1000;
    if (now - _lastSfxAt < SFX_GLOBAL_COOLDOWN) return false;
    _lastSfxAt = now;
    return true;
}

/** 在 parent 下新建一个挂 AudioSource 的通道节点 */
function createChannelSource(parent: Node, name: string): AudioSource {
    const node = new Node(name);
    node.setParent(parent);
    return node.addComponent(AudioSource);
}

/**
 * 单通道：同一种音效播完才能再播。
 * 适合「一次触发响一下、不希望自我叠加」的音效（提示、答错、结算等）。
 */
export class SFXChannel {
    private _source: AudioSource | null = null;
    private _isPlaying: boolean = false;
    private _scheduledDuration: number = 0;
    private _elapsed: number = 0;

    init(parent: Node, name: string, volume: number): void {
        this._source = createChannelSource(parent, name);
        this._source.loop = false;
        this._source.volume = Math.max(0, Math.min(1, volume));
    }

    setVolume(volume: number): void {
        if (this._source) {
            this._source.volume = Math.max(0, Math.min(1, volume));
        }
    }

    play(clip: AudioClip | null): void {
        if (_globalMuted || !clip || !this._source) return;
        if (this._isPlaying) return;
        if (!consumeSfxCooldown()) return;

        this._isPlaying = true;
        this._source.clip = clip;
        this._source.play();
        this._scheduledDuration = clip.getDuration();
        this._elapsed = 0;
    }

    /** 需在宿主组件的 update 中调用以推进播放状态 */
    update(dt: number): void {
        if (!this._isPlaying) return;
        this._elapsed += dt;
        if (this._elapsed >= this._scheduledDuration + 0.05) {
            this._isPlaying = false;
            this._elapsed = 0;
        }
    }

    destroy(): void {
        if (this._source?.node?.isValid) {
            this._source.node.destroy();
        }
        this._source = null;
        this._isPlaying = false;
    }
}

/**
 * 可叠加通道：每次调用各自独立播放，互不打断、可以叠在一起响。
 * 用 AudioSource.playOneShot——每次调用临时开一路播放，不占用 source 当前状态。
 * 适合「多个短促音效连续触发、需要一颗接一颗叠加」的场景（连续点击、连消音）。
 * 无播放状态，不需要 update。
 */
export class OverlapSFXChannel {
    private _source: AudioSource | null = null;
    private _volume: number = 1;

    init(parent: Node, name: string, volume: number): void {
        this._source = createChannelSource(parent, name);
        this.setVolume(volume);
    }

    setVolume(volume: number): void {
        this._volume = Math.max(0, Math.min(1, volume));
        if (this._source) this._source.volume = this._volume;
    }

    play(clip: AudioClip | null): void {
        if (_globalMuted || !clip || !this._source) return;
        if (!consumeSfxCooldown()) return;
        this._source.playOneShot(clip, 1);
    }

    destroy(): void {
        if (this._source?.node?.isValid) {
            this._source.node.destroy();
        }
        this._source = null;
    }
}

/**
 * 可覆盖通道：新触发直接打断上一次、从头重播；带保底时长防止碎音。
 * 用同一路 AudioSource 的 play()——再次 play() 会重置播放位置，实现「后来的覆盖前面的」。
 */
export class RestartSFXChannel {
    private _source: AudioSource | null = null;
    private _minPlayTime: number = 0;
    private _lastPlayTime: number = -Infinity;

    /**
     * @param minPlayTime 保底播放时长（秒）：距上一次触发不满该时长的新触发被忽略。
     *   默认 0，即完全不限制、随时可覆盖。
     */
    init(parent: Node, name: string, volume: number, minPlayTime: number = 0): void {
        this._source = createChannelSource(parent, name);
        this._source.loop = false;
        this._source.volume = Math.max(0, Math.min(1, volume));
        this._minPlayTime = minPlayTime;
    }

    setVolume(volume: number): void {
        if (this._source) {
            this._source.volume = Math.max(0, Math.min(1, volume));
        }
    }

    play(clip: AudioClip | null): void {
        if (_globalMuted || !clip || !this._source) return;

        const now = performance.now() / 1000;
        if (now - this._lastPlayTime < this._minPlayTime) return;
        if (!consumeSfxCooldown()) return;

        this._lastPlayTime = now;
        this._source.clip = clip;
        this._source.play();
    }

    destroy(): void {
        if (this._source?.node?.isValid) {
            this._source.node.destroy();
        }
        this._source = null;
    }
}
