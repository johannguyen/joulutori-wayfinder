# Joulutori Secret Trail

A mobile-first Christmas-market game. Scan a stall or gate sign to start a round. The server picks a random mystery stall, then chooses a quieter path using current simulated camera counts. The map reveals only the next stretch of footsteps. Scan the right stall or gate along that path to reveal the next stretch. Roughly 30% of the stall and gate signs the path passes are randomly chosen as checkpoints; arrival is a required scan on top of that. At each correct checkpoint, the server recalculates the quieter path from that sign using the latest camera counts. The last QR looks like any other checkpoint and ends the round after check-in. Play again from that sign or scan another one.

There is no account, purchase, live GPS or person recognition. The backdrop is the Tampere Joulutori 2026 map bundled by Joulutori Flow. The aisle graph reuses Flow’s mapped turns and checks every new segment against the map’s fence and obstacle footprints, with clearance around each path. This is a check against the printed reference, not a survey of installed booths or approval for emergency navigation. Goods, crowds and gifts are simulated.

## Start the demo

```sh
docker compose up --build
```

| Port | Routing |
| --- | --- |
| [7990](http://localhost:7990) | Random backend selection in a new tab; switches between Rust and ASP.NET Core MVC if one fails |
| [7991](http://localhost:7991) | Rust only |
| [7992](http://localhost:7992) | ASP.NET Core MVC only |

For a phone on the same Wi-Fi, open `http://<computer-LAN-IP>:7990`, not localhost. Only expose the demo on a trusted network; set `BIND_ADDRESS=127.0.0.1` for desktop-only use. Optional port overrides are `APP_PORT`, `RUST_PORT`, and `DOTNET_PORT`.

- **Play:** [/game](http://localhost:7990/game) is the full-screen market map. Opening a printed QR link from the regular phone Camera starts the round immediately and shows how to play; no second scan is needed. Opening the page without a QR lets you tap **Start** to scan. Use **Check in** for each next checkpoint. The camera takes over temporarily, then closes after decoding and updates the same map without opening the printed link or reloading. The link still lets the phone’s regular Camera app open the game. The in-game reader also accepts location-only QR payloads such as `joulutori:stall-24`. A QR photo works as a fallback. Each valid scan animates footprints along only the current leg. Every next stop is shown the same way, with no advance indication that it is the final stop.
- **Local testing:** On localhost, open **⋯** on the game screen, pick a sign and press **Scan selected QR**. No phone camera or separate mode is needed. The picker preselects the next sign, next to **Leave trail**. The last stop uses the same QR selection.
- **Tabletop:** On the homepage, open **QR signs**, select a stall or gate, and click **Scan selected QR**. This opens the game with demo controls. Open the **⋯** menu in tabletop mode to scan each next checkpoint; wrong and repeated scans follow the normal game rules. Printed QRs keep their original, stable `/?scan=<location>` address and open the map without demo controls. Existing labels from the same web address do not need to be reprinted. For physical signage, choose one permanent public base URL before printing: changing its hostname or port would break those URLs unless the old address redirects and stays reachable.

1. Open **QR signs** from the phone-reachable address, then display or print the labels. Place each stall tag at its aisle frontage, and a tag at each gate. Junctions can be turns but aren't scan checkpoints.
2. Scan any sign to start. Follow the revealed leg to the next named sign. Use the phone's regular Camera app or the in-app reader with a QR photo. Live in-page camera access needs HTTPS on mobile; ordinary Camera app links work on the trusted LAN demo.
3. Follow and scan each checkpoint as shown. The game announces completion only after the last scan. On the game map, select **Start** and scan your current sign for another round. Use **Leave trail** in the **⋯** menu to end a round and reset the picker. You can start again at the same sign. Previously earned gifts and today's scan history are preserved. An active round ends automatically three hours after its last valid check-in (or its start if there hasn't been one). Reopening a saved expired round returns to the main page; a new QR link can still start a new round.
4. `/planner.html` retains the developer map for comparing routing engines and scenarios. It does not award stamps or gifts.

## Private operator settings

- The pool is not shown in the game or returned by the public game API. No minimum number of gifts is promised or reserved. There is a **hard cap of 10 demo gifts per Helsinki calendar day** across all routing modes.
- Default odds start at **0.05% per eligible scan**, dropping as gifts are awarded. Unused gift slots increase the next day's odds and carry forward across quiet days. Carryover boosts odds only: it never raises the daily issuance cap. Odds cannot exceed 100% and are zero once today's cap is reached.
- Repeat visits to a checkpoint on the same day don't roll again; a player can win more than once at different eligible checkpoints. A host-scoped browser cookie shares eligibility across all three ports. Studio overrides: `GIFT_DAILY_CAP` defaults to 10 and `GIFT_ODDS_PER_40000` defaults to 10.
- All awards are fake. Printed codes can be copied and browser identity can be reset. A real program would need controlled markers, fraud controls, staffed redemption and organizer approval.

To make wins easier to demonstrate, set `GIFT_ODDS=10` in your local `.env` file for a 10% starting chance, then run `docker compose up --build -d`. Use `100` for a 100% starting chance when the pool is full. The rate still falls when gifts are awarded and is never shown in the game. Remove the override to restore the 0.05% default. `GIFT_ODDS` replaces `GIFT_ODDS_PER_40000`; remove the old setting and divide its value by 400 if you want to keep those odds.

## Architecture and tests

The browser app uses strict TypeScript. `web/src/features/` contains the trail, QR checkpoint and planner pages; React views are `.tsx`. `web/src/services/` contains the typed API clients, QR/link handling and route/map helpers. Shared data contracts live in `web/src/models/`. The frontend image runs `npm run typecheck` and the unit tests before compiling the Vite bundle.

React/Vite runs the game and local QR reader. Rust (Axum) and ASP.NET Core MVC each expose the same `/api/trail/{start,resume,scan,leave}` endpoints and calculate their own routes. Nginx chooses the engine on port 7990, remembers the browser's preference, and fails over to the peer if it cannot connect. Ports 7991 and 7992 stay pinned. Neither the destination ID nor the future checkpoint list is returned to the game before arrival. The next shown sign stays fixed while the visitor is walking. After it is scanned, the server reroutes quietly from the stall frontage or gate, excluding already-stamped signs from checkpoint selection. If no route can be calculated, no scan or prize is consumed and the current leg remains available to retry. Repeat rounds prefer stalls this anonymous browser has not actually scanned, including for checkpoint sampling where the route passes unvisited stalls. Starting and check-in scans count; a path drawn past a stall is not a recorded visit. Existing 24-hour anonymous browser identifiers are reused, and the separate visit history expires after 36 hours without a recorded stall visit. There are no accounts or phone-location records.

### Configure gifts

Copy `.env.example` to `.env` next to `compose.yaml` (or edit your existing `.env`):

```dotenv
GIFT_ODDS=0.05
GIFT_DAILY_CAP=10
```

`GIFT_ODDS` is a percentage without the percent sign. `0.05` means 0.05%; `100` guarantees the first eligible draw when the pool is full. `GIFT_DAILY_CAP` is an integer from 0 to 100. Set it to `0` to turn prizes off. Apply changes with `docker compose up --build -d`; don't delete the volumes. Values exported in your shell override `.env`.

### Test gift redemption

1. On a disposable demo database, start Compose with a staff key and a guaranteed first eligible win:
   ```sh
   export GIFT_STAFF_TOKEN="$(openssl rand -hex 32)"
   GIFT_DAILY_CAP=1 GIFT_ODDS=100 BIND_ADDRESS=127.0.0.1 docker compose up --build -d
   ```
   Keep the key privately in your shell; enter it on the staff page. If today's cap is already used, use a fresh Compose project with separate volumes.
2. Start a tabletop round and scan its next checkpoint. The winning dialog shows the gift and its QR. Select **Save QR** to download a PNG.
3. At `http://localhost:7990/admin/gifts`, enter the staff key, then scan the gift QR or upload its saved PNG. Select **Redeem gift** to mark it used; hand over a gift only when the page confirms redemption. Copies and repeated scans cannot redeem it again, including across ports 7991 and 7992.

A win reserves a gift. Only a confirmed redemption reduces physical stock. The staff page shows gifts left (including reserved gifts), the number handed out today in Helsinki time, and the total handed out on this event database. An old QR handed in today counts toward today's handovers, not yesterday's. Stock carries forward between days. The daily cap still limits how many new prizes can be won, not how many reserved gifts can be picked up. Start a new event with a separate database volume rather than wiping this one.

The QR contains a random receipt, not player details. Redemption is disabled without a 32–128 character lowercase hex staff key. Compose passes the key to database setup only; the database stores a SHA-256 hash shared by Rust and .NET. Re-run Compose after changing it. The staff page requires the key for lookup and redemption and does not persist it. Use HTTPS for mobile live scanning and for staff credentials off localhost. The demo supports a saved PNG, not Apple or Google Wallet passes. Use a disposable project for forced odds; omit the odds override in regular use.

Both engines use the same fresh camera-area snapshot and an advisory count of other active players assigned to each aisle segment. Only the currently revealed leg is reserved, in either direction, for 45 seconds to three minutes according to its length. A check-in replaces the reservation; leaving removes it immediately. New rounds prefer less-assigned destinations within a small random shortlist and route selection penalizes shared aisles when alternatives are practical. A short PostgreSQL transaction serializes writes against the latest committed reservations. Under contention, a backend can return a retryable 503 rather than queue indefinitely. Assignment forecasts are not camera counts or proof someone is in an aisle. If camera input disappears, the planner uses distance and remaining assignments without inventing camera observations. A single physical corridor may still be shared. At most one quarter of a segment's demo capacity is allocated to game routes, less when camera pressure rises or data is unavailable. The backends keep full segments out of the quiet route; if nothing viable remains, the game asks the player to wait and retry. Those are demonstration limits, not a surveyed safe capacity or a guarantee about real pedestrian conditions. The developer route lab retains its fixed synthetic scenarios for comparing algorithms.

The background camera service reuses Flow's four-gate simulator and MQTT format, publishing a capture every two seconds to the internal Mosquitto broker. An aggregator uses only complete frames received over MQTT. The area loads weight the map's traced aisle segments; café frontage remains count-only. There is no live Tampere camera connection in the default deployment. For an operator-owned Flow-compatible publisher, `CAMERA_SOURCE=live` stops local generation; configure `MQTT_HOST`, `MQTT_PORT`, and `MQTT_TOPIC_PREFIX` for the feed. Keep the broker private and use trusted publishers. Changing to the real-map geometry invalidates only old active rounds; printed signs and gift records remain valid.

Both native APIs share one PostgreSQL database for rounds, visited stalls, aisle reservations and prize draws. Common database functions enforce the checkpoint and prize rules, so switching engines preserves the round token and cannot award twice for a replayed scan. Camera frames and QR photos are not stored with a player. PostgreSQL is not exposed on the host. A database outage affects both engines; route failover is not database high availability.

**Upgrading from the Node version:** stop the old stack with `docker compose down --remove-orphans` (do not use `-v`), then run `docker compose up --build`. The one-shot `db-setup` job imports old SQLite or JSON data from the read-only `trail-state` volume into `trail-postgres` once. The old volume is retained. Use `TRAIL_DB_PASSWORD` to replace the local-demo password before widening access; only URL-safe characters are supported by the Compose URL.

```sh
docker compose up --build -d
node scripts/smoke.mjs && node scripts/camera-smoke.mjs
npm --prefix scripts ci
npm --prefix scripts exec -- playwright install chromium
node scripts/trail-browser.mjs
node scripts/browser.mjs --docker-failover
node scripts/trail-failover.mjs
```

CI forces a one-gift pool and a winning draw to test the game without depending on luck. These overrides don't change the Compose defaults.

### Stress tests

Use a **disposable** local Compose project and volume. Never load-test the shared demo, live market, or a service you do not own.

```sh
# Isolated data-layer test: 40k sessions share the PostgreSQL data layer without cross-player access.
node scripts/stress-sessions.mjs 40000
# HTTP traffic: 40k virtual players begin the same burst, with capped socket concurrency.
node scripts/stress-40k.mjs --disposable --url http://127.0.0.1:7990
```

The HTTP runner reports accepted and waiting attempts, gate and route distribution, aisle reservation limits, and cross-cookie isolation. It removes its own admitted rounds after the check. It does not claim that 40,000 people can fit in the market or that the demo represents certified venue capacity. When the game runs out of modeled aisle room, refusing a new route is a successful safety outcome.

## SDLC and manual release

See [the manual local release runbook](docs/manual-local-release.md) for CI, approval, and deployment. Nothing deploys automatically.
