# Internal Flow camera adapter

The simulator, camera coverage selection, junction routes and geometry come from
the private `johannguyen/joulutori-flow` repository at
`952500dcc0dada9d89ac21a5918b66f4586192b7`. The Flow MQTT publisher and subscriber
are also reused, with a different MQTT client ID. The small Axum transport and
coherent-capture assembler in this directory are specific to Wayfinder.

The original four-gate model is sampled every two seconds at its original 5×
market-time pace. The headless service starts it once MQTT is subscribed and
publishes the three Flow camera reports. HTTP can only read a complete frame
that was received back from MQTT; it cannot bypass the broker and read the
simulator. The adapter returns 503 while no complete frame is available, upon
MQTT disconnect, or when the latest capture is older than eight seconds.

The camera service is internal. It exposes `GET /counts` on port `7983`:
`{capturedAtMs, counts, source:"flow-mqtt"}`.
Environment: `MQTT_HOST` (default `mqtt`), `MQTT_PORT` (default `1883`),
`MQTT_TOPIC_PREFIX` (default `joulutori/cameras`), `CAMERA_SOURCE` (simulator
by default, or `live` for subscribe-only) and `HTTP_PORT` (default `7983`).
No real cameras are connected by default.

Live input must provide the assigned area fields on
`<prefix>/<camera>/occupancy` with the same `captured_at_ms` per frame:

- `west`: `northwest`, `info`, `fountain`.
- `central`: `north-market`, `south-aisle`, `market-ring`.
- `east`: `northeast`, `stage`.

The payload is the original Flow format: `{captured_at_ms, areas, routes?}`.
Only the area counts are returned to Wayfinder. A bridge is required for feeds
whose publishers do not share a capture timestamp. No camera images or
identities are requested or stored.
