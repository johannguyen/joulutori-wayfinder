import test from 'node:test';
import assert from 'node:assert/strict';
import {trailLaunch} from '../src/features/trail/trailLaunch.ts';

test('legacy QR links open the map without losing the scan or demo parameters',()=>{
  const launch=trailLaunch('https://market.example/?scan=stall-9&demo=1');
  assert.equal(launch.replacement,'/game?scan=stall-9&demo=1');
  assert.equal(launch.initialScan,'stall-9');
  assert.equal(launch.tabletop,true);
  assert.equal(trailLaunch('https://market.example/game.html?start=gate-north').initialStart,'gate-north');
});

test('only the map enables local testing or explicit tabletop mode',()=>{
  assert.equal(trailLaunch('http://[::1]:8070/game').localhost,true);
  assert.equal(trailLaunch('http://localhost:8070/?demo=1').tabletop,false);
  assert.equal(trailLaunch('https://market.example/game').localhost,false);
});
