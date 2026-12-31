import { PlayableGameConfig } from '../Config/PlayableGameConfig';

interface Cover {color:number;count:number;x:number;y:number;width:number;height:number}
export interface StageData {
    difficulty?:number;
    item02?:{covers:Cover[]};
    item04?:{main:{x:number;y:number}[]};
    item01?:{x:number;y:number}[];
    item03?:{count:number;cells:{x:number;y:number}[]}[];
    width:number; height:number; colorboxnum:number; jewel:number[][]; grid:number[][];
}

export interface Tray {
    id:number;
    stock:number;
    incoming:{cell:number;at:number}[];
    targets:number[];
    start:number;
    times:number[];
}

// Release 1.0.0: eight-neighbor collection, four-neighbor reveal.
export class ColorStage {
    readonly hidden=new Set<number>();
    readonly ice=new Map<number,number>();
    readonly goal:number[]=[];
    readonly gems:number[]=[];
    readonly trays:Tray[]=[];
    readonly count:number;
    readonly unit:number;
    top:number;
    readonly left:number;
    readonly cfg=PlayableGameConfig.instance.diamond;
    readonly timing=this.cfg.freePlay;
    batch:number[]=[];
    held:Tray|null=null;
    duration=0;
    lastHit=0;
    complete=false;
    placed=0;
    readonly remaining=new Map<number,number>();
    readonly finishes:{id:number;at:number}[]=[];
    stuck=false;

    grass=new Set<number>();
    glass:{rect:Cover;cells:Set<number>;parents:number[];left:number}[]=[];
    private blocked(i:number){
        return (this.ice.get(i)||0)>this.placed||this.glass.some(g=>g.left>0&&g.cells.has(i));
    }
    // Each hit reduces all matching exposed covers simultaneously, never a nested layer too.
    private lowerGlass(i:number){
        const active=this.glass.filter(g=>g.left>0&&g.rect.color===this.goal[i]&&!g.cells.has(i)&&
            !g.parents.some(k=>this.glass[k].left>0));
        for(const g of active)g.left--;
        return active.some(g=>!g.left);
    }
    private impacts:{at:number;i:number}[]=[];
    private resolved=0;
    settleGlass(t:number){
        let broken=false;
        while(this.resolved<this.impacts.length&&this.impacts[this.resolved].at<=t)
            broken=this.lowerGlass(this.impacts[this.resolved++].i)||broken;
        return broken;
    }
    constructor(readonly data:StageData) {
        const {width,height,grid,jewel,colorboxnum}=data;
        for(const p of data.item04?.main||[])this.grass.add(p.y*width+p.x);
        for(const rect of data.item02?.covers||[]){
            const cells=new Set<number>();
            for(let y=rect.y;y<rect.y+rect.height;y++)for(let x=rect.x;x<rect.x+rect.width;x++)
                if(grid[y][x])cells.add(y*width+x);
            this.glass.push({rect,cells,parents:[],left:rect.count});
        }
        for(const g of this.glass)this.glass.forEach((other,k)=>{
            if(g!==other&&Array.from(g.cells).every(i=>other.cells.has(i)))g.parents.push(k);
        });
        for(const p of data.item01||[]) this.hidden.add(p.y*width+p.x);
        for(const group of data.item03||[]) for(const p of group.cells)
            this.ice.set(p.y*width+p.x,group.count);
        for(let i=0;i<width*height;i++){
            const row=Math.floor(i/width),col=i%width,near:number[]=[];
            for(let y=Math.max(0,row-1);y<=Math.min(height-1,row+1);y++)
                for(let x=Math.max(0,col-1);x<=Math.min(width-1,col+1);x++)
                    if(y*width+x!==i)near.push(y*width+x);
            this.adjacent.push(near);
        }
        this.unit=Math.min(this.timing.width/width,this.timing.height/height);
        this.left=this.cfg.portrait.boardX-width*this.unit/2;
        this.top=this.timing.center-height*this.unit/2;
        for(let r=0;r<height;r++){
            this.goal.push(...grid[r]);
            this.gems.push(...jewel[r]);
        }
        this.goal.forEach((id,i)=>{
            if(id && this.gems[i]!==id) this.remaining.set(id,(this.remaining.get(id)||0)+1);
        });
        this.count=this.gems.filter((v,i)=>v && v!==this.goal[i]).length;
        for(let i=0;i<colorboxnum;i++) this.trays.push({id:0,stock:0,incoming:[],targets:[],times:[],start:0});
    }

    cell(i:number):[number,number]{
        return [this.left+(i%this.data.width+.5)*this.unit,
            this.top+(Math.floor(i/this.data.width)+.5)*this.unit];
    }

    selectable(i:number){return !this.hidden.has(i) && !this.blocked(i) && this.gems[i]>0 && (this.gems[i]!==this.goal[i]||this.grass.has(i));}

    readonly capacity=this.cfg.trayRows*this.cfg.trayColumns;
    available(id:number){
        return this.trays.find(v=>v.id===id && v.stock+v.incoming.length<this.capacity)||this.trays.find(v=>!v.id);
    }

    private targetGroups=new Map<number,number[]>();
    readonly flight=.24;
    revealed:{cell:number;at:number}[]=[];

