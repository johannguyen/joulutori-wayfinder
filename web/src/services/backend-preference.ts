import type { Backend } from '../models/market.ts';

const key = 'joulutori-wayfinder.backend';

export function isBackend(value: unknown): value is Backend {
  return value === 'rust' || value === 'dotnet';
}

export function preferredBackend(): Backend | null {
  try {
    const saved = sessionStorage.getItem(key);
    return isBackend(saved) ? saved : null;
  } catch {
    return null;
  }
}

export function chooseBackend(): Backend {
  return preferredBackend() ?? (Math.random() < 0.5 ? 'rust' : 'dotnet');
}

export function rememberBackend(backend: Backend): void {
  try { sessionStorage.setItem(key, backend); } catch { /* Optional browser storage. */ }
}

export function forgetBackend(): void {
  try { sessionStorage.removeItem(key); } catch { /* Optional browser storage. */ }
}
