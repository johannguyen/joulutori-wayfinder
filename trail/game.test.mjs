import assert from 'node:assert/strict';
import test from 'node:test';
import {createGame,TRAIL_IDLE_MS} from './game.mjs';
import {createAssignmentQueue} from './assignment-queue.mjs';
import {createRoundPlanner} from './routing.mjs';

const graph={nodes:[
  {id:'gate-stage',kind:'gate',x:0,y:0},{id:'bend',kind:'junction',x:0,y:15},
  {id:'front-1',kind:'junction',x:0,y:45},{id:'stall-1',kind:'stall',x:-8,y:45},
  {id:'front-2',kind:'junction',x:180,y:45},{id:'stall-2',kind:'stall',x:180,y:50}],
  edges:[{a:'gate-stage',b:'bend',meters:15},{a:'bend',b:'front-1',meters:30},{a:'front-1',b:'stall-1',meters:8},
    {a:'front-1',b:'front-2',meters:180},{a:'front-2',b:'stall-2',meters:5}]};
const player=n=>n.toString(16).padStart(32,'0');
const input=n=>({player:player(n),start:'gate-stage',to:'stall-2',path:['gate-stage','bend','front-1','front-2','stall-2'],backend:'rust'});
const scan=(a,n,checkpoint,index)=>({token:a.token,player:player(n),checkpoint,index});
test('only on-route stall/gate signs are accepted; reveal destination only at arrival',()=>{
  let saved;const dependencies={cap:1,odds:40000,pick:()=>0,roll:()=>0,load:()=>saved,save:s=>{saved=s;}};
  let game=createGame(graph,dependencies);
  const a=game.start(input(1));assert.equal(game.start(input(1)).token,a.token);
  assert.equal(a.next.checkpoint,'stall-1');assert.equal(a.next.meters,45);
  for(const key of ['destination','odds','remaining','total','gifts','cap'])assert.equal(Object.hasOwn(a,key),false);
  assert.throws(()=>game.scan(scan(a,1,'bend',0)),{status:409});
  assert.throws(()=>game.scan(scan(a,1,'stall-2',0)),{status:409});
  assert.throws(()=>game.scan(scan(a,2,'stall-1',0)),{status:404});
  const first=game.scan(scan(a,1,'stall-1',0));assert.equal(first.stamp.won,true);
  assert.equal(first.next.checkpoint,'stall-2');assert.equal(first.destination,undefined);
  assert.deepEqual(Object.keys(first.next).sort(),Object.keys(a.next).sort());
  assert.equal(first.complete,false);
  assert.deepEqual(first.next.points.at(-1),{x:180,y:50});
  assert.equal(game.scan(scan(a,1,'stall-1',0)).replayed,true);
  game=createGame(graph,dependencies);
  assert.equal(game.resume({token:a.token,player:player(1)}).earned[0].code,first.earned[0].code);
  const arrive=game.scan(scan(a,1,'stall-2',1));assert.equal(arrive.complete,true);assert.equal(arrive.marker,'stall-2');assert.equal(arrive.destination,undefined);
  const replay=game.start({player:player(1),start:'stall-2',to:'stall-1',path:['stall-2','front-2','front-1','stall-1'],backend:'dotnet'});
  assert.notEqual(replay.token,a.token);assert.equal(replay.destination,undefined);
});
test('a failed store write never commits progress',()=>{
  let saved,broken=false;
  const game=createGame(graph,{pick:()=>0,roll:()=>0,load:()=>saved,save:s=>{if(broken) throw Error('test disk full');saved=s;}});
  const a=game.start(input(1));broken=true;
  assert.throws(()=>game.scan(scan(a,1,'stall-1',0)),/disk full/);
  assert.equal(game.resume({token:a.token,player:player(1)}).index,0);assert.equal(Object.keys(saved.gifts).length,0);
});
test('9 unused gifts roll over at Helsinki midnight without raising the daily cap',()=>{
  let saved,now=new Date('2026-12-13T21:59:55Z'),random=9,rolls=0;
  const game=createGame(graph,{pick:()=>0,now:()=>now,roll:()=>{rolls++;return random;},load:()=>saved,save:s=>{saved=s;}});
  const a=game.start(input(1));assert.equal(game.scan(scan(a,1,'stall-1',0)).earned.length,1);
  const b=game.start(input(2));assert.equal(game.scan(scan(b,2,'stall-1',0)).earned,undefined); // 9 is not < 9
  now=new Date('2026-12-13T22:00:00Z');random=18; // 9 carried + 10 new = 19
  assert.equal(game.scan(scan(b,2,'stall-2',1)).earned.length,1); // a round can finish after midnight
  assert.equal(saved.carry,9);
  random=0;
  for(let n=3;n<13;n++){const j=game.start(input(n));game.scan(scan(j,n,'stall-1',0));}
  assert.equal(Object.keys(saved.gifts).length,10);
  const last=game.start(input(15));
  const before=rolls;assert.equal(game.scan(scan(last,15,'stall-1',0)).earned,undefined);assert.equal(rolls,before);
});
test('random hidden destination uses the quiet path; pinned engines never fail over',async()=>{
  const requests=[];
  const planner=createRoundPlanner(graph,{endpoints:{rust:'http://rust:7991',dotnet:'http://dotnet:7992'},
    pick:()=>0,lookup:async url=>{
      requests.push(new URL(url));
      if(url.includes('rust'))return {ok:false};
      return {ok:true,json:async()=>({backend:'dotnet',shortest:{nodes:['wrong']},quiet:{nodes:input(1).path}})};
    }});
  const round=await planner.start({start:'gate-stage',mode:'compare',preferred:'rust'});
  assert.deepEqual(round,{start:'gate-stage',to:'stall-2',path:input(1).path,backend:'dotnet'});
  assert.deepEqual(requests.map(u=>u.searchParams.get('scenario')),['auto','auto']);
  assert(requests.every(u=>u.searchParams.get('to')==='stall-2'));
  requests.length=0;
  await assert.rejects(planner.start({start:'gate-stage',mode:'rust'}),{status:503});
  assert.equal(requests.length,1);
});

