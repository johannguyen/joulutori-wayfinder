const svgNamespace = 'http://www.w3.org/2000/svg';
const abbreviations = {
  'gate-kauppakatu': 'Kauppakatu', 'gate-raatihuone': 'Raatihuone',
  'gate-north': 'North gate', 'gate-stage': 'Stage gate',
};

export function goodsText(node) {
  return typeof node.goods === 'string' ? node.goods :
    Array.isArray(node.goods) ? node.goods.filter(value => typeof value === 'string').join(', ') : '';
}
export function displayName(node) {
  return node?.name ?? 'Unknown place';
}
export function stallNumber(id) {
  return id.match(/^stall-(\d+)$/)?.[1];
}
export function filteredPlaces(places, query) {
  const clean = value => value.normalize('NFKD').replace(/\p{Diacritic}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase();
  const tokens = clean(query).split(/\s+/).filter(Boolean);
  if (!tokens.length) return places;
  const numberQuery = clean(query).match(/^(?:stall )?(\d+)$/)?.[1];
  if (numberQuery) {
    return places.filter(p => stallNumber(p.id) === numberQuery);
  }
  return places.filter(p => {
    const searchable = clean(`${p.name} ${p.id} ${goodsText(p)}`);
    return tokens.every(token => searchable.includes(token));
  });
}
export function nodeDirection(before, after) {
  if (!before || !after) return '';
  const dx = after.x - before.x;
  const dy = after.y - before.y;
  if (dx === 0 && dy === 0) return '';
  const words = ['east', 'southeast', 'south', 'southwest', 'west', 'northwest', 'north', 'northeast'];
  const sector = (Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8;
  return words[sector];
}
export function turnDirection(prev, at, next) {
  if (!prev || !at || !next) return '';
  const a = Math.atan2(at.y - prev.y, at.x - prev.x);
  const b = Math.atan2(next.y - at.y, next.x - at.x);
  const turn = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  if (Math.abs(turn) < Math.PI / 7) return 'Continue';
  if (Math.abs(turn) > Math.PI * .83) return 'Turn back';
  return turn > 0 ? 'Turn right' : 'Turn left';
}

function svg(tag, attributes = {}, text) {
  const result = document.createElementNS(svgNamespace, tag);
  for (const [k, v] of Object.entries(attributes)) result.setAttribute(k, v);
  if (text !== undefined) result.textContent = text;
  return result;
}
function wing(root, tag, attributes = {}, text) {
  const result = svg(tag, attributes, text);
  root.append(result);
  return result;
}

// Keep edge-level geometry and crowd counts; coalesce only the visitor instructions.
export function walkingLegs(path, nodes, edges) {
  if (!path) return [];
  const legs = [];
  let from = 0;
  let meters = 0;
  for (let i = 1; i < path.nodes.length; i++) {
    meters += edges.get(path.edges[i - 1]).meters;
    const at = nodes.get(path.nodes[i]);
    const turn = turnDirection(nodes.get(path.nodes[i - 1]), at, nodes.get(path.nodes[i + 1]));
    if (i === path.nodes.length - 1 || (turn && turn !== 'Continue')) {
      legs.push({from, to: i, meters, checkpoint: at.id});
      from = i;
      meters = 0;
    }
  }
  return legs;
}

export function paintMap(root, graph, route, { origin, destination, kind, current, stale, nextCheckpoint }) {
  root.querySelector('#map-content')?.remove();
  const draw = wing(root, 'g', { id: 'map-content' });
  wing(draw, 'rect', { width: 760, height: 550, class: 'ground' });
  const defs = wing(draw, 'defs');
  const grid = wing(defs, 'pattern', { id: 'pavers', width: 22, height: 22, patternUnits: 'userSpaceOnUse' });
  wing(grid, 'path', { d: 'M22 0H0V22', class: 'pavers' });
  wing(draw, 'rect', { width: 760, height: 550, fill: 'url(#pavers)' });
  if (!graph) {
    wing(draw, 'text', {x: 380, y: 275, class: 'map-empty', 'text-anchor': 'middle'}, 'Loading market layout');
    return;
  }
  const nodes = new Map(graph.nodes.map(n => [n.id, n]));
  const edges = new Map(graph.edges.map(e => [e.id, e]));
  const drawEdge = (e, css, parent = draw) => {
    if (!e) return;
    const a = nodes.get(e.a);
    const b = nodes.get(e.b);
    if (!a || !b) return;
    wing(parent, 'line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: css });
  };
  const walkable = wing(draw, 'g', { 'aria-hidden': 'true' });
  graph.edges.forEach(e => drawEdge(e, 'aisle-shadow', walkable));
  graph.edges.forEach(e => {
    const count = route?.counts[e.id];
    const usage = count === undefined ? 0 : count / Math.max(1, e.capacity);
    drawEdge(e, usage > .75 ? 'aisle busy' : usage > .45 ? 'aisle moderate' : 'aisle', walkable);
  });
  const lines = wing(draw, 'g', { opacity: stale ? '.46' : '1' });
  if (route) {
    const paint = (way, selected) => route[way].edges.forEach(e => drawEdge(edges.get(e), `route-line ${way} ${selected ? 'selected' : 'reference'}`, lines));
    const other = kind === 'quiet' ? 'shortest' : 'quiet';
    paint(other, false);
    paint(kind, true);
  }

  for (const n of graph.nodes) {
    if (n.kind === 'junction') {
      wing(draw, 'circle', { cx: n.x, cy: n.y, r: 2.6, class: 'junction' });
      continue;
    }
    const selected = n.id === destination ? ' destination' : n.id === current || n.id === origin ? ' origin' : '';
    const g = wing(draw, 'g', { class: 'map-place' + selected, 'data-point': n.id });
    wing(g, 'title', {}, `${displayName(n)}${n.kind === 'stall' ? ' · Stall ' + stallNumber(n.id) : ''}`);
    if (n.kind === 'stall') {
      wing(g, 'rect', { x: n.x - 12, y: n.y - 11, width: 24, height: 22, rx: 5, class: 'stall-plot' });
      wing(g, 'text', { x: n.x, y: n.y + 4, 'text-anchor': 'middle', class: 'stall-number' }, stallNumber(n.id) ?? '');
    } else {
      wing(g, 'circle', { cx: n.x, cy: n.y, r: 10, class: 'gate-plot' });
      wing(g, 'circle', { cx: n.x, cy: n.y, r: 3, class: 'gate-core' });
      const edgeX = n.x < 100 ? n.x + 14 : n.x > 660 ? n.x - 14 : n.x;
      const anchor = n.x < 100 ? 'start' : n.x > 660 ? 'end' : 'middle';
      wing(g, 'text', { x: edgeX, y: n.y < 90 ? n.y + 24 : n.y > 485 ? n.y - 15 : n.y + 23, 'text-anchor': anchor, class: 'gate-label' }, abbreviations[n.id] ?? n.name);
    }
  }

  const checkpoint = nodes.get(current || origin);
  if (checkpoint) wing(draw, 'circle', { cx: checkpoint.x, cy: checkpoint.y, r: 16, class: 'checkpoint-ring' });
  const next = route && !stale ? nodes.get(nextCheckpoint) : null;
  if (next && next.id !== destination) {
    wing(draw, 'circle', { cx: next.x, cy: next.y, r: 8, class: 'next-checkpoint' });
    wing(draw, 'circle', { cx: next.x, cy: next.y, r: 2.5, class: 'next-checkpoint-dot' });
  }
  wing(draw, 'text', { x: 28, y: 33, class: 'north-letter' }, 'N');
  wing(draw, 'path', { d: 'M33 40v20 M28 45l5-5 5 5', class: 'north-line' });
}
