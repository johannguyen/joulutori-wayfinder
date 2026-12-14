import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {performance} from 'node:perf_hooks';
import {createGame} from '../trail/game.mjs';
import {openTrailStore} from '../trail/store.mjs';

// State-scale test only: these are virtual trails, not people admitted to one aisle.
const n=Number(process.argv[2]??40000);
if(!Number.isInteger(n)||n<2||n>80000)throw Error('Use 2–80000 virtual sessions.');
const location=(id,kind,x)=>({id,kind,x,y:0});
const graph={nodes:[location('gate-stage','gate',0),location('front-1','junction',6),location('stall-1','stall',8),
  location('front-2','junction',15),location('stall-2','stall',17),location('stall-3','stall',22)],
  edges:[{id:'gate-west',a:'gate-stage',b:'front-1',meters:6},{id:'step-west',a:'front-1',b:'stall-1',meters:2},
    {id:'gate-east',a:'gate-stage',b:'front-2',meters:15},{id:'step-east',a:'front-2',b:'stall-2',meters:2},
    {id:'east-end',a:'front-2',b:'stall-3',meters:7},{id:'west-end',a:'front-1',b:'stall-3',meters:16}]};
const tmp=mkdtempSync(join(tmpdir(),'trail-sessions-'));
let disk;
try{
  const path=join(tmp,'stress.sqlite');
  const at=new Date('2026-12-14T12:00:00Z');
  const player=index=>(index+1).toString(16).padStart(32,'0');
  disk=openTrailStore(path);
  const started=performance.now(),tokens=new Array(n), game=createGame(graph,{...disk,cap:0,pick:()=>0,now:()=>at});
  for(let i=0;i<n;i++){
    const lane=i%2?'east':'west',to=lane==='east'?'stall-2':'stall-1',front=lane==='east'?'front-2':'front-1';
    const result=game.start({player:player(i),start:'gate-stage',to,path:['gate-stage',front,to],backend:i%2?'rust':'dotnet'});
    tokens[i]=result.token;
  }
  assert.equal(new Set(tokens).size,n);
  const createdMs=performance.now()-started;
  disk.close();
  disk=openTrailStore(path);
  const restored=createGame(graph,{...disk,cap:0,pick:()=>0,now:()=>at});
  const verified=performance.now();
  for(let i=0;i<n;i++){
    const own=restored.resume({token:tokens[i],player:player(i)});
    assert.equal(own.next.checkpoint,i%2?'stall-2':'stall-1');
    assert.equal(own.backend,i%2?'rust':'dotnet');
    assert.throws(()=>restored.resume({token:tokens[i],player:player((i+1)%n)}),{status:404});
  }
  const elapsed=performance.now()-verified;
  console.log(JSON.stringify({virtualSessions:n,uniqueTokens:n,crossPlayerRoutesRejected:n,
    durableWritesTotalMs:Math.round(createdMs),isolatedReadsTotalMs:Math.round(elapsed)},null,2));
}finally{disk?.close();rmSync(tmp,{force:true,recursive:true});}