    private accelerateAt=Infinity;
    clock(t:number){
        return t+Math.max(0,t-this.accelerateAt)*(this.timing.finishRate-1);
    }
    private real(t:number){
        return t-Math.max(0,t-this.accelerateAt)*(1-1/this.timing.finishRate);
    }
    depart(j:number){
        const t=this.timing;
        if(!j)return 0;
        if(j===1)return t.prepare;
        return t.prepare+t.hold+j*Math.min(t.gap,(t.maxDelay-t.prepare-t.hold)/(this.batch.length-1));
    }
    arrived(time:number,tray?:Tray){
        let n=0;
        for(const v of this.trays)if(!tray||tray===v)
            for(const gem of v.incoming)if(time>=gem.at+this.cfg.collectDuration)n++;
        return n;
    }
    private readonly adjacent:number[][]=[];
    private connected(origin:number,accept:(j:number)=>boolean){
        const seen=new Set([origin]),out:number[]=[];
        let layer=[origin];
        while(layer.length){
            const next:number[]=[];
            for(const i of layer.sort((a,b)=>a-b)){
                out.push(i);
                for(const j of this.adjacent[i])if(!seen.has(j)&&accept(j)){
                    next.push(j);seen.add(j);
                }
            }
            layer=next;
        }
        return out;
    }

    // FillByBase: take the touched base first, then pack whole adjacent groups.
    private candidates(origin:number,limit:number){
        const matches=(j:number)=>this.gems[j]===this.gems[origin]&&this.selectable(j);
        const group=(i:number)=>this.connected(i,j=>matches(j)&&this.goal[i]===this.goal[j]);
        const picked=group(origin);
        if(picked.length>limit)return this.selectLocal(picked,limit);
        const seen=new Set(picked),groups:number[][]=[];
        let at=0;
        while(picked.length<limit){
            while(at<picked.length)for(const j of this.adjacent[picked[at++]]){
                if(seen.has(j)||!matches(j))continue;
                const part=group(j);
                part.forEach(k=>seen.add(k));groups.push(part);
            }
            if(!groups.length)break;
            const room=limit-picked.length,last:number[][]=[];
            let best=0;
            for(const part of groups){
                for(let n=room;n>=part.length;n--){
                    if(last[n]||(n!==part.length&&!last[n-part.length]))continue;
                    last[n]=part;best=Math.max(best,n);
                }
                if(best===room)break;
            }
            if(!best){picked.push(...groups[0].slice(0,room));break;}
            const chosen:number[][]=[];
            for(let n=best;n;n-=last[n].length)chosen.unshift(last[n]);
            for(const part of chosen){picked.push(...part);groups.splice(groups.indexOf(part),1);}
        }
        return picked;
    }

    // Only oversized single-base components reach this selector in FillByBase.
    private selectLocal(cells:number[],limit:number){
        const root=cells[0],w=this.data.width,inside=new Set(cells);
        const edges=new Map(cells.map(i=>[i,this.adjacent[i].filter(j=>inside.has(j))] as const));
        const order=[root],dist:number[]=[],parent:number[]=[];
        dist[root]=0;
        for(const i of order)for(const j of edges.get(i)!)if(dist[j]===undefined){
            parent[j]=i;dist[j]=dist[i]+1;order.push(j);
        }
        const radius=dist[order[limit-1]]+1;
        const scope=order.filter(i=>dist[i]<=radius);
        const near=(i:number)=>Math.max(Math.abs(i%w-root%w),Math.abs(Math.floor(i/w)-Math.floor(root/w)));
        const flood=(i:number,seen:Set<number>,max=Infinity)=>{
            const q=[i];seen.add(i);
            for(const a of q)for(const j of edges.get(a)!)if(!seen.has(j)){
                seen.add(j);q.push(j);if(q.length>max)return [];
            }
            return q;
        };
        const scored=new Set<string>(),branches=new Set<string>();
        let best=new Set<number>(),score:number[]=[];
        const consider=(seed:number[],dx=0,dy=0)=>{
            const selected=new Set(seed),front=new Set<number>();
            const project=(i:number)=>dx*(i%w)+dy*Math.floor(i/w);
            const expand=(i:number)=>{for(const j of edges.get(i)!)if(dist[j]<=radius&&!selected.has(j))front.add(j);};
            seed.forEach(expand);
            while(selected.size<limit){
                let top=-1;
                for(const i of front)if(top<0||(project(top)-project(i)||dist[i]-dist[top]||near(i)-near(top)||i-top)<0)top=i;
                if(top<0)return;
                selected.add(top);front.delete(top);expand(top);
            }
            const key=Array.from(selected).sort((a,b)=>a-b).join(',');
            if(scored.has(key))return;
            scored.add(key);
            const seen=new Set(selected),s=[0,0,0,0,-limit,0,0,0,0];
            for(const i of selected){
                s[6]+=near(i);
                for(const j of edges.get(i)!)if(j>i&&selected.has(j))s[7]--;
            }
            for(const i of cells)if(!seen.has(i)){
                const n=flood(i,seen).length;
                if(n<3)s[0]++;
                if(n===1)s[1]++;
                if(n===limit+1||n===limit+2)s[2]++;
                if(n<limit){s[3]++;s[4]=Math.max(s[4],-n);}
                s[5]++;s[8]+=Math.ceil(n/limit);
            }
            const diff=s.findIndex((v,i)=>v!==score[i]);
            if(!score.length||(diff>=0&&s[diff]<score[diff])){best=selected;score=s;}
        };
        consider([root]);
        for(let y=-1;y<=1;y++)for(let x=-1;x<=1;x++)if(x||y)consider([root],x,y);
        for(const i of scope.slice(0,24)){
            for(const j of [i].concat(edges.get(i)!)){
                if(branches.size>=15)break;
                const branch=flood(j,new Set<number>(i===j?[]:[i]),5);
                if(!branch.length||branch.some(k=>dist[k]>radius))continue;
                const seed=new Set([root]);
                for(let k of branch)while(!seed.has(k)){seed.add(k);k=parent[k];}
                if(seed.size<2||seed.size>limit)continue;
                const key=Array.from(seed).sort((a,b)=>a-b).join(',');
                if(!branches.has(key)){branches.add(key);consider(Array.from(seed));}
            }
        }
        return this.connected(root,j=>best.has(j));
    }

