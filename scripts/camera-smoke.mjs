import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
const from='gate-kauppakatu',to='stall-50';
function internal(script){
  return JSON.parse(execFileSync('docker',['compose','exec','-T','trail','node','--input-type=module','-e',script],{encoding:'utf8'}));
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
const route=(engine,areas)=>fetch('http://'+engine+':'+(engine==='rust'?7991:7992)+'/internal/route',{
 method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({from:${JSON.stringify(from)},to:${JSON.stringify(to)},areas})
}).then(async r=>{if(!r.ok)throw Error(engine+' '+r.status);return r.json();});
const forceCrowd=Object.fromEntries(Object.keys(snapshot.counts).map(k=>[k,k==='north-market'?90:0]));
const sets=await Promise.all([snapshot.counts,null,forceCrowd].map(areas=>Promise.all(['rust','dotnet'].map(engine=>route(engine,areas)))));
console.log(JSON.stringify({initial,snapshot,sets}));
`);
assert.equal(r.snapshot.source,'flow-mqtt');
assert(r.snapshot.capturedAtMs>r.initial.capturedAtMs);
for(const [a,b] of r.sets){assert.equal(a.backend,'rust');assert.equal(b.backend,'dotnet');delete a.backend;delete b.backend;assert.deepEqual(a,b);}
const [[live],[empty],[busy]]=r.sets;
assert.equal(live.source,'flow-mqtt');
assert.deepEqual(empty.shortest,empty.quiet);
assert.notDeepEqual(busy.quiet.edges,empty.quiet.edges,'Route must change with crowd data');
console.log('Real MQTT captures advance; both route engines use the same camera counts and choose a different aisle with congestion.');
