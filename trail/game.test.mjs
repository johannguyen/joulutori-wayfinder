import assert from 'node:assert/strict';
import test from 'node:test';
import {createGame} from './game.mjs';

const graph={nodes:[{id:'gate',kind:'gate',x:0,y:0},{id:'a',kind:'junction',x:0,y:10},{id:'b',kind:'junction',x:0,y:20},{id:'stall',kind:'stall',x:10,y:20}],edges:[{a:'gate',b:'a',meters:10},{a:'a',b:'b',meters:10},{a:'b',b:'stall',meters:10}]};
const player=n=>n.toString(16).padStart(32,'0');
const input=n=>({player:player(n),start:'gate',entry:'gate',to:'stall',path:['gate','a','b','stall']});
test('partial trail, exact order, idempotent response, shared cap, Helsinki reset',()=>{
  let saved; let now=new Date('2026-12-13T21:59:55Z'); let rolls=0;
  const dependencies={cap:1,odds:100,roll:()=>{rolls++;return 0;},choose:()=>0,now:()=>now,load:()=>saved,save:s=>{saved=s;}};
  let game=createGame(graph,dependencies);
  const a=game.start(input(1));assert.equal(game.start(input(1)).token,a.token);
  const b=game.start(input(2));
  assert.equal(a.next.checkpoint,'b');assert.equal(a.next.meters,20);assert(!JSON.stringify(a).includes('"b","stall"'));
  assert.throws(()=>game.start({...input(3),entry:'other'}),{status:400});
  assert.throws(()=>game.scan({token:a.token,checkpoint:'stall',index:0}),{status:409});
  const first=game.scan({token:a.token,checkpoint:'b',index:0});assert.equal(first.stamp.won,true);assert.equal(first.remaining,0);
  assert.equal(game.scan({token:a.token,checkpoint:'b',index:0}).replayed,true);assert.equal(rolls,1);
  game=createGame(graph,dependencies);assert.equal(game.resume({token:a.token}).gift.code,first.gift.code);
  assert.equal(game.scan({token:b.token,checkpoint:'b',index:0}).gift,null);
  assert.equal(game.scan({token:a.token,checkpoint:'stall',index:1}).complete,true);
  now=new Date('2026-12-13T22:00:00Z');assert.equal(game.pool().remaining,1);
  assert.throws(()=>game.resume({token:a.token}),{status:404});
});
test('a failed store write never commits progress',()=>{
  let saved;let broken=false;
  const game=createGame(graph,{odds:100,load:()=>saved,save:s=>{if(broken) throw Error('test disk full');saved=s;}});
  const a=game.start(input(1));broken=true;
  assert.throws(()=>game.scan({token:a.token,checkpoint:'b',index:0}),/disk full/);
  assert.equal(game.resume({token:a.token}).index,0);assert.equal(game.pool().remaining,10);
});

test('one draw for an entire Helsinki day, never repeated by a longer or restarted trail',()=>{
  let count=0; const game=createGame(graph,{roll:()=>{count++;return 39999;},choose:()=>0,load:()=>null,save:()=>{}});
  const a=game.start(input(7)); game.scan({token:a.token,checkpoint:'b',index:0});
  game.scan({token:a.token,checkpoint:'stall',index:1});
  const b=game.start(input(7)); game.scan({token:b.token,checkpoint:'b',index:0});
  assert.equal(count,1);
  assert.deepEqual([game.pool().cap,game.pool().odds,game.pool().denominator],[10,10,40000]);
});