    // Can any occupied tray be emptied, even if all barriers were removed?
    private lockedByColor(extra?:Tray,batch:number[]=[]){
        const colors=Array.from(new Set(this.trays.map(v=>v.id)));
        const slots=this.trays.map(v=>({c:colors.indexOf(v.id),n:v.stock+(v===extra?batch.length:0)}));
        const empty=colors.map(()=>0),blocked=colors.map(()=>colors.map(()=>0));
        this.goal.forEach((g,i)=>{
            const a=colors.indexOf(g);
            if(a<0)return;
            const id=batch.indexOf(i)>=0?0:this.gems[i],b=colors.indexOf(id);
            if(!id)empty[a]++;
            else if(b>=0&&a!==b)blocked[a][b]++;
        });
        const can=empty.map((v,i)=>v>0||slots.some(t=>t.c===i&&t.n<this.capacity));
        for(let pass=0;pass<colors.length;pass++)blocked.forEach((row,i)=>{
            if(row.some((n,j)=>n&&can[j]))can[i]=true;
        });
        let denied=0;
        for(let mask=1;mask<1<<colors.length;mask++){
            const group=slots.filter(t=>mask&(1<<t.c));
            let need=group.reduce((v,t)=>v+t.n,0);
            blocked.forEach((row,i)=>{
                if(!(mask&(1<<i)))return;
                need-=empty[i];row.forEach((v,j)=>{if(can[j]&&!(mask&(1<<j)))need-=v;});
            });
            if(need>(group.length-1)*this.capacity)denied|=mask;
        }
        return slots.every(t=>(denied&(1<<t.c))||empty[t.c]+blocked[t.c].reduce((n,v,j)=>n+(can[j]?v:0),0)<t.n);
    }
    private deadlock(){
        if(this.trays.some(v=>!v.id))return false;
        if(this.glass.some(g=>g.left)||this.grass.size)return false;
        if(this.lockedByColor())return true;
        if(this.hidden.size||this.ice.size||this.goal.length>1024)return false;
        const batches=new Set<string>();
        let origins=0,work=0;
        for(let x=0;x<this.data.width;x++)for(let i=x;i<this.goal.length;i+=this.data.width){
            const tray=this.available(this.gems[i]);
            if(!tray||!this.selectable(i))continue;
            if(++origins>64)return false;
            const batch=this.candidates(i,this.capacity-tray.stock);
            if((work+=batch.length)>4096)return false;
            const key=batch.sort((a,b)=>a-b).join(',');
            if(batches.has(key))continue;
            batches.add(key);
            if(batches.size>32||!this.lockedByColor(tray,batch))return false;
        }
        return batches.size>0;
    }

