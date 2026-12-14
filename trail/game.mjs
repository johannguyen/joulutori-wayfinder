import {randomBytes, randomInt} from 'node:crypto';

const dayKey=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Helsinki',year:'numeric',month:'2-digit',day:'2-digit'});
const idPattern=/^[a-z0-9-]{1,48}$/;
const devicePattern=/^[a-f0-9]{32}$/;
const tokenPattern=/^[a-f0-9]{48}$/;
const VISIT_RETENTION_MS=36*60*60*1000;
export const TRAIL_IDLE_MS=3*60*60*1000;
const MAX_VISIT_BROWSERS=80_000;
// An indicated walk is short-lived intent, not the person's measured location.
const assignmentLife=meters=>Math.max(45_000,Math.min(180_000,(30+meters/1.1)*1000));
const fail=(status,message)=>Object.assign(new Error(message),{status});
export const emptyState=(day,carry=0,sessions={})=>({day,carry,sessions,visited:{},gifts:{},giftCount:0,stallVisits:{}});
const elapsedDays=(a,b)=>Math.max(0,Math.round((Date.parse(b)-Date.parse(a))/86400000));

export function createGame(graph,{cap=10,odds=10,now=()=>new Date(),roll=()=>randomInt(40000),pick=randomInt,load,save,saveDelta,maxTrails=80_000}){
  const version=graph.layoutVersion??2;
  const nodes=new Map(graph.nodes.map(n=>[n.id,n]));
  const edges=new Map(graph.edges.flatMap(e=>[[e.a+':'+e.b,e],[e.b+':'+e.a,e]]));
  let state=load()??emptyState(dayKey.format(now()));
  // Old walk legs reference different paths. Keep gift/visit totals, but require a new walk.
  state={...state,sessions:Object.fromEntries(Object.entries(state.sessions).filter(([,walk])=>walk.version===version))};
  const day=()=>dayKey.format(now());
  const isStall=id=>nodes.get(id)?.kind==='stall';
  function visitRecord(s,player,at=now().getTime()){
    const entry=s.stallVisits?.[player];
    return entry&&entry.at+VISIT_RETENTION_MS>at?entry.stalls:[];
  }
  function pruneVisits(visits,at){
    return Object.fromEntries(Object.entries(visits??{}).filter(([,v])=>v?.at+VISIT_RETENTION_MS>at)
      .sort((a,b)=>b[1].at-a[1].at).slice(0,MAX_VISIT_BROWSERS));
  }
  function visit(s,player,sign,at=now().getTime()){
    if(!isStall(sign))return;
    s.stallVisits??={};
    const stalls=[...new Set([...visitRecord(s,player,at),sign])];
    s.stallVisits[player]={at,stalls};
  }
  if(!state.stallVisits){
    // Use already confirmed same-day scans when upgrading from the old state shape.
    const at=now().getTime();
    state.stallVisits={};
    if(state.day===day())for(const [player,signs] of Object.entries(state.visited??{}))
      for(const sign of signs)visit(state,player,sign,at);
    for(const j of Object.values(state.sessions)){
      if(j.created+VISIT_RETENTION_MS<=at)continue;
      visit(state,j.player,j.start,at);
      for(const leg of j.legs.slice(0,j.index))visit(state,j.player,leg.checkpoint,at);
    }
    state.stallVisits=pruneVisits(state.stallVisits,at);
  }
  const byPlayer=new Map(), intents=new Map(), projected=new Map(), targets=new Map();
  let trailCount=0,nextExpiry=Infinity;
  const incomplete=j=>!!j?.legs[j.index];
  const idle=(j,at)=>(j.lastCheckInAt??j.assignedAt??j.created)+TRAIL_IDLE_MS<=at;
  const tally=(map,key,delta)=>{
    const count=(map.get(key)??0)+delta;
    if(count)map.set(key,count);else map.delete(key);
  };
  function legEdges(leg){
    const ids=new Set();
    if(leg)for(let i=1;i<leg.points.length;i++){
      const id=edges.get(leg.points[i-1]+':'+leg.points[i])?.id;
      if(id)ids.add(id);
    }
    return ids;
  }
  function releaseIntent(token){
    const record=intents.get(token);
    if(!record)return;
    for(const id of record.edges)tally(projected,id,-1);
    tally(targets,record.to,-1);
    intents.delete(token);
  }
  function addIntent(token,j,at){
    if(!incomplete(j))return;
    const leg=j.legs[j.index],until=(j.assignedAt??j.created)+assignmentLife(leg.meters);
    if(until<=at||idle(j,at))return;
    const ids=legEdges(leg);
    intents.set(token,{to:j.to,edges:ids,until});
    nextExpiry=Math.min(nextExpiry,until);
    for(const id of ids)tally(projected,id,1);
    tally(targets,j.to,1);
  }
  function pruneIntents(at){
    if(at<nextExpiry)return;
    nextExpiry=Infinity;
    for(const [token,r] of intents)if(r.until<=at)releaseIntent(token);else nextExpiry=Math.min(nextExpiry,r.until);
  }
  function putIndex(token,j,at){
    byPlayer.set(j.player,token);trailCount++;
    addIntent(token,j,at);
  }
  function removeIndex(token,j){
    if(byPlayer.get(j.player)===token)byPlayer.delete(j.player);
    trailCount--;releaseIntent(token);
  }
  for(const [token,j] of Object.entries(state.sessions))putIndex(token,j,now().getTime());
  function routingContext(player){
    const at=now().getTime(),assigned=Object.create(null),destinations=Object.create(null);
    pruneIntents(at);
    const my=intents.get(byPlayer.get(player));
    for(const [id,count] of projected){const n=count-(my?.edges.has(id)?1:0);if(n)assigned[id]=n;}
    for(const [id,count] of targets){const n=count-(my?.to===id?1:0);if(n)destinations[id]=n;}
    return {visited:[...visitRecord(state,player,at)],assigned,destinations};
  }
  function admit(leg,player,limits){
    if(!leg||!limits)return;
    const {assigned}=routingContext(player);
    for(const id of legEdges(leg))if((assigned[id]??0)>=(limits[id]??0))
      throw fail(429,'Paths are busy. Try again shortly.');
  }
  const browserGifts=(s,player)=>{const entry=s.gifts[player];return Array.isArray(entry)?entry:entry?[entry]:[];};
  state.giftCount??=Object.keys(state.gifts).reduce((sum,id)=>sum+browserGifts(state,id).length,0);
  const left=s=>Math.max(0,cap-s.giftCount);
  const liveOdds=s=>cap>0&&left(s)>0 ? Math.min(40000,Math.floor(odds*(s.carry+left(s))/cap)) : 0;
  function current(){
    const today=day();
    if(state.day===today)return state;
    // Keep sessions/visits and rotate only the daily draw ledger.
    return {...emptyState(today,Math.max(0,(state.carry??0)+elapsedDays(state.day,today)*cap-state.giftCount),state.sessions),
      stallVisits:state.stallVisits};
  }
  function update(work,{sessions=[],players=[]}={}){
    const before=current(),at=now().getTime();
    const previousSessions=sessions.map(key=>[key,before.sessions[key]]);
    const rotated=before.day!==state.day;
    if(!saveDelta){
      const next=structuredClone(before),result=work(next);
      save(next);state=next;
      for(const [key,old] of previousSessions){if(old)removeIndex(key,old);if(next.sessions[key])putIndex(key,next.sessions[key],at);}
      return result;
    }
    // A transaction changes a few rows. Roll back those objects if SQLite
    // fails instead of cloning/rewriting tens of thousands of other trails.
    const remembered=[];
    for(const [map,keys] of [['sessions',sessions],['visited',players],['gifts',players],['stallVisits',players]])
      for(const key of keys)remembered.push([map,key,structuredClone(before[map][key])]);
    const oldGiftCount=before.giftCount;
    try{
      const result=work(before);
      saveDelta(before,{sessions,players,rotated});
      state=before;
      for(const [key,old] of previousSessions){if(old)removeIndex(key,old);if(before.sessions[key])putIndex(key,before.sessions[key],at);}
      return result;
    }catch(error){
      before.giftCount=oldGiftCount;
      for(const [map,key,value] of remembered){
        if(value===undefined)delete before[map][key];else before[map][key]=value;
      }
      throw error;
    }
  }
  function pathIsValid(path,start,to){
    return Array.isArray(path)&&path.length>=2&&path.length<=nodes.size&&
      path[0]===start&&path.at(-1)===to&&new Set(path).size===path.length&&
      path.every((id,i)=>typeof id==='string'&&idPattern.test(id)&&nodes.has(id)&&(!i||edges.has(path[i-1]+':'+id)));
  }
  const signAt=id=>id.startsWith('front-')?'stall-'+id.slice(6):id;
  function checkpointSteps(path,{exclude=[],visited=[],firstLeg=false}={}){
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
    const selected=new Set(), past=new Set(visited);
    for(let bucket=0;bucket<count;bucket++){
      const first=Math.floor(bucket*n/count),end=Math.floor((bucket+1)*n/count);
      const spread=candidates.slice(first,end);
      const newStalls=spread.filter(i=>isStall(signAt(path[i]))&&!past.has(signAt(path[i])));
      const choices=newStalls.length?newStalls:spread;
      selected.add(choices[pick(choices.length)]);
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
    const leg=j.legs[j.index], complete=!leg;
    // The final sign is just the current checkpoint. Never flag it or send the destination.
    const next=leg&&{
      checkpoint:leg.checkpoint,
      points:leg.points.map(id=>{const {x,y}=nodes.get(id);return {x,y};}),
      meters:leg.meters
    };
    const earned=browserGifts(s,j.player);
    return {token:t,marker:j.index===0?j.start:j.legs[j.index-1].checkpoint,
      position:j.index===0?j.start:j.legs[j.index-1].anchor,
      index:j.index,next:next??null,cameraAt:j.cameraAt??null,stamp:j.history[j.index-1]??null,complete,backend:j.backend,
      ...(earned.length?{earned}:{}),replayed};
  }
  function session(s,token,player){
    const j=typeof token==='string'&&tokenPattern.test(token)?s.sessions[token]:null;
    if(j?.player!==player||j.version!==version||idle(j,now().getTime()))throw fail(404,'This trail ended. Scan a sign to start again.');
    return j;
  }
  function matches(s,player,start){
    const token=byPlayer.get(player),j=s.sessions[token];
    return j?.start===start&&incomplete(j)&&!idle(j,now().getTime())?[token,j]:null;
  }
  return {
    routingContext,
    sweepExpired(){
      const at=now().getTime();
      pruneIntents(at);
      const sessions=Object.keys(state.sessions).filter(token=>idle(state.sessions[token],at));
      const retained=pruneVisits(state.stallVisits,at);
      const players=Object.keys(state.stallVisits).filter(player=>!(player in retained));
      if(!sessions.length&&!players.length)return 0;
      return update(next=>{
        for(const token of sessions)delete next.sessions[token];
        for(const player of players)delete next.stallVisits[player];
        return sessions.length;
      },{sessions,players});
    },
    existing({player,start}){const s=current(),match=matches(s,player,start);return match?view(s,...match):null;},
    start({player,start,to,path,backend,cameraAt,limits,force=false}){
      if(typeof player!=='string'||!devicePattern.test(player)||!pathIsValid(path,start,to)||
        !['stall','gate'].includes(nodes.get(start)?.kind)||nodes.get(to)?.kind!=='stall'||
        !['rust','dotnet'].includes(backend))
        throw fail(400,'This sign cannot start a trail. Scan another market QR.');
      const before=current(),existing=matches(before,player,start);
      if(!force&&existing)return view(before,...existing);
      const prior=byPlayer.get(player),token=randomBytes(24).toString('hex');
      if(!prior&&trailCount>=maxTrails)throw fail(503,'Trail is busy. Please try again later.');
      const created=now().getTime();
      const legs=checkpointSteps(path,{firstLeg:true,visited:visitRecord(before,player,created)});
      admit(legs[0],player,limits);
      return update(s=>{
        if(prior)delete s.sessions[prior];
        visit(s,player,start,created);
        const j={player,start,to,legs,backend,cameraAt,index:0,history:[],created,lastCheckInAt:created,assignedAt:created,version};
        s.sessions[token]=j;
        return view(s,token,j);
      },{sessions:prior?[prior,token]:[token],players:[player]});
    },
    resume({token,player}){const s=current();return view(s,token,session(s,token,player));},
    leave({token,player}){
      if(typeof token!=='string'||!tokenPattern.test(token))throw fail(400,'Invalid trail.');
      const s=current();
      if(!s.sessions[token]||idle(s.sessions[token],now().getTime()))return {left:true};
      session(s,token,player);
      return update(next=>{
        delete next.sessions[token];
        return {left:true};
      },{sessions:[token]});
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
        if(win){next.gifts[player]=[...browserGifts(next,player),{name:'Secret snowflake badge',code:randomBytes(5).toString('hex').toUpperCase()}];next.giftCount++;}
        const reached=walk.legs[index], at=now().getTime();
        visit(next,player,checkpoint,at);
        const accepted=!!(route&&['rust','dotnet'].includes(route.backend)&&
          pathIsValid(route.path,reached.anchor,walk.to)&&index<walk.legs.length-1);
        if(accepted){
          const exclude=[walk.start,...walk.legs.slice(0,index+1).map(leg=>leg.checkpoint)];
          const rest=checkpointSteps(route.path,{exclude,visited:visitRecord(next,player,at)});
          admit(rest[0],player,route.limits);
          walk.legs=[...walk.legs.slice(0,index+1),...rest];
          walk.backend=route.backend;
          walk.cameraAt=route.cameraAt;
        }
        walk.history.push({checkpoint,won:win,routeRefreshed:accepted,...(rerouteAttempted&&!accepted?{previousRoute:true}:{})});

        walk.index++;
        walk.assignedAt=at;
        walk.lastCheckInAt=at;
        return view(next,token,walk);
      },{sessions:[token],players:[player]});
    }
  };
}
