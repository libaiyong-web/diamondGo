import { _decorator, Component, ImageAsset, resources, sp, Sprite, SpriteFrame, Texture2D } from 'cc';
import { Rig } from './Rig';

const { ccclass, property, requireComponent, disallowMultiple } = _decorator;

/** 挂载到节点上使用，内部调用 Rig.ts 播放 Spine 4.3 版本的动画。 */
@ccclass('Spine43Player')
@requireComponent(Sprite)
@disallowMultiple
export class Spine43Player extends Component {
    @property({ displayName:'资源路径', tooltip:'resources 下同名 JSON、Atlas 和单张 PNG 的路径，不带扩展名' })
    resourcePath = 'Spine43/grass/anim_fx_leaf';

    @property({ displayName:'动画名称', tooltip:'草地待机填 idle，消除填 out' })
    animationName = 'idle';

    @property({ displayName:'循环播放', tooltip:'待机建议开启，消除建议关闭' })
    loop = true;

    @property({ displayName:'播放速度', tooltip:'1 为原速，0 为暂停', min:0 })
    speed = 1;

    @property({ displayName:'画布边长', tooltip:'以骨骼原点为中心的正方形像素范围，需覆盖动画运动范围', min:1, step:1 })
    canvasSize = 208;

    @property({ displayName:'插槽名称', tooltip:'草地动画的钻石插槽为 gem' })
    slotName = 'gem';

    @property({ type:SpriteFrame, displayName:'插槽图片', tooltip:'拖入钻石 SpriteFrame，留空时显示原动画' })
    slotImage: SpriteFrame | null = null;

    @property({ displayName:'图片缩放', tooltip:'相对于原图像素大小的倍数', min:0 })
    slotScale = 1;

    @property({ displayName:'X 偏移', tooltip:'骨骼局部坐标，向右为正' })
    slotX = 0;

    @property({ displayName:'Y 偏移', tooltip:'骨骼局部坐标，向上为正' })
    slotY = 0;

    private _slotAttachment() {
        const frame = this.slotImage;
        if (!frame) return undefined;
        const source = (frame.texture as Texture2D).image?.data;
        if (!source) throw new Error('插槽图片缺少可读取的纹理');
        const image = document.createElement('canvas');
        const {x,y,width,height} = frame.rect;
        image.width = width;
        image.height = height;
        const ctx = image.getContext('2d')!;
        if (frame.rotated) {
            ctx.translate(0,height);
            ctx.rotate(-Math.PI/2);
        }
        const w = frame.rotated ? height : width, h = frame.rotated ? width : height;
        ctx.drawImage(source as unknown as CanvasImageSource,x,y,w,h,0,0,w,h);
        return {slot:this.slotName,image,scale:this.slotScale,x:this.slotX,y:this.slotY};
    }

    private _rig: Rig | null = null;
    private _canvas: HTMLCanvasElement | null = null;
    private _texture: Texture2D | null = null;
    private _frame: SpriteFrame | null = null;
    private _time = 0;
    private _playing = false;
    private _clips: string[] = [];

    protected start() {
        const path = this.resourcePath;
        resources.load(path, sp.SkeletonData, (error, data) => {
            if (!this.isValid) return;
            if (error) return console.error('[Spine43Player]', path, error);
            resources.load(path, ImageAsset, (err, image) => {
                if (!this.isValid) return;
                if (err) return console.error('[Spine43Player]', path, err);
                try {
                    const json = data.skeletonJson;
                    this._clips = Object.keys(json['animations'] || {});
                    const canvas = this._canvas = document.createElement('canvas');
                    canvas.width = canvas.height = Math.round(this.canvasSize);
                    this._rig = new Rig(canvas.getContext('2d')!, {json, atlas:data.atlasText},
                        image.data as unknown as CanvasImageSource, '', true, this._slotAttachment());
                    const texture = this._texture = new Texture2D();
                    texture.reset({width:canvas.width, height:canvas.height});
                    const frame = this._frame = new SpriteFrame();
                    frame.reset({texture});
                    frame.packable = false;
                    const sprite = this.getComponent(Sprite)!;
                    sprite.sizeMode = Sprite.SizeMode.CUSTOM;
                    sprite.spriteFrame = frame;
                    this.play(this.animationName, this.loop);
                } catch (e) {
                    this._playing = false;
                    console.error('[Spine43Player]', path, e);
                }
            });
        });
    }

    public play(name:string, loop = false) {
        if (this._rig && this._clips.indexOf(name) === -1) {
            console.error('[Spine43Player] 未找到动画', name, this._clips);
            return;
        }
        this.animationName = name;
        this.loop = loop;
        this._time = 0;
        this._playing = true;
        if (this._rig) this._render();
    }

    protected update(dt:number) {
        if (!this._rig || !this._playing || this.speed <= 0) return;
        this._time += dt * this.speed;
        this._render();
    }

    private _render() {
        const canvas = this._canvas!;
        const size = canvas.width;
        canvas.getContext('2d')!.clearRect(0, 0, size, size);
        this._rig!.draw(this.animationName, this._time, size/2, size/2, 1, 0, 0, this.loop);
        this._texture!.uploadData(canvas);
        if (!this.loop && this._time >= this._rig!.duration) this._playing = false;
    }

    protected onDestroy() {
        const sprite = this.getComponent(Sprite);
        if (sprite && sprite.isValid && sprite.spriteFrame === this._frame) sprite.spriteFrame = null;
        this._frame?.destroy();
        this._texture?.destroy();
        this._rig = null;
        this._canvas = null;
    }
}
