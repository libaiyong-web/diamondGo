import { PlayableSDK } from '../../Framework/Tools/PlayableSDK';
import { DiamondIce } from './DiamondIce';
import { DiamondSound } from './DiamondSound';
import { ColorStage, StageData } from './ColorStage';
import { Rig, RigName } from '../Spine43/Rig';
import { game, JsonAsset, ImageAsset, resources, Sprite, SpriteFrame, sys, Texture2D, UITransform, Vec2, view, Widget } from 'cc';
import { BoardFit2D } from '../../Framework/Tools/BoardFit2D';
import { InputLock } from '../../Framework/Tools/InputLock';
import { PlayableGameConfig } from '../Config/PlayableGameConfig';
import { PlayableUI } from '../UI/PlayableUI';
import { difficultyTitle, levelTitle } from '../UI/DiamondText';

type Phase = 'gold' | 'blue' | 'confirm' | 'fire' | 'play' | 'won' | 'lost';
const passPercentByDifficulty:Record<number,number> = {1:60, 2:50, 3:20};
const shackDelay=0.2;
const shackInterval=2.5;
const shackScales=[1,1.2,.9,1.1,1];
const compactTopUI = true;
const playAreaLift = 50;
const resultButtons = [
    {dx:-108,text:'过关',fill:'#219758',edge:'#105c39',action:'pass'},
    {dx:0,text:'失败',fill:'#d94959',edge:'#902137',action:'fail'},
    {dx:108,text:'下关',fill:'#426fda',edge:'#203e91',action:'next'}
];
const stageDir='03_Textures/FirstStage/';
const speedButton = {x:76,width:124,height:62};
const resultButton = {dy:-76,width:96,height:44};
const colors = ['09','16'];
// ArtSource/Official/DiamondGo_colors.json，按关卡颜色编号索引，0 为空位。
const glassColors = [
    null, 0xFF0000, 0xDC143C, 0xFF4500, 0xA52A2A, 0xFF7F00, 0xFFA500, 0xF4A460,
    0xA0522D, 0xFFFF99, 0xF5DEB3, 0x006400, 0x808000, 0x7FFF00, 0x3CB371,
    0x00FFFF, 0x87CEEB, 0x008080, 0x0000FF, 0x00008B, 0xADD8E6, 0x800080,
    0x4B0082, 0x9370DB, 0xFF69B4, 0xFF1493, 0xC0C0C0, 0x696969, 0x000000,
    0xFFFFFF, 0x663A3A, 0x0EB83C, 0xB3C3FF, 0x5A2B63, 0x4DB8FF
];
const clamp = (x:number) => Math.max(0, Math.min(1,x));

// Web Mobile: reuse one Cocos sprite and one backing texture across all stages.
export class DiamondRound {
    private cfg = PlayableGameConfig.instance.diamond;
    private layout = {...this.cfg.portrait};
    private boardCenter = this.cfg.freePlay.center;
    private boardTransform={sx:1,sy:1,tx:0,ty:0};
    private boardCache?:ReturnType<DiamondRound['createBoardCache']>;
    private arrange(){
        this.boardCache=undefined;
        const extra=this.layout.height-1352;
        this.layout.top=380+extra*.35-playAreaLift;
        this.boardCenter=586+extra*.37-playAreaLift;
        this.topY=94+extra*.16;
        // 短屏为棋盘底边和发射器留出间距，空间足够时保留托盘原位。
        this.layout.trayY=Math.max(1202+extra*.76-playAreaLift,this.layout.top+this.cfg.rows*this.layout.cell+275);
        if(this.board) this.board.top=this.boardCenter-this.board.unit*this.board.data.height/2;
    }
    private surface = document.createElement('canvas');
    private ctx = this.surface.getContext('2d')!;
    private images: Record<string, CanvasImageSource> = {};
    private sprite: Sprite;
    private texture = new Texture2D();
    private frame = new SpriteFrame();
    private phase: Phase = 'gold';
    private readonly sound=new DiamondSound();
    private stage=1;
    private readonly order = this.readOrder();
    private currentId=this.order[0];
    private nextAvailable=false;
    private loadingNext=false;

    private readOrder(): number[] {
        const fixed = (window as any).__playableLoadingManaged ? (window as any).CustomGameData?.levelId : undefined;
        const query = new window.URLSearchParams(location.search);
        const raw = fixed ?? query.get('stage') ?? query.get('levels');
        if (raw == null) {
            var useAll = 0;
            return useAll==0 ? Array.from({ length: this.cfg.stageCount }, (_, i) => i + 1) : [useAll];
        }
        const ids = String(raw).split(',').map(Number);
        if (ids.length>4 || new Set(ids).size!==ids.length ||
            ids.some(id=>!Number.isInteger(id)||id<1||id>this.cfg.stageCount))
            throw new Error('Invalid Diamond Go order');
        return ids;
    }

    private stageSteps=0;
    private get hintReady(){
        return this.stageSteps<3 || this.time>=PlayableGameConfig.instance.idleHintDelay;
    }

    private blueAt=-1;
    private enterStage(advance=false,id=this.order[this.stage-1]){
        this.blueAt=-1;this.lifted.clear();this.previousHits=0;
        this.currentId=id;
        this.stageSteps=0;
        this.endAge=0;
        this.shackStart=-Infinity;
        this.endButtonScale=1;
        this.setDiamondAlert(false);
        this.isDange=false;
        this.encourageClip='';
        this.encourageAge=0;
        this.nextAvailable=id<this.cfg.stageCount && !!(this.levels[id] || resources.getInfoWithPath(stageDir+'stage'+(id+1),JsonAsset));
        this.sound.begin();
        this.board = id===1 ? null : new ColorStage(this.levels[id-1]);
        this.grassClock=0;
        this.grassExits.clear();
        this.board?.guide(id);
        this.arrange();
        this.opening=advance?-.5:-1;
        const difficulty=this.levels[id-1].difficulty;
        this.alertClip=difficulty===2?'lv1':difficulty===3?'lv2':null;
        this.alertAge=0;
        this.sheets=(this.board?.data.item03||[]).map(v=>new DiamondIce(v,this.images.RoundedIceTexture));
        this.praiseIndex=this.praiseQueue=this.hitIndex=0;this.praiseAge=10;
        this.phase = id===1 ? 'gold' : 'play';
        this.progress=this.time=this.shake=this.elapsed=0;
        this.dirty=true;
    }
    private levels:StageData[]=[];
    private board:ColorStage|null=null;
    private skins:Record<number,Rig>={};
    private cannons: Rig[] = [];
    private hand: Rig;
    private daySwitch: Rig;
    private topY=64;
    private isNight=false;
    private switchTime:number|null=null;
    private mark:Rig;
    private grassSource:{json:object,atlas:string};
    private grassClock=0;
    private readonly grassScale=1.2;
    private grassFrames=new Map<number,{rig:Rig,canvas:HTMLCanvasElement,time:number,gem?:HTMLCanvasElement}>();
    private grassExits=new Map<number,{depart:number,gem:number,rig?:Rig,sound:boolean}>();
    private sheets:DiamondIce[]=[];
    private opening=-1;
    private alerts:Partial<Record<'lv1'|'lv2',Rig>>={};
    private alertClip:'lv1'|'lv2'|null=null;
    private alertAge=0;
    private get openingRows(){return this.board?.data.height??this.cfg.rows;}
    private get openingDelay(){return Math.min(1/this.openingRows,.05);}
    private get openingEnd(){return this.openingRows*this.openingDelay+.3;}


    private diamondAlert=false;
    private diamondLightAge=0;
    private readonly litDiamonds=new Set<number>();
    private gemTips:Rig;
    private readonly gemFrame=document.createElement('canvas');

    private shouldAlertDiamonds(){
        const b=this.board;
        // 首关两组各 20 颗，收齐后才同时发射，发射期间没有空炮塔。
        if(!b || this.ended || this.opening<this.openingEnd)return false;
        const empty=b.trays.reduce((n,v)=>n+(v.id?0:1),0);
        if(!empty)return false;
        let colorsLeft=0;
        for(const [id,count] of b.remaining){
            let left=count;
            // remaining 在整轮提交时更新，先扣除本轮已经落位的钻石。
            if(this.busy)for(const tray of b.trays){
                if(tray.id===id)left-=b.landed(tray,this.time);
            }
            if(left<=0)continue;
            colorsLeft++;
            if(left>=10 || colorsLeft>empty)return false;
        }
        return colorsLeft>0;
    }

    private setDiamondAlert(active:boolean){
        if(active===this.diamondAlert)return;
        this.diamondAlert=active;
        this.diamondLightAge=0;
        if(!active)this.hideAllDiamondLight();
    }

    private updateDiamondAlert(dt:number){
        const wasActive=this.diamondAlert;
        this.setDiamondAlert(this.shouldAlertDiamonds());
        if(!this.diamondAlert || !wasActive)return;
        const previous=this.diamondLightAge;
        this.diamondLightAge+=dt;
        if(previous<5 && this.diamondLightAge>=5-1e-9){
            this.diamondLightAge=Math.max(5,this.diamondLightAge);
            this.showAllDiamondLight();
        }
    }

    private showAllDiamondLight(){
        const b=this.board;
        if(!b)return;
        b.gems.forEach((id,i)=>{
            if(id && (id!==b.goal[i] || b.grass.has(i)))this.litDiamonds.add(i);
        });
    }

    private hideAllDiamondLight(){
        // 所有发光标记集中在这里，飞行和炮塔不持有独立特效。
        this.litDiamonds.clear();
    }

