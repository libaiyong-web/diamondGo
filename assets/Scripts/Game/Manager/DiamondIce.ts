import type { ColorStage } from './ColorStage';

type Point={x:number,y:number};
type Region={count:number,cells:Point[]};
const sat=(x:number)=>Math.min(1,Math.max(0,x));

// Cache a continuous ice sheet. Shards clip the same UVs, not 16 copies of the texture.
export class DiamondIce {
    private sheet=document.createElement('canvas');
    private x:number;
    private y:number;
    private w:number;
    private h:number;
    private anchor:Point={x:0,y:0};
    private shards:{path:Path2D,x:number,y:number,speed:number,spin:number,angle:number}[]=[];
    private age=-1;
    private lastTick=10;
    private count:number;
    private sounded=false;

    constructor(private region:Region,texture:CanvasImageSource){
        const cells=region.cells;
        this.count=region.count;
        this.x=Math.min(...cells.map(p=>p.x));this.y=Math.min(...cells.map(p=>p.y));
        const w=this.w=Math.max(...cells.map(p=>p.x))-this.x+1;
        const h=this.h=Math.max(...cells.map(p=>p.y))-this.y+1;
        const has=(x:number,y:number)=>cells.some(p=>p.x===x+this.x&&p.y===y+this.y);
        // Largest filled rectangle, breaking ties by width, top, left.
        let area=0,span=0;
        for(let a=0;a<h;a++){
            const ok=Array(w).fill(true);
            for(let b=a;b<h;b++)for(let i=0,run=0;i<w;i++){
                ok[i]=ok[i]&&has(i,b);
                run=ok[i]?run+1:0;
                const size=run*(b-a+1);
                if(size>area||size===area&&run>span){
                    area=size;span=run;this.anchor={x:i+1-run/2,y:(a+b+1)/2};
                }
            }
        }
        const px=Math.ceil(768/Math.max(w,h));
        this.sheet.width=w*px;this.sheet.height=h*px;
        const c=this.sheet.getContext('2d')!;
        c.scale(px,px);
        const shape=new Path2D();
        for(const p of cells){
            const x=p.x-this.x,y=p.y-this.y;
            shape.rect(x,y,1,1);
        }
        c.clip(shape);c.drawImage(texture,0,0,w,h);
        const rim=new Path2D();
        for(const p of cells){
            const x=p.x-this.x,y=p.y-this.y;
            for(const [dx,dy] of [[0,-1],[0,1],[-1,0],[1,0]]){
                if(has(x+dx,y+dy))continue;
                const cx=x+.5+dx/2,cy=y+.5+dy/2;
                rim.moveTo(cx-dy/2,cy-dx/2);rim.lineTo(cx+dy/2,cy+dx/2);
            }
        }
        c.lineCap='round';
        for(const [width,color] of [[.32,'#1575ab66'],[.19,'#28599588'],[.105,'#befaffbb'],[.04,'#3976be']] as const){
            c.strokeStyle=color;c.lineWidth=width;c.stroke(rim);
        }
        // Two samples per Voronoi seed; keep the one furthest from existing seeds.
        let seed=9137;
        const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
        const seeds:Point[]=[];
        for(let i=0;i<16;i++){
            const sample=()=>{
                const p=cells[Math.floor(random()*cells.length)];
                return {x:p.x-this.x+random(),y:p.y-this.y+random()};
            };
            const a=sample(),b=sample();
            const distance=(p:Point)=>Math.min(...seeds.map(s=>Math.hypot(p.x-s.x,p.y-s.y)));
            seeds.push(distance(a)>=distance(b)?a:b);
        }
        for(const a of seeds){
            let poly=[{x:0,y:0},{x:w,y:0},{x:w,y:h},{x:0,y:h}];
            for(const b of seeds){
                if(a===b)continue;
                const side=(p:Point)=>(a.x-b.x)*(2*p.x-a.x-b.x)+(a.y-b.y)*(2*p.y-a.y-b.y);
                const next:Point[]=[];
                let prev=poly[poly.length-1];
                for(const p of poly){
                    const u=side(prev),v=side(p);
                    if((u>=0)!==(v>=0))next.push({x:prev.x+(p.x-prev.x)*u/(u-v),y:prev.y+(p.y-prev.y)*u/(u-v)});
                    if(v>=0)next.push(p);
                    prev=p;
                }
                poly=next;
            }
            const path=new Path2D();
            poly.forEach((p,i)=>i?path.lineTo(p.x,p.y):path.moveTo(p.x,p.y));path.closePath();
            this.shards.push({path,...a,angle:Math.atan2(a.y-h/2,a.x-w/2)+random()*.2-.1,
                speed:.45+random()*.35,spin:(random()<.5?-1:1)*(70+70*random())*Math.PI/180});
        }
    }

