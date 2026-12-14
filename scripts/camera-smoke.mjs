import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
const from='gate-kauppakatu',to='stall-50';
function internal(script){
  const id=execFileSync('docker',['compose','ps','-q','camera'],{encoding:'utf8'}).trim();
  assert.match(id,/^[a-f0-9]{12,64}$/,'Run Docker Compose first');
  const networks=JSON.parse(execFileSync('docker',['inspect','--format','{{json .NetworkSettings.Networks}}',id],{encoding:'utf8'}));
  const [network]=Object.keys(networks);
  assert(network,'Expected a private Compose network');
  return JSON.parse(execFileSync('docker',['run','--rm','--network',network,'node:24-bookworm-slim','node','--input-type=module','-e',script],{encoding:'utf8'}));
}
const r=internal(`
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let initial,snapshot;
for(let i=0;i<32;i++){
 const response=await fetch('http://camera:7983/counts',{signal:AbortSignal.timeout(800)}).catch(()=>null);
 if(response?.ok){
  const next=await response.json();
  if(!initial)initial=next;
  if(next.capturedAtMs>initial.capturedAtMs&&Object.values(next.counts).some(n=>n>0)){snapshot=next;break;}
 }
 await sleep(350);
}
if(!snapshot)throw Error('No current simulator capture through MQTT');
const request=(engine,areas,assigned,blocked)=>fetch('http://'+engine+':'+(engine==='rust'?7991:7992)+'/internal/route',{
 method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({from:${JSON.stringify(from)},to:${JSON.stringify(to)},areas,assigned,blocked})
});
const route=(engine,areas,assigned,blocked)=>request(engine,areas,assigned,blocked).then(async r=>{if(!r.ok)throw Error(engine+' '+r.status);return r.json();});
const forceCrowd=Object.fromEntries(Object.keys(snapshot.counts).map(k=>[k,k==='north-market'?90:0]));
const sets=await Promise.all([snapshot.counts,null,forceCrowd].map(areas=>Promise.all(['rust','dotnet'].map(engine=>route(engine,areas)))));
const pair=(areas,assigned,blocked)=>Promise.all(['rust','dotnet'].map(engine=>route(engine,areas,assigned,blocked)));
const edges=sets[1][0].shortest.edges;
const assigned=Object.fromEntries(edges.map(id=>[id,2000]));
const projected=await pair(null,assigned);
const capped=await pair(null,Object.fromEntries(edges.map(id=>[id,24])));
const combined=await pair(snapshot.counts,assigned);
const zero=await pair(null,{[edges[0]]:0});
const blockedEdge=edges.find(id=>!projected[0].quiet.edges.includes(id));
if(!blockedEdge)throw Error('Missing fixture alternative');
const rerouted=await pair(null,null,[blockedEdge]);
const blockedAll=Object.keys(sets[1][0].counts);
const limit=await Promise.all(['rust','dotnet'].map(async engine=>(await request(engine,snapshot.counts,assigned,blockedAll)).status));
const invalidBlocks=await Promise.all([['unknown'],[blockedEdge,blockedEdge],[null],[1],blockedEdge].flatMap(bad=>['rust','dotnet'].map(async engine=>(await request(engine,null,null,bad)).status)));
const invalid=await Promise.all([{unknown:0},{[edges[0]]:-1},{[edges[0]]:2001},{[edges[0]]:'12'},{[edges[0]]:1.5}].flatMap(bad=>['rust','dotnet'].map(async engine=>(await request(engine,null,bad)).status)));
console.log(JSON.stringify({initial,snapshot,sets:[...sets,projected,capped,combined,zero,rerouted],invalid,limit,invalidBlocks,blockedEdge}));
`);
assert.equal(r.snapshot.source,'flow-mqtt');
assert(r.snapshot.capturedAtMs>r.initial.capturedAtMs);
for(const [a,b] of r.sets){assert.equal(a.backend,'rust');assert.equal(b.backend,'dotnet');delete a.backend;delete b.backend;assert.deepEqual(a,b);}
const [[live],[empty],[busy],[projected],[capped],[combined],[zero],[rerouted]]=r.sets;
assert.equal(live.source,'flow-mqtt');
assert.deepEqual(empty.shortest,empty.quiet);
assert.notDeepEqual(busy.quiet.edges,empty.quiet.edges,'Route must change with crowd data');
assert.equal(projected.source,'projected-players');
assert.notDeepEqual(projected.quiet.edges,empty.quiet.edges);
assert.deepEqual(projected,capped,'Forecast weights cap at 24 players per edge');
assert.deepEqual(projected.shortest,empty.shortest);
assert.deepEqual(projected.counts,empty.counts);
assert.equal(combined.source,'flow-mqtt');
assert.deepEqual(combined.counts,live.counts);
assert.deepEqual(zero,empty);
assert(rerouted.shortest.edges.includes(r.blockedEdge));
assert(!rerouted.quiet.edges.includes(r.blockedEdge));
assert.deepEqual(rerouted.shortest,empty.shortest);
assert.deepEqual(r.limit,[429,429]);
assert(r.invalidBlocks.every(status=>status===400));
assert(r.invalid.every(status=>status===400),'Malformed reservations must be rejected by both engines');
console.log('Real MQTT captures advance; both route engines use the same camera counts and choose a different aisle with congestion.');

