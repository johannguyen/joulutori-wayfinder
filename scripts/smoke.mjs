import assert from 'node:assert/strict';
const endpoints = process.argv.length>2 ? process.argv.slice(2) : ['http://localhost:7990/backend/rust','http://localhost:7990/backend/dotnet'];
const json = async (base,path) => {
  const r = await fetch(base+path,{signal:AbortSignal.timeout(6000)});
  assert.equal(r.status,200,base+path);
  return r.json();
};
for (const base of endpoints) {
  let ready=false;
  for(let i=0;i<35;i++) {
    try { await json(base,'/health'); ready=true; break; }
    catch { await new Promise(resolve=>setTimeout(resolve,1000)); }
  }
  assert(ready,'Backend not ready: '+base);
}
const [rust,dotnet] = endpoints;
const market = await json(rust,'/api/market');
assert.deepEqual(await json(dotnet,'/api/market'),market);
const starts = market.nodes.filter(n=>n.kind==='gate').map(n=>n.id);
assert.equal(starts.length,4);
const stalls = market.nodes.filter(n=>n.kind==='stall').map(n=>n.id);
assert.equal(stalls.length,55);
const edges = new Map(market.edges.map(e=>[e.id,e]));
function checkPath(p,from,to) {
  assert.equal(p.nodes[0],from);
  assert.equal(p.nodes.at(-1),to);
  assert.equal(p.edges.length,p.nodes.length-1);
  let length=0;
  p.edges.forEach((id,index)=>{
    const e=edges.get(id);
    assert.deepEqual([e.a,e.b].sort(),p.nodes.slice(index,index+2).sort());
    length+=e.meters;
  });
  assert.equal(p.meters,length);
}
const routes = [...starts.flatMap(g=>stalls.map(s=>[g,s,'west'])),
  ...['east','calm'].flatMap(s=>[[starts[0],'stall-36',s],['stall-36',starts[0],s]]),
  ['stall-36','stall-36','west']];
for(let i=0;i<routes.length;i+=12) await Promise.all(routes.slice(i,i+12).map(async ([from,to,scenario]) => {
  const q='/api/route?'+new URLSearchParams({from,to,scenario});
  const [a,b]=await Promise.all(endpoints.map(base=>json(base,q)));
  assert.equal(a.backend,'rust'); assert.equal(b.backend,'dotnet');
  delete a.backend; delete b.backend;
  assert.deepEqual(a,b,q);
  for(const k of ['quiet','shortest']) checkPath(a[k],from,to);
  assert(a.shortest.meters<=a.quiet.meters);

}));
for(const base of endpoints) {
  const bad = await fetch(base+'/api/route?from=absent&to=stall-36');
  assert.equal(bad.status,400);
}
console.log('Rust and .NET matched on '+routes.length+' routes, including all 4 gates x 55 stalls.');

if(process.argv.length===2){
  // The direct-engine health checks above do not exercise the automatic
  // upstream groups. Check real start/leave before the throughput run.
  const call=(op,body,engine,cookie)=>fetch('http://127.0.0.1:7990/api/trail/'+op,{
    method:'POST',headers:{'Content-Type':'application/json','X-Trail-Backend':engine,...(cookie?{Cookie:cookie}:{})},
    body:JSON.stringify(body),signal:AbortSignal.timeout(6000),
  });
  for(const [engine,gate] of [['rust','gate-kauppakatu'],['dotnet','gate-stage']]){
    let ready=false;
    for(let i=0;i<30;i++){
      const started=await call('start',{start:gate},engine);
      if(started.ok){
        const trail=await started.json(), cookie=started.headers.get('set-cookie')?.split(';')[0];
        assert(cookie,'A new trail must set its anonymous browser cookie');
        const left=await call('leave',{token:trail.token},engine,cookie);
        assert.equal(left.status,200,'Readiness trail cleanup');
        if(trail.backend===engine){ready=true;break;}
      }else{
        assert.equal(started.status,503,'Unexpected automatic trail startup response');
      }
      await new Promise(resolve=>setTimeout(resolve,300));
    }
    assert(ready,'Automatic route gateway could not reach '+engine);
  }
  console.log('The automatic gateway can start and leave a trail through both engines.');
}
