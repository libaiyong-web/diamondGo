import * as texts from './DiamondText';
import { _decorator, Component, Node } from 'cc';

import { PlayableSDK } from '../../Framework/Tools/PlayableSDK';
import { GameState } from '../../Framework/Tools/GameEnum';
import { GameConfig } from '../../Framework/Tools/GameConfig';
import { InputLock } from '../../Framework/Tools/InputLock';
import super_html_playable from '../../utils/super_html_playable';

const { ccclass, property } = _decorator;

@ccclass('PlayableUI')
export class PlayableUI extends Component {

    @property({type: texts.DiamondText, displayName: '游玩按钮', group: {id:'3', name:'多语言'}})
    playText = texts.play();
    @property({type: texts.DiamondText, displayName: '安装按钮', group: {id:'3', name:'多语言'}})
    installText = texts.install();
    @property({type: texts.DiamondText, displayName: '教学一', group: {id:'3', name:'多语言'}})
    revealText = texts.reveal();
    @property({type: texts.DiamondText, displayName: '教学二', group: {id:'3', name:'多语言'}})
    moreText = texts.more();
    @property({type: texts.DiamondText, displayName: '教学三', group: {id:'3', name:'多语言'}})
    matchText = texts.match();
    @property({type: texts.DiamondText, displayName: '确认', group: {id:'3', name:'多语言'}})
    confirmText = texts.confirm();
    @property({type: texts.DiamondText, displayName: '托盘已满', group: {id:'3', name:'多语言'}})
    fullText = texts.full();
    @property({type: texts.DiamondText, displayName: '重试', group: {id:'3', name:'多语言'}})
    retryText = texts.retry();
    @property({type: texts.DiamondText, displayName: '单关完成', group: {id:'3', name:'多语言'}})
    completeText = texts.complete();
    @property({type: texts.DiamondText, displayName: '多关完成', group: {id:'3', name:'多语言'}})
    allText = texts.all();

    /** 单例引用，未挂载到场景时为 null，调用方用 ?. 安全访问 */
    public static instance: PlayableUI | null = null;

    @property({ type: Node, displayName: '结束界面节点', tooltip: '游戏胜利或失败后显示的结束界面根节点', group: { id: '1', name: '结束界面' } })
    public failNode: Node | null = null;

    @property({ type: Node, displayName: '结束界面Logo', tooltip: '结束界面显示后先果冻弹出；不填则不弹', group: { id: '1', name: '结束界面' } })
    public endLogoNode: Node | null = null;

    @property({ type: Node, displayName: '结束界面下载按钮', tooltip: '胜利时弹出的按钮；失败时隐藏。不填则胜利不弹按钮', group: { id: '1', name: '结束界面' } })
    public endDownloadButtonNode: Node | null = null;

    @property({ type: Node, displayName: '结束界面失败按钮', tooltip: '失败时弹出的按钮；胜利时隐藏。不填则失败不弹按钮', group: { id: '1', name: '结束界面' } })
    public endLoseButtonNode: Node | null = null;

    @property({ displayName: '下载按钮弹出延迟', tooltip: 'Logo 弹出后延迟多少秒再弹下载按钮', group: { id: '1', name: '结束界面' } })
    public endButtonPopDelay: number = 0.15;

    @property({ displayName: '下载按钮缩放幅度', tooltip: '果冻弹出后循环缩放的幅度，0.08 表示放大到原始大小的 108%', group: { id: '1', name: '结束界面' } })
    public endButtonScaleAmount: number = 0.08;

    @property({ displayName: '下载按钮缩放时长', tooltip: '放大或缩小一次的时长（秒），一个完整周期是它的两倍', group: { id: '1', name: '结束界面' } })
    public endButtonScaleDuration: number = 0.5;

    @property({ type: Node, displayName: 'CTA容器节点', tooltip: '旧版 CTA 容器（不填时回退隐藏 CTA按钮节点）', group: { id: '2', name: 'CTA' } })
    public ctaRootNode: Node | null = null;

    @property({ type: Node, displayName: 'CTA按钮节点', tooltip: '左上角 logo 下的下载按钮（logo/Button），开局起循环呼吸缩放，不填则不播', group: { id: '2', name: 'CTA' } })
    public ctaButtonNode: Node | null = null;

