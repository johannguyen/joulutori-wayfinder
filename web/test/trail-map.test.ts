import test from 'node:test';
import assert from 'node:assert/strict';
import {footprints,stopName} from '../src/services/trail-map.ts';

test('the full trail alternates left/right prints and walks both sides of a turn',()=>{
  const trail=footprints([{x:0,y:0},{x:0,y:0},{x:48,y:0},{x:48,y:48}]);
  assert.equal(trail.length,6);
  assert.deepEqual(trail.map(p=>p.side),[1,-1,1,-1,1,-1]);
  assert(trail.slice(0,3).every(p=>p.angle===90&&Math.abs(p.y)<=3));
  assert(trail.slice(3).every(p=>p.angle===180&&Math.abs(p.x-48)<=3));
  assert.deepEqual(footprints([{x:0,y:0},{x:0,y:0}]),[]);
});
test('fallback demo store names and normalized gate labels',()=>{
  assert.equal(stopName({id:'stall-4',kind:'stall',name:'Stall 4'}),'Store 4');
  assert.equal(stopName({id:'stall-4',kind:'stall',name:'Winter Bakery'}),'Winter Bakery');
  assert.equal(stopName({id:'gate-kauppakatu',kind:'gate',name:'Kauppakatu gate'}),'Gate Kauppakatu');
  assert.equal(stopName({id:'gate-north',kind:'gate',name:'North gate'}),'Gate North');
});
