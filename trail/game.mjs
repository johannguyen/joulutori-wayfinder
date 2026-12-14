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

export function createGame(graph,{cap=10,odds=10,now=()=>new Date(),roll=()=>randomInt(40000),pick=randomInt,load,save}){
  const version=graph.layoutVersion??2;
  const nodes=new Map(graph.nodes.map(n=>[n.id,n]));
  const edges=new Map(graph.edges.flatMap(e=>[[e.a+':'+e.b,e],[e.b+':'+e.a,e]]));
  let state=load()??emptyState(dayKey.format(now()));
  // Old walk legs reference different paths. Keep gift/visit totals, but require a new walk.
  state={...state,sessions:Object.fromEntries(Object.entries(state.sessions).filter(([,walk])=>walk.version===version))};
  const day=()=>dayKey.format(now());
  const browserGifts=(s,player)=>{const entry=s.gifts[player];return Array.isArray(entry)?entry:entry?[entry]:[];};
  const quantity=s=>Object.keys(s.gifts).reduce((sum,id)=>sum+browserGifts(s,id).length,0);
  const left=s=>Math.max(0,cap-quantity(s));
  const liveOdds=s=>cap>0&&left(s)>0 ? Math.min(40000,Math.floor(odds*(s.carry+left(s))/cap)) : 0;
  function current(){
    const today=day();
    if(state.day===today)return {...state,carry:state.carry??0};
    const sessions=Object.fromEntries(Object.entries(state.sessions).filter(([,walk])=>walk.version===version&&now().getTime()-walk.created<36*3600000));
    // Carry the unclaimed units of each elapsed market day without raising the daily issuance cap.
    return emptyState(today,Math.max(0,(state.carry??0)+elapsedDays(state.day,today)*cap-quantity(state)),sessions);
  }
  function update(work){
    const next=structuredClone(current());const result=work(next);
    save(next);state=next;return result;
  }
  function pathIsValid(path,start,to){
    return Array.isArray(path)&&path.length>=2&&path.length<=nodes.size&&
      path[0]===start&&path.at(-1)===to&&new Set(path).size===path.length&&
      path.every((id,i)=>typeof id==='string'&&idPattern.test(id)&&nodes.has(id)&&(!i||edges.has(path[i-1]+':'+id)));
  }
  const signAt=id=>id.startsWith('front-')?'stall-'+id.slice(6):id;
  function checkpointSteps(path,{exclude=[],firstLeg=false}={}){
    const last=path.length-1, ignored=new Set([signAt(path[0]),path[last],...exclude]), candidates=[];
    for(let i=1;i<last;i++){
      const sign=signAt(path[i]);
      if(!['stall','gate'].includes(nodes.get(sign)?.kind)||ignored.has(sign))continue;
      candidates.push(i);ignored.add(sign);
    }
    const n=candidates.length;
    // Keep the draw near 30%, with a small chance of one extra/fewer
    // checkpoint on larger paths. Spread picks instead of clustering them.
    const expected=Math.floor(3*n/10)+((3*n)%10>0&&pick(10)<(3*n)%10?1:0);
    const jitter=n>=7?pick(6):0;
    const count=Math.max(firstLeg&&n>=2?1:0,Math.min(n,expected+(jitter===1?1:jitter===2?-1:0)));
    const selected=new Set();
    for(let bucket=0;bucket<count;bucket++){
      const first=Math.floor(bucket*n/count),end=Math.floor((bucket+1)*n/count);
      selected.add(candidates[first+pick(end-first)]);
    }
    const legs=[];let first=0,meters=0;
    for(let i=1;i<=last;i++){
      meters+=edges.get(path[i-1]+':'+path[i]).meters;
      if(i!==last&&!selected.has(i))continue;
      legs.push({from:path[first],checkpoint:signAt(path[i]),anchor:path[i],points:path.slice(first,i+1),meters});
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
      index:j.index,next:next??null,cameraAt:j.cameraAt??null,stamp:j.history[j.index-1]??null,complete,backend:j.backend,
      ...(earned.length?{earned}:{}),replayed};
  }
  function session(s,token,player){
    const j=typeof token==='string'&&tokenPattern.test(token)?s.sessions[token]:null;
    if(j?.player!==player||j.version!==version)throw fail(404,'This trail ended. Scan a sign to start again.');
    return j;
  }
  function matches(s,player,start){
    return Object.entries(s.sessions).find(([,j])=>j.version===version&&j.player===player&&j.start===start&&j.index<j.legs.length);
  }
  return {
    existing({player,start}){const s=current(),match=matches(s,player,start);return match?view(s,...match):null;},
    start({player,start,to,path,backend,cameraAt,force=false}){
      if(typeof player!=='string'||!devicePattern.test(player)||!pathIsValid(path,start,to)||
        !['stall','gate'].includes(nodes.get(start)?.kind)||nodes.get(to)?.kind!=='stall'||
        !['rust','dotnet'].includes(backend))
        throw fail(400,'This sign cannot start a trail. Scan another market QR.');
      const legs=checkpointSteps(path,{firstLeg:true});
      return update(s=>{
        if(!force){const match=matches(s,player,start);if(match)return view(s,...match);}
        for(const [key,j] of Object.entries(s.sessions))if(j.player===player)delete s.sessions[key];
        if(Object.keys(s.sessions).length>=2000)throw fail(503,'Trail is busy. Please try again later.');
        const token=randomBytes(24).toString('hex');
        const j={player,start,to,legs,backend,cameraAt,index:0,history:[],created:now().getTime(),version};s.sessions[token]=j;
        return view(s,token,j);
      });
    },
    resume({token,player}){const s=current();return view(s,token,session(s,token,player));},
    finishTest({token,index,player}){
      const s=current(), j=session(s,token,player);
      if(index===j.index-1&&j.history[index]?.testFinish===true)return view(s,token,j,true);
      if(!Number.isInteger(index)||index<0||index!==j.index||index!==j.legs.length-1)
        throw fail(409,'The mystery QR is not the next stop.');
      return update(next=>{
        const walk=session(next,token,player);
        // This is a practice arrival, not a verified QR scan or gift entry.
        walk.history.push({checkpoint:walk.legs[index].checkpoint,won:false,routeRefreshed:false,testFinish:true});
        walk.index++;
        return view(next,token,walk);
      });
    },
    prepareScan({token,checkpoint,index,player}){
      const s=current(),j=session(s,token,player);
      if(!Number.isInteger(index)||typeof checkpoint!=='string'||!idPattern.test(checkpoint))throw fail(400,'Invalid checkpoint scan.');
      if(index<j.index&&j.legs[index]?.checkpoint===checkpoint)return null;
      if(index!==j.index||j.legs[index]?.checkpoint!==checkpoint)throw fail(409,'That isn’t the next checkpoint. Follow the revealed footsteps.');
      if(index===j.legs.length-1)return null;
      return {start:j.legs[index].anchor,to:j.to,preferred:j.backend};
    },
    scan({token,checkpoint,index,player,route,rerouteAttempted=false}){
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
        const reached=walk.legs[index];
        const accepted=!!(route&&['rust','dotnet'].includes(route.backend)&&
          pathIsValid(route.path,reached.anchor,walk.to)&&index<walk.legs.length-1);
        if(accepted){
          const exclude=[walk.start,...walk.legs.slice(0,index+1).map(leg=>leg.checkpoint)];
          const rest=checkpointSteps(route.path,{exclude});
          walk.legs=[...walk.legs.slice(0,index+1),...rest];
          walk.backend=route.backend;
          walk.cameraAt=route.cameraAt;
        }
        walk.history.push({checkpoint,won:win,routeRefreshed:accepted,...(rerouteAttempted&&!accepted?{previousRoute:true}:{})});

        walk.index++;
        return view(next,token,walk);
      });
    }
  };
}