    private drawDiamondLight(c:CanvasRenderingContext2D,x:number,y:number,size:number){
        const width=size*this.gemFrame.width/124;
        c.drawImage(this.gemFrame,x-width/2,y-width/2,width,width);
    }

    private isDange=false;
    private encourage:Rig;
    private encourageClip='';
    private encourageAge=0;
    private readonly reliefClips=['back_on_track','great_job','nice_save'];

    private updateDange(allOccupied:boolean,collectingGems:boolean,cannonFiring:boolean){
        if(this.ended || this.isDange===allOccupied)return;
        // 收集和发射只阻止进入危险状态，炮塔打空时仍立即解除。
        if(allOccupied && (collectingGems || cannonFiring))return;
        this.isDange=allOccupied;
        this.sound.play(allOccupied ? 'warning' : 'ingame_cheer');
        this.encourageAge=0;
        this.encourageClip=allOccupied?'choose_carefully':
            this.reliefClips[Math.floor(Math.random()*this.reliefClips.length)];
    }

    private praise: Rig;
    private readonly praiseNames=['good','greate','perfect','excellent','fantastic','unbelievable'];
    private praiseTier=0;
    private praiseIndex=0;
    private praiseAge=10;
    private readonly praiseDuration=1.167;
    private praiseQueue=0;
    private hitIndex=0;
    private updatePraise(dt:number){
        this.praiseAge+=dt;
        if(!this.praiseQueue) return;
        // Consume the entire batch now; never replay suppressed effects later.
        this.praiseQueue = 0;
        this.praiseIndex++;
        const total=this.board?.remaining.size??2;
        const tier=total>=4 && this.praiseIndex===total?5:Math.min(this.praiseIndex-1,5);
        if(!this.sound.praise(tier)) return;
        this.praiseTier=tier;
        this.praiseAge=0;
    }
    private grid: number[][] = [];
    private targets: number[][] = [[],[]];
    private busy = false;
    private ready = false;
    private frameReady = false;
    private disposed = false;
    private time = 0;
    private timeStep = 1.5;
    private returnBonus = 0;
    private elapsed = 0;
    private progress = 0;
    private scale = 1;
    private ox = 0;
    private oy = 0;
    private groups: number[][] = [[],[]];

    private dirty = true;
    private shake = 0;
    private get active() { return this.phase === 'gold' ? 0 : 1; }

    constructor(private step:()=>void, private win:()=>void, private replay:(current?:boolean)=>void) {
        const ui = PlayableUI.instance!;
        const fit = ui.node.getComponentInChildren(BoardFit2D)!;
        fit.enabled = false;
        const root = fit.node;
        const widget = root.getComponent(Widget);
        if (widget) widget.enabled = false;
        root.setPosition(0,0,0);
        root.setScale(1,1,1);
        this.sprite = root.addComponent(Sprite);
        this.sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        if (ui.ctaRootNode) ui.ctaRootNode.active = false;
        const cfg = this.cfg;
        this.resize();
        const pages:Record<string,string[]> = {
            Obstacles:['GlassCover_Frost_261218','GlassCover_Label_261218','img_bolizhao_kuang','RoundedIceTexture'],
            SpinePages:['anim_fx_mark','anim_fx_evaluate','anim_fx_hand','anim_fx_cannon','anim_fx_night'],
            UI:['diamond_end_icon','diamond_end_green','com_img_toast_bg','com_btn_green_h174',
                'com_img_level_progress_1','com_img_level_progress_2','com_btn_speedx1','com_btn_speedx2'],
            Trays:['plate_empty','slot_empty'], Tiles:[], Gems:[], Placed:[],
        };
        for(const id of colors.concat(cfg.extraColors)){
            pages.Tiles.push('Tile_'+id);
            pages.Gems.push('Block_'+id);
            pages.Placed.push('Block_'+id+'_Collapsed');
            pages.Trays.push(id,'plate_'+id);
        }
        if(pages.Gems.indexOf('Block_29')<0)pages.Gems.push('Block_29');
        const rigs:RigName[]=['cannon','hand','evaluate','mark','night'];
        const sources=Promise.all(rigs.map(name=>Rig.load(name))).catch(err=>{console.error('Spine assets',err);return null;});
        let pending = Object.keys(pages).reduce((n,key)=>n+pages[key].length,this.order.length);
        const loaded=()=>{
            if(--pending) return;
            sources.then(async data=>{
                if(!data) return;
                await this.loadStageEffects(this.order);
                const [cannon,hand,evaluate,mark,night]=data;
                if(this.disposed) return;
                this.daySwitch=new Rig(this.ctx,night,this.images.anim_fx_night,'',true);
                this.cannons=colors.map(skin=>new Rig(this.ctx,cannon,this.images.anim_fx_cannon,skin,true));
                this.mark=new Rig(this.ctx,mark,this.images.anim_fx_mark);
                this.hand=new Rig(this.ctx,hand,this.images.anim_fx_hand,'',true);
        
                this.praise=new Rig(this.ctx,evaluate,this.images.anim_fx_evaluate);
                for(const skin of colors.concat(cfg.extraColors)){
                    this.skins[Number(skin)]=this.cannons[colors.indexOf(skin)]||
                        new Rig(this.ctx,cannon,this.images.anim_fx_cannon,skin,true);
                }
                this.enterStage(); this.ready=true;
            }).catch(error=>console.error('Spine 4.3',error));
        };
        for(const n of this.order) resources.load(stageDir+'stage'+n, JsonAsset, (err,asset)=>{
            if (this.disposed) return;
            if(err) { console.error(err); return; }
            const level=this.levels[n-1]=asset.json as StageData;
            if(n!==1){loaded();return;}
            this.grid=level.grid;
            for(let i=0;i<cfg.rows*cfg.columns;i++){
                const row=Math.floor(i/cfg.columns), col=i%cfg.columns;
                this.groups[level.jewel[row][col]===9?0:1].push(i);
                this.targets[this.grid[row][col]===9?0:1].push(i);
            }
            loaded();
        });
        for(const folder of Object.keys(pages))for(const name of pages[folder]) resources.load('03_Textures/'+folder+'/'+name, ImageAsset, (err,img)=>{
            if (this.disposed) return;
            if (err) { console.error(err); return; }
            this.images[name] = img.data as unknown as CanvasImageSource;
            loaded();
        });
    }

    private async loadStageEffects(ids:number[]){
        const levels=ids.map(id=>this.levels[id-1]);
        const tasks:Promise<void>[]=[];
        if(!this.encourage)tasks.push(this.loadEncourage());
        if(!this.gemTips)tasks.push(this.loadGemTips());
        if(levels.some(level=>level.item04?.main?.length))tasks.push(this.loadGrass());
        if(levels.some(level=>level.difficulty===2||level.difficulty===3))tasks.push(this.loadAlerts());
        await Promise.all(tasks);
    }

    private async loadGemTips(){
        const name='diamondAlert/anim_fx_gem_tips';
        const [source,image]=await Promise.all([
            Rig.load(name),
            new Promise<ImageAsset>((resolve,reject)=>resources.load('Spine43/'+name,ImageAsset,
                (err,img)=>err?reject(err):resolve(img)))
        ]);
        if(this.disposed)return;
        this.gemFrame.width=this.gemFrame.height=192;
        this.gemTips=new Rig(this.gemFrame.getContext('2d')!,source,image.data as unknown as CanvasImageSource,'',true);
    }

    private async loadEncourage(){
        const name='dange/anim_fx_encourage';
        const [source,image]=await Promise.all([
            Rig.load(name),
            new Promise<ImageAsset>((resolve,reject)=>resources.load('Spine43/'+name,ImageAsset,
                (err,img)=>err?reject(err):resolve(img)))
        ]);
        if(!this.disposed)this.encourage=new Rig(this.ctx,source,image.data as unknown as CanvasImageSource,'',true);
    }

    private async loadAlerts(){
        if(this.alerts.lv1 && this.alerts.lv2)return;
        const name='hardnessAlert/anim_fx_hard';
        const [source,page]=await Promise.all([
            Rig.load(name),
            new Promise<ImageAsset>((resolve,reject)=>resources.load('Spine43/'+name,ImageAsset,
                (error,image)=>error?reject(error):resolve(image)))
        ]);
        if(this.disposed)return;
        for(const clip of ['lv1','lv2'] as const){
            const extreme=clip==='lv2';
            const image=document.createElement('canvas');
            image.width=960;image.height=140;
            const c=image.getContext('2d')!;
            const title=difficultyTitle(extreme);
            c.font='900 80px "PingFang SC",sans-serif';
            c.textAlign='center';c.textBaseline='middle';c.lineJoin='round';
            c.lineWidth=10;c.strokeStyle=extreme?'#49098d':'#841716';c.fillStyle='white';
            c.strokeText(title,480,70,920);c.fillText(title,480,70,920);
            this.alerts[clip]=new Rig(this.ctx,source,page.data as unknown as CanvasImageSource,'',true,
                {slot:'text',image,scale:1,x:0,y:0});
        }
    }

    private async loadGrass(){
        if(this.grassSource)return;
        const [source,image]=await Promise.all([
            Rig.load('grass/anim_fx_leaf'),
            new Promise<ImageAsset>((resolve,reject)=>resources.load('Spine43/grass/anim_fx_leaf',
                ImageAsset,(err,img)=>err?reject(err):resolve(img)))
        ]);
        this.grassSource=source;
        this.images.leaf=image.data as unknown as CanvasImageSource;
    }

