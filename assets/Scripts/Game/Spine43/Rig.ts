import { sp, resources, TextAsset } from 'cc';
import spine from './Runtime43.js';

export type RigName = 'cannon' | 'night' | 'mark' | 'hand' | 'evaluate' | 'grass/anim_fx_leaf' | 'hardnessAlert/anim_fx_hard' | 'dange/anim_fx_encourage';
interface SlotImage {
    slot:string;
    image:HTMLCanvasElement;
    scale:number;
    x:number;
    y:number;
}

// JSON and atlas are kept as separate Cocos assets; no conversion of Spine keys.
export class Rig {
    private skeleton;
    private state;
    private renderer;
    private track;
    private static dataCache = new WeakMap<object, ReturnType<typeof Rig.parse>>();
    private clip = '';

    static load(name: RigName) {
        return new Promise<{json: object, atlas: string}>((resolve,reject)=>{
            if(name==='mark'){
                resources.load('Spine43/mark_data',TextAsset,(err,json)=>{
                    if(err){reject(err);return;}
                    resources.load('Spine43/mark',TextAsset,(error,atlas)=>{
                        if(error){reject(error);return;}
                        try{resolve({json:JSON.parse(json.text),atlas:atlas.text});}catch(e){reject(e);}
                    });
                });
                return;
            }
            resources.load('Spine43/'+name, sp.SkeletonData, (err,data)=>{
                if(err) { reject(err); return; }
                const json=data.skeletonJson;
                if((name==='dange/anim_fx_encourage'||name==='grass/anim_fx_leaf'||name==='hardnessAlert/anim_fx_hard') && data['atlasText']){
                    resolve({json,atlas:data['atlasText']});
                    return;
                }
                const suffix=name==='hardnessAlert/anim_fx_hard'?'.atlas':'';
                resources.load('Spine43/'+name+suffix, TextAsset, (error,text)=>{
                    if(error) reject(error);
                    else resolve({json,atlas:text.text});
                });
            });
        });
    }

    private static parse(source:{json:object,atlas:string},image:CanvasImageSource,icon?:SlotImage){
        let {json,atlas:text}=source;
        if(icon){
            // 仅修改当前实例的副本，保留原始插槽顺序和共享骨骼数据。
            const copy=JSON.parse(JSON.stringify(json));
            const slot=copy.slots.find(v=>v.name===icon.slot);
            const skin=copy.skins.find(v=>v.name==='default');
            if(!slot || !skin) throw new Error('未找到插槽或默认皮肤：'+icon.slot);
            const key='__slot_image', {width,height}=icon.image;
            slot.attachment=key;
            skin.attachments[icon.slot]={[key]:{
                width:width*icon.scale,height:height*icon.scale,x:icon.x,y:icon.y
            }};
            json=copy;
            text=text.trim()+'\n\n'+key+'.png\nsize: '+width+', '+height+
                '\nfilter: Linear, Linear\n'+key+'\nbounds: 0, 0, '+width+', '+height+'\n';
        }
        const atlas=new spine.TextureAtlas(text);
        atlas.pages[0].setTexture(new spine.CanvasTexture(image));
        if(icon) atlas.pages[1].setTexture(new spine.CanvasTexture(icon.image));
        const reader=new spine.SkeletonJson(new spine.AtlasAttachmentLoader(atlas));
        return reader.readSkeletonData(json);
    }

    constructor(private ctx:CanvasRenderingContext2D, source:{json:object,atlas:string},
                image:CanvasImageSource, skin='', mesh=false, icon?:SlotImage) {
        let data=icon ? null : Rig.dataCache.get(source);
        if(!data) {
            data=Rig.parse(source,image,icon);
            if(!icon) Rig.dataCache.set(source,data);
        }
        this.skeleton=new spine.Skeleton(data);
        if(skin) this.skeleton.setSkinByName(skin);
        this.skeleton.setupPose();
        this.state=new spine.AnimationState(new spine.AnimationStateData(data));
        this.renderer=new spine.SkeletonRenderer(ctx);
        this.renderer.triangleRendering=mesh;
    }

    get duration():number { return this.track?.animationEnd ?? 0; }

    // Sample on the game clock so pause, replay and long frames cannot desync shots.
    draw(clip:string,clock:number,x:number,y:number,scale:number,angle=0,pivot=0,loop=false){
        if(this.clip!==clip || this.track?.loop!==loop){
            this.state.clearTracks();
            this.skeleton.setupPose();
            this.track=this.state.setAnimation(0,clip,loop);
            if(clip==='fashe') this.state.setAnimation(1,'fashe_jingzhi',false);
            this.clip=clip;
        }
        this.track.trackTime=Math.max(0,clock);
        this.state.apply(this.skeleton);
        this.skeleton.updateWorldTransform(spine.Physics.update);
        const c=this.ctx;
        c.save();c.translate(x,y);c.rotate(angle);c.translate(0,pivot);
        c.scale(scale,-scale);
        this.renderer.draw(this.skeleton);
        c.restore();
    }
}
