import { sp, resources, TextAsset } from 'cc';
import spine from './Runtime43.js';

export type RigName = 'cannon' | 'night' | 'mark' | 'hand' | 'evaluate';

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
                resources.load('Spine43/'+name, TextAsset, (error,text)=>{
                    if(error) reject(error);
                    else resolve({json:data.skeletonJson,atlas:text.text});
                });
            });
        });
    }

    private static parse(source:{json:object,atlas:string},image:CanvasImageSource){
        const atlas=new spine.TextureAtlas(source.atlas);
        atlas.pages[0].setTexture(new spine.CanvasTexture(image));
        const reader=new spine.SkeletonJson(new spine.AtlasAttachmentLoader(atlas));
        return reader.readSkeletonData(source.json);
    }

    constructor(private ctx:CanvasRenderingContext2D, source:{json:object,atlas:string},
                image:CanvasImageSource, skin='', mesh=false) {
        let data=Rig.dataCache.get(source);
        if(!data) {
            data=Rig.parse(source,image);
            Rig.dataCache.set(source,data);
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
