import assert from 'node:assert/strict';
import test from 'node:test';
import {createGame} from './game.mjs';

const graph={nodes:[{id:'gate',kind:'gate',x:0,y:0},{id:'a',kind:'junction',x:0,y:10},{id:'b',kind:'junction',x:0,y:20},{id:'stall',kind:'stall',x:10,y:20}],edges:[{a:'gate',b:'a',meters:10},{a:'a',b:'b',meters:10},{a:'b',b:'stall',meters:10}]};
const player=n=>n.toString(16).padStart(32,'0');
const input=n=>({player:player(n),start:'gate',entry:'gate',to:'stall',path:['gate','a','b','stall']});
const scan=(a,n,checkpoint,index)=>({token:a.token,player:player(n),checkpoint,index});
test('partial trail, exact order, authenticated replay, cap, Helsinki reset',()=>{
  let saved; let now=new Date('2026-12-13T21:59:55Z'); let rolls=0;
  const dependencies={cap:1,odds:40000,roll:()=>{rolls++;return 0;},now:()=>now,load:()=>saved,save:s=>{saved=s;}};
  let game=createGame(graph,dependencies);
  const a=game.start(input(1));assert.equal(game.start(input(1)).token,a.token);
  const b=game.start(input(2));
  assert.equal(a.next.checkpoint,'b');assert.equal(a.next.meters,20);assert(!JSON.stringify(a).includes('"b","stall"'));
  assert.throws(()=>game.start({...input(3),entry:'other'}),{status:400});
  assert.throws(()=>game.scan(scan(a,1,'stall',0)),{status:409});
  assert.throws(()=>game.scan(scan(a,2,'b',0)),{status:404});
  const first=game.scan(scan(a,1,'b',0));assert.equal(first.stamp.won,true);assert.equal(first.remaining,0);assert.equal(first.odds,0);
  assert.equal(game.scan(scan(a,1,'b',0)).replayed,true);assert.equal(rolls,1);
  game=createGame(graph,dependencies);assert.equal(game.resume({token:a.token,player:player(1)}).gift.code,first.gift.code);
  assert.equal(game.scan(scan(b,2,'b',0)).gift,null);
  assert.equal(game.scan(scan(a,1,'stall',1)).complete,true);
  now=new Date('2026-12-13T22:00:00Z');assert.equal(game.pool().remaining,1);
  assert.throws(()=>game.resume({token:a.token,player:player(1)}),{status:404});
});
test('a failed store write never commits progress',()=>{
  let saved;let broken=false;
  const game=createGame(graph,{roll:()=>0,load:()=>saved,save:s=>{if(broken) throw Error('test disk full');saved=s;}});
  const a=game.start(input(1));broken=true;
  assert.throws(()=>game.scan(scan(a,1,'b',0)),/disk full/);
  assert.equal(game.resume({token:a.token,player:player(1)}).index,0);assert.equal(game.pool().remaining,10);
});
test('each new checkpoint gets a draw, one win per browser, odds shrink with stock',()=>{
  let rolls=0; const values=[10,9,9,8];
  const game=createGame(graph,{roll:()=>values[rolls++],load:()=>null,save:()=>{}});
  assert.deepEqual([game.pool().cap,game.pool().odds,game.pool().denominator],[10,10,40000]);
  const a=game.start(input(7));
  assert.equal(game.scan(scan(a,7,'b',0)).gift,null);
  assert.equal(game.scan(scan(a,7,'b',0)).replayed,true);
  assert(game.scan(scan(a,7,'stall',1)).gift);
  assert.equal(game.pool().odds,9);
  const b=game.start(input(9));
  assert.equal(game.scan(scan(b,9,'b',0)).gift,null);
  assert(game.scan(scan(b,9,'stall',1)).gift);
  assert.equal(game.pool().odds,8);
  const c=game.start(input(7)); game.scan(scan(c,7,'b',0)); game.scan(scan(c,7,'stall',1));
  assert.equal(rolls,4);
});
