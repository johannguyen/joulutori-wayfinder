import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {readFileSync,writeFileSync,renameSync,mkdirSync,unlinkSync} from 'node:fs';
import {dirname} from 'node:path';
import {createGame} from './game.mjs';
import {createRoundPlanner} from './routing.mjs';
import {createAssignmentQueue} from './assignment-queue.mjs';
import {openTrailStore} from './store.mjs';
const store=process.env.TRAIL_STORE??'/state/trail.sqlite';
mkdirSync(dirname(store),{recursive:true});
const bounded=(value,defaultValue,max)=>value===undefined?defaultValue:Math.max(0,Math.min(max,Number.parseInt(value,10)||0));
const graph=JSON.parse(readFileSync(process.env.MARKET_FILE??'/app/data/market.json','utf8'));
const planner=createRoundPlanner(graph,{enforceCapacity:true,cameraUrl:process.env.CAMERA_URL??'http://camera:7983',endpoints:{rust:process.env.TRAIL_RUST_URL??'http://rust:7991',dotnet:process.env.TRAIL_DOTNET_URL??'http://dotnet:7992'}});
const disk=store.endsWith('.json')?{
  load:()=>{try{return JSON.parse(readFileSync(store,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}},
  save:state=>{
    const temp=store+'.next';
    try{writeFileSync(temp,JSON.stringify(state),{mode:0o600,flush:true});renameSync(temp,store);}
    catch(error){try{unlinkSync(temp);}catch{} throw error;}
  }
}:openTrailStore(store,{legacyPath:process.env.TRAIL_STORE?undefined:'/state/trail.json'});
const game=createGame(graph,{
  cap:bounded(process.env.GIFT_DAILY_CAP,10,100),
  odds:bounded(process.env.GIFT_ODDS_PER_40000,10,40000),
  ...disk
});

function json(res,status,body){
  if(!res.headersSent)res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff',...(status===429?{'Retry-After':'5'}:status===503?{'Retry-After':'1'}:{})})
    .end(JSON.stringify(body));
}

function browserId(req,res){
  const existing=(req.headers.cookie??'').match(/(?:^|;\s*)trail_browser=([a-f0-9]{32})(?:;|$)/)?.[1];
  if(existing)return existing;
  const id=randomBytes(16).toString('hex');
  res.setHeader('Set-Cookie','trail_browser='+id+'; Path=/api/trail; Max-Age=86400; HttpOnly; SameSite=Lax'+
    (req.headers['x-forwarded-proto']==='https'?'; Secure':''));
  return id;
}
const schedule=createAssignmentQueue({maxWaitMs:450});
function sweep(){
  try{game.sweepExpired();}
  catch(error){console.warn('Could not remove expired trails:',error.code??error.name);}
}
sweep();
setInterval(sweep,60_000).unref();
const server=createServer(async(req,res)=>{
  try{
    const route=/^\/api\/trail\/(start|resume|scan|leave)$/.exec(req.url);
    if(!route||req.method!=='POST')return json(res,404,{error:'Unknown trail endpoint'});
    if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']??''))return json(res,415,{error:'Use application/json'});
    let body='', bytes=0;
    for await(const part of req){bytes+=part.length;if(bytes>16000){json(res,413,{error:'Trail request too large'});return;}body+=part;}
    let input;try{input=JSON.parse(body);}catch{return json(res,400,{error:'Invalid JSON'});}
    if(!input||typeof input!=='object'||Array.isArray(input))return json(res,400,{error:'Invalid trail request'});
    const player=browserId(req,res),mode=req.headers['x-trail-routing-mode'];
    if(route[1]==='resume')return json(res,200,game.resume({...input,player}));
    if(route[1]==='start'){
      const existing=input.force!==true&&game.existing({start:input.start,player});
      if(existing)return json(res,200,existing);
      if(planner.startSaturated(input.start,game.routingContext(player).assigned))
        return json(res,429,{error:'Paths are busy. Try again shortly.'});
    }
    await schedule(async()=>{
      // A caller whose connection already closed should not hold space on a route.
      if(req.aborted||res.destroyed)return;
      if(route[1]==='leave')return json(res,200,game.leave({token:input.token,player}));
      if(route[1]==='start'){
        const {start,preferred}=input,force=input.force===true;
        const previous=!force&&game.existing({start,player});
        if(previous)return json(res,200,previous);
        const plan=await planner.start({start,preferred,mode,...game.routingContext(player)});
        if(!req.aborted&&!res.destroyed)return json(res,200,game.start({...plan,player,force}));
        return;
      }
      const point=game.prepareScan({...input,player});
      let refreshedRoute;
      if(point)refreshedRoute=await planner.route({...point,mode,assigned:game.routingContext(player).assigned});
      if(!req.aborted&&!res.destroyed)
        return json(res,200,game.scan({...input,player,route:refreshedRoute,rerouteAttempted:!!point}));
    });
  }catch(error){if(!error.status)console.warn('Trail operation unavailable:',error.code??error.name);return json(res,error.status??503,{error:error.status?error.message:'Trail is temporarily unavailable. A failed scan is never charged or consumed.'});}
});
server.requestTimeout=10000;
server.listen(Number(process.env.TRAIL_PORT??7993),'0.0.0.0');
