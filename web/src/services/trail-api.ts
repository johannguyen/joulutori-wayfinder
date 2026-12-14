import type { TrailRequests, TrailResponse, TrailRound } from '../models/trail.ts';
import { isBackend, preferredBackend } from './backend-preference.ts';
import { isReceiptId } from './gift-receipt.ts';
import { HttpError, isFiniteNumber, isId, isRecord } from './http.ts';

const unavailable = 'Secret Trail is unavailable. Try again shortly.';

export function validTrailRound(value: unknown): value is TrailRound {
  if (!isRecord(value) || !isId(value.token) || !isId(value.marker) || !isId(value.position)
      || typeof value.index !== 'number' || !Number.isInteger(value.index) || value.index < 0
      || typeof value.complete !== 'boolean' || !isBackend(value.backend)
      || typeof value.replayed !== 'boolean'
      || (value.cameraAt !== null && !isFiniteNumber(value.cameraAt))) return false;
  const { next, stamp, earned } = value;
  if (value.complete !== (next === null)) return false;
  if (next !== null && (!isRecord(next) || !isId(next.checkpoint) || !isFiniteNumber(next.meters)
      || next.meters < 0 || !Array.isArray(next.points) || next.points.length < 2
      || !next.points.every(p => isRecord(p) && isFiniteNumber(p.x) && isFiniteNumber(p.y)))) return false;
  if (stamp !== null && (!isRecord(stamp) || !isId(stamp.checkpoint) || typeof stamp.won !== 'boolean'
      || typeof stamp.routeRefreshed !== 'boolean'
      || (stamp.previousRoute !== undefined && typeof stamp.previousRoute !== 'boolean'))) return false;
  return earned === undefined || (Array.isArray(earned) && earned.every(g => isRecord(g) && isId(g.code) && isId(g.name) && isReceiptId(g.receipt) && typeof g.day === 'string'));
}

export async function gameCall<C extends keyof TrailRequests>(
  command: C,
  body: TrailRequests[C],
): Promise<TrailResponse<C>> {
  const preferred = 'preferred' in body ? body.preferred : preferredBackend();
  const response = await fetch('/api/trail/' + command, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(preferred ? { 'X-Trail-Backend': preferred } : {}) },
    body: JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(6000),
  });
  let payload: unknown;
  try { payload = await response.json(); } catch { throw new HttpError(response.status, unavailable); }
  if (!response.ok) {
    throw new HttpError(response.status, isRecord(payload) && typeof payload.error === 'string'
      ? payload.error : 'Secret Trail is unavailable.');
  }
  const valid = command === 'leave' ? isRecord(payload) && payload.left === true : validTrailRound(payload);
  if (!valid) throw new Error(unavailable);
  // The command-specific validator above is the runtime boundary for the conditional return type.
  return payload as TrailResponse<C>;
}
