export function trailLaunch(href: string) {
  const url = new URL(href);
  const query = url.searchParams;
  const legacy = url.pathname === '/game.html' || (url.pathname === '/' && (query.has('scan') || query.has('start')));
  if (legacy) url.pathname = '/game';
  const mapView = url.pathname === '/game';
  return {
    replacement: legacy ? url.pathname + url.search : null,
    initialScan: query.get('scan'),
    initialStart: query.get('start'),
    mapView,
    tabletop: mapView && query.get('demo') === '1',
    localhost: mapView && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname),
  };
}