    @property({ displayName: 'CTA缩放幅度', tooltip: 'CTA 按钮呼吸缩放幅度，0.08 表示放大到原始大小的 108%', group: { id: '2', name: 'CTA' } })
    public ctaScaleAmount: number = 0.08;

    @property({ displayName: 'CTA缩放时长', tooltip: '放大或缩小一次的时长（秒），一个完整呼吸周期是它的两倍', group: { id: '2', name: 'CTA' } })
    public ctaScaleDuration: number = 0.5;

    private button: HTMLButtonElement | null = null;
    private ended = false;

    protected onLoad() {
        if (PlayableUI.instance && PlayableUI.instance !== this) { this.destroy(); return; }
        PlayableUI.instance = this;
        if (this.failNode) this.failNode.active = false;
        if (this.ctaRootNode) this.ctaRootNode.active = false;
    }

    static progress(percent: number) {
        PlayableSDK.sendGameProgress(percent);
    }

    resetCTA() {
        this.button?.remove();
        this.button = null;
        this.ended = false;
    }

    // Match the real button even before it appears; never move targets mid-turn.
    private static readonly ctaBox = 'position:fixed;bottom:max(1vh,env(safe-area-inset-bottom));height:6vh;box-sizing:border-box;';
    static reservedFraction(): number {
        if (!(window as any).__playableLoadingManaged || !window.innerHeight) return 0;
        const probe = document.createElement('div');
        probe.style.cssText = this.ctaBox + 'visibility:hidden;pointer-events:none;';
        document.body.appendChild(probe);
        const top = probe.getBoundingClientRect().top;
        probe.remove();
        return Math.max(0, 1 - top / window.innerHeight + .015);
    }

    showCTA() {
        if (!(window as any).__playableLoadingManaged || this.button) return;
        const btn = this.button = document.createElement('button');
        btn.type = 'button';
        btn.textContent = this.playText.read();
        btn.dir = 'auto';
        btn.style.cssText = PlayableUI.ctaBox + 'z-index:999;left:50%;transform:translateX(-50%);background:linear-gradient(#86e843,#25a913);color:white;border:2px solid white;border-radius:2em;font:bold min(5vw,3.4vh) Arial;white-space:nowrap;max-width:94vw;padding:0 min(4vw,1.6em);box-shadow:0 2px 4px #0005;touch-action:manipulation';
        let pointer = -1;
        btn.onpointerdown = e => { if (e.isTrusted && e.button === 0) pointer = e.pointerId; };
        btn.onpointercancel = () => { pointer = -1; };
        btn.onpointerup = e => {
            const valid = pointer === e.pointerId && e.isTrusted;
            pointer = -1;
            if (valid && document.elementFromPoint(e.clientX,e.clientY) === btn)
                PlayableSDK.download('PlayMore');
        };
        document.body.appendChild(btn);
    }

    showEndScreen(isWin = true) {
        if (this.ended) return;
        this.resetCTA();
        this.ended = true;
        InputLock.reset();
        GameConfig.instance.setCurGameState(GameState.END);
        PlayableSDK.reportGameEnd(isWin);
    }

    get hasDownload() { return this.ended; }

    downloadEnd() {
        super_html_playable.download();
        // if (!this.hasDownload) return;
        // if ((window as any).__playableLoadingManaged) {
        //     PlayableSDK.download('EndPage');
        //     return;
        // }
        // // Preview frames are sandboxed. Never invoke the SDK fallback store.
        // if (document.getElementById('diamond-preview-notice')) return;
        // const note = document.createElement('div');
        // note.id = 'diamond-preview-notice';
        // note.setAttribute('role','status');
        // note.textContent = /^zh/i.test(navigator.language) ? '试玩预览，不会跳转商店' : 'Preview only · Store link disabled';
        // note.style.cssText = 'position:fixed;bottom:8%;left:50%;transform:translateX(-50%);background:#142449ef;color:white;border-radius:16px;padding:10px 16px;font:14px sans-serif;white-space:nowrap;pointer-events:none;z-index:99999';
        // document.body.appendChild(note);
        // setTimeout(()=>note.remove(),1600);
    }

    protected onDisable() { this.resetCTA(); }
    protected onDestroy() {
        if (PlayableUI.instance === this) PlayableUI.instance = null;
    }
}
