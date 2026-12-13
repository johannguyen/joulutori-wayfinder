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
