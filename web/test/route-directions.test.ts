import test from 'node:test';
import assert from 'node:assert/strict';
import {getDirections} from '../src/features/planner/routeDirections.ts';
import type {MarketNode} from '../src/models/market.ts';

const gate:MarketNode={id:'gate',name:'North Gate',kind:'gate',x:0,y:0};
const stall:MarketNode={id:'stall',name:'Jam',kind:'stall',x:4,y:0};
const state={index:new Map([[gate.id,gate],[stall.id,stall]]),current:gate.id,destination:stall.id,
  incoming:null,arrived:false,stale:true,crossed:['prior']};

test('planner direction model maintains stale warnings and confirmed destination labels',()=>{
  const path={nodes:[gate.id,stall.id],edges:['path'],meters:4,score:4};
  const directions=getDirections(path,[{from:0,to:1,meters:4,checkpoint:stall.id}],state);
  assert.equal(directions?.step,2);
  assert.equal(directions?.title,'Last available instruction');
  assert.match(directions?.instruction??'',/^Head east/);
  assert.match(directions?.details??'',/4 m/);
  assert.equal(getDirections(undefined,[],{...state,arrived:true})?.arrived,true);
  assert.equal(getDirections(undefined,[],state),null);
});
