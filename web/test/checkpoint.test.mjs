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
