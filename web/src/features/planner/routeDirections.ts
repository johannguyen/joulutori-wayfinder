import type { MarketNode, RoutePath, WalkingLeg } from '../../models/market.ts';
import { displayName, nodeDirection, placeLabel, turnDirection } from '../../services/market-routing.ts';
import type { DirectionsData } from './RouteView.tsx';

interface DirectionsState {
  index: ReadonlyMap<string, MarketNode>;
  incoming: string | null;
  arrived: boolean;
  stale: boolean;
  crossed: readonly string[];
  current: string | null;
  destination: string | null;
}
const number = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });
const m = (n: number) => number.format(n) + ' m';
function instruction(routePath: RoutePath, {from, to}: WalkingLeg, state: DirectionsState) {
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
export function getDirections(path: RoutePath | undefined, legs: WalkingLeg[], state: DirectionsState): DirectionsData | null {
  if (state.arrived || path?.nodes.length === 1) return {
    step: '✓', title: 'Destination reached',
    instruction: displayName(state.destination ? state.index.get(state.destination) : undefined),
    details: 'You’ve confirmed your final checkpoint.', arrived: true,
  };
  if (!path || !legs.length) return null;
  const step = state.crossed.length + 1;
  return {
    step, title: state.stale ? 'Last available instruction' : 'Next checkpoint',
    instruction: instruction(path, legs[0], state),
    details: `${m(legs[0].meters)} · From ${displayName(state.current ? state.index.get(state.current) : undefined)}`,
    stale: state.stale,
    remaining: legs.slice(1).map((leg, index) => ({
      step: step + index + 1, instruction: instruction(path, leg, state), length: m(leg.meters),
    })),
  };
}