    pick(x:number,y:number,now=0){
        const {width,height}=this.data;
        const col=Math.floor((x-this.left)/this.unit), row=Math.floor((y-this.top)/this.unit);
        const i=row*width+col;
        if(col<0||col>=width||row<0||row>=height||!this.selectable(i)) return false;
        const id=this.gems[i];
        const tray=this.available(id);
        if(!tray || this.complete || this.stuck)return false;
        const continuing=!!this.held;
        if(continuing)this.plan=[];
        this.held=tray; tray.id=id;
        this.batch=this.candidates(i,this.capacity-tray.stock-tray.incoming.length);
        for(let j=0;j<this.batch.length;j++)tray.incoming.push({cell:this.batch[j],at:now+this.depart(j)});
        for(const j of this.batch){
            this.grass.delete(j);this.gems[j]=0;
            for(const k of this.adjacent[j]){
                if((k%width===j%width||Math.floor(k/width)===Math.floor(j/width))&&
                    this.gems[k]&&!this.blocked(k)&&this.hidden.delete(k))this.revealed.push({cell:k,at:now});
            }
        }
        const t=this.timing;
        const supply=this.cfg.collectDuration+t.settle;
        const collected=Math.max(continuing?this.lastHit:0,now+this.depart(this.batch.length-1)+supply);
        this.accelerateAt=this.gems.every((id,j)=>!id||id===this.goal[j]) ? collected : Infinity;
        this.lastHit=collected;this.duration=continuing?Math.max(this.duration,collected):collected;
        let scheduled=0;
        const reserved=new Set<number>(),ready=new Map<number,number>();
        const stock=(v:Tray)=>v.stock+v.incoming.length;
        // Older shots retain their destination and launch clock across taps.
        for(const v of this.trays)if(v.times.length){
            for(const j of v.targets)reserved.add(j);
            ready.set(v.id,Math.max(ready.get(v.id)||0,v.times[v.times.length-1]+this.flight));
        }
        const previous=this.targetGroups;
        this.targetGroups=new Map(previous);
        for(const v of this.trays.slice().sort((a,b)=>stock(a)-stock(b))){
            if(!v.id)continue;
            const available=(j:number)=>this.goal[j]===v.id&&!this.gems[j]&&!reserved.has(j)&&!this.blocked(j);
            let group=(previous.get(v.id)||[]).filter(available);
            let next=Math.max(ready.get(v.id)||0,now+(v.stock?0:supply))+t.prime;
            const arrivals=v.incoming.map(g=>g.at).sort((a,b)=>a-b);
            while(v.targets.length<stock(v)){
                if(!group.length){
                    const origin=this.goal.findIndex((_,j)=>available(j));
                    if(origin<0)break;
                    group=this.connected(origin,available).sort((a,b)=>a-b);
                    this.targetGroups.set(v.id,group);
                    if(v.times.length)next=Math.max(next,v.times[v.times.length-1]+this.flight+.06);
                }
                const j=group.shift()!;
                if(v.targets.length>=v.stock)next=Math.max(next,arrivals[v.targets.length-v.stock]+supply);
                reserved.add(j);v.targets.push(j);v.times.push(next);next+=t.interval;
            }
            if(!v.targets.length)continue;
            v.start=v.times[0];
            const last=v.times[v.times.length-1];
            ready.set(v.id,Math.max(ready.get(v.id)||0,last+this.flight));
            const hit=this.real(last+this.flight);
            this.lastHit=Math.max(this.lastHit,hit);
            this.duration=Math.max(this.duration,hit+(v.targets.length===stock(v) ? .52 : .16));
            scheduled+=v.targets.length;
        }
        if(this.glass.length){
            this.impacts=[];
            for(const v of this.trays)v.targets.forEach((i,k)=>this.impacts.push({i,at:this.real(v.times[k]+this.flight)}));
            this.impacts.sort((a,b)=>a.at-b.at);
        }
        const impacts:number[]=[];
        for(const v of this.trays)for(const time of v.times)impacts.push(this.real(time+this.flight));
        impacts.sort((a,b)=>a-b);
        for(const ice of this.data.item03||[]){
            const at=impacts[ice.count-this.placed-1];
            if(at!==undefined)this.duration=Math.max(this.duration,at+t.iceClear);
        }
        // Multiple cannons of one color share a single completion event.
        this.finishes.length=0;
        for(const [color,left] of this.remaining){
            const shots=this.trays.filter(v=>v.id===color&&v.targets.length);
            if(left && shots.reduce((n,v)=>n+v.targets.length,0)===left){
                const at=Math.max(...shots.map(v=>this.real(v.times[v.times.length-1]+this.flight)));
                this.finishes.push({id:color,at});
            }
        }
        this.finishes.sort((a,b)=>a.at-b.at);
        this.complete=this.placed+scheduled===this.count && !this.grass.size && !this.glass.some(g=>g.left) && !this.hidden.size &&
            this.trays.every(v=>stock(v)===v.targets.length) &&
            this.goal.every((id,j)=>!id||this.gems[j]===id||reserved.has(j)) &&
            (this.data.item03||[]).every(v=>v.count<=this.placed+scheduled);
        if(this.complete) this.duration=this.lastHit+this.cfg.settleTime;
        return true;
    }

    landed(tray:Tray,time:number) {
        const now=this.clock(time);
        let n=0;
        while(n<tray.times.length&&now>=tray.times[n]+this.flight)n++;
        return n;
    }

    commit(){
        this.settleGlass(Infinity);this.resolved=0;this.impacts=[];

        for(const v of this.trays){
            for(const i of v.targets) this.gems[i]=this.goal[i];
            if(v.targets.length) this.remaining.set(v.id,this.remaining.get(v.id)!-v.targets.length);
            v.stock+=v.incoming.length-v.targets.length;v.incoming=[];
            this.placed+=v.targets.length;
            if(!v.stock) v.id=0;
            v.targets=[];v.times=[];
        }
        const picked=this.batch[0];
        this.held=null;this.revealed=[];this.batch=[];this.finishes.length=0;
        this.search=null;
        this.cachedHint=null;
        if(this.plan.length){
            const expected=this.plan.shift();
            if(picked!==expected && !this.solves(this.plan))this.plan=[];
        }
        this.stuck=!this.complete&&(!this.gems.some((id,i)=>this.selectable(i)&&this.available(id))||this.deadlock());
    }

    // The live board is never mutated during planning. Share only immutable geometry.
    private preview():ColorStage {
        return Object.assign(Object.create(ColorStage.prototype),this,{
            grass:new Set(this.grass),glass:this.glass.map(g=>({...g})),impacts:[],resolved:0,
            gems:this.gems.slice(),hidden:new Set(this.hidden),remaining:new Map(this.remaining),
            trays:this.trays.map(v=>({...v,targets:[],times:[],incoming:[]})),revealed:[],finishes:[],batch:[],held:null,
            plan:[],search:null,cachedHint:null
        });
    }

    private plan:number[]=[];
    private cachedHint:number|null=null;
    private search:Generator<void,number,unknown>|null=null;

    private solves(path:number[]){
        const b=this.preview();
        for(const j of path){
            if(b.complete || !b.pick(...b.cell(j)))return false;
            b.commit();
        }
        return b.complete && b.gems.every((v,i)=>v===b.goal[i]);
    }

