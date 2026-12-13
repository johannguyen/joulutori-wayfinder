import {randomInt} from 'node:crypto';
const fail=(status,message)=>Object.assign(new Error(message),{status});
export function createRoundPlanner(graph,{endpoints,lookup=fetch,pick=randomInt}){
  const nodes=new Map(graph.nodes.map(node=>[node.id,node]));
  const stalls=graph.nodes.filter(n=>n.kind==='stall');
  return async ({start,mode,preferred})=>{
    const from=nodes.get(start);
    if(!from||!['stall','gate'].includes(from.kind))throw fail(400,'Unrecognized market sign.');
    const candidates=stalls.filter(n=>n.id!==start);
    const distant=candidates.filter(n=>Math.hypot(n.x-from.x,n.y-from.y)>=115);
    const choices=distant.length?distant:candidates;
    if(!choices.length)throw fail(503,'No mystery stalls are available.');
    const to=choices[pick(choices.length)].id;
    const primary=mode==='rust'||mode==='dotnet'?mode:preferred==='rust'||preferred==='dotnet'?preferred:pick(2)?'rust':'dotnet';
    const engines=mode==='rust'||mode==='dotnet'?[primary]:[primary,primary==='rust'?'dotnet':'rust'];
    const query=new URLSearchParams({from:start,to,scenario:'auto'});
    for(const backend of engines){
      try{
        const r=await lookup(endpoints[backend]+'/api/route?'+query,{signal:AbortSignal.timeout(1300)});
        if(!r.ok)continue;
        const route=await r.json();
        if(route.backend!==backend||!Array.isArray(route.quiet?.nodes))continue;
        return {start,to,path:route.quiet.nodes,backend};
      }catch{ /* Try the other routing engine only in automatic mode. */ }
    }
    throw fail(503,'The route engine is unavailable. Try scanning again shortly.');
  };
}
