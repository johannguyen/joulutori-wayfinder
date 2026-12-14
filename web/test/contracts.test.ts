import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { validMarket, validRoute } from '../src/services/planner-api.ts';
import { filteredPlaces, nodeDirection, turnDirection, walkingLegs } from '../src/services/market-routing.ts';

const graph: unknown = JSON.parse(await readFile(new URL('../../data/market.json', import.meta.url), 'utf8'));
assert(validMarket(graph));
const places = graph.nodes.filter(n => n.kind !== 'junction');

test('search resolves numbered stalls exactly, by shop goods, and by gate name', () => {
  for (const search of ['36', 'STALL-36', 'stall 36']) {
    assert.deepEqual(filteredPlaces(places, search).map(p => p.id), ['stall-36']);
  }
  assert.ok(filteredPlaces(places, 'Gingerbread').some(p => p.id === 'stall-1'));
  assert.ok(filteredPlaces(places, 'Raatihuone').some(p => p.id === 'gate-raatihuone'));
});

test('directions distinguish screen-relative turns and heading', () => {
  assert.equal(nodeDirection({x: 0, y: 0}, {x: 4, y: 0}), 'east');
  assert.equal(turnDirection({x: 0, y: 0}, {x: 4, y: 0}, {x: 4, y: 5}), 'Turn right');
  assert.equal(turnDirection({x: 0, y: 0}, {x: 4, y: 0}, {x: 4, y: -5}), 'Turn left');
});

test('graph and protocol validators reject partial data', () => {
  assert.ok(validMarket(graph));
  assert.equal(validMarket({ ...graph, edges: [{ ...graph.edges[0], capacity: 0 }] }), false);
  const route = { nodes: ['a','b'], edges: ['e1'], meters: 10, score: 12 };
  const frame = { source: 'simulated', backend: 'rust', counts: { e1: 4 }, shortest: route, quiet: route };
  assert.ok(validRoute(frame));
  assert.equal(validRoute({ ...frame, counts: { e1: -1 } }), false);
  assert.equal(validRoute({ ...frame, quiet: { ...route, nodes: ['a'] } }), false);
});

test('walking instructions fold stall subsegments without losing distance or crossing a turn', () => {
  const nodes = new Map([
    {id: 'gate', x: 0, y: 0}, {id: 'stall-a', x: 10, y: 0},
    {id: 'corner', x: 20, y: 1}, {id: 'stall-b', x: 20, y: 20},
    {id: 'destination', x: 20, y: 30},
  ].map(node => [node.id, node]));
  const edges = new Map([['a', {meters: 10}], ['b', {meters: 11}], ['c', {meters: 19}], ['d', {meters: 10}]]);
  const path = {nodes: [...nodes.keys()], edges: [...edges.keys()]};
  assert.deepEqual(walkingLegs(path, nodes, edges), [
    {from: 0, to: 2, meters: 21, checkpoint: 'corner'},
    {from: 2, to: 4, meters: 29, checkpoint: 'destination'},
  ]);
  assert.equal(turnDirection(nodes.get(path.nodes[1]), nodes.get(path.nodes[2]), nodes.get(path.nodes[3])), 'Turn right');
  assert.equal(path.edges.length, 4);
});
