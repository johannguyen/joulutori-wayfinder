const key = 'joulutori-wayfinder.backend';
const isBackend = name => name === 'rust' || name === 'dotnet';
const alternate = name => name === 'rust' ? 'dotnet' : 'rust';
const id = value => typeof value === 'string' && value.length > 0;
const finite = value => typeof value === 'number' && Number.isFinite(value);

export function validMarket(value) {
  return value && Array.isArray(value.nodes) && Array.isArray(value.edges) &&
    value.nodes.every(n => n && id(n.id) && id(n.name) && ['stall', 'gate', 'junction'].includes(n.kind) && finite(n.x) && finite(n.y)) &&
    value.edges.every(e => e && id(e.id) && id(e.a) && id(e.b) && finite(e.meters) && e.meters > 0 && finite(e.capacity) && e.capacity > 0);
}

const validPath = value => value && Array.isArray(value.nodes) && value.nodes.every(id) &&
  Array.isArray(value.edges) && value.edges.every(id) && value.nodes.length === value.edges.length + 1 &&
  finite(value.meters) && value.meters >= 0 && finite(value.score);

export function validRoute(value) {
  return value && isBackend(value.backend) && value.source === 'simulated' &&
    value.counts && typeof value.counts === 'object' &&
    Object.values(value.counts).every(count => finite(count) && count >= 0) &&
    validPath(value.shortest) && validPath(value.quiet);
}

async function download(url, validator, signal) {
  const timeout = AbortSignal.timeout(4500);
  const response = await fetch(url, { cache: 'no-store', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!response.ok) {
    const error = new Error('Request returned ' + response.status);
    error.status = response.status;
    throw error;
  }
  const value = await response.json();
  if (!validator(value)) throw new Error('Unexpected data from backend');
  return value;
}

export async function connect() {
  let compare = false;
  try {
    compare = await download('/mode.json', result => result?.mode === 'compare').then(() => true);
  } catch { /* Direct Rust or .NET server. */ }
  let saved;
  try { saved = sessionStorage.getItem(key); } catch { /* Storage is optional. */ }
  let selected = compare ? isBackend(saved) ? saved : Math.random() < 0.5 ? 'rust' : 'dotnet' : null;
  let generation = 0;
  function setBackend(value) {
    if (!compare || !value) return;
    selected = value;
    try { sessionStorage.setItem(key, value); } catch { /* A live session still works. */ }
  }
  setBackend(selected);

  return async function request(path, validator, signal) {
    const start = selected;
    const run = ++generation;
    const get = backend => download((backend ? '/backend/' + backend : '') + path, validator, signal);
    try {
      return await get(start);
    } catch (error) {
      if (!start || signal?.aborted || (error.status >= 400 && error.status < 500)) throw error;
      const fallback = alternate(start);
      const result = await get(fallback);
      if (run === generation && !signal?.aborted) setBackend(fallback);
      return result;
    }
  };
}
