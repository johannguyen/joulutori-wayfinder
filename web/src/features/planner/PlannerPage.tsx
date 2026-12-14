import React from 'react';
import { createRoot } from 'react-dom/client';
import QRCode from 'qrcode';
import { element, required } from '../../dom.ts';
import type { Market, MarketEdge, MarketNode, PlannedRoute, RouteKind, RoutePath, Scenario, WalkingLeg } from '../../models/market.ts';
import { plannerStartURL } from '../../services/checkpoint-links.ts';
import { connect, isScenario, validMarket, validPathForMap } from '../../services/planner-api.ts';
import type { PlannerRequest } from '../../services/planner-api.ts';
import { comparePlaces, displayName, nodeDirection, placeLabel, turnDirection, walkingLegs } from '../../services/market-routing.ts';
import { makeCombo } from './PlacePicker.ts';
import { RouteView } from './RouteView.tsx';
import type { DirectionsData, RouteChoice } from './RouteView.tsx';
import './planner.css';

const ui = {
  'plan-form': required('#plan-form', HTMLFormElement),
  'origin': required('#origin', HTMLInputElement),
  'destination': required('#destination', HTMLInputElement),
  'plan': required('#plan', HTMLButtonElement),
  'start-note': required('#start-note', HTMLElement),
  'data-status': required('#data-status', HTMLElement),
  'route-status': required('#route-status', HTMLElement),
  'checkpoint-link': required('#checkpoint-link', HTMLAnchorElement),
  'sample-route': required('#sample-route', HTMLButtonElement),
  'phase': required('#phase', HTMLElement),
  'backend': required('#backend', HTMLElement),
  'qr-dialog': required('#qr-dialog', HTMLDialogElement),
  'close-qr': required('#close-qr', HTMLButtonElement),
  'qr-place': required('#qr-place', HTMLSelectElement),
  'loopback-note': required('#loopback-note', HTMLElement),
  'qr-image': required('#qr-image', HTMLImageElement),
  'qr-name': required('#qr-name', HTMLElement),
  'qr-url': required('#qr-url', HTMLAnchorElement),
  'print-qr': required('#print-qr', HTMLButtonElement),
  'qr-status': required('#qr-status', HTMLElement),
  'print-sheet': required('#print-sheet', HTMLElement),
};

interface PlannerState {
  graph: Market | null;
  request: PlannerRequest | null;
  index: Map<string, MarketNode>;
  edges: Map<string, MarketEdge>;
  route: PlannedRoute | null;
  kind: RouteKind;
  scenario: Scenario;
  current: string | null;
  origin: string | null;
  destination: string | null;
  crossed: string[];
  incoming: string | null;
  stale: boolean;
  pending: boolean;
  controller: AbortController | null;
  message: string;
  arrived: boolean;
}

const state: PlannerState = {
  graph: null, request: null, index: new Map(), edges: new Map(),
  route: null, kind: 'quiet', scenario: 'auto', current: null, origin: null, destination: null,
  crossed: [], incoming: null, stale: false, pending: false, controller: null, message: '', arrived: false,
};
const scenarioLabel: Record<Scenario, string> = {
  calm: 'Calmer aisles', west: 'West aisle rush', east: 'East aisle rush', auto: 'Automatic cycle',
};
const routeLabel = { quiet: 'Quieter walk', shortest: 'Shortest walk' };
const number = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });
const m = (n: number) => number.format(n) + ' m';
function status() {
  const text = state.message;
  if (ui['route-status'].textContent !== text) ui['route-status'].textContent = text;
  ui['route-status'].hidden = !text;
  ui['data-status'].textContent = !state.graph ? state.stale ? 'Unavailable' : 'Connecting' : state.stale ? 'Update delayed' : 'Simulated data';
  ui['data-status'].classList.toggle('delayed', state.stale);
  ui.phase.textContent = state.route ? scenarioLabel[state.route.phase ?? state.scenario] : 'Awaiting a route';
  const backend = state.route?.backend;
  ui.backend.textContent = backend === 'dotnet' ? 'ASP.NET Core' : backend === 'rust' ? 'Rust' : '';
}

const routeRoot = createRoot(required('#route-react-root', HTMLElement));
const mounts = {
  choices: required('#route-choices-mount', HTMLElement),
  map: required('#map-mount', HTMLElement),
  directions: required('#directions-mount', HTMLElement),
};

function chooseRoute(kind: RouteKind) {
  if (state.kind === kind) return;
  state.kind = kind;
  state.message = `${routeLabel[kind]} selected.`;
  paint();
}