test('one browser can win twice at different signs, but replay cannot claim again',()=>{
  let saved;const game=createGame(graph,{cap:2,odds:40000,pick:()=>0,roll:()=>0,load:()=>saved,save:s=>{saved=s;}});
  const a=game.start(input(1));assert.equal(game.scan(scan(a,1,'stall-1',0)).earned.length,1);
  const win2=game.scan(scan(a,1,'stall-2',1));assert.equal(win2.earned.length,2);
  assert.notEqual(win2.earned[0].code,win2.earned[1].code);
  assert.equal(game.scan(scan(a,1,'stall-2',1)).earned.length,2);
  const b=game.start(input(2));assert.equal(game.scan(scan(b,2,'stall-1',0)).earned,undefined);
  assert.equal(Object.keys(saved.gifts).length,1);assert.equal(saved.gifts[player(1)].length,2);
});

test('reroute starts at the reached stall frontage, keeps the destination secret and does not roll twice',()=>{
  let saved;const game=createGame(graph,{pick:()=>0,roll:()=>39999,load:()=>saved,save:s=>{saved=s;}});
  const a=game.start(input(1));const current=scan(a,1,'stall-1',0);
  assert.deepEqual(game.prepareScan(current),{start:'front-1',to:'stall-2',preferred:'rust'});
  const next=game.scan({...current,rerouteAttempted:true,route:{path:['front-1','front-2','stall-2'],backend:'dotnet'}});
  assert.equal(next.stamp.routeRefreshed,true);assert.equal(next.backend,'dotnet');assert.equal(next.next.checkpoint,'stall-2');
  assert.equal(next.destination,undefined);assert.equal(game.prepareScan(current),null);
  assert.equal(game.scan(current).replayed,true);
  const c=game.start(input(2));const fallback=game.scan({...scan(c,2,'stall-1',0),rerouteAttempted:true});
  assert.equal(fallback.stamp.previousRoute,true);assert.equal(fallback.next.checkpoint,'stall-2');
});
test('checkpoint count varies near 30% and uses unique signed points on the path',()=>{
  const points=[{id:'gate-start',kind:'gate',x:0,y:0}];
  const edges=[], path=['gate-start'];
  for(let i=1;i<=11;i++){
    const front='front-'+i,stall='stall-'+i;
    points.push({id:front,kind:'junction',x:20*i,y:0},{id:stall,kind:'stall',x:20*i,y:8});
    edges.push({a:path.at(-1),b:front,meters:20},{a:front,b:stall,meters:8});path.push(front);
  }
  path.push('stall-11');
  for(const [jitter,count] of [[0,3],[1,4],[2,2]]){
    let saved;const game=createGame({nodes:points,edges},{pick:max=>max===6?jitter:0,load:()=>saved,save:s=>{saved=s;}});
    const v=game.start({player:player(1),start:'gate-start',to:'stall-11',path,backend:'rust'});
    const legs=saved.sessions[v.token].legs;assert.equal(legs.length,count+1);
    assert.equal(new Set(legs.map(l=>l.checkpoint)).size,count+1);
    assert(legs.slice(0,-1).every(l=>path.includes(l.anchor)&&l.checkpoint===l.anchor.replace('front-','stall-')));
  }
});