    guide(id:number){
        const route:Record<number,number[]>={"2":[96,121,50,80,28,87],"3":[17,53,100,58,107,20],"4":[309,136,130,202,209,137,170,312,201,213,31,186,92,282,65,331],"5":[451,313,336,115,416,209,147,257,328,192,125,155,34,376,480,346,394,169,119,280,277],"6":[408,140,276,220,346,72,120,218,261,269,67,56,295,14,538,226,148,167,401,493,327,157,35,380],"7":[52,76,117,135,68,162,129,6],"8":[319,206,424,278,29,110,150,219,100,292,352,267,162,46,386,164,263,173,166,158],"9":[498,372,400,444,424,180,164,98,349,255,130,76,240,336,481,413,241,437,49,480,303,312,514,535],"10":[656,295,472,382,450,440,313,148,282,318,156,390,233,71,491,679,292,434,459,182,212,44,465,599,607],"11":[404,147,294,224,363,71,123,393,32,213,396,86,193,181,287,413,271,68,125],"12":[520,366,395,305,477,116,158,363,407,161,385,460,59,44,377,546,443,557,204,233,96,84,297,220],"13":[630,484,314,498,333,191,416,232,507,88,589,403,342,339,133,515,645,288,472,12,577,457,445,660,211,523,438,477,242],"14":[147,67,156,42,70,58,50,221,178,10,170,165,22,61,97,158,211,106],"15":[451,741,426,609,824,485,825,318,464,433,473,730,448,644,753,560,807,191,18,798,865,910,683,327,255,814,534,497,731,14,872,726,366,282,386,303,288,880,311,521,574,535,898,352,925],"16":[104,189,115,107,96,111,48],"17":[472,109,222,67,290,366,84,507,306,209,334,181,188,259,331,488,509,102,435,291,313,245,432,9,267,549],"18":[626,583,537,503,294,519,48,512,41,545,395,288,403,413,213,263,331,359,408,563,632,580,489,152,324],"19":[351,120,116,102,216,161,111,152,76,343,230,309,73,317,364,290,414,279,155,198,140,8,320],"20":[87,222,266,163,304,479,188,601,264,152,29,534,94,208,614,227,544,341,471,450,359,379,543,463,3,590,605,488,410,47,553,483,258,504,199,218],"21":[403,285,232,219,188,317,106,269,407,30,290,278,125,237,375,33,221,453,446,341,120,254],"22":[620,239,185,227,537,287,270,401,437,423,136,329,432,281,656,262,336,600,384,348,454,188,132],"23":[310,138,311,103,11,227,320,289,76,279,306,178,260,71,77,327,299,173,367],"24":[546,31,165,404,488,274,583,335,501,201,173,424,153,319,511,243,482,475,96,470,485,168,252,348,311,207,473,508,341,164],"25":[924,277,307,345,773,391,256,340,583,418,140,651,823,138,867,640,162,552,957,315,375,518,49,623,513,655,10,110,618,969,827,587,1003,445,365,737,98,207,292,235,284,466,439,423,443,272,124,680],"26":[347,149,252,135,297,228,294,113,124,245,66,242,12,138,162,331],"27":[450,286,136,101,372,162,366,143,145,32,358,193,97,93,170,297,303,27,6,192,288,429],"28":[313,93,213,9,302,35,184,334,99,111,54,181,88,195,262,186,267,62,158,223,340,84,297,187],"29":[659,460,210,475,479,510,443,213,294,373,628,399,354,369,518,293,408,473,270,13,410,683,42,306,230,247,310,44,286,717,328,522],"30":[524,416,259,275,36,204,186,243,157,237,290,388,158,376,174,80,324,255,210,193,330,196,421,435,443,485,218,448,539,293,460,520],"31":[49,19,57,39,103,146,95,141],"32":[353,4,252,250,299,181,373,348,194,26,117,150,171,113,102,142,60,255,300,86,224,220,32,56,71],"33":[774,398,612,316,552,302,380,123,615,627,309,598,308,389,392,741,242,472,217,270,475,173,537,208,445,801,533,82,225,669,319,522,369],"34":[280,8,82,96,200,73,207,61,174,51,177,132,256,196,336,386,103,295,87,292,57,208,309,423],"35":[636,427,313,134,590,190,107,80,519,322,300,51,292,301,344,376,531,439,343,516,444,133,391,410,607,532,661,474,547,341,12,400,451,522,234,599,53,263,247,482],"36":[455,178,326,137,346,173,168,100,336,234,164,264,181,448,260,52,425,288,203,493,189,72,405,364,319],"37":[478,139,280,316,306,86,314,153,250,232,80,39,484,200,210,32,265,197,106,160,285,391,439,371,356,202,323,494,112,492,403,473,466],"38":[124,110,131,225,351,172,91,158,304,14,168,267,287,331,306,276,417,54,239,278,369,117,210,202,405,45,355,195,346],"39":[535,463,114,87,364,8,575,235,151,165,106,328,177,436,123,447,83,421,13,181,278,412,63,355,560,475,431,262,256,343,101,325,459,224,508,153,98,163,446,539],"40":[1301,562,989,961,1154,406,945,819,939,215,402,286,418,487,1082,727,1143,1028,1218,610,1006,628,822,695,136,1189,1077,558,1018,796,1350,954,1023,794,578,732,1425,803,481,678,1161,828,776,1380,1068,965,580,643,1299,496,894,490,60,475,553,1035,230,310,173,1104,259,1314],"41":[624,451,461,285,539,291,254,286,438,300,413,458,197,396,332,416,448,600,589,535,160,309,469,679,107,336,114],"42":[178,8,143,149,219,87,84,218,48,132,202,329,290,176,221,201,227,45,54,105,389,94,86,146,210],"43":[513,16,146,193,505,401,187,382,298,406,374,418,362,287,293,359,534,231,142,245,439,147,348,308,102,471,152,60,512,488,51,452,97,280,447,451],"44":[363,201,62,102,347,107,141,239,161,33,170,83,204,259,330,279,314,127,234,312,135,197,359,381,139,124,81],"45":[582,535,380,138,471,128,179,361,353,321,405,334,261,591,344,354,322,294,28,183,507,412,221,44,165,434,292,213,489,29,415,472,567,528,265,392,258,562],"46":[368,220,258,243,343,264,354,150,122,201,281,280,147,76,72,321,204,131,175,165],"47":[258,244,172,156,280,28,69,109,75,128,113,163,103,282,49,99,195,207],"48":[372,242,177,43,271,206,55,156,113,26,150,125,16,297,352,233,237,187,154,288,301,313,221,367,195],"49":[324,215,235,69,221,273,62,151,247,29,274,159,51,144,124,186,290,233,36,100,207,337,228],"50":[1078,341,522,241,926,533,977,369,817,321,855,53,508,21,631,528,702,713,99,570,1051,195,545,493,670,847,746,409,584,29,1044,1143,471,962,38,1038,1123,768,419,684,580,770,1028,326,871,708,844,1071,424,517,433,786,1005,345,797,1127,204,182,80,7,154,135,759,266,287,75,332,359,792,328,342,164,540,191,991,45,895],"51":[173,84,109,78,89,118,7,134],"52":[310,4,234,92,277,81,337,175,194,42,104,150,125,130,318,191,120,76,100,237,141,262,50,203,293,132,85],"53":[1150,506,832,701,999,781,457,756,793,164,709,878,262,1223,897,375,556,1013,574,653,1069,664,616,470,917,1182,190,488,1091,686,729,1162,689,1204,694,485,948,46,131,809,279,610,228,872,1026,919,276,1186,646,351],"54":[370,4,235,176,303,36,135,386,195,257,104,92,140,77,70,99,165,352,255,261,209,246,217,239,318,46,162,326,268,166],"55":[58,230,53,150,236,97,229,292,155,212,255,327,346,302,447,113,339,29,431,200,414,326,35,429,130,309,183,217,261,190,423,274,396,457],"56":[489,161,512,413,428,349,205,236,282,133,98,448,82,45,212,340,408,99,298,64,260,457,478,256,109,473,481,482,177],"57":[298,170,265,119,253,133,36,18,238,103,255,87,202,50,153,172,117,205,100,290,61,209,233,258,281],"58":[586,393,435,171,524,3,135,101,81,252,232,502,69,623,469,458,600,273,284,12,387,302,142,58,65,190,607,221,447,328,442,368,487,401,592,241,323,409,493,124,52,208,205],"59":[907,762,538,311,715,414,265,156,388,555,195,420,550,436,945,340,396,128,558,454,646,588,637,58,816,810,711,769,949,991,878,854,238,956,582,944,421,837,595,570,629,962,335,50],"60":[751,338,623,396,505,237,517,387,194,101,306,664,262,568,380,556,527,176,43,584,736,238,658,391,159,602,410,450,795,226,722,487,41,402,600,371,582,708,442,145,616,567,269,177,496,558,575,182,481,178,461,669,123,778,776],"61":[464,122,82,105,206,381,136,79,336,39,339,244,354,364,118,320,389,42,461,9,96,216,140,183,134,260,289,285,264,307],"62":[473,310,184,318,277,100,169,146,388,245,366,359,118,268,522,457,386,120,445,319,57,107,13,349,300],"63":[877,13,387,321,785,298,541,631,651,44,793,707,748,762,625,537,678,489,796,192,728,907,485,564,670,466,482,225,886,202,882,428,623,233,480,661,378,616,223,515,556],"64":[453,6,148,144,321,260,152,205,367,49,378,348,281,86,310,404,370,204,372,75,250,215,118,337,298,136,351,202,407,417,345,371,413,342,336,291,307,415,402],"65":[498,160,92,186,393,199,219,130,103,271,473,324,475,468,194,276,466,54,332,36,439,309,374,440,210,64,496,258,476,253,179,414,317,268,84,406],"66":[434,280,468,272,355,301,110,193,126,164,167,338,87,351,55,165,421,174,426,107,168,339,454,150,73,225,138],"67":[474,424,336,163,408,205,202,98,324,53,188,437,231,245,171,264,286,319,365,195,420,279,118,328,449],"68":[737,565,287,314,800,324,571,343,530,261,708,620,328,860,613,432,274,618,21,350,240,805,486,759,451,848,473,101,658,492,127,523,234,581,683,616,464,357,105],"69":[268,181,274,72,176,82,105,326,311,271,335,276,321,129,71,361,381,142,210,173,134,301,327,228,235,92],"70":[1036,22,510,589,943,831,397,213,818,75,765,103,251,968,184,535,690,961,680,654,752,203,639,1033,1088,1086,778,953,876,48,173,275,278,474,441,1040,239,656,912,822,634,283,491,429,529,290,259,730,155,841,527,892,334,186,885,737,342,592,590,271,267,525,810,309,337,623,959,191,262,451,735],"71":[436,303,330,222,395,372,383,231,265,31,366,258,127,9,213,349,153,110,260,414,334,467],"72":[610,253,438,348,36,498,211,370,141,72,537,440,315,541,455,161,550,123,310,11,576,201,401,261,248,281,458,98,529,83,353,311,667,417,260,312,320,165],"73":[482,417,402,387,15,408,373,109,414,223,197,337,410,136,427,372,447,255,229,34,203,358,374,381,217,164,237,458,394,209,192,363,146,415,38,319],"74":[596,186,319,182,402,300,677,96,36,337,477,426,75,413,303,561,369,154,162,392,180,431,291,161,541,595,542],"75":[791,423,91,122,640,95,681,71,422,228,203,73,330,809,221,372,726,365,13,304,233,345,356,223,772,710,752,163,366,138,748,764,632,370],"76":[612,368,403,184,310,95,536,80,526,50,228,254,372,551,154,245,298,563,398,607,234,52,447,25,570,635,294,109,399,285,271,420,261,370,433,426],"77":[373,270,255,257,326,52,225,123,45,144,120,282,59,127,398,233,25,207,118,1,370,177,18,215,391,343],"78":[187,169,252,167,291,54,353,373,319,257,122,63,180,97,242,89,321,99,154,173,163,156,302,261,15,251],"79":[734,238,689,296,323,155,696,548,631,13,694,543,214,41,233,542,483,507,343,602,262,439,596,413,714,501,356,180,633,264,606,437,585,400,709,326,317,512],"80":[686,285,183,473,666,203,699,344,521,393,603,583,318,43,332,419,599,126,18,173,457,531,677,578,477,484,425,652,689,397,619,692,499,493,288],"81":[406,202,206,148,246,119,431,311,123,346,306,254,30,33,393,347,401,117,278,259,271,142,331,317,138,236],"82":[314,121,228,222,30,262,62,212,189,31,397,93,145,290,327,176,45,317,398,24,44,215],"83":[540,196,428,299,491,270,499,202,206,64,260,79,412,187,125,466,477,320,209,327,520,252,353,381,558,344,323,212,386,396,376,350,543,458,435,443,257,306,290],"84":[894,699,484,805,601,603,946,503,712,497,800,721,349,934,516,762,781,382,112,63,593,221,661,811,858,636,320,843,797,67,561,472,278,163,238,375,322,226,461,529,907,560,832,610,351,714],"85":[685,218,393,233,230,107,242,424,509,441,496,364,348,133,379,620,657,283,10,34,276,344,704,609,464,543,630,249,640,638,562,714,545,510,606,205],"86":[354,227,75,244,296,162,293,46,198,25,138,167,344,32,298,124,301,147,173,98,82,85,253,291,309,97],"87":[637,385,293,214,467,248,109,354,453,50,591,422,343,427,191,456,608,279,244,569,625,94,255,163,152,515,657,58,192,290,677,417,605,649,28,133,80,285,35,272,204,571,79,600,33],"88":[740,549,245,442,42,184,260,134,578,300,372,616,545,557,618,319,301,111,131,64,737,214,706,179,432,341,734,385,285,116,290,606,324,703,320,427,511,489,756,769,717,658,542,234,793],"89":[417,94,267,115,9,269,375,191,123,17,363,243,372,440,81,233,248,24,379,342,69,181,218,237,50,276,262,189,127,143,282,406,321,249],"90":[1206,46,859,479,267,336,444,595,1131,88,631,704,840,1023,967,979,713,1086,1268,870,528,919,1012,852,1336,1415,1395,1108,1323,344,842,995,372,566,1038,154,1153,452,1285,1429,265,1201,1062,57,698,1334,240,1026,1068,1036,1135,520,1282,909,1220,312,860,128,1041,1288,626,1270,1151,1091,849,1104,958,600,1322,474,1162,436,1327,126,1078,816,1289],"91":[610,419,457,128,533,294,463,334,195,236,452,455,73,281,517,389,145,76,91,619,320,158,612,432,121,161,545,79,354,108,37,529,286,514,522,502],"92":[370,202,299,281,219,10,162,128,343,110,271,76,126,188,166,255,111,207,171,300],"93":[491,254,304,402,269,148,521,113,92,136,366,343,91,9,441,436,158,411,178,298,228,327,33,219,484,401,451,100,470,131,373,370],"94":[791,40,582,270,681,240,627,490,558,406,705,576,370,44,623,822,349,145,69,73,364,785,566,112,320,478,608,337,758,135,631,443,861,766,420,206,578,561,128,262,255,451,515,888,219,189,303],"95":[151,169,191,266,155,160,142,348,138,339,245,358,326,194,200,280,178,336,252,330,295,78,90,107,260,258,186,43,15,68,76,355,97,61,370],"96":[772,718,602,359,502,17,826,453,592,402,685,488,253,568,601,469,462,701,135,674,728,562,335,749,419,331,615,277,739,393,606,752,512],"97":[812,582,622,253,186,270,502,167,445,412,243,525,460,761,768,697,723,616,12,340,465,599,679,129,345,717,745,165,333,157,606,488,604,192,703,790,731,833,744,133],"98":[443,360,198,374,205,540,175,289,547,207,271,535,279,155,604,516,232,329,579,8,344,428,405,487,214,163,409,596,55,300,179,456,30,508,520,411,352],"99":[517,347,387,278,222,415,252,226,42,156,465,100,127,170,377,358,419,230,498,281,177,242,189,323,247,495,269,65,360,449,432,504,235,506,382,288,420,418],"100":[1312,289,526,1078,172,510,276,1068,1052,313,233,483,725,822,306,678,202,971,461,1318,416,219,1162,400,651,97,468,972,1336,1061,1246,1136,1190,1040,187,383,480,1364,1193,1223,1342,1093,245,327,1141,1181,1151,1121,1233,193,832,178,265,612,292,404,1320,282,720,825,572,1238,394,1218,751,939,79,610,406,18,1208,221,1126,715,349,1209,153,1024,801,764,662,656,567,775,93,876,669,1032,638,817,959,560,918,1097,809,558,660,767,583,639,1350]};
        const path=route[id]||[];
        this.plan=this.solves(path)?path:[];
    }

