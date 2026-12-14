import test from 'node:test';
import assert from 'node:assert/strict';
import {checkpointLink} from '../src/checkpoint-link.js';
test('converts only same-origin known labels; keeps valid destination',()=>{
  const base='http://phone.test:7990';
  assert.equal(checkpointLink(base+'/?start=gate-stage',base,'stall-36'),'/?start=gate-stage&via=checkpoint&to=stall-36');
  assert.equal(checkpointLink(base+'/?start=stall-55&to=https://else.test',base,'evil'),'/?start=stall-55&via=checkpoint');
  for(const payload of ['https://else.test/?start=stall-4',base+'/?start=stall-56',base+'/?start=stall-1&start=stall-2',base+'/wrong?start=stall-5','javascript:alert(1)'])
    assert.equal(checkpointLink(payload,base),null);
});

test('trail reader accepts only same-site stall/gate labels and rejects junction IDs', async()=>{
  const {trailScanLink}=await import('../src/checkpoint-link.js');
  const base='http://phone.test:7990';
  assert.equal(trailScanLink(base+'/?scan=gate-stage',base,'start'),'/?start=gate-stage');
  assert.equal(trailScanLink(base+'/?scan=stall-24',base,'next'),'/?scan=stall-24');
  assert.equal(trailScanLink(base+'/?scan=front-24',base,'next'),null);
  assert.equal(trailScanLink(base+'/?scan=front-24',base,'start'),null);
  assert.equal(trailScanLink(base+'/?scan=front-24&start=gate-stage',base,'next'),null);
  assert.equal(trailScanLink('https://outside.test/?scan=front-24',base,'next'),null);
});

test('real and tabletop scans keep the full map without trusting QR query flags', async()=>{
  const {trailScanLink}=await import('../src/checkpoint-link.js');
  const base='http://phone.test:7990';
  assert.equal(trailScanLink(base+'/game.html?scan=stall-24',base,'next'),'/game?scan=stall-24');
  assert.equal(trailScanLink(base+'/?scan=gate-north',base,'start','map'),'/game?start=gate-north');
  assert.equal(trailScanLink(base+'/?scan=stall-24',base,'next','demo'),'/game?scan=stall-24&demo=1');
  assert.equal(trailScanLink(base+'/game.html?scan=stall-24&demo=1',base,'next'),'/game?scan=stall-24');
  assert.equal(trailScanLink(base+'/game?scan=stall-24',base,'next'),'/game?scan=stall-24');
  assert.equal(trailScanLink(base+'/game.html?scan=front-24',base,'next','map'),null);
});

test('printed labels still encode the original location URL, not a game page or a round',async()=>{
  const {printedTrailURL}=await import('../src/checkpoint-link.js');
  const origin='https://market.example';
  assert.equal(printedTrailURL('stall-24',origin),origin+'/?scan=stall-24');
  assert.equal(printedTrailURL('gate-stage',origin),origin+'/?scan=gate-stage');
});

test('the game extracts a location directly from printed links or location-only QR text',async()=>{
  const {trailSignId}=await import('../src/checkpoint-link.js');
  const same='https://market.example';
  assert.equal(trailSignId(same+'/?scan=gate-north',same),'gate-north');
  assert.equal(trailSignId('joulutori:stall-24',same),'stall-24');
  assert.equal(trailSignId('joulutori:front-24',same),null);
  assert.equal(trailSignId('https://outside.test/?scan=gate-north',same),null);
});
