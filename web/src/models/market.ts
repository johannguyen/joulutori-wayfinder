export type Backend = 'rust' | 'dotnet';
export type PlaceKind = 'stall' | 'gate' | 'junction';
export type RouteKind = 'quiet' | 'shortest';
export type Scenario = 'auto' | 'calm' | 'west' | 'east';

export interface Point {
  x: number;
  y: number;
}

export interface MarketNode extends Point {
  id: string;
  kind: PlaceKind;
  name: string;
  goods?: string | string[];
}

export interface MarketEdge {
  id: string;
  a: string;
  b: string;
  meters: number;
  capacity: number;
}

export interface Market {
  nodes: MarketNode[];
  edges: MarketEdge[];
}

export interface RoutePath {
  nodes: string[];
  edges: string[];
  meters: number;
  score: number;
}

export interface PlannedRoute {
  backend: Backend;
  source: 'simulated';
  phase?: Scenario;
  counts: Record<string, number>;
  shortest: RoutePath;
  quiet: RoutePath;
}

export interface WalkingLeg {
  from: number;
  to: number;
  meters: number;
  checkpoint: string;
}
