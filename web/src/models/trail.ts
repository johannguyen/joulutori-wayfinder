import type { Backend, Point } from './market.ts';

export type ScanMode = 'start' | 'next';
export interface TrailLeg {
  checkpoint: string;
  points: Point[];
  meters: number;
}
export interface TrailStamp {
  checkpoint: string;
  won: boolean;
  routeRefreshed: boolean;
  previousRoute?: boolean;
}
export interface TrailGift {
  name: string;
  code: string;
  receipt: string;
  day: string;
}
export interface TrailRound {
  token: string;
  marker: string;
  position: string;
  index: number;
  next: TrailLeg | null;
  cameraAt: number | null;
  stamp: TrailStamp | null;
  complete: boolean;
  backend: Backend;
  replayed: boolean;
  earned?: TrailGift[];
}

export interface TrailRequests {
  start: { start: string; preferred: Backend; force: boolean };
  resume: { token: string };
  scan: { token: string; checkpoint: string; index: number };
  leave: { token: string };
}
export type TrailResponse<C extends keyof TrailRequests> = C extends 'leave' ? { left: true } : TrailRound;
