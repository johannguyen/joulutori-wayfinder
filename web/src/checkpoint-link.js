const stall = /^stall-(?:[1-9]|[1-4][0-9]|5[0-5])$/;
const gates = new Set(['gate-kauppakatu','gate-raatihuone','gate-north','gate-stage']);
export function checkpointLink(payload, origin, destination) {
  let link;
  try { link = new URL(payload); } catch { return null; }
  if (link.origin !== origin || !['/', '/planner.html'].includes(link.pathname) || link.username || link.password ||
      link.searchParams.getAll('start').length !== 1) return null;
  const start = link.searchParams.get('start');
  if (!stall.test(start) && !gates.has(start)) return null;
  const params = new URLSearchParams({start,via:'checkpoint'});
  if (stall.test(destination ?? '')) params.set('to',destination);
  return (link.pathname==='/planner.html'?'/planner.html':'/')+'?'+params;
}

export function trailScanLink(payload, origin, mode, view) {
  if(!['start','next'].includes(mode))return null;
  let url;
  try {url=new URL(payload);} catch {return null;}
  if(url.origin!==origin||url.username||url.password||!['/','/planner.html','/game.html'].includes(url.pathname))return null;
  const ids=[...url.searchParams.getAll('scan'),...url.searchParams.getAll('start')];
  if(ids.length!==1)return null;
  const [id]=ids;
  const isStart=stall.test(id)||gates.has(id);
  if(!isStart)return null;
  const map=view==='map'||view==='demo'||url.pathname==='/game.html';
  return (map?'/game.html':'/')+'?'+new URLSearchParams({[mode==='start'?'start':'scan']:id,...(view==='demo'?{demo:'1'}:{})});
}

/** Printed labels use a stable entry URL, independent of the game page or round. */
export function printedTrailURL(sign,origin){
  return new URL('/?'+new URLSearchParams({scan:sign}),origin).href;
}
