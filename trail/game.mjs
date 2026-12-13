import {randomBytes, randomInt} from 'node:crypto';

const dayKey=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Helsinki',year:'numeric',month:'2-digit',day:'2-digit'});
const idPattern=/^[a-z0-9-]{1,48}$/;
const devicePattern=/^[a-f0-9]{32}$/;
const tokenPattern=/^[a-f0-9]{48}$/;
const fail=(status,message)=>Object.assign(new Error(message),{status});
export const emptyState=(day,carry=0,sessions={})=>({day,carry,sessions,visited:{},gifts:{}});
const elapsedDays=(a,b)=>Math.max(0,Math.round((Date.parse(b)-Date.parse(a))/86400000));
const heading=(a,b)=>['east','southeast','south','southwest','west','northwest','north','northeast'][
  (Math.round(Math.atan2(b.y-a.y,b.x-a.x)/(Math.PI/4))+8)%8
];

export function createGame(graph,{cap=10,odds=10,now=()=>new Date(),roll=()=>randomInt(40000),load,save}){
  const nodes=new Map(graph.nodes.map(n=>[n.id,n]));
  const edges=new Map(graph.edges.flatMap(e=>[[e.a+':'+e.b,e],[e.b+':'+e.a,e]]));
  let state=load()??emptyState(dayKey.format(now()));
  const day=()=>dayKey.format(now());
  const browserGifts=(s,player)=>{const entry=s.gifts[player];return Array.isArray(entry)?entry:entry?[entry]:[];};
  const quantity=s=>Object.keys(s.gifts).reduce((sum,id)=>sum+browserGifts(s,id).length,0);
  const left=s=>Math.max(0,cap-quantity(s));
  const liveOdds=s=>cap>0&&left(s)>0 ? Math.min(40000,Math.floor(odds*(s.carry+left(s))/cap)) : 0;
  function current(){
    const today=day();
    if(state.day===today)return {...state,carry:state.carry??0};
    const sessions=Object.fromEntries(Object.entries(state.sessions).filter(([,walk])=>walk.version===2&&now().getTime()-walk.created<36*3600000));
    // Carry the unclaimed units of each elapsed market day without raising the daily issuance cap.
    return emptyState(today,Math.max(0,(state.carry??0)+elapsedDays(state.day,today)*cap-quantity(state)),sessions);
  }
  function update(work){
    const next=structuredClone(current());const result=work(next);
    save(next);state=next;return result;
  }
  function checkpointSteps(path){
    const legs=[];let first=0, meters=0;
    for(let i=1;i<path.length;i++){
      const a=nodes.get(path[i-1]),b=nodes.get(path[i]),c=nodes.get(path[i+1]);
      meters+=edges.get(a.id+':'+b.id).meters;
      const signId=b.id.startsWith('front-')?'stall-'+b.id.slice(6):b.id;
      if(c){
        // A stall's marker is placed at its aisle frontage, on the walking graph.
        // Gates can also be scan stops; junctions themselves are turns, not markers.
        if(!['stall','gate'].includes(nodes.get(signId)?.kind)||signId===path[0]||
           signId===path.at(-1)||meters<30)continue;
      }
      legs.push({from:path[first],checkpoint:signId,anchor:b.id,points:path.slice(first,i+1),meters});
      first=i;meters=0;
    }
    return legs;
  }
  function view(s,t,j,replayed=false){
    const leg=j.legs[j.index], complete=!leg, final=!!leg&&j.index===j.legs.length-1;
    const next=leg&&{
      // Do not expose the final stall ID or coordinate before the arrival scan.
      ...(final?{mystery:true,approach:heading(nodes.get(leg.points.at(-2)),nodes.get(leg.anchor))}:{checkpoint:leg.checkpoint}),
      points:(final?leg.points.slice(0,-1):leg.points).map(id=>{const {x,y}=nodes.get(id);return {x,y};}),
      meters:leg.meters
    };
    const earned=browserGifts(s,j.player);
    return {token:t,...(complete?{destination:j.to}:{}),marker:j.index===0?j.start:j.legs[j.index-1].checkpoint,
      position:j.index===0?j.start:j.legs[j.index-1].anchor,
      index:j.index,next:next??null,stamp:j.history[j.index-1]??null,complete,backend:j.backend,
      ...(earned.length?{earned}:{}),replayed};
  }
  function session(s,token,player){
    const j=typeof token==='string'&&tokenPattern.test(token)?s.sessions[token]:null;
    if(j?.player!==player||j.version!==2)throw fail(404,'This trail ended. Scan a sign to start again.');
    return j;
  }
  function matches(s,player,start){
    return Object.entries(s.sessions).find(([,j])=>j.version===2&&j.player===player&&j.start===start&&j.index<j.legs.length);
  }
  return {
    existing({player,start}){const s=current(),match=matches(s,player,start);return match?view(s,...match):null;},
    start({player,start,to,path,backend,force=false}){
      if(typeof player!=='string'||!devicePattern.test(player)||!Array.isArray(path)||path.length<2||path.length>nodes.size||
        !['stall','gate'].includes(nodes.get(start)?.kind)||nodes.get(to)?.kind!=='stall'||path[0]!==start||path.at(-1)!==to||new Set(path).size!==path.length||
        !['rust','dotnet'].includes(backend)||
        path.some((id,i)=>typeof id!=='string'||!idPattern.test(id)||!nodes.has(id)||(i&&!edges.has(path[i-1]+':'+id))))
        throw fail(400,'This sign cannot start a trail. Scan another market QR.');
      const legs=checkpointSteps(path);
      return update(s=>{
        if(!force){const match=matches(s,player,start);if(match)return view(s,...match);}
        for(const [key,j] of Object.entries(s.sessions))if(j.player===player)delete s.sessions[key];
        if(Object.keys(s.sessions).length>=2000)throw fail(503,'Trail is busy. Please try again later.');
        const token=randomBytes(24).toString('hex');
        const j={player,start,to,legs,backend,index:0,history:[],created:now().getTime(),version:2};s.sessions[token]=j;
        return view(s,token,j);
      });
    },
    resume({token,player}){const s=current();return view(s,token,session(s,token,player));},
    scan({token,checkpoint,index,player}){
      const s=current(),j=session(s,token,player);
      if(!Number.isInteger(index)||typeof checkpoint!=='string'||!idPattern.test(checkpoint))throw fail(400,'Invalid checkpoint scan.');
      if(index<j.index&&j.legs[index]?.checkpoint===checkpoint)return view(s,token,j,true);
      if(index!==j.index||j.legs[index]?.checkpoint!==checkpoint)throw fail(409,'That isn’t the next checkpoint. Follow the revealed footsteps.');
      return update(next=>{
        const walk=session(next,token,player),seen=next.visited[player]??=[];
        const eligible=!seen.includes(checkpoint)&&liveOdds(next)>0;
        if(!seen.includes(checkpoint))seen.push(checkpoint);
        const win=eligible&&roll()<liveOdds(next);
        if(win)next.gifts[player]=[...browserGifts(next,player),{name:'Secret snowflake badge',code:randomBytes(5).toString('hex').toUpperCase()}];
        walk.history.push({checkpoint,won:win});
        walk.index++;
        return view(next,token,walk);
      });
    }
  };
}
