import {randomInt} from 'node:crypto';
const fail=(status,message)=>Object.assign(new Error(message),{status});
export const cameraAreas=['northwest','info','north-market','northeast','fountain','south-aisle','market-ring','stage'];
export const CAMERA_MAX_AGE_MS=8000;

export function createRoundPlanner(graph,{endpoints,lookup=fetch,pick=randomInt,cameraUrl,now=Date.now}){
  const nodes=new Map(graph.nodes.map(node=>[node.id,node]));
  const stalls=graph.nodes.filter(n=>n.kind==='stall');
  async function currentCamera(){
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

  async function route({start,to,mode,preferred}){
    if(!nodes.has(start)||nodes.get(to)?.kind!=='stall'||start===to)throw fail(400,'Unrecognized routing point.');
    const primary=mode==='rust'||mode==='dotnet'?mode:preferred==='rust'||preferred==='dotnet'?preferred:pick(2)?'rust':'dotnet';
    const engines=mode==='rust'||mode==='dotnet'?[primary]:[primary,primary==='rust'?'dotnet':'rust'];
    const query=new URLSearchParams({from:start,to,scenario:'auto'});
    // One coherent snapshot per check-in, also used if the first engine fails.
    const snapshot=await currentCamera();
    const path=cameraUrl?'/internal/route':'/api/route?'+query;
    const init=cameraUrl?{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({from:start,to,areas:snapshot?.areas??null})}:{};
    for(const backend of engines){
      try{
        const r=await lookup(endpoints[backend]+path,{...init,signal:AbortSignal.timeout(1100)});
        if(!r.ok)continue;
        const result=await r.json();
        if(result.backend!==backend||!Array.isArray(result.quiet?.nodes))continue;
        return {start,to,path:result.quiet.nodes,backend,...(cameraUrl?{cameraAt:snapshot?.capturedAtMs??null}:{})};
      }catch{ /* Try the other routing engine only in automatic mode. */ }
    }
    throw fail(503,'The route engine is unavailable. Try scanning again shortly.');
  }
  async function start({start,mode,preferred}){
    const from=nodes.get(start);
    if(!from||!['stall','gate'].includes(from.kind))throw fail(400,'Unrecognized market sign.');
    const candidates=stalls.filter(n=>n.id!==start);
    const distant=candidates.filter(n=>Math.hypot(n.x-from.x,n.y-from.y)>=(graph.layoutVersion>=3?235:155));
    const choices=distant.length?distant:candidates;
    if(!choices.length)throw fail(503,'No mystery stalls are available.');
    const to=choices[pick(choices.length)].id;
    return route({start,to,mode,preferred});
  }
  return {start,route};
}
