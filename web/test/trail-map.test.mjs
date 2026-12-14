import test from 'node:test';
import assert from 'node:assert/strict';
import {pairedFootprints,stopName} from '../src/trail-map.js';

test('route frames contain two alternating prints and follow turns',()=>{
  const pairs=pairedFootprints([{x:0,y:0},{x:0,y:0},{x:30,y:0},{x:30,y:36}]);
  assert(pairs.length>1);
  assert(pairs.every(pair=>pair.length===2&&pair[0].side===1&&pair[1].side===-1));
  assert.equal(pairs[0][0].angle,90);
  assert.equal(pairs.at(-1)[1].angle,180);
  assert(pairs[0].every(p=>Math.abs(p.y)<=3));
  assert(pairs.at(-1).every(p=>Math.abs(p.x-30)<=3));
  assert.deepEqual(pairedFootprints([{x:0,y:0},{x:0,y:0}]),[]);
  assert.equal(pairedFootprints([{x:0,y:0},{x:3,y:0}])[0].length,2);
});
test('fallback demo store names and normalized gate labels',()=>{
  assert.equal(stopName({id:'stall-4',kind:'stall',name:'Stall 4'}),'Store 4');
  assert.equal(stopName({id:'stall-4',kind:'stall',name:'Winter Bakery'}),'Winter Bakery');
  assert.equal(stopName({id:'gate-kauppakatu',kind:'gate',name:'Kauppakatu gate'}),'Gate Kauppakatu');
  assert.equal(stopName({id:'gate-north',kind:'gate',name:'North gate'}),'Gate North');
});
