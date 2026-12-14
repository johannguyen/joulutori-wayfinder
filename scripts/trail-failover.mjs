import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';

const compare='http://127.0.0.1:7990', rust='http://127.0.0.1:7991', dotnet='http://127.0.0.1:7992';
const post=async(origin,command,body,{cookie,preferred}={})=>{
  for(let i=0;i<8;i++){
    const response=await fetch(origin+'/api/trail/'+command,{
      method:'POST',headers:{'content-type':'application/json',...(cookie?{cookie}:{}),
        ...(preferred?{'X-Trail-Backend':preferred}:{})},
      body:JSON.stringify(body),signal:AbortSignal.timeout(6000),
    });
    const setCookie=response.headers.get('set-cookie')?.split(';')[0];
    if(setCookie)cookie=setCookie;
    const data=await response.json().catch(()=>({error:response.statusText}));
    if(response.status!==503)return {status:response.status,data,cookie};
    await new Promise(resolve=>setTimeout(resolve,150));
  }
  throw Error('Repeated 503 from '+origin+'/'+command);
};
const docker=(...args)=>execFileSync('docker',['compose',...args],{stdio:'inherit'});
const success=result=>{assert.equal(result.status,200,JSON.stringify(result.data));return result.data;};
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function hasIntermediate(token){
  assert.match(token,/^[a-f0-9]{48}$/);
  const sql="SELECT jsonb_array_length(state->'legs')>1 FROM trail_rounds WHERE token='"+token+"'";
  return execFileSync('docker',['compose','exec','-T','db','psql','-XAt','-U','wayfinder','-d','wayfinder','-c',sql],
    {encoding:'utf8'}).trim()==='t';
}
async function healthy(origin){
  for(let n=0;n<40;n++){
    try { if((await fetch(origin+'/health',{signal:AbortSignal.timeout(500)})).ok)return; } catch {}
    await sleep(250);
  }
  throw Error('Unhealthy pinned backend: '+origin);
}
for(const [primary,alternate,origin,other] of [
  ['rust','dotnet',rust,dotnet],['dotnet','rust',dotnet,rust],
]){
  await Promise.all([healthy(origin),healthy(other)]);
  let started;
  for(let i=0;i<10;i++){
    const candidate=await post(origin,'start',{start:'gate-kauppakatu'},{preferred:alternate});
    const fixture=success(candidate);
    if(hasIntermediate(fixture.token)){started=candidate;break;}
    await post(origin,'leave',{token:fixture.token},{cookie:candidate.cookie});
  }
  assert(started,'Could not create an intermediate check-in fixture');
  const initial=success(started), options={cookie:started.cookie,preferred:primary};
  assert.equal(initial.backend,primary);
  assert.equal(success(await post(other,'resume',{token:initial.token},options)).token,initial.token);
  assert.equal((await post(other,'resume',{token:initial.token})).status,404);
  const scan={token:initial.token,index:initial.index,checkpoint:initial.next.checkpoint};
  docker('stop',primary);
  try{
    const progressed=success(await post(compare,'scan',scan,options));
    assert.equal(progressed.token,initial.token);
    assert.equal(progressed.index,initial.index+1);
    assert.equal(progressed.backend,alternate);
    const replay=success(await post(other,'scan',scan,options));
    assert.equal(replay.replayed,true);
    assert.deepEqual(replay.earned,progressed.earned);
    assert.equal(success(await post(compare,'leave',{token:initial.token},options)).left,true);
    assert.equal((await post(other,'resume',{token:initial.token},options)).status,404);
  }finally{docker('start',primary);}
}
console.log('Rust → .NET and .NET → Rust: automatic failover kept token/index, rejected foreign cookies, and replay did not award twice.');