function instruction(routePath: RoutePath, {from, to}: WalkingLeg) {
  const here = state.index.get(routePath.nodes[from]);
  const next = state.index.get(routePath.nodes[from + 1]);
  const previousId = from === 0 ? state.incoming : routePath.nodes[from - 1];
  const previous = previousId ? state.index.get(previousId) : undefined;
  const target = state.index.get(routePath.nodes[to]);
  const label = target?.kind === 'stall' ? placeLabel(target) : displayName(target);
  const direction = nodeDirection(here, next);
  if (!previous) return `Head ${direction || 'onward'} to ${label}`;
  return `${turnDirection(previous, here, next) || 'Continue'} toward ${label}`;
}
function getDirections(path: RoutePath | undefined, legs: WalkingLeg[]): DirectionsData | null {
  if (state.arrived || path?.nodes.length === 1) return {
    step: '✓', title: 'Destination reached',
    instruction: displayName(state.destination ? state.index.get(state.destination) : undefined),
    details: 'You’ve confirmed your final checkpoint.', arrived: true,
  };
  if (!path || !legs.length) return null;
  const step = state.crossed.length + 1;
  return {
    step, title: state.stale ? 'Last available instruction' : 'Next checkpoint',
    instruction: instruction(path, legs[0]),
    details: `${m(legs[0].meters)} · From ${displayName(state.current ? state.index.get(state.current) : undefined)}`,
    stale: state.stale,
    remaining: legs.slice(1).map((leg, index) => ({
      step: step + index + 1, instruction: instruction(path, leg), length: m(leg.meters),
    })),
  };
}

function paint() {
  status();
  ui['checkpoint-link'].href = '/checkpoint.html' + (state.destination ? '?' + new URLSearchParams({ to: state.destination }) : '');
  const {route, graph, index, edges, kind, current, origin, destination, stale} = state;
  const path = route?.[kind];
  const legs = walkingLegs(path, index, edges);
  const choices: RouteChoice[] = route ? (['quiet', 'shortest'] as const).map(id => ({
    kind: id, title: routeLabel[id], length: m(route[id].meters), selected: id === kind,
    note: route.quiet.edges.join(',') === route.shortest.edges.join(',') ? 'Both choices use the same path'
      : id === 'shortest' ? 'Distance only'
      : route.quiet.meters > route.shortest.meters ? 'Avoids busier aisles' : 'Weighted by simulated crowding',
  })) : [];
  routeRoot.render(React.createElement(RouteView, {
    mounts, choices, directions: getDirections(path, legs), onChoose: chooseRoute, onAdvance: advance,
    map: {
      graph, nodes: index, edges, route, kind, current, origin, destination, stale, nextCheckpoint: legs[0]?.checkpoint,
      description: path
        ? `${routeLabel[kind]}, ${m(path.meters)}. From ${displayName(current ? index.get(current) : undefined)} to ${displayName(destination ? index.get(destination) : undefined)}.`
        : 'Illustrative market layout showing stalls, walking aisles, and the four entrances.',
    },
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
    const data = await state.request('/api/route?' + params, (candidate): candidate is PlannedRoute => validPathForMap(candidate, current, destination, state.edges), control.signal);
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

function advance() {
  const path = state.route?.[state.kind];
  const leg = walkingLegs(path, state.index, state.edges)[0];
  const next = leg?.checkpoint;
  if (!path || !next || !state.current || state.stale) return;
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
}

function applyScenario(scenario: Scenario) {
  state.scenario = scenario;
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-scenario]')) button.setAttribute('aria-pressed', String(button.dataset.scenario === scenario));
}

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-scenario]')) {
  button.addEventListener('click', () => {
    if (!isScenario(button.dataset.scenario) || state.scenario === button.dataset.scenario) return;
    applyScenario(button.dataset.scenario);
    if (state.route) {
      state.stale = true;
      state.message = 'Updating the route for the selected conditions…';
      paint();
    }
    void refresh('scenario');
  });
}

const qrCache = new Map<string, Promise<string>>();
let qrGeneration = 0;
const qrAddress = (id: string) => plannerStartURL(id, location.origin);
function qrImage(id: string): Promise<string> {
  const cached = qrCache.get(id);
  if (cached) return cached;
  const image = QRCode.toDataURL(qrAddress(id), {
    errorCorrectionLevel: 'M', margin: 4, width: 240, color: { dark: '#172c23', light: '#ffffff' },
  }).catch(error => { qrCache.delete(id); throw error; });
  qrCache.set(id,image);
  return image;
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
required('[data-open-qr]', HTMLButtonElement).addEventListener('click', () => {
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
      const sign = element('article', 'print-sign');
      const img = element('img');
      img.alt = `QR code for ${placeLabel(node)}`;
      img.src = await qrImage(node.id);
      sign.append(element('h3', '', placeLabel(node)), img, element('p', '', 'Scan to start a route here'));
      return sign;
    }));
    ui['print-sheet'].replaceChildren(element('h1', '', 'Joulutori · QR start signs'), ...signs);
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
  const origin = makeCombo(ui.origin, required('#origin-options', HTMLUListElement), places, () => {
    ui['start-note'].hidden = true;
  });
  const destination = makeCombo(ui.destination, required('#destination-options', HTMLUListElement), stalls);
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
    const option = element('option', '', placeLabel(node));
    option.value = node.id;
    return option;
  }));
  if (ui['qr-dialog'].open) void previewQr();
  paint();

  function plan(event?: Event) {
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
  const demoStall = state.index.get('stall-15');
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
