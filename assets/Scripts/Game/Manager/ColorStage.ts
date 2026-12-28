import { PlayableGameConfig } from '../Config/PlayableGameConfig';

export interface StageData {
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

    constructor(readonly data:StageData) {
        const {width,height,grid,jewel,colorboxnum}=data;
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

    selectable(i:number){return !this.hidden.has(i) && (this.ice.get(i)||0)<=this.placed && this.gems[i]>0 && this.gems[i]!==this.goal[i];}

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
            this.gems[j]=0;
            for(const k of this.adjacent[j]){
                if((k%width===j%width||Math.floor(k/width)===Math.floor(j/width))&&
                    this.gems[k]&&(this.ice.get(k)||0)<=this.placed&&this.hidden.delete(k))this.revealed.push({cell:k,at:now});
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
            const available=(j:number)=>this.goal[j]===v.id&&!this.gems[j]&&!reserved.has(j)&&(this.ice.get(j)||0)<=this.placed;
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
        this.complete=this.placed+scheduled===this.count && !this.hidden.size &&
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
        if(this.plan.length){
            const expected=this.plan.shift();
            if(picked!==expected && !this.solves(this.plan))this.plan=[];
        }
        this.stuck=!this.complete&&(!this.gems.some((id,i)=>this.selectable(i)&&this.available(id))||this.deadlock());
    }

    // The live board is never mutated during planning. Share only immutable geometry.
    private preview():ColorStage {
        return Object.assign(Object.create(ColorStage.prototype),this,{
            gems:this.gems.slice(),hidden:new Set(this.hidden),remaining:new Map(this.remaining),
            trays:this.trays.map(v=>({...v,targets:[],times:[],incoming:[]})),revealed:[],finishes:[],batch:[],held:null,
            plan:[],search:null
        });
    }

    private plan:number[]=[];
    private search:Generator<void,number[],unknown>|null=null;

    private solves(path:number[]){
        const b=this.preview();
        for(const j of path){
            if(b.complete || !b.pick(...b.cell(j)))return false;
            b.commit();
        }
        return b.complete && b.gems.every((v,i)=>v===b.goal[i]);
    }

    guide(id:number){
        const route:Record<number,number[]>={"2":[96,121,50,80,28,87],"3":[17,53,100,58,107,20],"4":[309,136,130,202,209,137,170,312,201,213,31,186,92,282,65,331],"5":[451,313,336,115,416,209,147,257,328,192,125,155,34,376,480,346,394,169,119,280,277],"6":[408,140,276,220,346,72,120,218,261,269,67,56,295,14,538,226,148,167,401,493,327,157,35,380],"7":[52,76,117,135,68,162,129,6],"8":[319,206,424,278,29,110,150,219,100,292,352,267,162,46,386,164,263,173,166,158],"9":[498,372,400,444,424,180,164,98,349,255,130,76,240,336,481,413,241,437,49,480,303,312,514,535],"10":[656,295,472,382,450,440,313,148,282,318,156,390,233,71,491,679,292,434,459,182,212,44,465,599,607],"11":[404,147,294,224,363,71,123,393,32,213,396,86,193,181,287,413,271,68,125],"12":[520,366,395,305,477,116,158,363,407,161,385,460,59,44,377,546,443,557,204,233,96,84,297,220],"13":[630,484,314,498,333,191,416,232,507,88,589,403,342,339,133,515,645,288,472,12,577,457,445,660,211,523,438,477,242],"14":[147,67,156,42,70,58,50,221,178,10,170,165,22,61,97,158,211,106],"15":[451,741,426,609,824,485,825,318,464,433,473,730,448,644,753,560,807,191,18,798,865,910,683,327,255,814,534,497,731,14,872,726,366,282,386,303,288,880,311,521,574,535,898,352,925],"16":[104,189,115,107,96,111,48],"17":[472,109,222,67,290,366,84,507,306,209,334,181,188,259,331,488,509,102,435,291,313,245,432,9,267,549],"18":[626,583,537,503,294,519,48,512,41,545,395,288,403,413,213,263,331,359,408,563,632,580,489,152,324],"19":[351,120,116,102,216,161,111,152,76,343,230,309,73,317,364,290,414,279,155,198,140,8,320],"20":[87,222,266,163,304,479,188,601,264,152,29,534,94,208,614,227,544,341,471,450,359,379,543,463,3,590,605,488,410,47,553,483,258,504,199,218]};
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

    hintIndex(){
        if(this.held||this.complete||this.stuck)return -1;
        if(!this.plan.length){
            if(!this.search)this.search=this.recover();
            const deadline=performance.now()+2;
            do{
                const result=this.search.next();
                if(result.done){this.plan=result.value;break;}
            }while(performance.now()<deadline);
        }
        return this.plan.length?this.plan[0]:-1;
    }
}