    private async nextById(){
        if(!this.nextAvailable || this.loadingNext)return;
        const id=this.currentId+1;
        this.loadingNext=true;
        try{
            if(!this.levels[id-1]){
                const asset=await new Promise<JsonAsset>((resolve,reject)=>resources.load(
                    stageDir+'stage'+id,JsonAsset,(err,data)=>err?reject(err):resolve(data)));
                this.levels[id-1]=asset.json as StageData;
            }
            await this.loadStageEffects([id]);
            if(this.disposed || !this.loadingNext)return;
            // 跳到选关列表内时同步游标，列表外保留原游标供「过关」继续。
            const index=this.order.indexOf(id);
            if(index>=0)this.stage=index+1;
            this.busy=false;
            this.enterStage(true,id);
        }catch(err){
            console.error('无法进入第'+id+'关',err);
        }finally{
            this.loadingNext=false;
        }
    }

    resize() {
        const {width:w,height:h} = view.getVisibleSize();
        const l = this.layout;
        l.height=Math.max(1352,Math.min(1712,l.width*h/w));
        this.arrange();
        this.scale = Math.min(w/l.width,h/l.height);
        // Keep the dock above the CTA, using existing whitespace first.
        // 保留上移前的适配基准，避免自动放大抵消位移。
        const dockBottom = l.trayY + playAreaLift + 95;
        const available = h * (1 - PlayableUI.reservedFraction());
        this.scale = Math.min(this.scale, available / dockBottom);
        this.ox = (w-l.width*this.scale)/2;
        this.oy = Math.min((h-l.height*this.scale)/2, Math.max(0,available-dockBottom*this.scale));
        // Use the actual backing pixels, not CSS pixels or a fixed 3x design texture.
        const canvas=game.canvas;
        const output=canvas?.width && canvas.height ? Math.max(canvas.width/w,canvas.height/h) : 3;
        // 手机限制每次上传的总像素，常见 1080p 屏幕可按原分辨率输出。
        const budget=sys.isMobile ? Math.sqrt(2800000/(w*h)) : Infinity;
        const density = Math.min(3,4096/Math.max(w,h),budget,output);
        const cw=this.surface.width=Math.round(w*density);
        const ch=this.surface.height=Math.round(h*density);
        const sx=cw/w*this.scale,sy=ch/h*this.scale,tx=this.ox*cw/w,ty=this.oy*ch/h;
        this.boardTransform={sx,sy,tx,ty};
        this.ctx.imageSmoothingEnabled=true;this.ctx.imageSmoothingQuality="high";
        // A resized GPU texture requires a new sprite frame and descriptor.
        if (this.sprite.spriteFrame) {
            this.sprite.spriteFrame = null;
            this.frame.destroy();
            this.texture.destroy();
            this.texture = new Texture2D();
            this.frame = new SpriteFrame();
        }
        this.texture.reset({width:cw,height:ch});
        this.frame.reset({texture:this.texture});
        this.sprite.spriteFrame=this.frame;
        this.sprite.node.getComponent(UITransform)!.setContentSize(w,h);
        this.ctx.setTransform(sx,0,0,sy,tx,ty);
        this.dirty=true;
    }

    reset() {
        this.loadingNext=false;
        this.busy=false;
        this.stage=1; if(this.ready) this.enterStage();
        this.progress=this.time=this.shake=0;
        this.dirty=true;
    }

    dispose() {
        this.setDiamondAlert(false);
        this.boardCache=undefined;
        this.disposed=true;this.sound.dispose();
        this.frame.destroy();
        this.texture.destroy();
    }

    private vibrationBlocked=false;
    private pulseUntil=0;
    private lifted=new Set<number>();
    private feedback=0;
    private previousHits=0;
    private pulse(ms:number) {
        if(!ms || this.vibrationBlocked || document.hidden || performance.now()<this.pulseUntil)return;
        try {
            const nav = navigator as Navigator & { userActivation?: { hasBeenActive: boolean } };
            if(typeof nav.vibrate!=='function'||nav.userActivation?.hasBeenActive===false)return;
            if(!navigator.vibrate(ms))this.vibrationBlocked=true;
            else this.pulseUntil=performance.now()+ms;
        } catch { this.vibrationBlocked=true; }
    }

    private endAge=0;
    private shackStart=-Infinity;
    private endButtonScale=1;

    private shack(start:number){
        this.shackStart=start;
    }

    private updateEndButton(dt:number){
        this.endAge+=dt;
        if(this.endAge<shackDelay)return;
        // 以首次触发时间为基准，掉帧时不补播过期动画。
        const start=shackDelay+Math.floor((this.endAge-shackDelay)/shackInterval)*shackInterval;
        if(start!==this.shackStart)this.shack(start);
        const t=(this.endAge-this.shackStart)/.1;
        const i=Math.floor(t);
        const scale=i>=0 && i<shackScales.length-1
            ? shackScales[i]+(shackScales[i+1]-shackScales[i])*(t-i)
            : 1;
        if(scale!==this.endButtonScale){
            this.endButtonScale=scale;
            this.dirty=true;
        }
    }

    private get ended(){return this.phase==='won'||this.phase==='lost';}

    private failStage(){
        this.setDiamondAlert(false);
        this.phase='lost';
        this.sound.fail();
        PlayableUI.instance?.showEndScreen(false);
    }

    private selectResult(pass:boolean){
        this.alertClip=null;
        this.busy=false;
        this.opening=this.openingEnd;
        this.praiseAge=10;
        this.dirty=true;
        this.sound.begin();
        if(pass){
            this.report(100);
            this.advance();
            this.sound.win();
        }else this.failStage();
    }

    tap(pos:Vec2) {
        if (!this.ready || this.loadingNext) return;
        const x=(pos.x-this.ox)/this.scale, y=(view.getVisibleSize().height-pos.y-this.oy)/this.scale;
        const l=this.layout, cfg=this.cfg;
        if(!compactTopUI && !this.ended && PlayableGameConfig.instance.showResultButtons){
            const {dy,width,height}=resultButton;
            if(Math.abs(y-this.topY-dy)<=height/2){
                for(const button of resultButtons){
                    if(Math.abs(x-l.hudX-button.dx)<=width/2){
                        if(button.action==='next')void this.nextById();
                        else this.selectResult(button.action==='pass');
                        return;
                    }
                }
            }
        }
        if(this.alertClip)return;
        if(!compactTopUI && !this.ended && Math.abs(x-speedButton.x)<=speedButton.width/2 && Math.abs(y-this.topY)<=speedButton.height/2){
            this.timeStep=this.timeStep===1?1.5:1;
            this.dirty=true;
            this.sound.play('ui_click_01');
            return;
        }
        if(!compactTopUI && !this.ended && Math.abs(y-this.topY)<=39 && Math.abs(x-655)<=57){
            if(this.switchTime===null){
                this.switchTime=0;
                this.dirty=true;
                this.sound.play('ui_click_01');
            }
            return;
        }
        if (this.opening<this.openingEnd || InputLock.isLocked || (this.busy && (this.board ? this.board.complete : this.phase!=='gold'||this.blueAt>=0))) return;
        if (this.ended) {
            const ui=PlayableUI.instance;
            if (ui?.hasDownload && Math.abs(x-l.hudX)<=192*this.endButtonScale && Math.abs(y-this.endLayout(true).action)<=56*this.endButtonScale)
                ui.downloadEnd();
            return;
        }
        if(this.board){
            const grassBefore=new Set(this.board.grass);
            if(!this.board.pick(x,y,this.busy?this.time:0)){
                const b=this.board,col=Math.floor((x-b.left)/b.unit),row=Math.floor((y-b.top)/b.unit);
                if(col>=0&&col<b.data.width&&row>=0&&row<b.data.height&&b.gems[row*b.data.width+col])
                    this.sound.play('diamond_invalid');
                const idx=row*b.data.width+col;
                if(col>=0&&col<b.data.width&&row>=0&&row<b.data.height&&b.selectable(idx)&&!b.available(b.gems[idx]))this.pulse(40);
                return;
            }
            if(this.boardCache)this.boardCache.dirty=true;
            for(const cell of this.board.batch)this.litDiamonds.delete(cell);
            this.updateDiamondAlert(0);
            if(this.board.grass.size<grassBefore.size){
                const board=this.board,gem=board.held!.id;
                let sound=true;
                board.batch.forEach((cell,j)=>{
                    if(!grassBefore.has(cell))return;
                    this.grassExits.set(cell,{depart:this.grassClock+board.depart(j),gem,sound});
                    sound=false;
                });
            }
            if(!this.busy)this.hitIndex=0;
            this.stageSteps++;
            this.step();
        } else if (this.phase==='confirm') {
            if(Math.abs(x-l.hudX)>126 || Math.abs(y-(l.top-70))>40) return;
            this.sound.play('ui_click_01');this.phase='fire';
        } else {
            const col=Math.floor((x-l.boardX)/l.cell+cfg.columns/2);
            const row=Math.floor((y-l.top)/l.cell);
            if (col<0 || col>=cfg.columns || row<0 || row>=cfg.rows) return;
            const target=this.busy?1:this.active;
            if (this.groups[target].indexOf(row*cfg.columns+col)<0) {
                this.sound.play('diamond_invalid');this.shake=.3; return;
            }
            
            const distance=(i:number)=>Math.max(Math.abs(i%cfg.columns-col),Math.abs(Math.floor(i/cfg.columns)-row));
            if(this.busy)this.blueAt=this.time;
            this.groups[target].sort((a,b)=>distance(a)-distance(b)||a-b);
            this.stageSteps++;
            this.step();
        }
        this.pulse(20);
        if(this.busy){this.dirty=true;return;}
        this.previousHits=0;this.sound.action();this.elapsed=0; this.busy=true; this.time=0; this.dirty=true;
    }

