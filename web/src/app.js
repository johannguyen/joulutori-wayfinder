import QRCode from 'qrcode';
import { connect, validMarket, validRoute } from './api.js';
import { displayName, filteredPlaces, goodsText, nodeDirection, paintMap, stallNumber, turnDirection, walkingLegs } from './market.js';
import './style.css';

const $ = selector => document.querySelector(selector);
const el = (tag, css, text) => {
  const item = document.createElement(tag);
  if (css) item.className = css;
  if (text !== undefined) item.textContent = text;
  return item;
};
const ui = Object.fromEntries(['plan-form', 'origin', 'destination', 'plan', 'start-note', 'data-status',
  'route-status', 'route-options', 'map', 'map-svg-desc', 'checkpoint-link', 'sample-route', 'directions-empty', 'walking', 'step-index',
  'step-label', 'step-instruction', 'step-details', 'advance', 'steps', 'phase', 'backend', 'qr-dialog',
  'close-qr', 'qr-place', 'loopback-note', 'qr-image', 'qr-name', 'qr-url', 'print-qr', 'qr-status', 'print-sheet'
].map(id => [id, document.getElementById(id)]));

const state = {
  graph: null, request: null, index: new Map(), edges: new Map(),
  route: null, kind: 'quiet', scenario: 'auto', current: null, origin: null, destination: null,
  crossed: [], incoming: null, stale: false, pending: false, controller: null, message: '', arrived: false,
};
const scenarioLabel = {
  calm: 'Calmer aisles', west: 'West aisle rush', east: 'East aisle rush', auto: 'Automatic cycle',
};
const routeLabel = { quiet: 'Quieter walk', shortest: 'Shortest walk' };
const number = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });
const m = n => number.format(n) + ' m';
const comparePlaces = (a, b) => a.kind === b.kind
  ? a.id.localeCompare(b.id, 'en', { numeric: true }) : (a.kind === 'gate' ? -1 : 1);
function placeLabel(place) {
  if (place.kind !== 'stall') return place.name;
  const numberLabel = `Stall ${stallNumber(place.id)}`;
  return numberLabel.toLowerCase() === place.name.toLowerCase() ? numberLabel : `${numberLabel} · ${place.name}`;
}

function makeCombo(input, list, items, onSelect) {
  let selected = null;
  let options = [];
  let active = -1;
  let opened = false;

  function choose(node, notify = true) {
    selected = node;
    input.value = placeLabel(node);
    close();
    if (notify) onSelect?.(node);
  }
  function focusOption(i) {
    active = i;
    for (const [j, option] of [...list.children].entries()) option.setAttribute('aria-selected', String(j === active && !!options[j]));
    const child = list.children[active];
    if (child) {
      input.setAttribute('aria-activedescendant', child.id);
      child.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }
  function show() {
    opened = true;
    const search = selected && input.value === placeLabel(selected) ? '' : input.value;
    options = filteredPlaces(items, search);
    list.replaceChildren();
    if (!options.length) list.append(el('li', 'no-results', 'No matching locations'));
    for (const [idx, node] of options.entries()) {
      const row = el('li', 'suggestion');
      row.id = list.id + '-' + idx;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', 'false');
      row.append(el('span', 'suggestion-name', placeLabel(node)));
      const goods = goodsText(node);
      if (goods) row.append(el('span', 'suggestion-goods', goods));
      row.addEventListener('pointerdown', event => { if (event.pointerType === 'mouse') event.preventDefault(); });
      row.addEventListener('click', () => { input.focus({ preventScroll: true }); choose(node); });
      list.append(row);
    }
    active = -1;
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    input.removeAttribute('aria-activedescendant');
  }
  function close() {
    opened = false;
    active = -1;
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  input.addEventListener('input', () => { selected = null; show(); });
  input.addEventListener('click', () => { if (!opened) show(); });
  input.addEventListener('blur', () => { setTimeout(() => { if (!input.matches(':focus')) close(); }, 120); });
  input.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!opened) show();
      if (options.length) focusOption(active < 0 && event.key === 'ArrowUp' ? options.length - 1
        : (active + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
    } else if (event.key === 'Escape' && opened) {
      event.preventDefault(); close();
    } else if (event.key === 'Enter' && opened && options.length) {
      if (active >= 0 || !selected) {
        event.preventDefault();
        choose(options[Math.max(0, active)]);
      } else close();
    } else if (event.key === 'Tab') {
      close();
    }
  });

  return {
    choose,
    get() {
      if (selected) return selected;
      const matches = filteredPlaces(items, input.value);
      return input.value.trim() && matches.length === 1 ? matches[0] : null;
    },
  };
}

