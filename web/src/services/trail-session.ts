import { forgetBackend } from './backend-preference.ts';

const key = 'joulutori.trail.token';
let memory: string | null = null;

export function roundToken(): string | null {
  try { return localStorage.getItem(key); } catch { return memory; }
}

export function rememberRound(token: string | null): void {
  memory = token;
  try {
    if (token === null) localStorage.removeItem(key);
    else localStorage.setItem(key, token);
  } catch { /* Still usable without durable storage. */ }
}

export function forgetRound(): void {
  rememberRound(null);
  forgetBackend();
}