    // Replan from the actual state after a deviation. Yield between moves to bound frame cost.
    private *recover():Generator<void,number[],unknown>{
        let seed=1931+this.placed;
        const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
        for(let trial=0;trial<120;trial++){
            let current=this.preview();
            const route:number[]=[];
            while(!current.complete && !current.stuck){
                const options:number[]=[];
                current.gems.forEach((id,i)=>{
                    if(current.selectable(i)&&current.available(id))options.push(i);
                });
                if(!options.length)break;
                let best=-Infinity,move=-1,next:ColorStage|null=null;
                const seen=new Set<number>();
                for(let n=0;n<10;n++){
                    const j=options[Math.floor(random()*options.length)];
                    if(seen.has(j))continue;
                    seen.add(j);
                    const q=current.preview();
                    if(!q.pick(...q.cell(j)))continue;
                    q.commit();
                    if(q.stuck)continue;
                    const score=q.placed-current.placed+11*q.trays.filter(v=>!v.id).length+
                        2*(current.hidden.size-q.hidden.size)+random()*(trial%3===0?8:22);
                    if(score>best){best=score;move=j;next=q;}
                }
                yield;
                if(!next)break;
                route.push(move);current=next;
            }
            if(current.complete && current.gems.every((v,i)=>v===current.goal[i]))return route;
            yield;
        }
        return [];
    }