function status() {
  const text = state.message;
  if (ui['route-status'].textContent !== text) ui['route-status'].textContent = text;
  ui['route-status'].hidden = !text;
  ui['data-status'].textContent = !state.graph ? state.stale ? 'Unavailable' : 'Connecting' : state.stale ? 'Update delayed' : 'Simulated data';
  ui['data-status'].classList.toggle('delayed', state.stale);
  ui.phase.textContent = state.route ? scenarioLabel[state.route.phase] ?? scenarioLabel[state.scenario] : 'Awaiting a route';
  const backend = state.route?.backend;
  ui.backend.textContent = backend === 'dotnet' ? 'ASP.NET Core' : backend === 'rust' ? 'Rust' : '';
}

function buildRouteOptions() {
  const options = new Map();
  for (const kind of ['quiet', 'shortest']) {
    const button = el('button', 'route-choice ' + kind);
    button.type = 'button';
    const title = el('span', 'route-choice-label', routeLabel[kind]);
    const length = el('strong');
    const note = el('span', 'route-choice-note');
    button.append(title, length, note);
    button.addEventListener('click', () => {
      if (state.kind === kind) return;
      state.kind = kind;
      state.message = `${routeLabel[kind]} selected.`;
      paint();
    });
    ui['route-options'].append(button);
    options.set(kind, { button, length, note });
  }
  return options;
}
const routeOptions = buildRouteOptions();

function instruction(routePath, {from, to}) {
  const here = state.index.get(routePath.nodes[from]);
  const next = state.index.get(routePath.nodes[from + 1]);
  const previous = state.index.get(from === 0 ? state.incoming : routePath.nodes[from - 1]);
  const target = state.index.get(routePath.nodes[to]);
  const label = target?.kind === 'stall' ? placeLabel(target) : displayName(target);
  const direction = nodeDirection(here, next);
  if (!previous) return `Head ${direction || 'onward'} to ${label}`;
  return `${turnDirection(previous, here, next) || 'Continue'} toward ${label}`;
}
function showDirections(legs) {
  const currentPath = state.route?.[state.kind];
  const noRoute = !currentPath && !state.arrived;
  ui['directions-empty'].hidden = !noRoute;
  ui.walking.hidden = noRoute;
  if (noRoute) return;
  if (state.arrived || currentPath?.nodes.length === 1) {
    ui['step-index'].textContent = '✓';
    ui['step-label'].textContent = 'Destination reached';
    ui['step-instruction'].textContent = displayName(state.index.get(state.destination));
    ui['step-details'].textContent = 'You’ve confirmed your final checkpoint.';
    ui.advance.hidden = true;
    ui.steps.replaceChildren();
    return;
  }
  const i = state.crossed.length + 1;
  const length = legs[0].meters;
  ui['step-index'].textContent = String(i);
  ui['step-label'].textContent = state.stale ? 'Last available instruction' : 'Next checkpoint';
  ui['step-instruction'].textContent = instruction(currentPath, legs[0]);
  ui['step-details'].textContent = `${m(length)} · From ${displayName(state.index.get(state.current))}`;
  ui.advance.hidden = false;
  ui.advance.disabled = state.stale;
  ui.steps.replaceChildren();
  for (let j = 1; j < legs.length; j++) {
    const row = el('li');
    row.append(el('span', 'remaining-step', String(i+j).padStart(2, '0')), el('span', '', instruction(currentPath, legs[j])));
    row.append(el('small', '', m(legs[j].meters)));
    ui.steps.append(row);
  }
}

function paint() {
  status();
  ui['checkpoint-link'].href = '/checkpoint.html' + (state.destination ? '?' + new URLSearchParams({ to: state.destination }) : '');
  ui['route-options'].hidden = !state.route;
  if (state.route) {
    const shared = state.route.quiet.edges.join(',') === state.route.shortest.edges.join(',');
    const congestionDiff = state.route.shortest.meters < state.route.quiet.meters;
    for (const [kind, {button, length, note}] of routeOptions) {
      button.setAttribute('aria-pressed', String(kind === state.kind));
      length.textContent = m(state.route[kind].meters);
      note.textContent = shared ? 'Both choices use the same path'
        : kind === 'quiet' ? (congestionDiff ? 'Avoids busier aisles' : 'Weighted by simulated crowding') : 'Distance only';
    }
  }
  const currentPath = state.route?.[state.kind];
  const legs = walkingLegs(currentPath, state.index, state.edges);
  paintMap(ui.map, state.graph, state.route, { ...state, nextCheckpoint: legs[0]?.checkpoint });
  ui['map-svg-desc'].textContent = currentPath
    ? `${routeLabel[state.kind]}, ${m(currentPath.meters)}. From ${displayName(state.index.get(state.current))} to ${displayName(state.index.get(state.destination))}.`
    : 'Illustrative market layout showing stalls, walking aisles, and the four entrances.';
  showDirections(legs);
}

