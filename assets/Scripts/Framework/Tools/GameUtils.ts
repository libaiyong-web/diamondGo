import { Node, Tween, tween, UIOpacity, v3, Vec3 } from 'cc';

/** 缓存进行中动效的基准缩放/位置，防止高频连点/连续抖动导致节点变形或偏移 */
const _qTanBaseScaleMap = new WeakMap<Node, Vec3>();
const _shakeOriginPosMap = new WeakMap<Node, Vec3>();

/**
 * 2D 通用工具方法集合（纯静态工具，无需挂载节点）。
 */
export class GameUtils {

    /** 取 [min, max) 之间的随机浮点数 */
    public static getRandomInRange(min: number, max: number): number {
        return Math.random() * (max - min) + min;
    }

    /** 取 [min, max] 之间的随机整数（包含两端） */
    public static getRandomInt(min: number, max: number): number {
        const lo = Math.ceil(min);
        const hi = Math.floor(max);
        return Math.floor(Math.random() * (hi - lo + 1)) + lo;
    }

    /** 按概率返回 true / false，probability 范围 0~1 */
    public static randomByProbability(probability: number): boolean {
        if (probability <= 0) return false;
        if (probability >= 1) return true;
        return Math.random() <= probability;
    }

    /** 二阶贝塞尔曲线插值 */
    public static bezierCurve(t: number, p1: Vec3, cp: Vec3, p2: Vec3): Vec3 {
        const inv = 1 - t;
        const x = inv * inv * p1.x + 2 * t * inv * cp.x + t * t * p2.x;
        const y = inv * inv * p1.y + 2 * t * inv * cp.y + t * t * p2.y;
        const z = inv * inv * p1.z + 2 * t * inv * cp.z + t * t * p2.z;
        return v3(x, y, z);
    }

    /** 果冻弹出（含透明度淡入，目标缩放为 t） */
    public static jellyEffect(node: Node, t: number = 1, callback?: () => void): void {
        if (!node?.isValid) return;
        let uiOpacity = node.getComponent(UIOpacity);
        if (!uiOpacity) uiOpacity = node.addComponent(UIOpacity);
        Tween.stopAllByTarget(node);
        Tween.stopAllByTarget(uiOpacity);
        uiOpacity.opacity = 0;

        tween(node)
            .to(0.06, { scale: v3(1.4 * t, 0.53 * t, 1 * t) })
            .to(0.12, { scale: v3(0.8 * t, 1.2 * t, 1 * t) })
            .to(0.07, { scale: v3(1.2 * t, 0.7 * t, 1 * t) })
            .to(0.07, { scale: v3(0.85 * t, 1.1 * t, 1 * t) })
            .to(0.07, { scale: v3(1 * t, 1 * t, 1 * t) })
            .call(() => callback?.())
            .start();

        tween(uiOpacity)
            .to(0.06, { opacity: 255 })
            .start();
    }

    /**
     * 基于节点原始缩放的果冻弹出效果（从 0 弹出到基准缩放）。
     */
    public static jellyEffectByScale(node: Node, callback?: () => void, restScale?: Vec3): void {
        if (!node?.isValid) return;
        const s = restScale ? restScale.clone() : node.scale.clone();
        const sx = s.x;
        const sy = s.y;
        const sz = s.z;

        Tween.stopAllByTarget(node);
        node.setScale(0, 0, 0);

        tween(node)
            .to(0.06, { scale: v3(1.4 * sx, 0.53 * sy, sz) })
            .to(0.12, { scale: v3(0.8 * sx, 1.2 * sy, sz) })
            .to(0.07, { scale: v3(1.2 * sx, 0.7 * sy, sz) })
            .to(0.07, { scale: v3(0.85 * sx, 1.1 * sy, sz) })
            .to(0.07, { scale: v3(sx, sy, sz) })
            .call(() => callback?.())
            .start();
    }

    /** 按 Y 坐标从高到低重排子节点渲染顺序（2D 伪深度排序） */
    public static nodeChildrenSort(targetNode: Node): void {
        const arr = [...targetNode.children];
        arr.sort((a, b) => {
            const diff = b.position.y - a.position.y;
            return Math.abs(diff) < 0.001 ? 0 : diff;
        });

        for (let i = 0; i < arr.length; i++) {
            arr[i].setSiblingIndex(i);
        }
    }

