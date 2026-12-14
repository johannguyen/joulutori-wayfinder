import assert from 'node:assert/strict';
import test from 'node:test';
import type { TrailRound } from '../src/models/trail.ts';
import { HttpError } from '../src/services/http.ts';
import { gameCall, validTrailRound } from '../src/services/trail-api.ts';

const active: TrailRound = {
  token: 'test-round', marker: 'gate-north', position: 'gate-north',
  index: 0, next: { checkpoint: 'stall-4', points: [{x: 4, y: 7}, {x: 9, y: 11}], meters: 10 },
  cameraAt: null, stamp: null, complete: false, backend: 'rust', replayed: false,
};

test('only valid trail response shapes reach the view', () => {
  assert(validTrailRound(active));
  assert(validTrailRound({ ...active, complete: true, next: null }));
  assert.equal(validTrailRound({ ...active, complete: false, next: null }), false);
  assert.equal(validTrailRound({ ...active, backend: 'other' }), false);
  assert.equal(validTrailRound({ ...active, next: { ...active.next, points: [{x: '4', y: 7}] } }), false);
});

test('the game service sends typed checkpoint and session requests', async t => {
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    assert.equal(input, '/api/trail/start');
    assert.equal(init?.method, 'POST');
    assert.equal(new Headers(init?.headers).get('X-Trail-Backend'), 'rust');
    assert.deepEqual(JSON.parse(String(init?.body)), {start: 'gate-north', preferred: 'rust', force: false});
    return Response.json(active);
  });
  assert.deepEqual(await gameCall('start', { start: 'gate-north', preferred: 'rust', force: false }), active);
});

test('preserves conflict status and rejects malformed success responses', async t => {
  const mocked = t.mock.method(globalThis, 'fetch', async () => Response.json({error:'Wrong sign'}, {status:409}));
  await assert.rejects(gameCall('scan', {token:active.token, checkpoint:'stall-5', index:0}),
    (error: unknown) => error instanceof HttpError && error.status === 409 && error.message === 'Wrong sign');
  mocked.mock.mockImplementation(async () => Response.json({next: null}));
  await assert.rejects(gameCall('resume', {token:active.token}), /Secret Trail is unavailable/);
  mocked.mock.mockImplementation(async () => Response.json({left:true}));
  assert.deepEqual(await gameCall('leave', {token:active.token}), {left:true});
});