function validPathForMap(candidate, from, to) {
  if (!validRoute(candidate)) return false;
  return [candidate.quiet, candidate.shortest].every(path =>
    path.nodes[0] === from && path.nodes.at(-1) === to &&
    path.edges.every((edgeId, i) => {
      const edge = state.edges.get(edgeId);
      return edge && ((edge.a === path.nodes[i] && edge.b === path.nodes[i+1]) ||
        (edge.b === path.nodes[i] && edge.a === path.nodes[i+1]));
    }));
}

async function refresh(reason = 'timer') {
  if (!state.request || !state.current || !state.destination || state.arrived || (state.pending && reason === 'timer')) return;
  const { current, destination, scenario } = state;
  state.controller?.abort();
  const control = new AbortController();
  state.controller = control;
  state.pending = true;
  try {
    const params = new URLSearchParams({ from: current, to: destination, scenario });
    const data = await state.request('/api/route?' + params, candidate => validPathForMap(candidate, current, destination), control.signal);
    if (control.signal.aborted) return;
    const previously = state.route?.[state.kind].edges.join(',');
    const changed = previously && previously !== data[state.kind].edges.join(',');
    if (changed) state.message = 'Route updated from your last confirmed checkpoint.';
    else if (state.stale && reason === 'timer') state.message = 'Simulated conditions are updating again.';
    else if (reason !== 'timer') state.message = reason === 'checkpoint' ? 'Checkpoint confirmed.' : '';
    state.route = data;
    state.stale = false;
    paint();
  } catch {
    if (control.signal.aborted) return;
    state.stale = true;
    state.message = state.route
      ? 'Unable to refresh. This is the last available route, not a current recommendation.'
      : 'Unable to find a route right now. The planner will retry.';
    paint();
  } finally {
    if (state.controller === control) state.pending = false;
  }
}

ui.advance.addEventListener('click', () => {
  const path = state.route?.[state.kind];
  const leg = walkingLegs(path, state.index, state.edges)[0];
  const next = leg?.checkpoint;
  if (!next || state.stale) return;
  state.controller?.abort();
  state.pending = false;
  state.crossed.push(state.current);
  state.incoming = path.nodes[leg.to - 1];
  state.current = next;
  state.arrived = next === state.destination;
  state.route = null;
  state.message = state.arrived ? 'You’ve reached your destination.' : 'Updating from your confirmed checkpoint…';
  paint();
  if (!state.arrived) void refresh('checkpoint');
});

function applyScenario(scenario) {
  state.scenario = scenario;
  for (const button of document.querySelectorAll('[data-scenario]')) button.setAttribute('aria-pressed', String(button.dataset.scenario === scenario));
}

for (const button of document.querySelectorAll('[data-scenario]')) {
  button.addEventListener('click', () => {
    if (state.scenario === button.dataset.scenario) return;
    applyScenario(button.dataset.scenario);
    if (state.route) {
      state.stale = true;
      state.message = 'Updating the route for the selected conditions…';
      paint();
    }
    void refresh('scenario');
  });
}

let qrCache = new Map();
let qrGeneration = 0;
const qrAddress = id => new URL('/?' + new URLSearchParams({ start: id }), location.origin).href;
function qrImage(id) {
  if (!qrCache.has(id)) qrCache.set(id, QRCode.toDataURL(qrAddress(id), {
    errorCorrectionLevel: 'M', margin: 4, width: 240, color: { dark: '#172c23', light: '#ffffff' },
  }).catch(error => { qrCache.delete(id); throw error; }));
  return qrCache.get(id);
}
async function previewQr() {
  const target = state.index.get(ui['qr-place'].value);
  if (!target) return;
  const request = ++qrGeneration;
  ui['qr-image'].removeAttribute('src');
  ui['qr-image'].alt = 'Loading QR code';
  ui['qr-name'].textContent = placeLabel(target);
  ui['qr-url'].href = qrAddress(target.id);
  try {
    const data = await qrImage(target.id);
    if (request !== qrGeneration) return;
    ui['qr-image'].src = data;
    ui['qr-image'].alt = `QR code for ${placeLabel(target)}`;
  } catch {
    if (request === qrGeneration) ui['qr-status'].textContent = 'The QR code could not be generated. Use the start link instead.';
  }
}
$('[data-open-qr]').addEventListener('click', () => {
  ui['qr-dialog'].showModal();
  ui['loopback-note'].hidden = !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  if (state.graph) {
    if (state.origin && state.index.get(state.origin)?.kind !== 'junction') ui['qr-place'].value = state.origin;
    void previewQr();
  } else ui['qr-status'].textContent = 'The market layout is still loading.';
});
ui['close-qr'].addEventListener('click', () => ui['qr-dialog'].close());
ui['qr-place'].addEventListener('change', () => { ui['qr-status'].textContent = ''; void previewQr(); });
ui['print-qr'].addEventListener('click', async () => {
  if (!state.graph) return;
  ui['print-qr'].disabled = true;
  ui['qr-status'].textContent = 'Preparing printable signs…';
  try {
    const locations = state.graph.nodes.filter(n => n.kind !== 'junction').sort(comparePlaces);
    const signs = await Promise.all(locations.map(async node => {
      const sign = el('article', 'print-sign');
      const img = el('img');
      img.alt = `QR code for ${placeLabel(node)}`;
      img.src = await qrImage(node.id);
      sign.append(el('h3', '', placeLabel(node)), img, el('p', '', 'Scan to start a route here'));
      return sign;
    }));
    ui['print-sheet'].replaceChildren(el('h1', '', 'Joulutori · QR start signs'), ...signs);
    ui['qr-status'].textContent = `${signs.length} signs ready.`;
    window.print();
  } catch {
    ui['qr-status'].textContent = 'The print sheet could not be generated. Try again.';
  } finally {
    ui['print-qr'].disabled = false;
  }
});