    tick(dt:number) {
        if (!this.ready || this.loadingNext) return;
        // Publish a complete first frame before waiting for the outer loader to fade.
        this.elapsed+=dt;
        if(this.ended){
            this.sound.tick(dt);
            this.updateEndButton(dt);
            this.elapsed=0;
            if(this.dirty){
                this.dirty=false;
                this.feedback=0;
                this.renderFrame(0);
            }
            return;
        }
        // 待机仍需播放手指和提示，降低整张纹理的上传频率。输入直接刷新。
        const idle=!this.busy && this.opening>=this.openingEnd && !this.alertClip && !this.encourageClip
            && this.switchTime===null && this.praiseAge>=this.praiseDuration && !this.grassExits.size && this.shake<=0;
        if(!this.dirty && this.elapsed<(idle?1/30:1/60)-.002)return;
        // 提示等待和播放期间只刷新画面，不让关卡计时器累计这段时间。
        if(this.alertClip){
            const alertDelta=Math.min(.08,this.elapsed);
            this.elapsed=0;
            this.dirty=false;
            this.feedback=0;
            this.renderFrame(alertDelta);
            return;
        }
        this.shake=Math.max(0,this.shake-this.elapsed);
        const delta=Math.min(.08,this.elapsed);
        const cfg=this.cfg, firing=this.phase==='fire';
        const lastHit=this.busy && (this.board?.complete || firing)
            ? (this.board?.lastHit ?? cfg.windup+(this.groups[0].length-1)*cfg.fireInterval+cfg.fireDuration)
            : Infinity;
        // 只缩放本帧的动作增量。最后一颗落位后，波浪和结算恢复原速，炮塔继续加速回正。
        const rate=this.busy?this.timeStep:1;
        const actionDelta=delta*rate;
        const motionSeconds=Math.min(delta,Math.max(0,lastHit-this.time)/rate);
        if(this.time<=lastHit)this.returnBonus=0;
        const bonus=(delta-motionSeconds)*(rate-1);
        this.returnBonus+=bonus;
        const previousTime=this.time;
        this.time+=delta+motionSeconds*(rate-1);
        if(this.switchTime!==null)this.switchTime+=delta;
        // 起飞前跟随收集速度，离开草地后的等待和消失动画仍用真实时间。
        for(const exit of this.grassExits.values()){
            if(exit.depart>this.grassClock){
                const remaining=exit.depart-this.grassClock;
                exit.depart-=Math.min(remaining,actionDelta)*(1-1/rate);
            }
        }
        this.grassClock+=delta;
        if(this.encourageClip)this.encourageAge+=delta;
        this.feedback=0;this.sound.tick(delta);
        if(this.opening<this.openingEnd){
            this.opening+=delta;
            if(this.opening>=this.openingEnd)this.time=0;
        }
        if(this.board&&this.sheets.length){
            const b=this.board,placed=b.placed+b.trays.reduce((n,v)=>n+b.landed(v,this.time),0);
            this.sheets.forEach((sheet,i)=>{
                const count=Math.max(0,b.data.item03![i].count-placed);
                if(sheet.tick(delta,count,b.timing.breakDelay)){this.feedback=40;this.sound.play('ice_break');}
            });
        }
        this.updateDiamondAlert(this.elapsed);
        this.elapsed=0; this.dirty=false;
        if(lastHit!==Infinity){
            const waveAt=lastHit+cfg.waveDelay;
            if(this.time>waveAt && previousTime<=waveAt){
                this.sound.win();
            }
        }
        if(this.busy && this.board){
            const b=this.board;
            const settled=b.placed+b.trays.reduce((sum,v)=>sum+b.landed(v,this.time),0);
            const arrived=b.arrived(this.time);
            const hits=settled-b.placed;
            const glassBroken=b.settleGlass(this.time);
            if(glassBroken){this.sound.play('glass_break');this.feedback=40;}
            const broke=glassBroken||(b.data.item03||[]).some(v=>v.count>b.placed+this.previousHits&&v.count<=settled);
            if(hits>this.previousHits&&!broke)this.feedback=Math.max(this.feedback,20);
            this.previousHits=hits;
            this.sound.update(arrived,hits);
            if(this.updateStageProgress(settled,b.count)) return;
            while(this.hitIndex<b.finishes.length && this.time>=b.finishes[this.hitIndex].at){
                if(!broke)this.feedback=40;
                this.hitIndex++;this.praiseQueue++;
            }
            if(this.time>=b.duration){
                if(this.boardCache)this.boardCache.dirty=true;
                b.commit();if(b.stuck)this.failStage();
                this.updateDiamondAlert(0);
                this.busy=false; this.time=0;
                if(b.complete)this.advance();
            }
        } else if(this.busy) {
            const n=this.groups[0].length;
            const arrived=(t:number)=>Math.min(n,Math.max(0,1+Math.floor((t-cfg.collectDuration)/cfg.collectInterval)));
            if(!firing)this.sound.update(arrived(this.time)+(this.blueAt>=0?arrived(this.time-this.blueAt):0),0);
            if(firing) {
                const landed=Math.min(n,Math.max(0,Math.floor((this.time-cfg.windup-cfg.fireDuration)/cfg.fireInterval)+1));
                if(landed>this.previousHits)this.feedback=landed===n?40:20;
                this.previousHits=landed;
                this.sound.update(0,landed*2);
                if(this.updateStageProgress(landed,n)) return;
                if(landed===n && this.hitIndex===0){this.hitIndex=2;this.praiseQueue+=2;}
            }
            const duration=firing ? cfg.windup+(n-1)*cfg.fireInterval+cfg.fireDuration+cfg.settleTime
                : Math.max(0,this.blueAt)+(n-1)*cfg.collectInterval+cfg.collectDuration+.08;
            if(this.time>=duration) {
                this.busy=false;
                if(!firing) this.phase=this.phase==='gold'&&this.blueAt<0?'blue':'confirm';
                this.time=0;
                if(firing) this.advance();
            }
        }
        this.updatePraise(delta);
        this.renderFrame(0);
    }

    private renderFrame(alertDelta:number){
        if(this.litDiamonds.size){
            const frame=this.gemFrame;
            frame.getContext('2d')!.clearRect(0,0,frame.width,frame.height);
            this.gemTips.draw('gem_tips',this.diamondLightAge-5,frame.width/2,frame.height/2,1,0,0,true);
        }
        this.draw();
        if(this.alertClip)this.drawAlert(alertDelta);
        if(!this.ended && this.encourageClip){
            this.encourage.draw(this.encourageClip,this.encourageAge,360,this.layout.trayY-310,.48);
            if(this.encourageAge>=this.encourage.duration)this.encourageClip='';
        }
        if(!compactTopUI && !this.ended && PlayableGameConfig.instance.showResultButtons)this.drawResultButtons();
        this.pulse(this.feedback);
        this.texture.uploadData(this.surface);
        if (!this.frameReady) {
            this.frameReady = true;
            PlayableSDK.hideLoadingBar();
        }
    }

    retryStage(){ this.enterStage(false,this.currentId); }

    private updateStageProgress(landed:number,total:number):boolean{
        if(total<=0)return false;
        const percent=Math.floor(100*landed/total);
        this.report(percent);
        const difficulty=this.levels[this.currentId-1].difficulty ?? 1;
        const threshold=passPercentByDifficulty[difficulty] ?? passPercentByDifficulty[1];
        if(percent<threshold)return false;
        // 复用“过关”操作，当帧结束旧关卡，避免继续处理落位或失败判定。
        this.selectResult(true);
        this.renderFrame(0);
        return true;
    }

    private report(percent:number){
        if(percent===this.progress) return;
        this.progress=percent;
        const total=((this.stage-1)*100+percent)/this.order.length;
        if(total<100) PlayableUI.progress(Math.min(99,total));
    }

    private advance(){
        this.setDiamondAlert(false);
        if(this.stage===this.order.length){
            this.phase='won';
            this.praiseQueue=0;
            this.win();
            return;
        }
        this.stage++;
        this.enterStage(true);
    }

    private image(key:string,x:number,y:number,w:number,h=w) {
        this.ctx.drawImage(this.images[key],x-w/2,y-h/2,w,h);
    }
    private box(x:number,y:number,w:number,h:number,r:number,fill:string|CanvasGradient,edge='',line=3) {
        const c=this.ctx;
        c.beginPath(); c.moveTo(x+r,y);
        c.arcTo(x+w,y,x+w,y+h,r); c.arcTo(x+w,y+h,x,y+h,r);
        c.arcTo(x,y+h,x,y,r); c.arcTo(x,y,x+w,y,r); c.closePath();
        c.fillStyle=fill; c.fill();
        if(edge) {c.strokeStyle=edge;c.lineWidth=line;c.stroke();}
    }
    private label(t:string,x:number,y:number,size:number,ink='white',outline='',limit=Infinity) {
        const c=this.ctx;
        c.textAlign='center'; c.textBaseline='middle'; c.lineJoin='round';
        c.font='900 '+size+'px "PingFang SC",sans-serif';
        c.direction=/[\u0600-\u06ff]/.test(t)?'rtl':'ltr';
        if(Number.isFinite(limit)){
            const width=c.measureText(t).width;
            if(width>limit) c.font='900 '+(size*limit/width)+'px "PingFang SC",sans-serif';
        }
        if(outline){ c.strokeStyle=outline; c.lineWidth=5; c.strokeText(t,x,y); }
        c.fillStyle=ink; c.fillText(t,x,y);
    }
    private cell(i:number) {
        const {boardX,top,cell}=this.layout, n=this.cfg.columns;
        return [boardX+(i%n-(n-1)/2)*cell,top+(Math.floor(i/n)+.5)*cell];
    }
    private sparkle(x:number,y:number,s:number) {
        const c=this.ctx;
        c.beginPath();
        for(let i=0;i<8;i++){
            const a=i*Math.PI/4,r=i%2?s*.22:s;
            c.lineTo(x+Math.cos(a)*r,y+Math.sin(a)*r);
        }
        c.closePath();c.fillStyle='white';c.fill();
    }