    tick(dt:number,count:number,delay:number){
        this.lastTick+=dt;
        if(this.count!==count){this.count=count;this.lastTick=0;}
        if(count>0)return false;
        this.age=this.age<0?0:this.age+dt;
        if(!this.sounded&&this.age>=delay){this.sounded=true;return true;}
        return false;
    }

    draw(c:CanvasRenderingContext2D,b:ColorStage,opening?:number){
        const elapsed=this.age-b.timing.breakDelay;
        if(elapsed>=1.04)return;
        const u=b.unit,w=this.w,h=this.h;
        c.save();c.translate(b.left+this.x*u,b.top+this.y*u);c.scale(u,u);
        const grow=(row:number)=>{
            if(opening===undefined)return 1;
            const age=opening-(b.data.height-1-row)*Math.min(.05,1/b.data.height);
            const t=sat(age/.15)-1;
            return age<.15?1.2*(1+2.70158*t*t*t+1.70158*t*t):1+.2*(1-sat((age-.15)/.1))**2;
        };
        if(elapsed<0){
            if(opening===undefined)c.drawImage(this.sheet,0,0,w,h);
            else for(const p of this.region.cells){
                const x=p.x-this.x,y=p.y-this.y,s=grow(p.y),px=this.sheet.width/w;
                if(s>0)c.drawImage(this.sheet,x*px,y*px,px,px,x+.5-s/2,y+.5-s/2,s,s);
            }
            const t=this.lastTick,scale=grow(this.y+Math.floor(this.anchor.y))*(1+.35*(t<.04?1-(1-t/.04)**2:(1-sat((t-.04)/.04))**2));
            if(scale>0){
                c.translate(this.anchor.x,this.anchor.y);c.scale(scale,scale);
                c.font='900 1.18px Arial';c.lineJoin='round';c.lineWidth=.14;
                c.strokeStyle='#195791';c.fillStyle='white';c.textAlign='center';c.textBaseline='middle';
                c.strokeText(String(this.count),0,0);c.fillText(String(this.count),0,0);
            }
        }else{
            const t=Math.max(0,elapsed-.04),s=sat(elapsed/.04),size=Math.hypot(w,h);
            const travel=(1-Math.exp(-.4*t))/.4,fall=10.5*(t-travel)/.4;
            c.globalAlpha=1-sat((t-.8)/.2);
            for(const v of this.shards){
                const d=size*(.012*s*s*(3-2*s)+travel*v.speed);
                c.save();c.translate(v.x+Math.cos(v.angle)*d,v.y+Math.sin(v.angle)*d+fall*size);
                c.rotate(v.spin*t);c.translate(-v.x,-v.y);c.clip(v.path);
                c.drawImage(this.sheet,0,0,w,h);
                if(s<1){c.globalCompositeOperation='screen';c.globalAlpha=Math.sin(s*Math.PI)*.48;c.drawImage(this.sheet,0,0,w,h);}
                c.restore();
            }
        }
        c.restore();
    }
}
