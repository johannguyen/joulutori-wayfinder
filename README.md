# Joulutori Wayfinder

A mobile-first **demo** for Tampere Christmas Market. Printed QR codes anchor visitors to a gate or stall. Visitors choose a numbered stall, compare the shortest walk with the quieter walk, and follow the route on a schematic market map. The stalls, goods, corridor geometry and camera counts are demo data. Do **not** use these instructions for real market navigation.

## Run

```sh
docker compose up --build
```

| Port | Purpose |
| --- | --- |
| [7990](http://localhost:7990) | Comparison: one randomly chosen backend per tab, failover on unavailability |
| [7991](http://localhost:7991) | Rust Axum only |
| [7992](http://localhost:7992) | ASP.NET Core 10 MVC only |

For a phone on the same LAN, open `http://<computer-LAN-IP>:7990`, not localhost. Only expose the demo on a trusted network; set `BIND_ADDRESS=127.0.0.1` for desktop-only use. Port overrides: `APP_PORT`, `RUST_PORT`, `DOTNET_PORT`.

## Show it in 60 seconds

1. On the reachable LAN or HTTPS address, open **QR signs** and print (or display) the Kauppakatu Gate code. Scan it with your phone's normal Camera app. Its URL has `?start=gate-kauppakatu`; this sets a location, not an identity. A picker is available if you cannot scan.
2. Choose **Stall 36**. Select **West busy** and compare the quieter route with shortest distance. Change to **East busy** or **Calm** to see how route choice changes. **Auto** rotates through phases with refreshed counts.
3. The walking instructions advance when you confirm a leg, not when a simulated dot happens to move. Scan a new stall/gate QR to re-anchor from that known position. The in-app **Scan checkpoint** page can preserve the destination and calculate a new route. It decodes QR images locally and switches the camera off after a match. Live browser camera access requires HTTPS on a phone; the photo option and native Camera QR link still work for the LAN demo.
4. To demonstrate failover, note the backend shown on port 7990, stop that service (`docker compose stop rust` or `docker compose stop dotnet`), and wait for the next update. Restart with `docker compose start rust dotnet`.

## Architecture

- **One React/Vite frontend** is built once, then served by Rust, .NET and Nginx. The phone polls for fresh results on the selected backend; failed direct ports do not silently switch, and comparison mode retries the other stack. Using polling rather than a persistent socket keeps this demo stateless.
- **Two independent routing implementations** use the same graph and integer cost function. A corridor's crowd penalty is `ceil(3 × meters × people ÷ reference count)`. Reference count weights routing and is **not** a certified capacity or a safety limit. The only paths allowed are graph edges. Ties are deterministic. The engine is not generative AI.
- **Simulated camera occupancy**, independently calculated in each backend, supplies only head counts per corridor. The app does not receive live Tampere feeds. For a real pilot, map camera zones to graph edges, integrate on-device person detection that emits aggregate counts and timestamps, reject stale counts, and validate the graph in person before giving guidance.
- **Individual navigation without identifying anyone:** position begins at a fixed QR landmark and is updated by another scan or manual progress. The in-app reader uses computer vision for QR decoding, not person recognition. The routing backend receives only the chosen location IDs and scenario. It does not get GPS coordinates, camera images, accounts, face identifiers or appearance embeddings. Continuous positioning would need a separate, consent-based localization setup with surveyed coverage; a normal overhead camera count cannot tell which person requested a route.

## Verify

```sh
docker compose up --build -d
node scripts/smoke.mjs
docker compose down
```

The HTTP parity script checks all 4 gates against all 55 stalls, reverse and same-location routes, invalid inputs, and a visible detour. The frontend and Rust unit tests also run during the Docker build.

To run the responsive UI suite against the running demo:

```sh
npm --prefix scripts ci
npm --prefix scripts exec -- playwright install chromium
node scripts/browser.mjs
```

It exercises a desktop viewport and a 390 px touch layout. Add `--docker-failover` to stop and restart the Rust container during the comparison test. Actual phone hardware and real market camera feeds are not part of this test.
