# Joulutori Secret Trail

A mobile-first Christmas-market game. Scan a stall or gate sign, select a numbered destination, and follow the footsteps. The map only reveals the current leg. Scan the right checkpoint to stamp it and reveal the next leg. The destination QR finishes the trail. No account, purchase, face recognition, or live GPS required. The graph, goods, traffic and gifts are all demo data.

## Start the demo

```sh
docker compose up --build
```

| Port | Routing |
| --- | --- |
| [7990](http://localhost:7990) | Random selection for a new tab; switches between Rust and ASP.NET Core MVC if one fails |
| [7991](http://localhost:7991) | Rust only |
| [7992](http://localhost:7992) | ASP.NET Core MVC only |

All ports share the daily gift pool. For a phone on the same Wi-Fi, open `http://<computer-LAN-IP>:7990`, not localhost. Only expose the demo on a trusted network; set `BIND_ADDRESS=127.0.0.1` for desktop-only use. Optional port overrides are `APP_PORT`, `RUST_PORT`, and `DOTNET_PORT`.

1. Open **QR signs** from the phone-reachable address, then display or print the game labels. Start at **Kauppakatu Gate**, select **Stall 36**, and try **west** under Demo crowd conditions to see a quieter route chosen.
2. Follow the revealed leg, then scan its named sign. Use the phone's built-in Camera app, or **Scan the next checkpoint** and choose a QR photo. Live in-page camera access needs HTTPS on mobile; normal Camera app links work on the trusted LAN demo.
3. Wrong and repeat scans don't advance the game. Scanning the destination confirms arrival. Show the code if a **demo** snowflake badge was revealed; there is no real redemption.
4. `/planner.html` retains the developer map for comparing routing engines and scenarios. It does not award stamps or gifts.

## Daily gifts and fairness

- **At most 10 demo gifts per Helsinki calendar day.** The chance per eligible scan starts at **10 / 40,000 = 0.025%**. Each gift claimed reduces the next chance (9/40,000, 8/40,000, … until zero). Longer routes have more chances because they include more distinct checkpoints. Repeat scans of the same checkpoint and further scans after winning that day do not draw again. Some days fewer than ten gifts will be revealed.
- One shared coordinator and a browser cookie (shared across the three ports on the same hostname) serialize eligibility and writes to a persistent Compose volume. Repeated submissions return existing progress rather than rolling twice. The stock and draw records reset at local midnight. `GIFT_DAILY_CAP` defaults to 10 and `GIFT_ODDS_PER_40000` defaults to 10.
- No real prizes are authorized by this demo. Printed codes can be copied, and the random browser token can be reset. A real program would need controlled physical markers, anti-abuse controls, staffed redemption, and organizer approval. Never deploy this as field navigation based on the schematic.

## Architecture and tests

React/Vite runs the game and QR reader. Rust Axum and ASP.NET Core MVC calculate routes from independently simulated corridor headcounts. The game freezes the chosen route at the starting scan so a valid next marker does not move while someone is walking. A separate single-replica coordinator handles game state and the shared gift ledger; it never calculates routes. The phone decodes photos and camera frames locally. The gift coordinator uses an anonymous browser cookie, route IDs, and scanned locations.

```sh
node --test trail/game.test.mjs
docker compose up --build -d
node scripts/smoke.mjs
npm --prefix scripts ci
npm --prefix scripts exec -- playwright install chromium
node scripts/trail-browser.mjs
node scripts/browser.mjs --docker-failover
```

CI deliberately forces a one-gift pool and a winning draw to test rarity/cap logic without a flaky random test; the Compose defaults above are unchanged.