    private cannon(k:number,x:number,y:number,appear:number,shot:number,finish:number){
        const rig=this.cannons[k], g=this.cfg;
        if(appear<0 || finish>=g.exitDelay+.67) return;
        const play=(clip:string,time:number,angle=0,loop=false)=>
            rig.draw(clip,time,x,y,g.cannonScale,angle,g.cannonPivot,loop);
        if(finish>=g.exitDelay){
            play('xiaoshi',finish-g.exitDelay);
        } else if(this.phase==='fire'){
            const last=this.targets[k].length-1;
            const turn=clamp((shot+g.windup)/g.windup)*(1-clamp(finish/.16));
            const aim=(i:number)=>{
                const [dx,dy]=this.cell(this.targets[k][i]);
                return Math.atan2(dx-x,y-dy);
            };
            const point=Math.min(last,Math.max(0,shot/g.fireInterval));
            const j=Math.floor(point),fraction=point-j;
            const angle=turn*(aim(j)+(aim(Math.min(j+1,last))-aim(j))*fraction*fraction);
            // Recoil peaks at 0.833s in the opening clip and 0.333s in the repeat.
            if(shot<g.fireInterval*.5)
                play('fashe_first',shot<0 ? .833*turn : .833+shot/g.fireInterval*.666,angle);
            else if(shot<last*g.fireInterval)
                play('fashe',((point+.5)%1)*2/3,angle);
            else play('fashe',.333+(shot-last*g.fireInterval)*2,angle);
        } else if(appear<1) play('chuxian',appear);
        else play(k?'c_look_left':'c_look_right',this.time,0,true);
    }

    private glow(x:number,y:number,r:number,col:string) {
        const c=this.ctx,light=c.createRadialGradient(x,y,0,x,y,r);
        light.addColorStop(0,'#ffffffe0');light.addColorStop(.4,col);light.addColorStop(1,'#ffffff00');
        c.fillStyle=light;c.fillRect(x-r,y-r,2*r,2*r);
    }

    // Full trays hold additional stock logically; only the front layer is visible.
    private get trayScale(){return this.board?.trays.length===5 ? .82 : 1;}
    private trayCell(x:number,index:number){
        const {trayColumns, trayRows, trayArt:art}=this.cfg;
        const slot=index%(trayRows*trayColumns);
        const col=Math.floor(slot/trayRows), row=slot%trayRows;
        const scale=art.size/art.source*this.trayScale;
        const centerY=art.top+(row+.5)*(art.bottom-art.top)/trayRows;
        return [x+(art.centers[col]-art.source/2)*scale,
                this.layout.trayY+(centerY-art.source/2)*scale];
    }

    private drawAlert(dt:number){
        const clip=this.alertClip!,rig=this.alerts[clip]!;
        this.alertAge+=dt;
        const t=this.alertAge-0.5;
        if(t<0)return;
        if(rig.duration>0 && t>=rig.duration){
            this.alertClip=null;
            return;
        }
        const c=this.ctx,viewSize=view.getVisibleSize();
        const w=viewSize.width/this.scale,h=viewSize.height/this.scale;
        const x=-this.ox/this.scale,y=-this.oy/this.scale;
        c.save();
        c.globalAlpha=.72*Math.min(1,t/.16,t>0?(rig.duration-t)/.2:0);
        c.fillStyle='#000';c.fillRect(x,y,w,h);
        c.restore();
        rig.draw(clip,t,x+w/2,y+h/2,.64);
    }

    private drawResultButtons(){
        const {dy,width,height}=resultButton;
        const y=this.topY+dy;
        this.ctx.save();
        for(const button of resultButtons){
            const x=this.layout.hudX+button.dx;
            const disabled=button.action==='next' && !this.nextAvailable;
            const edge=disabled?'#535a73':button.edge;
            this.box(x-width/2,y-height/2,width,height,12,disabled?'#858fa7':button.fill,edge,2);
            this.label(button.text,x,y,22,'white',edge);
        }
        this.ctx.restore();
    }

    private drawTopUI(){
        const c=this.ctx,y=this.topY,x=this.layout.hudX;
        c.save();
        if(compactTopUI){
            this.box(x-102,y-27,204,54,15,'#757eac','#57628d',2);
        }else{
            this.image(this.timeStep===1?'com_btn_speedx1':'com_btn_speedx2',speedButton.x,y,speedButton.width,speedButton.height);
            this.box(x-102,y-45,204,90,15,'#757eac','#57628d',2);
            this.label(levelTitle(this.currentId),x,y-13,29,'white','#301e1a',184);
            const time=this.switchTime;
            const clip=time!==null?(this.isNight?'night2day':'day2night'):(this.isNight?'night_idle':'day_idle');
            this.daySwitch.draw(clip,time??0,655,y,108/162);
            if(time!==null && time>=this.daySwitch.duration){
                this.isNight=!this.isNight;
                this.switchTime=null;
            }
        }
        const percent=this.progress,barY=compactTopUI?y:y+22;
        // 左侧钻石与进度条整体居中，百分比对齐条形中心。
        const barX=x+8;
        this.sliced('com_img_level_progress_2',barX,barY,142,24,12,10);
        if(percent>0){
            c.save();c.beginPath();c.rect(barX-69,barY-11,138*percent/100,22);c.clip();
            this.sliced('com_img_level_progress_1',barX,barY,138,20,10,9);
            c.restore();
        }
        this.image('Block_29',barX-71,barY,32);
        this.label(percent+'%',barX,barY,19,'white','#191725');
        c.restore();
    }

    private drawBackground(){
        const c=this.ctx,w=this.surface.width,h=this.surface.height;
        // 首帧仍是待机轨道，切换轨道开始后按 Spine 的实际时长混合两套背景。
        const duration=this.daySwitch.duration;
        const t=this.switchTime!==null && duration>0 ? clamp(this.switchTime/duration) : 0;
        const mix=t*t*(3-2*t);
        const night=this.isNight?1-mix:mix;
        c.save();c.resetTransform();
        if(night<1){
            c.fillStyle='#A5ADDE';
            c.fillRect(0,0,w,h);
        }
        if(night>0){
            c.globalAlpha=night;
            c.fillStyle='#383757';
            c.fillRect(0,0,w,h);
        }
        c.restore();
    }