test('fresh MQTT captures are fetched for every leg and shared unchanged on failover',async()=>{
  const keys=['northwest','info','north-market','northeast','fountain','south-aisle','market-ring','stage'];
  const areas=Object.fromEntries(keys.map(key=>[key,2]));
  const requests=[];
  let now=12000,capture=11000;
  const planner=createRoundPlanner(graph,{endpoints:{rust:'http://rust:7991',dotnet:'http://dotnet:7992'},
    cameraUrl:'http://camera:7983',now:()=>now,pick:()=>0,lookup:async(url,init)=>{
      requests.push([url,init?.body&&JSON.parse(init.body)]);
      if(url.includes('camera'))return {ok:true,json:async()=>({source:'flow-mqtt',capturedAtMs:capture,counts:areas})};
      if(url.includes('rust'))return {ok:false};
      return {ok:true,json:async()=>({backend:'dotnet',quiet:{nodes:input(1).path}})};
    }});
  const first=await planner.start({start:'gate-stage',preferred:'rust'});
  assert.equal(first.cameraAt,11000);
  assert.deepEqual(requests.map(([url])=>new URL(url).pathname),['/counts','/internal/route','/internal/route']);
  assert.deepEqual(requests[1][1].areas,areas);
  assert.deepEqual(requests[1][1],requests[2][1]);
  capture=12020;now=12500;areas['north-market']=36;
  const next=await planner.route({start:'front-1',to:'stall-2',preferred:'dotnet'});
  assert.equal(next.cameraAt,12020);
  assert.equal(requests.at(-1)[1].areas['north-market'],36);
  now=40000;
  const offline=await planner.route({start:'front-1',to:'stall-2',preferred:'dotnet'});
  assert.equal(offline.cameraAt,null);
  assert.equal(requests.at(-1)[1].areas,null);
});

test('leaving deletes only the owned round and starting at the same sign makes a new round',()=>{
  let saved;
  const game=createGame(graph,{cap:2,odds:40000,pick:()=>0,roll:()=>0,load:()=>saved,save:s=>{saved=s;}});
  const first=game.start(input(1));
  assert.equal(game.scan(scan(first,1,'stall-1',0)).earned.length,1);
  assert.throws(()=>game.leave({token:first.token,player:player(2)}),{status:404});
  assert.equal(game.existing({start:input(1).start,player:player(1)}).token,first.token);
  const oldGifts=structuredClone(saved.gifts),oldVisits=structuredClone(saved.visited);
  assert.deepEqual(game.leave({token:first.token,player:player(1)}),{left:true});
  assert.deepEqual(game.leave({token:first.token,player:player(1)}),{left:true});
  assert.equal(game.existing({start:input(1).start,player:player(1)}),null);
  assert.throws(()=>game.resume({token:first.token,player:player(1)}),{status:404});
  assert.deepEqual(saved.gifts,oldGifts);
  assert.deepEqual(saved.visited,oldVisits);
  const restarted=game.start(input(1));
  assert.notEqual(restarted.token,first.token);assert.equal(restarted.index,0);
  assert.equal(game.scan(scan(restarted,1,'stall-1',0)).earned.length,1);
});

test('repeat rounds prefer unvisited stalls over farther visited stalls',async()=>{
  const plan=createRoundPlanner(graph,{endpoints:{rust:'http://rust:7991'},pick:()=>0,
    lookup:async address=>{
      const to=new URL(address).searchParams.get('to');
      return {ok:true,json:async()=>({backend:'rust',quiet:{nodes:['gate-stage',to]}})};
    }});
  assert.equal((await plan.start({start:'gate-stage',mode:'rust',visited:['stall-2']})).to,'stall-1');
  assert.equal((await plan.start({start:'gate-stage',mode:'rust',visited:['stall-1','stall-2']})).to,'stall-2');
  const game=createGame(graph,{load:()=>null,save:()=>{},pick:()=>0});
  const first=game.start(input(1));
  assert.deepEqual(game.routingContext(player(1)).visited,[]);
  game.scan(scan(first,1,'stall-1',0));
  game.leave({token:first.token,player:player(1)});
  assert.deepEqual(game.routingContext(player(1)).visited,['stall-1']);
  assert.deepEqual(game.routingContext(player(2)).visited,[]);
});

test('nearby routes prefer destinations that have fewer active assignments',async()=>{
  const smaller={...graph,nodes:graph.nodes.map(n=>({...n,x:n.x/3}))};
  const near=createRoundPlanner(smaller,{endpoints:{rust:'http://rust:7991'},pick:()=>0,
    lookup:async address=>{
      const to=new URL(address).searchParams.get('to');
      return {ok:true,json:async()=>({backend:'rust',quiet:{nodes:['gate-stage',to]}})};
    }});
  assert.equal((await near.start({start:'gate-stage',mode:'rust',destinations:{'stall-1':2}})).to,'stall-2');
  // Unvisited still takes priority over an empty repeat destination.
  assert.equal((await near.start({start:'gate-stage',mode:'rust',visited:['stall-2'],destinations:{'stall-1':2}})).to,'stall-1');
});

