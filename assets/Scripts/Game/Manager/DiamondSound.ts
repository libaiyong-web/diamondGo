import { JsonAsset, resources } from 'cc';
import { GameAudioManager } from './GameAudioManager';

export class DiamondSound {
    private ctx?: AudioContext;
    private bank: Record<string,AudioBuffer>={};
    private active=new Set<AudioBufferSourceNode>();
    private paused=false;
    private unlocked=false;
    private counter=0;
    private group=0;
    private placed=0;
    private won=false;
    private failedAt=-1;
    private nextPraiseAt = 0;
    private voice?:AudioBufferSourceNode;
    private unlock=()=>{
        if(!this.ctx || document.hidden) return;
        this.unlocked=true;
        this.ctx.resume().catch(()=>{});
    };
    private visibility=()=>{
        if(document.hidden) this.stop();
        else if(this.unlocked) this.unlock();
    };
    constructor(){
        const AC=window.AudioContext||(window as any).webkitAudioContext;
        if(!AC)return;
        const ctx:AudioContext=this.ctx=new AC();
        window.addEventListener('pointerdown',this.unlock,true);
        window.addEventListener('touchend',this.unlock,true);
        document.addEventListener('visibilitychange',this.visibility);
        resources.load('08_Audio/DiamondSfx',JsonAsset,(err,asset)=>{
            if(err){console.warn('DiamondSfx',err);return;}
            if(!this.ctx)return;
            const clips = asset.json as Record<string,string>;
            for(const name of Object.keys(clips)){
                const str = clips[name];
                const bytes=Uint8Array.from(atob(str),c=>c.charCodeAt(0));
                ctx.decodeAudioData(bytes.buffer,buf=>{if(this.ctx)this.bank[name]=buf;},
                    ()=>console.warn('SFX decode failed',name));
            }
        });
    }
    private stop(){
        this.active.forEach(s=>s.stop());this.active.clear();this.voice=undefined;
    }
    dispose(){
        window.removeEventListener('pointerdown',this.unlock,true);
        window.removeEventListener('touchend',this.unlock,true);
        document.removeEventListener('visibilitychange',this.visibility);
        this.stop();this.ctx?.close();this.ctx=undefined;
    }
    play(name:string,volume=.65,delay=0){
        const ctx=this.ctx,buf=this.bank[name];
        if(!ctx||!buf||!this.unlocked||this.paused||document.hidden||GameAudioManager.instance?.isMuted)return;
        const s=ctx.createBufferSource(),gain=ctx.createGain();
        s.buffer=buf;gain.gain.value=volume;
        s.connect(gain);gain.connect(ctx.destination);
        s.onended=()=>{this.active.delete(s);s.disconnect();gain.disconnect();if(this.voice===s)this.voice=undefined;};
        this.active.add(s);s.start(ctx.currentTime+delay);return s;
    }
    begin(){
        this.stop();this.paused=false;this.won=false;
        this.failedAt=-1;this.counter=0;this.action();
    }
    pause(value:boolean){
        this.paused=value;if(value)this.stop();else this.play('ui_click_01');
    }
    tick(dt:number){
        if(GameAudioManager.instance?.isMuted && this.active.size)this.stop();
        if(this.failedAt>=0 && (this.failedAt-=dt)<=0){this.failedAt=-1;this.play('level_failed');}
    }
    action(){this.group=0;this.placed=0;}
    update(arrivals:number,hits:number){
        let offset=0;
        while(this.group<arrivals){
            this.group++;
            if(this.counter++%2===0)this.play('fall_hit_01',.26,offset++*.018);
        }
        offset=0;
        while(this.placed<hits){this.placed++;this.play('diamond_place_correct',.21,offset++*.009);}
    }
    praise(tier:number): boolean {
        const now = performance.now();
        if (now < this.nextPraiseAt) return false;
        this.voice?.stop();
        const voice=['good','great','perfect','excellent','fantasic','unbelievelble'][tier];
        this.voice=this.play('ingame_'+voice,.83);
        if (!this.voice) return false;
        this.nextPraiseAt = now + 3000;
        return true;
    }
    fail(){this.failedAt=.1;}
    win(){
        if(this.won)return;
        this.won=true;this.play('level_pass_fresh',.36);
    }
    confetti(){
        this.play('ingame_level_complete',.32);
    }
}