    private draw() {
        const c=this.ctx,l=this.layout,g=this.cfg,t=this.time,u=l.cell;
        const firing=this.phase==='fire',won=this.phase==='won';
        const shot=t-g.windup;
        const finish=firing?shot-g.fireDuration-(this.groups[0].length-1)*g.fireInterval:won?10:-1;
        this.drawBackground();
        if(!this.ended)this.drawTopUI();
        // Keep the original vertical stack on wide devices.
        const count=this.board?.trays.length??2;
        const dockWidth=count*164*this.trayScale+20;
        c.save();
        this.box(360-dockWidth/2,l.trayY-202,dockWidth,297,44,'#52649b38','#ffffff55',2);
        c.restore();
        if(this.opening<this.openingEnd){
            this.drawOpening();
            return;
        }
        if(this.board){
            this.drawStage(this.board);
            this.hud();
            return;
        }
        const left=l.boardX-g.columns*u/2;
        c.save();c.shadowColor='#20294f70';c.shadowOffsetY=11;c.shadowBlur=15;
        this.box(left-13,l.top-13,u*g.columns+26,u*g.rows+26,20,'#fffaf1','#e7e5da',1);c.restore();
        this.grid.forEach((row,j)=>row.forEach((id,i)=>{
            this.image('Tile_'+(id===9?'09':'16'),left+(i+.5)*u,l.top+(j+.5)*u,u+.3);
        }));
        const tx=(k:number)=>l.baseX+(k-.5)*164,ty=l.trayY;
        let allOccupied=true;
        for(let k=0;k<2;k++){
            const show=firing||won||this.phase==='confirm'||k<this.active;
            const age=show?2:this.busy&&(k===this.active||this.blueAt>=0)?t-(k?Math.max(0,this.blueAt):0)-g.collectDuration:-1;
            const enabled=age>=g.appearDelay && finish<g.exitDelay+.31;
            this.image(enabled && finish < -g.fireDuration+.03 ?colors[k]:'slot_empty',tx(k),ty,g.trayArt.size);
            this.image('plate_'+(enabled?colors[k]:'empty'),tx(k),ty-132,97,106);
            if(!enabled || (firing && shot>=(this.groups[k].length-1)*g.fireInterval))allOccupied=false;
            this.cannon(k,tx(k),ty-142,age-g.appearDelay,shot,finish+this.returnBonus);
        }
        let collectingGems=false;
        // Draw moving gems last so their flight is never occluded by stationary ones.
        for(let pass=0;pass<2;pass++) for(let k=0;k<2;k++){
            const key='Block_'+colors[k], group=this.groups[k], sx=tx(k);
            const filled=firing||won||this.phase==='confirm'||k<this.active;
            for(let j=0;j<group.length;j++){
                const slot=filled?group.length-1-j:j;
                const [px,py]=this.trayCell(sx,slot);
                if(!filled){
                    const [x,y]=this.cell(group[j]);
                    const age=this.busy&&(k===this.active||this.blueAt>=0)?t-(k?Math.max(0,this.blueAt):0)-j*g.collectInterval:-1;
                    if(age>=0 && age<g.collectDuration)collectingGems=true;
                    const p=clamp(age/g.collectDuration);
                    if(p===0 && !pass) this.image(key,x,y,u*.94);
                    if(p===1 && !pass) this.image(key,px,py,g.trayGem+2*(1-clamp((age-g.collectDuration)/.12)));
                    if(p>0&&p<1&&pass){
                        const arc=Math.sin(Math.PI*p);
                        c.save();c.translate(x+(px-x)*p+(k?1:-1)*arc*32,y+(py-y)*p*p-arc*22);
                        c.rotate((k?1:-1)*arc*.25);
                        this.image(key,0,0,g.trayGem+(u*.94-g.trayGem)*(1-p*p)+arc*5);c.restore();
                    }
                    continue;
                }
                const age=shot-j*g.fireInterval;
                if(!won && (!firing||age<0)){
                    if(!pass) this.image(key,px,py,g.trayGem);continue;
                }
                const [dx,dy]=this.cell(this.targets[k][j]);
                const hit=age-g.fireDuration;
                if(won||hit>=0){
                    if(pass) continue;
                    const pop=won?0:1-clamp(hit/.19);
                    const wave=Math.abs(Math.hypot(dx-l.boardX,dy-l.top-u*4)-420*(finish-g.waveDelay));
                    const sweep=finish>g.waveDelay?1-clamp(wave/95):0;
                    this.image(key+'_Collapsed',dx,dy-sweep*8,u*(.79+.2*pop+.17*sweep));
                    if(pop>0||sweep>0){
                        const f=Math.max(pop,sweep*.8);
                        this.glow(dx,dy,43*f,k?'#c3ffffaa':'#fff8aabb');
                        this.sparkle(dx+10,dy-8,22*f);
                        this.sparkle(dx-17,dy+16,10*f);
                    }
                } else if(pass){
                    const p=age/g.fireDuration,dist=Math.hypot(dx-sx,ty-142-dy);
                    const angle=Math.atan2(dx-sx,ty-142-dy);
                    const travel=39+p*(dist-39),tail=Math.min(travel-34,235);
                    c.save();c.translate(sx,ty-142);c.rotate(angle);c.translate(0,-travel);
                    const streak=c.createLinearGradient(0,0,0,tail);
                    streak.addColorStop(0,'white');streak.addColorStop(.28,k?'#c1ffffef':'#fff8c0ef');streak.addColorStop(1,'#ffffff00');
                    c.fillStyle=streak;c.beginPath();c.moveTo(-8,0);c.lineTo(8,0);c.lineTo(0,tail);c.fill();
                    this.glow(0,0,38,k?'#c4ffff88':'#fff28088');
                    this.image(key,0,0,u*.89);c.restore();
                }
            }
        }
        this.updateDange(allOccupied,collectingGems,firing && finish<0);
        if(!this.busy && this.hintReady && (this.phase==='gold'||this.phase==='blue')) this.hint();
        this.hud();
        if(!this.ended && this.praiseAge<this.praiseDuration) this.drawPraise(this.praiseAge);
    }

    // Show the solution, then reveal the authored arrangement without mutating it.
    private drawOpening(){
        const c=this.ctx,b=this.board,l=this.layout,g=this.cfg;
        const cols=b?.data.width??g.columns,rows=this.openingRows,u=b?.unit??l.cell;
        const left=b?.left??(l.boardX-cols*u/2),top=b?.top??l.top;
        const goal=b?.goal??([] as number[]).concat(...this.grid),center=top+rows*u/2,t=this.opening;
        const zoom=Math.max(1,Math.min(1.1,.98*l.width/((cols+1.2)*u),(l.trayY-225-center)*2/((rows+1.2)*u)));
        const scale=1+(zoom-1)*(1-clamp(t/Math.min(.9,.05*rows+.2)))**2;
        const color=(n:number)=>n<10?'0'+n:String(n);
        const smooth=(a:number)=>clamp(a)**2*(3-2*clamp(a));
        for(let k=0,n=b?.trays.length??2;k<n;k++){
            const x=l.baseX+(k-(n-1)/2)*164*this.trayScale;
            this.image('slot_empty',x,l.trayY,g.trayArt.size*this.trayScale);
            this.image('plate_empty',x,l.trayY-132,97,106);
        }
        c.save();c.translate(l.boardX,center);c.scale(scale,scale);c.translate(-l.boardX,-center);
        if(b){
            const {sx,sy,tx,ty}=this.boardTransform;
            const {base,dx,dy}=this.getBoardCache(b);
            c.drawImage(base,(dx-tx)/sx,(dy-ty)/sy,base.width/sx,base.height/sy);
        } else {
            c.save();c.beginPath();
            goal.forEach((id,i)=>{
                if(!id)return;
                const x=left+(i%cols+.5)*u,y=top+(Math.floor(i/cols)+.5)*u,pad=u/2+13;
                c.moveTo(x-pad+12,y-pad);c.arcTo(x+pad,y-pad,x+pad,y+pad,12);
                c.arcTo(x+pad,y+pad,x-pad,y+pad,12);c.arcTo(x-pad,y+pad,x-pad,y-pad,12);
                c.arcTo(x-pad,y-pad,x+pad,y-pad,12);c.closePath();
            });
            c.shadowOffsetY=7;c.shadowBlur=9;c.shadowColor='#273055aa';c.fillStyle='#fffdf5';c.fill();c.restore();
            goal.forEach((id,i)=>{
                if(id)this.image('Tile_'+color(id),left+(i%cols+.5)*u,top+(Math.floor(i/cols)+.5)*u,u+.5);
            });
        }
        goal.forEach((id,i)=>{
            if(!id)return;
            const col=i%cols,row=Math.floor(i/cols),x=left+(col+.5)*u,y=top+(row+.5)*u;
            const age=t-(rows-1-row)*this.openingDelay;
            const grass=b?.grass.has(i);
            if(age<0){if(!grass)this.image('Block_'+color(id)+'_Collapsed',x,y,u*.79);return;}
            const gem=b?b.gems[i]:this.levels[0].jewel[row][col];
            const a=age-col*Math.min(.035,.04/Math.max(1,cols-1));
            if(!gem||a<=0)return;
            const dy=y-u*.62*(1-smooth((a-.075)/.175)),size=u*(gem===id&&!grass ? .79 : .93)*smooth(a/.16);
            if(b?.hidden.has(i))this.mark.draw('idle',0,x,dy,size/140);
            else if(grass)this.drawGrass(gem,x,dy,u*smooth(a/.16));
            else this.image('Block_'+color(gem)+(gem===id?'_Collapsed':''),x,dy,size);
            if(a<.5){
                const f=Math.sin(Math.PI*a/.5);
                c.save();c.beginPath();c.rect(x-size/2,dy-size/2,size,size);c.clip();
                c.globalAlpha=f*.58;c.fillStyle='white';c.translate(x+(a*4-1)*size,dy);c.rotate(.55);
                c.fillRect(-size*.11,-size,size*.22,size*2);c.restore();
            }
        });
        if(b)for(const sheet of this.sheets)sheet.draw(c,b,t);
        c.restore();
    }

    // leaf_b 原宽 162。每种颜色每帧只绘制一次，插槽钻石保持与普通钻石相同的正方形尺寸。
    private drawGrass(id:number,x:number,y:number,u:number,lit=false){
        // 发光和普通插槽分开缓存，避免同色宝石互相影响。
        const key=lit?-id:id;
        const base=162;
        let frame=this.grassFrames.get(key);
        if(!frame){
            const canvas=document.createElement('canvas');
            canvas.width=canvas.height=208;
            let icon:ConstructorParameters<typeof Rig>[5];
            if(id){
                const block=this.images['Block_'+(id<10?'0':'')+id] as HTMLImageElement;
                const image=document.createElement('canvas');
                image.width=image.height=block.width;
                image.getContext('2d')!.drawImage(block,0,0,image.width,image.height);
                icon={slot:'gem',image,scale:base*.93/(image.width*this.grassScale),x:0,y:0};
            }
            const rig=new Rig(canvas.getContext('2d')!,this.grassSource,this.images.leaf,'',true,icon);
            frame={rig,canvas,time:-1,gem:lit?icon?.image:undefined};
            this.grassFrames.set(key,frame);
        }
        const {canvas,rig}=frame;
        if(frame.time!==this.grassClock){
            if(frame.gem){
                const ctx=frame.gem.getContext('2d')!,w=frame.gem.width;
                ctx.clearRect(0,0,w,w);
                ctx.drawImage(this.images['Block_'+(id<10?'0':'')+id],0,0,w,w);
                this.drawDiamondLight(ctx,w/2,w/2,w);
            }
            canvas.getContext('2d')!.clearRect(0,0,canvas.width,canvas.height);
            rig.draw('idle',this.grassClock,canvas.width/2,canvas.height/2,1,0,0,true);
            frame.time=this.grassClock;
        }
        const size=u*canvas.width*this.grassScale/base;
        this.ctx.save();
        this.ctx.beginPath();
        this.ctx.rect(x-u/2,y-u/2,u,u);
        this.ctx.clip();
        this.ctx.drawImage(canvas,x-size/2,y-size/2,size,size);
        this.ctx.restore();
    }

