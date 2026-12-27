# Route planner architecture

The planner is a React entry at `planner.html`; its styling, wayfinding game, checkpoint scanner, and backend configuration are separate. It does not modify the Rust or .NET services.

- `src/features/planner/main.tsx` mounts the planner and preserves the document-level print surface.
- `PlannerPage`, `PlannerForm`, `RouteView`, and `QrSigns` render the page, accessible search controls, map, directions, and printable signs. The existing place-picker behavior is attached only for the lifetime of the loaded form.
- `planner-controller.ts` owns the route snapshot, selected scenario, confirmed checkpoints, refresh cancellation, and stale-route rules. `usePlannerRoute.ts` binds it to React and browser visibility/network events.
- `planner-presentation.ts` and `routeDirections.ts` convert the typed snapshot into map and directions props. `src/services/planner-api.ts` remains the only network/failover boundary, including the response validators.

Choose the initial scan and destination only from the loaded market places; never navigate to a URL supplied by an input. An aborted or superseded request cannot replace a newer route. Do not allow checkpoint advancement from an offline or stale route.

## Verification and release

- Run `npm ci`, `npm run typecheck`, `npm test`, and `npm run build` from `web/`.
- In the packaged planner, test a valid and invalid scan URL, keyboard place selection, sample route, scenario switch, map and checkpoint updates, offline warning and reconnect, and QR preview/print at mobile and desktop widths. In compare mode, test fallback after a backend route request fails.
- Keep the implementation and review independent. Record the exact reviewed commit and CI results before merging. Existing verification does not deploy the planner.