async function init() {
  state.request = await connect();
  const graph = await state.request('/api/market', validMarket);
  state.graph = graph;
  state.index = new Map(graph.nodes.map(n => [n.id, n]));
  state.edges = new Map(graph.edges.map(e => [e.id, e]));
  const places = graph.nodes.filter(n => n.kind !== 'junction').sort(comparePlaces);
  const stalls = places.filter(n => n.kind === 'stall');
  const params = new URLSearchParams(location.search);
  const startId = params.get('start');
  const scanned = places.find(p => p.id === startId);
  const defaultStart = scanned ?? places.find(p => p.id === 'gate-kauppakatu') ?? places[0];
  const origin = makeCombo(ui.origin, $('#origin-options'), places, () => {
    ui['start-note'].hidden = true;
  });
  const destination = makeCombo(ui.destination, $('#destination-options'), stalls);
  const preservedDestination = stalls.find(node => node.id === params.get('to'));
  if (preservedDestination) destination.choose(preservedDestination, false);
  if (defaultStart) {
    origin.choose(defaultStart, false);
    state.origin = defaultStart.id;
  }
  if (scanned) {
    ui['start-note'].textContent = `${params.get('via') === 'checkpoint' ? 'Start from visual checkpoint' : 'Start from QR link'}: ${placeLabel(scanned)}`;
    ui['start-note'].hidden = false;
  } else if (startId) {
    ui['start-note'].textContent = 'That QR starting point isn’t on this map. Choose one below.';
    ui['start-note'].hidden = false;
  }
  ui.origin.disabled = false;
  ui.destination.disabled = false;
  ui.plan.disabled = false;
  ui['qr-place'].replaceChildren(...places.map(node => {
    const option = el('option', '', placeLabel(node));
    option.value = node.id;
    return option;
  }));
  if (ui['qr-dialog'].open) void previewQr();
  paint();

  function plan(event) {
    event?.preventDefault();
    const from = origin.get();
    const to = destination.get();
    if (!from || !to) {
      state.message = 'Choose a starting point and a destination from the matching locations.';
      status();
      (from ? ui.destination : ui.origin).focus();
      return;
    }
    origin.choose(from, false);
    destination.choose(to, false);
    state.controller?.abort();
    state.origin = from.id;
    state.current = from.id;
    state.destination = to.id;
    state.route = null;
    state.stale = false;
    state.crossed = [];
    state.incoming = null;
    state.arrived = from.id === to.id;
    state.message = state.arrived ? 'You’re already at your destination.' : 'Finding both routes…';
    paint();
    if (!state.arrived) void refresh('plan');
  }
  ui['plan-form'].addEventListener('submit', plan);
  const demoGate = state.index.get('gate-kauppakatu');
  const demoStall = state.index.get('stall-36');
  if (demoGate && demoStall) {
    ui['sample-route'].disabled = false;
    ui['sample-route'].addEventListener('click', () => {
      origin.choose(demoGate);
      destination.choose(demoStall, false);
      applyScenario('west');
      plan();
    });
  }
  if (scanned && preservedDestination) plan();

  setInterval(() => { if (!document.hidden) void refresh(); }, 4000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.route) {
      state.stale = true;
      state.message = 'Refreshing simulated conditions…';
      paint();
      void refresh('visible');
    }
  });
  window.addEventListener('offline', () => {
    state.controller?.abort();
    if (!state.route) return;
    state.stale = true;
    state.message = 'Offline. This is the last available route, not a current recommendation.';
    paint();
  });
  window.addEventListener('online', () => void refresh('online'));
}

paint();
init().catch(() => {
  state.stale = true;
  state.message = 'The market map could not be loaded. Check the backend connection and reload this page.';
  paint();
});