    // 每次棋盘结算后只抽一次，重复颜色的炮塔不增加该颜色的权重。
    private *pickTrayHint(onlyWaiting=true):Generator<void,number,unknown>{
        const colors=new Set<number>();
        for(const v of this.trays)if(v.id && v.stock>0)colors.add(v.id);
        if(onlyWaiting && !colors.size)return -1;

        const choices=new Map<number,number[]>();
        for(let i=0;i<this.goal.length;i++){
            const base=this.goal[i];
            if(onlyWaiting && !colors.has(base))continue;
            if(!this.selectable(i)||!this.available(this.gems[i]))continue;
            if(!choices.has(base))choices.set(base,[]);
            choices.get(base)!.push(i);
        }
        const pool=Array.from(choices.keys());
        let best=-1,bestScore=-Infinity;
        while(pool.length){
            const color=onlyWaiting?pool.splice(Math.floor(Math.random()*pool.length),1)[0]:pool.pop()!;
            const cells=choices.get(color)!;
            // 同色时优先保留已验证的路线，否则试走，排除立即卡死的操作。
            if(cells.includes(this.plan[0]))return this.plan[0];
            const seen=new Set<number>();
            for(const i of cells){
                if(seen.has(i))continue;
                const next=this.preview();
                if(!next.pick(...next.cell(i)))continue;
                // 同一批次只评估一次，优先腾出炮塔，其次选择落位更多的区域。
                for(const j of next.batch)if(this.goal[j]===color)seen.add(j);
                next.commit();
                if(!next.stuck){
                    const free=next.trays.filter(v=>!v.id).length;
                    const score=free*(this.count+1)+next.placed;
                    if(score>bestScore && (free || next.complete || (yield* next.hasSafeMove()))){
                        bestScore=score;
                        best=i;
                    }
                }
                yield;
            }
            if(onlyWaiting && best>=0)return best;
        }
        return best;
    }

    // 满盘时确认下一步仍有可行操作。
    private *hasSafeMove():Generator<void,boolean,unknown>{
        for(let i=0;i<this.gems.length;i++){
            if(!this.selectable(i)||!this.available(this.gems[i]))continue;
            const next=this.preview();
            if(!next.pick(...next.cell(i)))continue;
            next.commit();
            if(!next.stuck)return true;
            yield;
        }
        return false;
    }

    private *findHint():Generator<void,number,unknown>{
        const priority=yield* this.pickTrayHint();
        if(priority>=0)return priority;
        if(!this.plan.length)this.plan=yield* this.recover();
        if(this.plan.length)return this.plan[0];
        // 偏离预设路线后若完整解搜索耗尽，仍尝试给出不会立即卡死的一步。
        return yield* this.pickTrayHint(false);
    }

    hintIndex(){
        if(this.held||this.complete||this.stuck)return -1;
        if(this.cachedHint!==null)return this.cachedHint;
        if(!this.search)this.search=this.findHint();
        const deadline=performance.now()+2;
        do{
            const result=this.search.next();
            if(result.done){
                this.search=null;
                this.cachedHint=result.value;
                return result.value;
            }
        }while(performance.now()<deadline);
        return -1;
    }
}