    // 底板在开场缩放前生成，正常游戏继续复用。留出轮廓和阴影的空间。
    private createBoardCache(b:ColorStage){
        const {sx,sy,tx,ty}=this.boardTransform,u=b.unit;
        // 缓存与主画布使用同一像素网格，避免合成时再次插值。
        const dx=Math.floor((b.left-12)*sx+tx)-32,dy=Math.floor((b.top-12)*sy+ty)-32;
        const base=document.createElement('canvas'),gems=document.createElement('canvas');
        base.width=gems.width=Math.ceil((b.data.width*u+24)*sx)+66;
        base.height=gems.height=Math.ceil((b.data.height*u+24)*sy)+66;
        const c=base.getContext('2d')!,gc=gems.getContext('2d')!;
        for(const layer of [c,gc]){
            layer.setTransform(sx,0,0,sy,tx-dx,ty-dy);
            layer.imageSmoothingQuality='high';
        }
        // Single outline around occupied cells only, including the concave heart.
        c.save(); c.beginPath();
        b.goal.forEach((id,i)=>{
            if(!id) return;
            const [x,y]=b.cell(i), pad=u*.5+9;
            c.moveTo(x-pad+12,y-pad);
            c.arcTo(x+pad,y-pad,x+pad,y+pad,12);
            c.arcTo(x+pad,y+pad,x-pad,y+pad,12);
            c.arcTo(x-pad,y+pad,x-pad,y-pad,12);
            c.arcTo(x-pad,y-pad,x+pad,y-pad,12);c.closePath();
        });
        c.shadowOffsetY=7;c.shadowBlur=9;c.shadowColor='#273055aa';c.fillStyle='#fffdf5';c.fill();c.restore();
        b.goal.forEach((id,i)=>{
            if(!id)return;
            const [cx,cy]=b.cell(i),size=u+.5;
            c.drawImage(this.images['Tile_'+(id<10?'0':'')+id],cx-size/2,cy-size/2,size,size);
        });
        return {base,gems,gc,dx,dy,
            ids:new Uint8Array(b.goal.length),dynamic:[] as number[],dirty:true,wave:false};
    }

    private getBoardCache(b:ColorStage){
        return this.boardCache??(this.boardCache=this.createBoardCache(b));
    }

    // 只在取走、落位或进入波浪时同步。按整数像素清除，避免透明边缘残留。
    private updateBoardGems(b:ColorStage,cache:ReturnType<DiamondRound['createBoardCache']>,wave:boolean){
        const {gc,ids,dynamic}=cache,u=b.unit,{sx,sy,tx,ty}=this.boardTransform;
        dynamic.length=0;
        b.goal.forEach((goal,i)=>{
            if(!goal)return;
            const gem=b.gems[i],matched=gem===goal;
            const live=b.grass.has(i)||b.hidden.has(i)||this.grassExits.has(i)||(matched&&wave);
            if(live)dynamic.push(i);
            const id=live?0:gem;
            if(ids[i]===id)return;
            const [x,y]=b.cell(i);
            if(ids[i]){
                const left=Math.round((x-u/2)*sx+tx-cache.dx),top=Math.round((y-u/2)*sy+ty-cache.dy);
                const right=Math.round((x+u/2)*sx+tx-cache.dx),bottom=Math.round((y+u/2)*sy+ty-cache.dy);
                gc.save();gc.resetTransform();
                gc.clearRect(left,top,right-left,bottom-top);
                gc.restore();
            }
            ids[i]=id;
            if(!id)return;
            const key='Block_'+(id<10?'0':'')+id+(matched?'_Collapsed':'');
            const size=u*(matched ? .79 : .93);
            gc.drawImage(this.images[key],x-size/2,y-size/2,size,size);
        });
        cache.wave=wave;
        cache.dirty=false;
    }

    private drawStage(b:ColorStage){
        const c=this.ctx,t=this.time,g=this.cfg,u=b.unit,ty=this.layout.trayY;
        const finish=this.busy&&b.complete?t-b.lastHit:-1;
        const color=(id:number)=>id<10?'0'+id:String(id);
        const seat=(idx:number,hit:number)=>{
            const [x,y]=b.cell(idx),key=color(b.goal[idx]);
            const pop=1-clamp(hit/.19);
            const wave=finish>g.waveDelay?1-clamp(Math.abs(Math.hypot(x-this.layout.boardX,y-this.boardCenter)-420*(finish-g.waveDelay))/95):0;
            if(this.currentId>=5 && finish>g.waveDelay){
                if(wave>0)this.lifted.add(idx);
                else if(this.lifted.delete(idx))this.feedback=40;
            }
            this.image('Block_'+key+'_Collapsed',x,y-wave*7,u*(.79+pop*.21+wave*.16));
            const f=Math.max(wave,pop);
            if(f>0){
                this.glow(x,y,u*.66*f,'#ffffffa0');
                this.sparkle(x+6,y-4,u*.38*f);
            }
        };
        const cache=this.getBoardCache(b);
        const wave=finish>g.waveDelay;
        if(cache.dirty || cache.wave!==wave)this.updateBoardGems(b,cache,wave);
        c.save();c.resetTransform();
        c.drawImage(cache.base,cache.dx,cache.dy);
        c.drawImage(cache.gems,cache.dx,cache.dy);
        c.restore();
        for(const i of this.litDiamonds){
            if(!b.grass.has(i) && !b.hidden.has(i) && b.gems[i] && b.gems[i]!==b.goal[i]){
                const [x,y]=b.cell(i);
                this.drawDiamondLight(c,x,y,u*.93);
            }
        }
        for(const i of cache.dynamic){
            const [x,y]=b.cell(i),id=b.goal[i];
            if(b.grass.has(i)){
                this.drawGrass(b.gems[i],x,y,u,this.litDiamonds.has(i));
                continue;
            }
            const exit=this.grassExits.get(i);
            if(exit){
                const elapsed=this.grassClock-exit.depart;
                const age=elapsed-g.freePlay.grassExitDelay;
                if(age<0){
                    this.drawGrass(elapsed<0?exit.gem:0,x,y,u);
                }else{
                    if(!exit.rig){
                        exit.rig=new Rig(c,this.grassSource,this.images.leaf,'',true);
                        if(exit.sound)this.sound.play('grass_break');
                    }
                    c.save();c.beginPath();c.rect(x-u/2,y-u/2,u,u);c.clip();
                    exit.rig.draw('out',age,x,y,u*this.grassScale/162);
                    c.restore();
                    if(age>=exit.rig.duration)this.grassExits.delete(i);
                }
            }
            if(b.hidden.has(i)){
                this.mark.draw('idle',0,x,y,u*.95/140);
            } else if(b.gems[i]===id) seat(i,1);
            else if(b.gems[i]){
                this.image('Block_'+color(b.gems[i]),x,y,u*.93);
                if(this.litDiamonds.has(i))this.drawDiamondLight(c,x,y,u*.93);
            }
        }
        for(const reveal of b.revealed)if(t-reveal.at<.2){
            const [x,y]=b.cell(reveal.cell);
            this.mark.draw('out',t-reveal.at,x,y,u*.95/140);
        }
        for(const sheet of this.sheets)sheet.draw(c,b);
        for(const cover of b.glass){
            if(!cover.left||cover.parents.some(k=>b.glass[k].left>0))continue;
            const r=cover.rect,w=r.width*u,h=r.height*u;
            const x=b.left+(r.x+r.width/2)*u,y=b.top+(r.y+r.height/2)*u;
            // 两张原图的圆角范围不同。蒙版内缩 2px，九宫格切线与外框对齐。
            const inset=2,corner=Math.min(22,u*.55,w/2+inset,h/2+inset);
            c.save();c.globalAlpha=.70;
            this.sliced('GlassCover_Frost_261218',x,y,w,h,36,corner-inset);
            c.restore();
            this.sliced('img_bolizhao_kuang',x,y,w+2*inset,h+2*inset,52,corner);
            const size=Math.min(46,w*.45,h*.8);
            this.glassLabel(x,y-h/2-2,size,cover.left,r.color);
        }
        const sx=(k:number)=>this.layout.baseX+(k-(b.trays.length-1)/2)*164*this.trayScale;
        let allOccupied=b.trays.length>0;
        let cannonFiring=false;
        let collectingGems=false;
        for(let k=0;k<b.trays.length;k++){
            const v=b.trays[k], x=sx(k),key=color(v.id);
            const inbound=v.incoming.length;
            const amount=v.stock+inbound;
            const collecting=inbound>0 && !v.stock;
            const appear=collecting?t-v.incoming[0].at-g.collectDuration-g.appearDelay:2;
            const arrived=inbound?b.arrived(t,v):0;
            const clock=b.clock(t),shot=clock-v.start,n=v.targets.length;
            let fired=0;while(fired<n&&clock>=v.times[fired])fired++;
            const end=n?b.clock(t+this.returnBonus)-v.times[n-1]-b.flight:-1;
            // 从起手瞄准到最后一发落位，连发间隔也属于同一轮发射。
            const aiming=n>0 && clock>=v.start-b.timing.prime;
            if(aiming && end<0)cannonFiring=true;
            const exiting=n===amount && n>0 && end>=0;
            const visible=!!v.id && appear>=0;
            // 预约中的炮塔尚未出现，最后一发射出后也不再占用。
            if(!visible || fired>=amount)allOccupied=false;
            this.image(visible && fired<amount?key:'slot_empty',x,ty,g.trayArt.size*this.trayScale);
            this.image('plate_'+(visible && (!exiting||end<.35)?key:'empty'),x,ty-132,97,106);
            if(visible){
                const rig=this.skins[v.id];
                const pose=(name:string,clock:number,angle=0,loop=false)=>
                    rig.draw(name,clock,x,ty-142,g.cannonScale,angle,g.cannonPivot,loop);
                if(aiming && end<.16){
                    const j=Math.min(n-1,fired);
                    const [dx,dy]=b.cell(v.targets[j]);
                    const angle=Math.atan2(dx-x,ty-142-dy)*clamp(1+shot/b.timing.prime)*(1-clamp(end/.16));
                    if(exiting) pose('xiaoshi',end,angle);
                    else if(end>=0) pose(k%2?'c_look_left':'c_look_right',t,angle,true);
                    else if(shot<0) pose('fashe_first',.833*(1+shot/b.timing.prime),angle);
                    else pose('fashe',((shot/b.timing.interval+.5)%1)*2/3,angle);
                } else if(exiting) pose('xiaoshi',end);
                else if(appear<1) pose('chuxian',appear);
                else pose(k%2?'c_look_left':'c_look_right',t,0,true);
            }
            const size=g.trayGem*this.trayScale;
            const shown=Math.min(g.trayColumns*g.trayRows,v.stock+arrived-fired);
            for(let j=0;j<shown;j++){
                const [px,py]=this.trayCell(x,j);
                this.image('Block_'+key,px,py,size);
            }
            if(inbound) v.incoming.forEach(({cell:idx,at},j)=>{
                const exit=this.grassExits.get(idx);
                if(exit && this.grassClock<exit.depart)return;
                if(t>=at && t<at+g.collectDuration)collectingGems=true;
                const p=clamp((t-at)/g.collectDuration);
                if(p>=1) return;
                const [x0,y0]=b.cell(idx),[px,py]=this.trayCell(x,v.stock+j);
                const arc=Math.sin(p*Math.PI);
                c.save();c.translate(x0+(px-x0)*p,y0+(py-y0)*p*p-arc*23);
                c.rotate(.32*arc);this.image('Block_'+key,0,0,(1-p*p)*(u*.93-size)+size);c.restore();
            });
            for(let j=0;j<fired;j++){
                const age=clock-v.times[j],idx=v.targets[j];
                if(age>=b.flight){seat(idx,age-b.flight);continue;}
                const [dx,dy]=b.cell(idx),dist=Math.hypot(dx-x,ty-142-dy);
                const travel=39+(dist-39)*age/b.flight;
                c.save();c.translate(x,ty-142);c.rotate(Math.atan2(dx-x,ty-142-dy));c.translate(0,-travel);
                const len=Math.min(200,travel-34), streak=c.createLinearGradient(0,0,0,len);
                streak.addColorStop(0,'white');streak.addColorStop(1,'#ffffff00');
                c.fillStyle=streak;c.beginPath();c.moveTo(-7,0);c.lineTo(7,0);c.lineTo(0,len);c.fill();
                this.image('Block_'+key,0,0,u*.91);c.restore();
            }
        }
        if(!this.ended && this.praiseAge<this.praiseDuration) this.drawPraise(this.praiseAge);
        this.updateDange(allOccupied,collectingGems,cannonFiring);
        if(!this.busy && this.phase==='play'){
            const index=b.hintIndex();
            if(index>=0 && this.hintReady){
                const [x,y]=b.cell(index);
                const radius=u*(.51+.045*Math.sin(t*6));
                c.save();c.beginPath();c.arc(x,y,radius,0,2*Math.PI);
                c.strokeStyle='#fff';c.lineWidth=Math.max(2,u*.075);c.stroke();c.restore();
                this.hand.draw('point',t,x,y,Math.min(.49,u*.016),0,0,true);
            }
        }
    }