test('simultaneous anonymous starts reserve in order, and leave/linger release those edges',async()=>{
  const map={nodes:[
    {id:'gate-stage',kind:'gate',x:0,y:0},{id:'front-1',kind:'junction',x:30,y:0},{id:'stall-1',kind:'stall',x:30,y:5},
    {id:'front-2',kind:'junction',x:30,y:20},{id:'stall-2',kind:'stall',x:30,y:25},
    {id:'front-9',kind:'junction',x:200,y:15},{id:'stall-9',kind:'stall',x:200,y:20},
  ],edges:[
    {id:'west-entrance',a:'gate-stage',b:'front-1',meters:10},{id:'west',a:'front-1',b:'front-9',meters:30},
    {id:'east-entrance',a:'gate-stage',b:'front-2',meters:10},{id:'east',a:'front-2',b:'front-9',meters:30},
    {id:'booth1',a:'front-1',b:'stall-1',meters:2},{id:'booth2',a:'front-2',b:'stall-2',meters:2},
    {id:'booth9',a:'front-9',b:'stall-9',meters:2},
  ]};
  const calls=[];
  let at=1000;
  const game=createGame(map,{load:()=>null,save:()=>{},now:()=>new Date(at),pick:()=>0});
  const planner=createRoundPlanner(map,{
    endpoints:{rust:'http://rust:7991'},cameraUrl:'http://camera:7983',pick:()=>0,now:()=>at,
    lookup:async(address,init)=>{
      if(address.includes('camera'))return {ok:false};
      const {to,assigned}=JSON.parse(init.body);
      calls.push(assigned);
      await new Promise(resolve=>setTimeout(resolve,5));
      const via=assigned['west-entrance']?'front-2':'front-1';
      return {ok:true,json:async()=>({backend:'rust',quiet:{nodes:['gate-stage',via,'front-9',to],meters:42,score:42}})};
    }
  });
  const schedule=createAssignmentQueue();
  function start(n){return schedule(async()=>{
    const args={player:player(n),start:'gate-stage',mode:'rust'};
    const route=await planner.start({...args,...game.routingContext(args.player)});
    return game.start({...args,...route});
  });}
  const [a,b]=await Promise.all([start(1),start(2)]);
  assert.equal(a.next.checkpoint,'stall-1');assert.equal(b.next.checkpoint,'stall-2');
  assert.deepEqual(calls,[{}, {'west-entrance':1}]);
  assert.equal(game.routingContext(player(1)).assigned['west-entrance'],undefined);
  assert.equal(game.routingContext(player(3)).assigned['east-entrance'],1);
  game.leave({token:a.token,player:player(1)});
  assert.equal(game.routingContext(player(3)).assigned['west-entrance'],undefined);
  at+=46_000;
  assert.equal(Object.keys(game.routingContext(player(3)).assigned).length,0);
  assert(Object.hasOwn(game.resume({token:b.token,player:player(2)}),'next'));
  assert(!Object.hasOwn(b,'assigned')&&!Object.hasOwn(b,'visited'));
});

test('a queued assignment that times out is cancelled before it can reserve a route',async()=>{
  const schedule=createAssignmentQueue({maxWaitMs:15});
  let release,late=false;
  const blocked=schedule(()=>new Promise(resolve=>{release=resolve;}));
  await assert.rejects(schedule(()=>{late=true;}),{status:503});
  release();
  await blocked;
  await schedule(()=>{});
  assert.equal(late,false);
});

test('the 3-hour inactivity cutoff follows the last accepted scan, not resume, retry, or midnight',()=>{
  let at=Date.parse('2026-12-13T21:59:00Z'),saved;
  const game=createGame(graph,{load:()=>saved,save:s=>{saved=s;},now:()=>new Date(at),pick:()=>0,roll:()=>0,odds:40000});
  const first=game.start(input(1));
  at+=TRAIL_IDLE_MS-1000;
  game.resume({token:first.token,player:player(1)});
  const checked=game.scan(scan(first,1,'stall-1',0));
  assert.equal(checked.index,1);
  at+=TRAIL_IDLE_MS-1000;
  game.resume({token:first.token,player:player(1)});
  assert.equal(game.scan(scan(first,1,'stall-1',0)).replayed,true);
  assert.throws(()=>game.scan(scan(first,1,'stall-1',1)),{status:409});
  at+=1000;
  assert.throws(()=>game.resume({token:first.token,player:player(1)}),{status:404});
  assert.equal(game.sweepExpired(),1);
  assert.equal(Object.hasOwn(saved.sessions,first.token),false);
  assert.deepEqual(game.routingContext(player(1)).visited,['stall-1']);
  assert.equal(saved.gifts[player(1)].length,1);
  assert.notEqual(game.start(input(1)).token,first.token);
});
