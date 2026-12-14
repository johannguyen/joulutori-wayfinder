#!/usr/bin/env node
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Agent,request} from 'node:http';
import {isDeepStrictEqual,parseArgs} from 'node:util';
import {performance} from 'node:perf_hooks';

const gates=['gate-kauppakatu','gate-raatihuone','gate-north','gate-stage'];
const {values: options}=parseArgs({options:{
  url:{type:'string',default:'http://127.0.0.1:7990'}, players:{type:'string',default:'40000'},
  concurrency:{type:'string',default:'256'}, graph:{type:'string',default:'data/market.json'},
  'timeout-ms':{type:'string',default:'12000'}, disposable:{type:'boolean'}, help:{type:'boolean'}
}});
if(options.help){
  console.log('Usage: node scripts/stress-40k.mjs --disposable [--url http://127.0.0.1:7990] [--players 40000] [--concurrency 256] [--graph data/market.json] [--timeout-ms 12000]');
  process.exit(0);
}
function bounded(key,min,max){
  const n=Number(options[key]);
  assert(/^[0-9]+$/.test(options[key])&&Number.isSafeInteger(n)&&n>=min&&n<=max,`--${key} must be an integer between ${min} and ${max}`);
  return n;
}
assert(options.disposable,'--disposable is required. Run only against an isolated Compose fixture with fresh state.');
// No DNS, HTTPS, proxy configuration, arbitrary paths or redirects. Pin the socket to loopback.
assert(/^http:\/\/127\.0\.0\.1:[0-9]+\/?$/.test(options.url),'Only an explicit http://127.0.0.1:PORT target is allowed.');
const url=new URL(options.url);
const players=bounded('players',4,40000), sockets=bounded('concurrency',1,512), timeout=bounded('timeout-ms',100,60000);
const graph=JSON.parse(await readFile(options.graph,'utf8'));
const coord=({x,y})=>JSON.stringify([x,y]);
const nodes=new Map(graph.nodes.map(n=>[n.id,n]));
const pointEdges=new Map();
for(const e of graph.edges){
  const a=coord(nodes.get(e.a)),b=coord(nodes.get(e.b));
  for(const key of [a+'|'+b, b+'|'+a]) {
    const old=pointEdges.get(key);
    pointEdges.set(key,old===undefined||old.id===e.id?e:null);
  }
}
assert(gates.every(id=>nodes.has(id)),'Graph must contain all four gates.');
const agent=new Agent({keepAlive:true,maxSockets:sockets,maxFreeSockets:sockets});
function post(op,body,cookie){
  const payload=JSON.stringify(body);
  return new Promise((resolve,reject)=>{
    const req=request({
      host:'127.0.0.1',port:Number(url.port)||80,path:'/api/trail/'+op,method:'POST',agent,
      signal:AbortSignal.timeout(timeout),
      headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload),...(body.preferred?{'X-Trail-Backend':body.preferred}:{}),...(cookie?{Cookie:cookie}:{})}
    },res=>{
      let text='',size=0;
      res.setEncoding('utf8');
      res.on('data',chunk=>{
        size+=Buffer.byteLength(chunk);
        if(size>65536)res.destroy(new Error('Oversized response')); else text+=chunk;
      });
      res.on('error',reject);
      res.on('end',()=>{
        let json;try{json=JSON.parse(text);}catch{}
        resolve({code:res.statusCode,json,cookie:res.headers['set-cookie']?.map(s=>s.split(';')[0]).find(s=>s.startsWith('trail_browser='))});
      });
    });
    req.on('error',reject);
    req.end(payload);
  });
}
async function pool(count,limit,task){
  let next=0;
  await Promise.all(Array.from({length:Math.min(count,limit)},async()=>{
    for(let i=next++;i<count;i=next++)await task(i);
  }));
}
function bump(map,key,num=1){map.set(key,(map.get(key)??0)+num);}
const obj=map=>Object.fromEntries(map);
const rounded=n=>Math.round(n*100)/100;
function percentiles(sample){
  const a=sample.slice().sort((x,y)=>x-y);
  return a.length?Object.fromEntries([.50,.95,.99,1].map(p=>[p===1?'max':'p'+Math.round(p*100),rounded(a[Math.ceil(p*a.length)-1])])):null;
}
function hasPrivateMetadata(data){
  return !data||typeof data!=='object'||
    Object.keys(data).some(k=>!['token','marker','position','index','next','cameraAt','stamp','complete','backend','earned','replayed'].includes(k))||
    (data.next&&Object.keys(data.next).some(k=>!['checkpoint','points','meters'].includes(k)));
}
const attemptsByGate=new Map(gates.map(id=>[id,{submitted:0,status:new Map(),backends:new Map(),edgeUse:new Map(),uniqueRoutes:new Map(),firstHop:new Map()}]));
const statuses=new Map(), unitsByStatus=new Map(), rejectedCookies=new Set(), everyCookie=new Set(), tokens=new Set();
const admitted=[], issues=new Map(), edgeUse=new Map();
const issue=(key)=>bump(issues,key);
const requestMs=[], e2eMs=[], clientQueueMs=[];
let started, elapsed;
try {
  started=performance.now();
  // All virtual players join this burst at t=0. Only transport is throttled; do not report
  // socket concurrency as physically present people or as 40k open TCP connections.
  await pool(players,sockets,async n=>{
    const gate=gates[n%gates.length], group=attemptsByGate.get(gate);
    group.submitted++;
    const sentAt=performance.now();
    let result;
    try{result=await post('start',{start:gate,preferred:(n%8)<4?'rust':'dotnet'});}
    catch{result={code:'transport-error'};}
    const receivedAt=performance.now(), duration=receivedAt-sentAt;
    bump(statuses,result.code);bump(group.status,result.code);
    const durations=unitsByStatus.get(result.code)??[];
    durations.push(duration);unitsByStatus.set(result.code,durations);
    requestMs.push(duration);e2eMs.push(receivedAt-started);clientQueueMs.push(sentAt-started);
    const {json:data,cookie}=result;
    if(/^trail_browser=[a-f0-9]{32}$/.test(cookie??'')){
      if(everyCookie.has(cookie))issue('duplicate-browser-cookie');
      everyCookie.add(cookie);
    }else if(result.code===200)issue('missing-valid-admission-cookie');
    if(result.code!==200){
      if(cookie)rejectedCookies.add(cookie);
      if(![429,503].includes(result.code))issue('unexpected-admission-response');
      if(!data||typeof data.error!=='string'||Object.keys(data).some(k=>k!=='error'))issue('unexpected-backpressure-payload');
      return;
    }
    const token=data?.token;
    if(data?.backend==='rust'||data?.backend==='dotnet')bump(group.backends,data.backend);
    else issue('invalid-admitted-backend');
    if(typeof token==='string'&&/^[a-f0-9]{48}$/.test(token)){
      if(tokens.has(token))issue('duplicate-admission-token');
      tokens.add(token);
      if(cookie)admitted.push({token,cookie,gate,data,receivedAt});
    }else issue('missing-valid-admission-token');
    if(hasPrivateMetadata(data))issue('admission-private-metadata');
    if(!data||data.marker!==gate||data.position!==gate||data.index!==0||data.complete!==false)issue('misattributed-initial-position');
    const points=data?.next?.points;
    if(!Number.isFinite(data?.next?.meters)||data.next.meters<=0)issue('invalid-route-distance');
    if(!Array.isArray(points)||points.length<2||coord(points[0])!==coord(nodes.get(gate))){issue('missing-or-invalid-route');return;}
    const route=[];
    for(let i=1;i<points.length;i++){
      const e=pointEdges.get(coord(points[i-1])+'|'+coord(points[i]));
      if(!e){issue('unresolved-or-ambiguous-route-edge');return;}
      route.push(e.id);
    }
    bump(group.uniqueRoutes,route.join('>'));
    bump(group.firstHop,route[0]);
    for(const id of new Set(route)){
      bump(group.edgeUse,id);
      const uses=edgeUse.get(id)??[];
      uses.push({receivedAt,life:Math.max(45000,Math.min(180000,(30+data.next.meters/1.1)*1000))});
      edgeUse.set(id,uses);
    }
  });
  elapsed=performance.now()-started;
  if(!admitted.length)issue('no-admission-to-exercise-isolation');

  // Resume every admitted player as themselves and with a different browser. Use the resulting
  // browser's real cookie, including a rejected player's cookie when only one player got in.
  const isolation={ownResume:0,crossResumeDenied:0,crossLeaveDenied:0,cleanup:0,cleanupFailures:0};
  try {
    await pool(admitted.length,Math.min(sockets,16),async i=>{
      const a=admitted[i], cross=admitted[(i+1)%admitted.length]?.cookie;
      try{
        const own=await post('resume',{token:a.token},a.cookie);
        if(own.code===200&&own.json?.token===a.token&&own.json?.marker===a.gate&&
          !hasPrivateMetadata(own.json)&&isDeepStrictEqual(own.json.next,a.data.next))isolation.ownResume++;
        else issue('own-resume-mismatch');
      }catch{issue('own-resume-transport-error');}
      try{
        const other=cross!==a.cookie?cross:[...rejectedCookies].find(c=>c!==a.cookie);
        const foreign=await post('resume',{token:a.token},other);
        if(foreign.code===404&&typeof foreign.json?.error==='string'&&Object.keys(foreign.json).length===1)isolation.crossResumeDenied++;
        else issue('cross-cookie-resume-not-denied');
        const foreignLeave=await post('leave',{token:a.token},other);
        if(foreignLeave.code===404&&typeof foreignLeave.json?.error==='string'&&Object.keys(foreignLeave.json).length===1)isolation.crossLeaveDenied++;
        else issue('cross-cookie-leave-not-denied');
      }catch{issue('cross-cookie-transport-error');}
    });
  }finally {
    // Cleanup only named tokens that this disposable run created; no global purge endpoint.
    await pool(admitted.length,Math.min(sockets,8),async i=>{
      const {token,cookie}=admitted[i];
      for(let attempt=0;attempt<3;attempt++){
        try{const r=await post('leave',{token},cookie);if(r.code===200&&r.json?.left===true){isolation.cleanup++;return;}}
        catch{/* retry a limited number of transient transport failures */}
        await new Promise(resolve=>setTimeout(resolve,30*(attempt+1)));
      }
      isolation.cleanupFailures++;issue('cleanup-failed');
    });
  }
  const graphEdges=new Map(graph.edges.map(e=>[e.id,e]));
  const edges=[...edgeUse].map(([id,uses])=>{
    let peak=0;const observed=[];
    for(const u of uses){
      while(observed.length&&observed[0]<=u.receivedAt)observed.shift();
      const position=observed.findIndex(t=>t>u.receivedAt+u.life);
      if(position<0)observed.push(u.receivedAt+u.life);else observed.splice(position,0,u.receivedAt+u.life);
      peak=Math.max(peak,observed.length);
    }
    const cap=Math.floor(graphEdges.get(id).capacity/4);
    if(peak>cap)issue('edge-quota-exceeded');
    return {edge:id,modeledCap:cap,peakObservedReservations:peak,totalPublished:uses.length};
  }).sort((a,b)=>b.peakObservedReservations-a.peakObservedReservations||a.edge.localeCompare(b.edge));
  const breakdown=Object.fromEntries([...attemptsByGate].map(([id,s])=>[id,{
    attempted:s.submitted, statuses:obj(s.status), admittedBackends:obj(s.backends), uniquePublishedRoutes:s.uniqueRoutes.size,
    firstHopCounts:obj(s.firstHop), edgeUse:obj(s.edgeUse)
  }]));
  console.log(JSON.stringify({
    requestedPlayers:players,maxSimultaneousHttpConnections:sockets,
    uniqueIssuedBrowserCookies:everyCookie.size,uniqueAdmittedTokens:tokens.size,admitted:admitted.length,
    elapsedSeconds:rounded(elapsed/1000),startsPerSecond:rounded(players*1000/elapsed),
    admissionsPerSecond:rounded(admitted.length*1000/elapsed),
    statuses:obj(statuses),httpRoundTripMs:percentiles(requestMs),volleyStartToResponseMs:percentiles(e2eMs),
    clientQueueMs:percentiles(clientQueueMs),httpRoundTripMsByStatus:Object.fromEntries([...unitsByStatus].map(([k,a])=>[k,percentiles(a)])),
    gates:breakdown, isolation, edgeReservations:edges, issues:obj(issues),
    notes:[
      'Virtual clients attempt one HTTP start each; server admission is separate. This does not claim that 40,000 people fit in the market.',
      'Published leg reservations are intent, not measured pedestrians. Peaks use server response arrival and modeled reservation expiry; longer tests cannot prove an exact server-side time series.',
      'Multiple distinct first hops/routes depend on graph topology and available capacity; one gate may have a common first edge.'
    ]
  },null,2));
  if(issues.size)process.exitCode=1;
}finally{agent.destroy();}
