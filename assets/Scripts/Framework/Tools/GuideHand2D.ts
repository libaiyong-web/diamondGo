import { _decorator, Component, input, Input, Node, tween, Tween, UIOpacity, Vec3 } from 'cc';

const { ccclass, property } = _decorator;

/**
 * 2D 引导手势与闲置提示组件（框架级，可挂在 Canvas/UIRoot 下的引导容器节点上）。
 *
 * 支持两种益智高频引导：
 *   - showTap(worldPos)            在目标点循环播放点击脉冲动画
 *   - showDrag(fromWorld, toWorld) 在起点到终点循环播放拖拽轨迹动画
 *
 * 内置闲置计时器：通过 setIdleHandler(delay, cb) 注册后，玩家超过 delay 秒无触摸自动触发 cb；
 * 一旦检测到任意触摸立即隐藏手势并重置计时。
 */
@ccclass('GuideHand2D')
export class GuideHand2D extends Component {

    @property({ type: Node, displayName: '手指节点', tooltip: '显示引导手势的子节点（不填则使用当前节点自身）', group: { id: '1', name: '引用' } })
    public handNode: Node | null = null;

    @property({ displayName: '点击按压缩放', tooltip: '点击引导按下时的缩放比例', group: { id: '2', name: '动画参数' } })
    public tapPressScale: number = 0.85;

    @property({ displayName: '拖拽单程时长', tooltip: '拖拽引导从起点滑到终点的时长（秒）', group: { id: '2', name: '动画参数' } })
    public dragDuration: number = 0.75;

    private _baseScale: Vec3 = new Vec3(1, 1, 1);
    private _idleDelay: number = 0;
    private _idleElapsed: number = 0;
    private _idleEnabled: boolean = false;
    private _idleTriggered: boolean = false;
    private _onIdleCallback: (() => void) | null = null;

    private get _target(): Node {
        return this.handNode?.isValid ? this.handNode : this.node;
    }

    protected onLoad(): void {
        this._baseScale = this._target.scale.clone();
        this.hide();
    }

    protected onEnable(): void {
        input.on(Input.EventType.TOUCH_START, this._onAnyTouch, this);
    }

    protected onDisable(): void {
        input.off(Input.EventType.TOUCH_START, this._onAnyTouch, this);
        this._stopAnim();
    }

    protected update(dt: number): void {
        if (!this._idleEnabled || this._idleTriggered || this._idleDelay <= 0) return;
        this._idleElapsed += dt;
        if (this._idleElapsed >= this._idleDelay) {
            this._idleTriggered = true;
            this._onIdleCallback?.();
        }
    }

    /** 配置无操作自动提示回调（delay <= 0 时禁用） */
    public setIdleHandler(delaySeconds: number, callback: (() => void) | null): void {
        this._idleDelay = delaySeconds;
        this._onIdleCallback = callback;
        this._idleEnabled = delaySeconds > 0 && callback !== null;
        this.resetIdleTimer();
    }

    /** 暂停或恢复闲置计时（例如进入结算或演出时暂停） */
    public setIdleEnabled(enabled: boolean): void {
        this._idleEnabled = enabled && this._idleDelay > 0 && this._onIdleCallback !== null;
        if (this._idleEnabled) {
            this.resetIdleTimer();
        }
    }

    /** 重置闲置计时器 */
    public resetIdleTimer(): void {
        this._idleElapsed = 0;
        this._idleTriggered = false;
    }

    /** 在指定世界坐标循环播放点击引导 */
    public showTap(worldPos: Vec3): void {
        const target = this._target;
        this._stopAnim();
        target.active = true;
        target.setWorldPosition(worldPos);
        target.setScale(this._baseScale);
        this._setOpacity(target, 255);

        const pressScale = this._baseScale.clone().multiplyScalar(this.tapPressScale);
        tween(target)
            .repeatForever(
                tween(target)
                    .to(0.18, { scale: pressScale }, { easing: 'quadOut' })
                    .to(0.22, { scale: this._baseScale }, { easing: 'quadIn' })
                    .delay(0.35)
            )
            .start();
    }

    /** 从起点到终点世界坐标循环播放拖拽引导 */
    public showDrag(fromWorld: Vec3, toWorld: Vec3): void {
        const target = this._target;
        this._stopAnim();
        target.active = true;
        target.setWorldPosition(fromWorld);
        target.setScale(this._baseScale);

        const opacity = this._ensureOpacity(target);
        opacity.opacity = 255;

        const pressScale = this._baseScale.clone().multiplyScalar(this.tapPressScale);
        const startPos = fromWorld.clone();
        const endPos = toWorld.clone();

        tween(target)
            .repeatForever(
                tween(target)
                    .call(() => {
                        target.setWorldPosition(startPos);
                        target.setScale(this._baseScale);
                        opacity.opacity = 255;
                    })
                    .to(0.15, { scale: pressScale }, { easing: 'quadOut' })
                    .to(this.dragDuration, { worldPosition: endPos }, { easing: 'sineInOut' })
                    .to(0.15, { scale: this._baseScale }, { easing: 'quadIn' })
                    .call(() => {
                        tween(opacity).to(0.2, { opacity: 0 }).start();
                    })
                    .delay(0.35)
            )
            .start();
    }

    /** 隐藏引导手势 */
    public hide(): void {
        this._stopAnim();
        if (this._target?.isValid) {
            this._target.active = false;
        }
    }

    private _onAnyTouch(): void {
        this.hide();
        this.resetIdleTimer();
    }

    private _stopAnim(): void {
        const target = this._target;
        if (!target?.isValid) return;
        Tween.stopAllByTarget(target);
        const op = target.getComponent(UIOpacity);
        if (op) Tween.stopAllByTarget(op);
    }

    private _ensureOpacity(node: Node): UIOpacity {
        return node.getComponent(UIOpacity) ?? node.addComponent(UIOpacity);
    }

    private _setOpacity(node: Node, value: number): void {
        const op = node.getComponent(UIOpacity);
        if (op) op.opacity = value;
    }
}
