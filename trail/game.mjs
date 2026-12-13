import {randomBytes, randomInt} from 'node:crypto';

const dayKey = new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Helsinki',year:'numeric',month:'2-digit',day:'2-digit'});
const idPattern=/^[a-z0-9-]{1,48}$/;
const devicePattern=/^[a-f0-9]{32}$/;
const tokenPattern=/^[a-f0-9]{48}$/;
const fail=(status,message)=>Object.assign(new Error(message),{status});
export const emptyState=day=>({day, sessions:{}, visited:{}, gifts:{}});
export function createGame(graph,{cap=10, odds=10, now=()=>new Date(), roll=()=>randomInt(40000), load, save}) {
  const nodes=new Map(graph.nodes.map(n=>[n.id,n]));
  const edges=new Map(graph.edges.flatMap(e=>[[e.a+':'+e.b,e],[e.b+':'+e.a,e]]));
  let state=load()??emptyState(dayKey.format(now()));
  const day=()=>dayKey.format(now());
  const current=()=>state.day===day()?state:emptyState(day());
  function update(work) {
    const next=structuredClone(current()); const result=work(next);
    save(next); state=next; return result;
  }
  function checkpointSteps(path) {
    const legs=[]; let first=0, meters=0;
    for(let i=1;i<path.length;i++){
      const a=nodes.get(path[i-1]),b=nodes.get(path[i]),c=nodes.get(path[i+1]);
      meters+=edges.get(a.id+':'+b.id).meters;
      if(c){
        const dx=b.x-a.x,dy=b.y-a.y,ex=c.x-b.x,ey=c.y-b.y;
        const cross=dx*ey-dy*ex, dot=dx*ex+dy*ey;
        if(Math.abs(Math.atan2(cross,dot))<Math.PI/8) continue;
      }
      legs.push({from:path[first],checkpoint:b.id,points:path.slice(first,i+1),meters});
      first=i; meters=0;
    }
    return legs;
  }
  const remaining=s=>Math.max(0,cap-Object.keys(s.gifts).length);
  const liveOdds=s=>cap>0?Math.floor(odds*remaining(s)/cap):0;
  function view(s,t,j,replayed=false){
    return {token:t,destination:j.to,marker:j.index===0?j.start:j.legs[j.index-1].checkpoint,
      index:j.index,total:j.legs.length,next:j.legs[j.index]??null,
      stamp:j.history[j.index-1]??null,complete:j.index===j.legs.length,
      gift:s.gifts[j.player]??null,remaining:remaining(s), odds:liveOdds(s), denominator:40000, day:s.day,replayed};
  }
  function session(s,token,player){
    if(typeof token!=='string'||!tokenPattern.test(token)||s.sessions[token]?.player!==player)throw fail(404,'This trail ended. Scan a starting sign to begin another.');
    return s.sessions[token];
  }
  return {
    pool() { const s=current();return {day:s.day,remaining:remaining(s),cap,odds:liveOdds(s),denominator:40000}; },
    start({player,start,to,path,entry}) {
      if(typeof player!=='string'||!devicePattern.test(player)||!Array.isArray(path)||path.length<2||path.length>nodes.size||
        !['gate','stall'].includes(nodes.get(start)?.kind)||nodes.get(to)?.kind!=='stall'||
        entry!==start||path[0]!==start||path.at(-1)!==to||new Set(path).size!==path.length||
        path.some((id,i)=>typeof id!=='string'||!idPattern.test(id)||!nodes.has(id)||(i&&!edges.has(path[i-1]+':'+id))))
        throw fail(400,'Scan a valid starting sign and choose a different stall.');
      const legs=checkpointSteps(path);
      return update(s=>{
        // An identical retry (such as a lost HTTP response) resumes the same walk.
        const match=Object.entries(s.sessions).find(([,j])=>j.player===player&&j.start===start&&j.to===to&&j.index===0);
        if(match) return view(s,...match);
        for(const [key,j] of Object.entries(s.sessions))if(j.player===player)delete s.sessions[key];
        if(Object.keys(s.sessions).length>=2000)throw fail(503,'Trail is busy. Please try again later.');
        const token=randomBytes(24).toString('hex');
        const j={player,start,to,legs,index:0,history:[]};s.sessions[token]=j;
        return view(s,token,j);
      });
    },
    resume({token,player}) {const s=current();return view(s,token,session(s,token,player));},
    scan({token,checkpoint,index,player}) {
      const s=current(), j=session(s,token,player);
      if(!Number.isInteger(index)||typeof checkpoint!=='string'||!idPattern.test(checkpoint))throw fail(400,'Invalid checkpoint scan.');
      if(index<j.index&&j.legs[index]?.checkpoint===checkpoint)return view(s,token,j,true);
      if(index!==j.index||j.legs[index]?.checkpoint!==checkpoint)throw fail(409,'That’s not the next checkpoint. Follow the revealed footsteps.');
      return update(next=>{
        const walk=session(next,token,player), seen=next.visited[player]??=[];
        const eligible=!seen.includes(checkpoint)&&!next.gifts[player]&&liveOdds(next)>0;
        if(!seen.includes(checkpoint)) seen.push(checkpoint);
        const win=eligible&&roll()<liveOdds(next);
        if(win)next.gifts[player]={name:'Secret snowflake badge',code:randomBytes(5).toString('hex').toUpperCase()};
        walk.history.push({checkpoint,won:win});
        walk.index++;
        return view(next,token,walk);
      });
    }
  };
}
