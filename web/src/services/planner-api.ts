import type { Backend, Market, MarketEdge, MarketNode, PlannedRoute, RoutePath, Scenario } from '../models/market.ts';
import { chooseBackend, isBackend, rememberBackend } from './backend-preference.ts';
import { HttpError, isFiniteNumber, isId, isRecord } from './http.ts';
import type { Validator } from './http.ts';

const isNode = (n: unknown): n is MarketNode => isRecord(n) && isId(n.id) && isId(n.name)
  && (n.kind === 'stall' || n.kind === 'gate' || n.kind === 'junction') && isFiniteNumber(n.x) && isFiniteNumber(n.y)
  && (n.goods === undefined || typeof n.goods === 'string' || (Array.isArray(n.goods) && n.goods.every(g => typeof g === 'string')));
const isEdge = (e: unknown): e is MarketEdge => isRecord(e) && isId(e.id) && isId(e.a) && isId(e.b)
  && isFiniteNumber(e.meters) && e.meters > 0 && isFiniteNumber(e.capacity) && e.capacity > 0;

export function validMarket(value: unknown): value is Market {
  return isRecord(value) && Array.isArray(value.nodes) && Array.isArray(value.edges)
    && value.nodes.every(isNode) && value.edges.every(isEdge);
}

const validPath = (value: unknown): value is RoutePath => isRecord(value)
  && Array.isArray(value.nodes) && value.nodes.every(isId)
  && Array.isArray(value.edges) && value.edges.every(isId)
  && value.nodes.length === value.edges.length + 1
  && isFiniteNumber(value.meters) && value.meters >= 0 && isFiniteNumber(value.score);

export function isScenario(value: unknown): value is Scenario {
  return value === 'auto' || value === 'calm' || value === 'west' || value === 'east';
}

export function validRoute(value: unknown): value is PlannedRoute {
  return isRecord(value) && isBackend(value.backend) && value.source === 'simulated'
    && (value.phase === undefined || isScenario(value.phase))
    && isRecord(value.counts) && Object.values(value.counts).every(count => isFiniteNumber(count) && count >= 0)
    && validPath(value.shortest) && validPath(value.quiet);
}

export function validPathForMap(candidate: unknown, from: string, to: string, edges: ReadonlyMap<string, MarketEdge>): candidate is PlannedRoute {
  return validRoute(candidate) && [candidate.quiet, candidate.shortest].every(path =>
    path.nodes[0] === from && path.nodes.at(-1) === to &&
    path.edges.every((edgeId, i) => {
      const edge = edges.get(edgeId);
      return !!edge && ((edge.a === path.nodes[i] && edge.b === path.nodes[i+1]) ||
        (edge.b === path.nodes[i] && edge.a === path.nodes[i+1]));
    }));
}

async function download<T>(url: string, validator: Validator<T>, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(4500);
  const response = await fetch(url, { cache: 'no-store', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!response.ok) throw new HttpError(response.status, 'Request returned ' + response.status);
  const value: unknown = await response.json();
  if (!validator(value)) throw new Error('Unexpected data from backend');
  return value;
}

const compareMode = (value: unknown): value is { mode: 'compare' } => isRecord(value) && value.mode === 'compare';
export type PlannerRequest = <T>(path: string, validator: Validator<T>, signal?: AbortSignal) => Promise<T>;

export async function connect(): Promise<PlannerRequest> {
  let compare = false;
  try { await download('/mode.json', compareMode); compare = true; } catch { /* Pinned Rust or .NET server. */ }
  let selected: Backend | null = compare ? chooseBackend() : null;
  let generation = 0;
  if (selected) rememberBackend(selected);

  return async function request<T>(path: string, validator: Validator<T>, signal?: AbortSignal) {
    const start = selected;
    const run = ++generation;
    const get = (backend: Backend | null) => download((backend ? '/backend/' + backend : '') + path, validator, signal);
    try {
      return await get(start);
    } catch (error) {
      if (!start || signal?.aborted || (error instanceof HttpError && error.status >= 400 && error.status < 500)) throw error;
      const fallback = start === 'rust' ? 'dotnet' : 'rust';
      const result = await get(fallback);
      if (run === generation && !signal?.aborted) {
        selected = fallback;
        rememberBackend(fallback);
      }
      return result;
    }
  };
}
