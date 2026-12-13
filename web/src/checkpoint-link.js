const stall = /^stall-(?:[1-9]|[1-4][0-9]|5[0-5])$/;
const gates = new Set(['gate-kauppakatu','gate-raatihuone','gate-north','gate-stage']);
export function checkpointLink(payload, origin, destination) {
  let link;
  try { link = new URL(payload); } catch { return null; }
  if (link.origin !== origin || link.pathname !== '/' || link.username || link.password ||
      link.searchParams.getAll('start').length !== 1) return null;
  const start = link.searchParams.get('start');
  if (!stall.test(start) && !gates.has(start)) return null;
  const params = new URLSearchParams({start,via:'checkpoint'});
  if (stall.test(destination ?? '')) params.set('to',destination);
  return '/?'+params;
}