    private drawPraise(t:number){
        const name=this.praiseNames[this.praiseTier];
        if(name) this.praise.draw(name,t,360,this.board?this.board.top+15:this.layout.top+48,.51);
    }

    private hint(){
        const c=this.ctx,l=this.layout,u=l.cell,x=l.boardX-u*2.5,y=l.top;
        const b=this.active===1, pulse=(1+Math.cos(this.time*5))*.5;
        c.save();c.translate(x,y);c.scale(u,u);
        c.beginPath();c.moveTo(b?5:0,0);c.lineTo(3,0);c.lineTo(3,4);c.lineTo(2,4);
        c.lineTo(2,8);c.lineTo(b?5:0,8);c.closePath();
        c.shadowColor='#182a37a0';c.shadowBlur=9;
        c.lineJoin='round';c.lineWidth=.15;c.strokeStyle='#195336';c.stroke();
        c.strokeStyle='#71fa38';c.lineWidth=.08+pulse*.026;c.stroke();c.restore();
        const hx=x+2.38*u,hy=y+(b?4.42:3.47)*u;
        this.hand.draw('point',this.time,hx,hy,.57,0,0,true);
    }

    private glassLabel(x:number,y:number,size:number,count:number,id:number){
        const key='glassLabel_'+id;
        if(!this.images[key]){
            const source=this.images.GlassCover_Label_261218 as HTMLImageElement;
            const canvas=document.createElement('canvas');
            canvas.width=source.width;
            canvas.height=source.height;
            const tint=canvas.getContext('2d')!;
            tint.drawImage(source,0,0);
            const rgb=glassColors[id] ?? 0xFFFFFF;
            const red=(rgb>>16)/255,green=((rgb>>8)&255)/255,blue=(rgb&255)/255;
            const pixels=tint.getImageData(0,0,canvas.width,canvas.height);
            const data=pixels.data;
            for(let i=0;i<data.length;i+=4){
                data[i]*=red;
                data[i+1]*=green;
                data[i+2]*=blue;
            }
            tint.putImageData(pixels,0,0);
            this.images[key]=canvas;
        }
        const text=String(count),fontSize=size*.59,c=this.ctx;
        c.font='900 '+fontSize+'px "PingFang SC",sans-serif';
        const width=c.measureText(text).width;
        const plateWidth=size*2+40+width-c.measureText('88').width;
        const plateHeight=size*.9;
        this.sliced(key,x,y,plateWidth,plateHeight,36,plateHeight*36/84);
        this.image('Block_'+(id<10?'0':'')+id,x-(width+size*.12)/2,y,size*.74);
        this.label(text,x+size*.43,y,fontSize,'white','#273760');
    }

    // Nine-slice with equal corner scales. Snap shared edges to texture pixels.
    private sliced(key:string,x:number,y:number,w:number,h:number,edge:number,cap:number){
        const c=this.ctx,im=this.images[key] as HTMLImageElement;
        const sw=im.width,sh=im.height;
        const m=c.getTransform(),r=Math.min(cap,w/2,h/2);
        const xs=[0,edge,sw-edge,sw],ys=[0,edge,sh-edge,sh];
        const dx=[0,r,w-r,w].map(v=>Math.round((x-w/2+v)*m.a+m.e));
        const dy=[0,r,h-r,h].map(v=>Math.round((y-h/2+v)*m.d+m.f));
        c.save();c.resetTransform();
        for(let j=0;j<3;j++) for(let i=0;i<3;i++){
            const dw=dx[i+1]-dx[i],dh=dy[j+1]-dy[j];
            if(dw>0 && dh>0) c.drawImage(im,xs[i],ys[j],xs[i+1]-xs[i],ys[j+1]-ys[j],dx[i],dy[j],dw,dh);
        }
        c.restore();
    }

    private endLayout(download:boolean){
        const center=(view.getVisibleSize().height/2-this.oy)/this.scale;
        const gap=Math.min(1.15,this.layout.height/1280);
        const y=center+(download ? 0 : 80);
        return {icon:y-214*gap,title:y-46*gap,caption:y+52*gap,
            action:y+204*gap};
    }

    private hud(){
        const ui=PlayableUI.instance!;
        const l=this.layout,c=this.ctx,x=l.hudX;
        if(this.ended){
            const download=ui.hasDownload;
            const pos=this.endLayout(download);
            const stuck=this.phase==='lost';
            const status=stuck?ui.fullText.read():this.order.length===1?ui.completeText.read():ui.allText.read().replace('{n}',String(this.order.length));
            c.save();
            c.fillStyle='#101c49df';
            c.fillRect(-this.ox/this.scale,-this.oy/this.scale,l.width+2*this.ox/this.scale,view.getVisibleSize().height/this.scale);
            this.image('diamond_end_icon',x,pos.icon,196);
            this.label('Diamond Go',x,pos.title,59,'#ffe873','#54247e');
            this.label(status,x,pos.caption,32,'white','#283869',580);
            if(download){
                c.translate(x,pos.action);
                c.scale(this.endButtonScale,this.endButtonScale);
                this.sliced('diamond_end_green',0,0,384,112,68,34);
                this.label(ui.installText.read(),0,-2,38,'white','#267017',336);
            }
            c.restore();
            return;
        }
        if(this.busy || this.phase==='play') return;
        const btn=this.phase==='confirm';
        c.save();c.translate(this.shake*15*Math.sin(64*this.time),0);
        const height=btn?183:101;
        this.sliced('com_img_toast_bg',x,l.top-194+height/2,574,height,76,46);
        const msg=btn?ui.matchText.read():this.active?ui.moreText.read():ui.revealText.read();
        this.label(msg,x,l.top-144,26,'#85432a','',510);
        if(btn){
            this.sliced('com_btn_green_h174',x,l.top-70,226,80,52,24);
            this.label(ui.confirmText.read(),x,l.top-71,26,'#fff','#367919',188);
        }
        c.restore();
    }
}