    /**
     * Q 弹点击反馈（高频连点安全：自动复用进行中动画的基准缩放，不累计变形）。
     */
    public static qTanEffect(node: Node, t: number = 1, callback?: () => void, restScale?: Vec3): void {
        if (!node?.isValid) return;
        const baseScale = restScale
            ? restScale.clone()
            : (_qTanBaseScaleMap.get(node)?.clone() ?? node.scale.clone());
        _qTanBaseScaleMap.set(node, baseScale.clone());

        Tween.stopAllByTarget(node);
        node.setScale(baseScale);

        tween(node)
            .to(0.05, { scale: v3(baseScale.x * (1 + 0.12 * t), baseScale.y * (1 - 0.1 * t), baseScale.z) })
            .to(0.07, { scale: v3(baseScale.x * (1 - 0.06 * t), baseScale.y * (1 + 0.08 * t), baseScale.z) })
            .to(0.06, { scale: baseScale })
            .call(() => {
                _qTanBaseScaleMap.delete(node);
                callback?.();
            })
            .start();
    }

    /**
     * 2D 节点抖动反馈（常用于答错/不可操作提示；连续触发安全，不漂移原点）。
     */
    public static shakeNode2D(
        node: Node,
        amplitude: number = 12,
        duration: number = 0.28,
        callback?: () => void,
        originPos?: Vec3
    ): void {
        if (!node?.isValid) return;
        const origin = originPos
            ? originPos.clone()
            : (_shakeOriginPosMap.get(node)?.clone() ?? node.position.clone());
        _shakeOriginPosMap.set(node, origin.clone());

        const step = duration / 5;
        Tween.stopAllByTarget(node);
        node.setPosition(origin);

        tween(node)
            .to(step, { position: v3(origin.x - amplitude, origin.y, origin.z) })
            .to(step, { position: v3(origin.x + amplitude, origin.y, origin.z) })
            .to(step, { position: v3(origin.x - amplitude * 0.6, origin.y, origin.z) })
            .to(step, { position: v3(origin.x + amplitude * 0.6, origin.y, origin.z) })
            .to(step, { position: origin })
            .call(() => {
                _shakeOriginPosMap.delete(node);
                callback?.();
            })
            .start();
    }

    /** 节点按二阶贝塞尔曲线移动到目标本地坐标（延迟结束后快照起点，避免起点漂移） */
    public static nodeMoveToLocalPosByBezierCurve(
        node: Node,
        pos: Vec3,
        delay: number = 0,
        duration: number = 0.5,
        yOffset: number = 0,
        callback?: () => void
    ): void {
        if (!node?.isValid) return;
        const targetPos = pos.clone();
        const startPos = new Vec3();
        const controlPos = new Vec3();
        const state = { t: 0 };

        tween(state)
            .delay(delay)
            .call(() => {
                if (!node.isValid) return;
                node.getPosition(startPos);
                Vec3.add(controlPos, startPos, targetPos);
                controlPos.multiplyScalar(0.5);
                controlPos.add3f(0, yOffset, 0);
            })
            .to(duration, { t: 1 }, {
                onUpdate: () => {
                    if (!node.isValid) return;
                    node.setPosition(GameUtils.bezierCurve(state.t, startPos, controlPos, targetPos));
                },
            })
            .call(() => {
                if (node.isValid) node.setPosition(targetPos);
                callback?.();
            })
            .start();
    }

    /** 节点按二阶贝塞尔曲线移动到目标世界坐标（延迟结束后快照起点，避免起点漂移） */
    public static nodeMoveToWorldPosByBezierCurve(
        node: Node,
        pos: Vec3,
        delay: number = 0,
        duration: number = 0.5,
        yOffset: number = 0,
        callback?: () => void
    ): void {
        if (!node?.isValid) return;
        const targetPos = pos.clone();
        const startPos = new Vec3();
        const controlPos = new Vec3();
        const state = { t: 0 };

        tween(state)
            .delay(delay)
            .call(() => {
                if (!node.isValid) return;
                node.getWorldPosition(startPos);
                Vec3.add(controlPos, startPos, targetPos);
                controlPos.multiplyScalar(0.5);
                controlPos.add3f(0, yOffset, 0);
            })
            .to(duration, { t: 1 }, {
                onUpdate: () => {
                    if (!node.isValid) return;
                    node.setWorldPosition(GameUtils.bezierCurve(state.t, startPos, controlPos, targetPos));
                },
            })
            .call(() => {
                if (node.isValid) node.setWorldPosition(targetPos);
                callback?.();
            })
            .start();
    }
}
