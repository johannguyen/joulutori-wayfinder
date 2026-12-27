import test from 'node:test';
import assert from 'node:assert/strict';
import {createPlannerController} from '../src/features/planner/planner-controller.ts';
import type {Market,PlannedRoute} from '../src/models/market.ts';
import type {PlannerRequest} from '../src/services/planner-api.ts';

const market:Market={
  nodes:[
    {id:'gate-kauppakatu',name:'Kauppakatu',kind:'gate',x:0,y:0},
    {id:'corner',name:'Corner',kind:'junction',x:10,y:0},
    {id:'stall-15',name:'Jam',kind:'stall',x:10,y:10},
  ],
  edges:[
    {id:'aisle-east',a:'gate-kauppakatu',b:'corner',meters:10,capacity:10},
    {id:'aisle-south',a:'corner',b:'stall-15',meters:10,capacity:10},
  ],
};

const route=(from:string,phase:PlannedRoute['phase']='auto'):PlannedRoute=>{
  const nodes=from==='corner'?['corner','stall-15']:['gate-kauppakatu','corner','stall-15'];
  const edges=from==='corner'?['aisle-south']:['aisle-east','aisle-south'];
  const path={nodes,edges,meters:edges.length*10,score:edges.length*10};
  return {backend:'dotnet',source:'simulated',phase,counts:{},quiet:path,shortest:path};
};

function fixture(){
  const calls:Array<{from:string;to:string;scenario:string;signal?:AbortSignal;reply(value:unknown):void;fail():void}>=[];
  const request:PlannerRequest=async <T>(path:string,validator:(value:unknown)=>value is T,signal?:AbortSignal):Promise<T>=>{
    if(path==='/api/market'){
      if(!validator(market))throw new Error('Rejected market');
      return market;
    }
    const params=new URLSearchParams(path.split('?')[1]);
    return new Promise<T>((restore,reject)=>calls.push({
      from:params.get('from')??'',to:params.get('to')??'',scenario:params.get('scenario')??'',signal,
      reply(value){if(validator(value))restore(value);else reject(new Error('Invalid route'));},
      fail(){reject(new Error('Unavailable'));},
    }));
  };
  return {planner:createPlannerController(async()=>request),calls};
}
const tick=async()=>{await Promise.resolve();await Promise.resolve();};

test('a known checkpoint URL starts only with a real place and stall',async()=>{
  const {planner,calls}=fixture();
  await planner.load(new URLSearchParams('start=gate-kauppakatu&to=stall-15&via=checkpoint'));
  assert.match(planner.snapshot().startNote,/^Start from visual checkpoint: Kauppakatu/);
  assert.deepEqual(calls.map(({from,to,scenario})=>({from,to,scenario})),[{from:'gate-kauppakatu',to:'stall-15',scenario:'auto'}]);
  planner.stop();
  const invalid=fixture();
  await invalid.planner.load(new URLSearchParams('start=corner&to=https://example.invalid'));
  assert.match(invalid.planner.snapshot().startNote,/isn’t on this map/);
  assert.equal(invalid.planner.snapshot().preselectedShop,undefined);
  assert.equal(invalid.planner.plan('corner','stall-15'),false);
  assert.equal(invalid.calls.length,0);
});

test('scenario replacement and offline cancellation reject obsolete routes',async()=>{
  const {planner,calls}=fixture();
  await planner.load(new URLSearchParams());
  assert.equal(planner.plan('gate-kauppakatu','stall-15'),true);
  planner.chooseScenario('west');
  assert.equal(calls[0].signal?.aborted,true);
  calls[1].reply(route('gate-kauppakatu','west'));
  await tick();
  calls[0].reply(route('gate-kauppakatu','east'));
  await tick();
  assert.equal(planner.snapshot().route?.phase,'west');
  const refreshing=planner.refresh();
  planner.offline();
  assert.equal(calls[2].signal?.aborted,true);
  calls[2].reply(route('gate-kauppakatu','calm'));
  await refreshing;
  assert.equal(planner.snapshot().route?.phase,'west');
  assert.equal(planner.snapshot().stale,true);
  planner.advance();
  assert.equal(planner.snapshot().current,'gate-kauppakatu');
});

test('rejects invalid backend paths and advances from the next confirmed walking leg',async()=>{
  const {planner,calls}=fixture();
  await planner.load(new URLSearchParams());
  planner.plan('gate-kauppakatu','stall-15');
  calls[0].reply(route('corner'));
  await tick();
  assert.equal(planner.snapshot().route,null);
  assert.equal(planner.snapshot().stale,true);
  const retry=planner.refresh();
  calls[1].reply(route('gate-kauppakatu'));
  await retry;
  assert.equal(planner.snapshot().stale,false);
  planner.advance();
  assert.equal(calls[2].from,'corner');
  assert.equal(planner.snapshot().crossed[0],'gate-kauppakatu');
  assert.equal(planner.snapshot().incoming,'gate-kauppakatu');
  calls[2].reply(route('corner'));
  await tick();
  planner.advance();
  assert.equal(planner.snapshot().arrived,true);
  assert.equal(planner.snapshot().route,null);
  assert.equal(calls.length,3);
  assert.match(planner.snapshot().message,/reached your destination/);
});
