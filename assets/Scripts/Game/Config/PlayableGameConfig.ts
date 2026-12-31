import { _decorator, CCInteger, Component } from 'cc';

const { ccclass, property, executionOrder } = _decorator;

/**
 * 本局 2D 解谜玩法配置（Game 层）。
 * 挂在 GameConfig 同节点，通过 {@link PlayableGameConfig.instance} 访问。
 * 后续解谜数值、关卡参数统一在此扩展。
 */
@ccclass('PlayableGameConfig')
@executionOrder(-90)
export class PlayableGameConfig extends Component {

    @property({ type: CCInteger, displayName: '当前关卡（单关打包）', min: 1, max: 100 })
    levelId = 1;

    @property({ displayName: '显示关卡调试按钮', tooltip: '过关按选关顺序推进，失败可重试，下关按实际编号加一。默认关闭' })
    public showResultButtons = false;

    private static _instance: PlayableGameConfig | null = null;

    public static get instance(): PlayableGameConfig {
        if (!PlayableGameConfig._instance) {
            throw new Error('PlayableGameConfig instance is not initialized yet. 请在 GameConfig 节点上挂载 PlayableGameConfig 组件。');
        }
        return PlayableGameConfig._instance;
    }

    @property({ type: CCInteger, displayName: '自动转化步数', tooltip: '玩家累计操作达到该步数后自动弹结束页/跳商店；0 表示不按步数强转', group: { id: '1', name: '试玩转化' } })
    public autoJumpAfterSteps: number = 0;

    @property({ displayName: '失败允许重试', tooltip: '开启后首次失败可重玩，关闭则失败直接展示结束页', group: { id: '1', name: '试玩转化' } })
    public allowRetryOnLose: boolean = false;

    @property({ displayName: '闲置提示延迟(秒)', tooltip: '玩家无操作超过该秒数后触发引导提示；0 表示关闭闲置提示', group: { id: '2', name: '引导与提示' } })
    public idleHintDelay: number = 3;

    public readonly diamond = {
        stageCount:100, extraColors:['01', '02', '03', '04', '05', '06', '07', '08', '09','10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23', '24', '25', '26', '27', '28', '29', '30', '31', '32', '33', '34'],
        freePlay:{replayY:916,width:664,height:770,center:464,gap:.06,interval:.15,prime:.8333333,settle:.1,prepare:.05,hold:.05,maxDelay:.95,finishRate:1.6,iceClear:.98,breakDelay:.23,grassExitDelay:0.5},
        columns: 5, rows: 8, trayColumns: 4, trayRows: 5, trayGem: 22,
        // Tray artwork: 139 px square. The recessed area is above the bottom shadow.
        trayArt: { size:154, source:139, centers:[26,55,84,113], top:9, bottom:124 },
        collectInterval: .85/19, collectDuration: .3, appearDelay: .095, cannonScale: .627, cannonPivot: 26,
        praiseDuration: .5, windup: .8333333/1.6, fireInterval: .15/1.6, fireDuration: .24/1.6, exitDelay: .16, waveDelay: .2, settleTime: 1.2,
        portrait: { width:720, height:1280, boardX:360, top:258, cell:76, baseX:360, trayY:1130, hudX:360 },
    };

    protected onLoad(): void {
        if (PlayableGameConfig._instance && PlayableGameConfig._instance !== this) {
            this.destroy();
            return;
        }
        PlayableGameConfig._instance = this;
    }

    protected onDestroy(): void {
        if (PlayableGameConfig._instance === this) {
            PlayableGameConfig._instance = null;
        }
    }
}
