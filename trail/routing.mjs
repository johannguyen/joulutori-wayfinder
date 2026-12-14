import {randomInt} from 'node:crypto';
const fail=(status,message)=>Object.assign(new Error(message),{status});
export const cameraAreas=['northwest','info','north-market','northeast','fountain','south-aisle','market-ring','stage'];
export const CAMERA_MAX_AGE_MS=8000;
const DESTINATION_SAMPLES=3;
const busy=()=>fail(429,'Paths are busy. Try again shortly.');
const checkedRank=route=>{
  const {meters,score}=route;
  // Compare crowd pressure per metre, with a modest distance penalty so
  // a nearly empty but very long walk doesn't win solely on its average.
  return Number.isFinite(meters)&&meters>0&&Number.isFinite(score)?score/meters+meters/600:0;
};

export function createRoundPlanner(graph,{endpoints,lookup=fetch,pick=randomInt,cameraUrl,now=Date.now,enforceCapacity=false}){
  const nodes=new Map(graph.nodes.map(node=>[node.id,node]));
  const stalls=graph.nodes.filter(n=>n.kind==='stall');
  async function readCamera(){
    if(!cameraUrl)return null;
    try{
      const response=await lookup(cameraUrl+'/counts',{cache:'no-store',signal:AbortSignal.timeout(450)});
      if(!response.ok)return null;
      const frame=await response.json(), at=now();
      if(frame.source!=='flow-mqtt'||!Number.isSafeInteger(frame.capturedAtMs)||
         frame.capturedAtMs>at+1000||at-frame.capturedAtMs>CAMERA_MAX_AGE_MS||
         !cameraAreas.every(k=>Number.isSafeInteger(frame.counts?.[k])&&frame.counts[k]>=0&&frame.counts[k]<=10000))return null;
      return {capturedAtMs:frame.capturedAtMs,areas:Object.fromEntries(cameraAreas.map(k=>[k,frame.counts[k]]))};
    }catch{return null;}
  }


  let cached={at:-Infinity,snapshot:null},reading=null;
  async function currentCamera(){
    const at=now();
    if(enforceCapacity&&at-cached.at<400)return liveCached(at);
    if(!enforceCapacity)return readCamera();
    if(!reading)reading=readCamera().then(snapshot=>{
      cached={at:now(),snapshot};return snapshot;
    }).finally(()=>{reading=null;});
    return reading;
  }
  function liveCached(at=now()){
    const s=cached.snapshot;
    return s&&at-s.capturedAtMs<=CAMERA_MAX_AGE_MS?s:null;
  }
  function limitFor(edge,snapshot){
    // Routing budget, not a legally approved venue capacity. Leave most of
    // each aisle for other visitors. If the feed is absent halve the budget.
    if(!snapshot)return Math.max(1,Math.floor(edge.capacity/8));
    const observed=edge.area==='info'?0:snapshot.areas[edge.area]??0;
    const pressure=Math.min(1,observed/edge.capacity);
    return Math.max(1,Math.floor(Math.floor(edge.capacity/4)*(1-.65*pressure)));
  }
  function budget(snapshot,assigned){
    if(!enforceCapacity)return {};
    const limits=Object.create(null),blocked=[];
    for(const edge of graph.edges){
      const limit=limitFor(edge,snapshot);
      limits[edge.id]=limit;
      if((assigned?.[edge.id]??0)>=limit)blocked.push(edge.id);
    }
    return {limits,blocked};
  }
  const adjacent=new Map(graph.nodes.map(n=>[n.id,[]]));
  for(const edge of graph.edges){adjacent.get(edge.a)?.push(edge);adjacent.get(edge.b)?.push(edge);}
  function startSaturated(start,assigned){
    const paths=adjacent.get(start);
    if(!enforceCapacity||!paths?.length)return false;
    const snapshot=liveCached();
    return paths.every(edge=>(assigned?.[edge.id]??0)>=limitFor(edge,snapshot));
  }

  function enginesFor(mode,preferred){
    const pinned=mode==='rust'||mode==='dotnet';
    const primary=pinned?mode:preferred==='rust'||preferred==='dotnet'?preferred:pick(2)?'dotnet':'rust';
    return pinned?[primary]:[primary,primary==='rust'?'dotnet':'rust'];
  }
  async function findRoute({start,to,assigned,engines,snapshot,limits,blocked}){
    if(!nodes.has(start)||nodes.get(to)?.kind!=='stall'||start===to)throw fail(400,'Unrecognized routing point.');
    const query=new URLSearchParams({from:start,to,scenario:'auto'});
    const path=cameraUrl?'/internal/route':'/api/route?'+query;
    const init=cameraUrl?{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({from:start,to,areas:snapshot?.areas??null,assigned,blocked})}:{};
    for(const backend of engines){
      try{
        const r=await lookup(endpoints[backend]+path,{...init,signal:AbortSignal.timeout(950)});
        if(r.status===429)throw busy();
        if(!r.ok)continue;
        const result=await r.json();
        if(result.backend!==backend||!Array.isArray(result.quiet?.nodes))continue;
        return {rank:checkedRank(result.quiet),plan:{start,to,path:result.quiet.nodes,backend,
          ...(cameraUrl?{cameraAt:snapshot?.capturedAtMs??null}:{}),...(limits?{limits}:{})}};
      }catch(error){if(error.status===429)throw error; /* Otherwise try the other engine in automatic mode. */ }
    }
    throw fail(503,'The route engine is unavailable. Try scanning again shortly.');
  }
  async function route({start,to,mode,preferred,assigned}){
    const snapshot=await currentCamera();
    const result=await findRoute({start,to,assigned,engines:enginesFor(mode,preferred),snapshot,...budget(snapshot,assigned)});
    return result.plan;
  }
  async function start({start,mode,preferred,visited=[],assigned,destinations={}}){
    const from=nodes.get(start);
    if(!from||!['stall','gate'].includes(from.kind))throw fail(400,'Unrecognized market sign.');
    let choices=stalls.filter(n=>n.id!==start);
    if(!choices.length)throw fail(503,'No mystery stalls are available.');
    const past=new Set(visited),unvisited=choices.filter(n=>!past.has(n.id));
    if(unvisited.length)choices=unvisited;
    const distant=choices.filter(n=>Math.hypot(n.x-from.x,n.y-from.y)>=(graph.layoutVersion>=3?235:155));
    if(distant.length)choices=distant;
    const playerCount=n=>destinations[n.id]??0;
    const fewestPlayers=Math.min(...choices.map(playerCount));
    choices=choices.filter(n=>playerCount(n)===fewestPlayers);
    const engines=enginesFor(mode,preferred);
    const snapshot=await currentCamera();
    const sample=[], guard=budget(snapshot,assigned);
    while(sample.length<DESTINATION_SAMPLES&&choices.length)sample.push(choices.splice(pick(choices.length),1)[0].id);
    // Compare a small random shortlist on the same measurement and committed
    // assignments. Parallel engine reads here still make only one assignment.
    const options=await Promise.allSettled(sample.map(to=>findRoute({start,to,assigned,engines,snapshot,...guard})));
    const ready=options.filter(r=>r.status==='fulfilled').map(r=>r.value);
    if(!ready.length){
      if(options.some(r=>r.status==='rejected'&&r.reason?.status===429))throw busy();
      throw fail(503,'The route engine is unavailable. Try scanning again shortly.');
    }
    return ready.reduce((best,candidate)=>candidate.rank<best.rank?candidate:best).plan;
  }
  return {start,route,startSaturated};
}
