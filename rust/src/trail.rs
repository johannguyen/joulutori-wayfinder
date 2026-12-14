use crate::{App, CAMERA_AREAS, Edge, Market, area_weights, plan, valid_assigned};
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, State, rejection::JsonRejection},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::post,
};
use deadpool_postgres::{Manager, Pool, Runtime};
use rand::seq::SliceRandom;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, BTreeSet},
    env,
    error::Error,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::{
    sync::Mutex,
    time::{Instant, sleep, timeout},
};
use tokio_postgres::NoTls;

const LOCK_ID: i64 = 37_681_073;
const CAMERA_AGE_MS: u64 = 8_000;
const CAMERA_MAX_BYTES: usize = 8_192;
const CACHE_AGE: Duration = Duration::from_millis(400);
const PREPARE: &str = "SELECT trail_prepare($1::text,$2::text,$3::jsonb)";
const APPLY: &str = "SELECT trail_apply($1::text,$2::text,$3::jsonb,$4::jsonb)";
type Counts = BTreeMap<String, i64>;
type Failure = (StatusCode, &'static str);
const UNAVAILABLE: Failure = (
    StatusCode::SERVICE_UNAVAILABLE,
    "Trail is temporarily unavailable. Try again shortly.",
);
const BUSY: Failure = (
    StatusCode::SERVICE_UNAVAILABLE,
    "Trail is busy. Try again shortly.",
);
const NO_CAPACITY: Failure = (
    StatusCode::TOO_MANY_REQUESTS,
    "Paths are busy. Try again shortly.",
);

#[derive(Clone, Debug)]
struct Snapshot {
    captured: u64,
    areas: Counts,
}
struct Camera {
    client: reqwest::Client,
    url: String,
    cache: Mutex<Option<(Instant, Option<Snapshot>)>>,
}
#[derive(Deserialize)]
struct CameraFrame {
    source: String,
    #[serde(rename = "capturedAtMs")]
    captured: u64,
    counts: Counts,
}
fn wall_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
fn checked_snapshot(frame: CameraFrame, now: u64) -> Option<Snapshot> {
    if frame.source != "flow-mqtt"
        || frame.captured > now.saturating_add(1000)
        || now.saturating_sub(frame.captured) > CAMERA_AGE_MS
    {
        return None;
    }
    let areas = CAMERA_AREAS
        .into_iter()
        .map(|area| {
            let count = *frame.counts.get(area)?;
            (0..=10_000)
                .contains(&count)
                .then(|| (area.to_owned(), count))
        })
        .collect::<Option<Counts>>()?;
    Some(Snapshot {
        captured: frame.captured,
        areas,
    })
}
impl Camera {
    async fn read(&self) -> Option<Snapshot> {
        // Cache failed fetches too and collapse bursts to one camera read per backend.
        // This happens before opening the database transaction.
        let mut cache = self.cache.lock().await;
        if let Some((at, cached)) = &*cache {
            if at.elapsed() < CACHE_AGE {
                return cached
                    .clone()
                    .filter(|s| wall_ms().saturating_sub(s.captured) <= CAMERA_AGE_MS);
            }
        }
        let sample = self.fetch().await;
        *cache = Some((Instant::now(), sample.clone()));
        sample
    }

    async fn fetch(&self) -> Option<Snapshot> {
        let mut response = self
            .client
            .get(&self.url)
            .header(header::CACHE_CONTROL, "no-store")
            .send()
            .await
            .ok()?
            .error_for_status()
            .ok()?;
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.ok()? {
            if bytes.len() + chunk.len() > CAMERA_MAX_BYTES {
                return None;
            }
            bytes.extend_from_slice(&chunk);
        }
        checked_snapshot(serde_json::from_slice(&bytes).ok()?, wall_ms())
    }
}

pub(super) struct TrailService {
    pool: Pool,
    camera: Camera,
}
impl TrailService {
    pub(super) fn from_env() -> Result<Option<Self>, Box<dyn Error>> {
        let url = match env::var("TRAIL_DB_URL") {
            Ok(url) if !url.trim().is_empty() => url,
            Ok(_) | Err(env::VarError::NotPresent) => return Ok(None),
            Err(error) => return Err(Box::new(error)),
        };
        let pool = Pool::builder(Manager::new(url.parse()?, NoTls))
            .runtime(Runtime::Tokio1)
            .max_size(24)
            .wait_timeout(Some(Duration::from_millis(250)))
            .create_timeout(Some(Duration::from_millis(600)))
            .recycle_timeout(Some(Duration::from_millis(300)))
            .build()?;
        let camera_base = env::var("CAMERA_URL").unwrap_or_else(|_| "http://camera:7983".into());
        let client = reqwest::Client::builder()
            .timeout(Duration::from_millis(450))
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .build()?;
        Ok(Some(Self {
            pool,
            camera: Camera {
                client,
                url: format!("{}/counts", camera_base.trim_end_matches('/')),
                cache: Mutex::new(None),
            },
        }))
    }

    pub(super) fn spawn_sweep(&self) {
        let pool = self.pool.clone();
        tokio::spawn(async move {
            let mut heartbeat = tokio::time::interval(Duration::from_secs(60));
            heartbeat.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                heartbeat.tick().await;
                let _ = timeout(Duration::from_secs(2), async {
                    if let Ok(client) = pool.get().await {
                        let _ = client.execute("SELECT trail_sweep()", &[]).await;
                    }
                })
                .await;
            }
        });
    }

    async fn call(
        &self,
        market: &Market,
        op: &str,
        player: &str,
        input: Value,
    ) -> Result<Value, Failure> {
        let snapshot = match op {
            "start" | "scan" => self.camera.read().await,
            _ => None,
        };
        let mut client = self.pool.get().await.map_err(|_| BUSY)?;
        let tx = client.transaction().await.map_err(|_| UNAVAILABLE)?;
        // A missing or foreign round cannot mutate the database. Deny it
        // without competing for the global admission lock.
        if op == "leave" {
            let gate: Value = tx
                .query_one(PREPARE, &[&op, &player, &input])
                .await
                .map_err(|_| UNAVAILABLE)?
                .get(0);
            if gate.get("status").and_then(Value::as_u64) != Some(0) {
                tx.commit().await.map_err(|_| UNAVAILABLE)?;
                return Ok(gate);
            }
        }
        // A shared transaction lock serializes assignment planning + persistence across
        // both engines. Never queue indefinitely on a database lock.
        if op != "resume" {
            let mut acquired = false;
            for attempt in 0..4 {
                acquired = tx
                    .query_one("SELECT pg_try_advisory_xact_lock($1)", &[&LOCK_ID])
                    .await
                    .map_err(|_| UNAVAILABLE)?
                    .get(0);
                if acquired {
                    break;
                }
                if attempt < 3 {
                    sleep(Duration::from_millis(10 + attempt * 12)).await;
                }
            }
            if !acquired {
                return Err(BUSY);
            }
        }
        let prepared: Value = tx
            .query_one(PREPARE, &[&op, &player, &input])
            .await
            .map_err(|_| UNAVAILABLE)?
            .get(0);
        if prepared.get("status").and_then(Value::as_u64) != Some(0) {
            tx.commit().await.map_err(|_| UNAVAILABLE)?;
            return Ok(prepared);
        }

        let context: RoutingContext = serde_json::from_value(
            prepared
                .get("context")
                .cloned()
                .unwrap_or_else(|| json!({})),
        )
        .map_err(|_| UNAVAILABLE)?;
        let snapshot = snapshot.filter(|s| wall_ms().saturating_sub(s.captured) <= CAMERA_AGE_MS);
        let route = match op {
            "start" => {
                let from = input
                    .get("start")
                    .and_then(Value::as_str)
                    .ok_or((StatusCode::BAD_REQUEST, "Unrecognized market sign."))?;
                Some(make_plan(market, from, None, &context, snapshot.as_ref())?)
            }
            "scan" => match prepared.get("point").filter(|p| !p.is_null()) {
                Some(point) => {
                    let from = point
                        .get("start")
                        .and_then(Value::as_str)
                        .ok_or(UNAVAILABLE)?;
                    let to = point.get("to").and_then(Value::as_str).ok_or(UNAVAILABLE)?;
                    Some(make_plan(
                        market,
                        from,
                        Some(to),
                        &context,
                        snapshot.as_ref(),
                    )?)
                }
                None => None,
            },
            "leave" => None,
            _ => return Err(UNAVAILABLE),
        };
        let applied = tx
            .query_one(APPLY, &[&op, &player, &input, &route])
            .await
            .map_err(|_| UNAVAILABLE)?
            .get(0);
        tx.commit().await.map_err(|_| UNAVAILABLE)?;
        Ok(applied)
    }
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct RoutingContext {
    visited: Vec<String>,
    assigned: Counts,
    destinations: Counts,
}
fn limit(edge: &Edge, snapshot: Option<&Snapshot>) -> i64 {
    match snapshot {
        None => (edge.capacity / 8).max(1),
        Some(snapshot) => {
            let observed = if edge.area == "info" {
                0
            } else {
                snapshot.areas[&edge.area]
            };
            let pressure = (observed as f64 / edge.capacity as f64).min(1.0);
            (((edge.capacity / 4) as f64 * (1.0 - 0.65 * pressure)).floor() as i64).max(1)
        }
    }
}
fn make_plan(
    market: &Market,
    start: &str,
    target: Option<&str>,
    context: &RoutingContext,
    snapshot: Option<&Snapshot>,
) -> Result<Value, Failure> {
    if !valid_assigned(market, Some(&context.assigned)) {
        return Err(UNAVAILABLE);
    }
    let Some(from) = market.nodes.iter().find(|node| node.id == start) else {
        return Err((StatusCode::BAD_REQUEST, "Unrecognized market sign."));
    };
    let mut choices: Vec<_> = market
        .nodes
        .iter()
        .filter(|n| n.kind == "stall" && n.id != start)
        .collect();
    if let Some(to) = target {
        choices.retain(|n| n.id == to);
        if choices.is_empty() {
            return Err((StatusCode::BAD_REQUEST, "Unrecognized routing point."));
        }
    } else {
        if from.kind != "gate" && from.kind != "stall" {
            return Err((StatusCode::BAD_REQUEST, "Unrecognized market sign."));
        }
        if choices.is_empty() {
            return Err((
                StatusCode::SERVICE_UNAVAILABLE,
                "No mystery stalls are available.",
            ));
        }
        let past: BTreeSet<_> = context.visited.iter().map(String::as_str).collect();
        if choices.iter().any(|n| !past.contains(n.id.as_str())) {
            choices.retain(|n| !past.contains(n.id.as_str()));
        }
        let min_dist = if market.layout_version >= 3 {
            235.0
        } else {
            155.0
        };
        let far = |n: &&crate::Node| (n.x - from.x).hypot(n.y - from.y) >= min_dist;
        if choices.iter().any(far) {
            choices.retain(far);
        }
        let count = |n: &&crate::Node| context.destinations.get(&n.id).copied().unwrap_or_default();
        let fewest = choices.iter().map(count).min().unwrap_or_default();
        choices.retain(|n| count(n) == fewest);
        choices.shuffle(&mut rand::rng());
        choices.truncate(3);
    }

    let limits: Counts = market
        .edges
        .iter()
        .map(|e| (e.id.clone(), limit(e, snapshot)))
        .collect();
    let blocked: BTreeSet<_> = limits
        .iter()
        .filter_map(|(id, cap)| {
            (context.assigned.get(id).copied().unwrap_or_default() >= *cap).then_some(id.as_str())
        })
        .collect();
    let counts = area_weights(market, snapshot.map(|s| &s.areas)).ok_or(UNAVAILABLE)?;
    let best = choices
        .into_iter()
        .filter_map(|to| {
            let candidate = plan(
                market,
                start,
                &to.id,
                &counts,
                Some(&context.assigned),
                Some(&blocked),
                true,
            )?;
            let meters = candidate["meters"].as_f64()?;
            let score = candidate["score"].as_f64()?;
            let rank = score / meters + meters / 600.0;
            Some((rank, &to.id, candidate))
        })
        .min_by(|a, b| a.0.total_cmp(&b.0));
    let (_, to, candidate) = best.ok_or(NO_CAPACITY)?;
    Ok(json!({
        "start": start, "to": to, "path": candidate["nodes"], "backend": "rust",
        "cameraAt": snapshot.map(|s| s.captured), "limits": limits
    }))
}

fn player_cookie(headers: &HeaderMap) -> (String, Option<String>) {
    if let Some(player) = headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|v| v.trim().strip_prefix("trail_browser="))
        .find(|id| {
            id.len() == 32
                && id
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        })
    {
        return (player.into(), None);
    }
    let player = format!("{:032x}", rand::random::<u128>());
    let secure = headers
        .get("x-forwarded-proto")
        .is_some_and(|s| s == "https");
    let cookie = format!(
        "trail_browser={player}; Path=/api/trail; Max-Age=86400; HttpOnly; SameSite=Lax{}",
        if secure { "; Secure" } else { "" }
    );
    (player, Some(cookie))
}
fn reply(status: StatusCode, body: Value, cookie: Option<String>) -> Response {
    let mut response = (status, Json(body)).into_response();
    let headers = response.headers_mut();
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    if let Some(seconds) = match status {
        StatusCode::TOO_MANY_REQUESTS => Some("5"),
        StatusCode::SERVICE_UNAVAILABLE => Some("1"),
        _ => None,
    } {
        headers.insert(header::RETRY_AFTER, HeaderValue::from_static(seconds));
    }
    if let Some(cookie) = cookie {
        headers.insert(
            header::SET_COOKIE,
            HeaderValue::from_str(&cookie).expect("ASCII cookie"),
        );
    }
    response
}

async fn action(
    State(app): State<Arc<App>>,
    Path(op): Path<String>,
    headers: HeaderMap,
    payload: Result<Json<Value>, JsonRejection>,
) -> Response {
    if !matches!(op.as_str(), "start" | "resume" | "scan" | "leave") {
        return reply(
            StatusCode::NOT_FOUND,
            json!({"error":"Unknown trail endpoint"}),
            None,
        );
    }
    let input = match payload {
        Ok(Json(value)) if value.is_object() => value,
        Err(error)
            if matches!(
                error.status(),
                StatusCode::PAYLOAD_TOO_LARGE | StatusCode::UNSUPPORTED_MEDIA_TYPE
            ) =>
        {
            return reply(
                error.status(),
                json!({"error":"Invalid trail request"}),
                None,
            );
        }
        _ => {
            return reply(
                StatusCode::BAD_REQUEST,
                json!({"error":"Invalid trail request"}),
                None,
            );
        }
    };
    // Size and semantic validation are performed before generating player state.
    let (player, cookie) = player_cookie(&headers);
    let result = if let Some(trail) = &app.trail {
        timeout(
            Duration::from_secs(3),
            trail.call(&app.market, &op, &player, input),
        )
        .await
        .unwrap_or(Err(UNAVAILABLE))
    } else {
        Err(UNAVAILABLE)
    };
    let (status, body) = match result {
        Ok(result) => {
            match result
                .get("status")
                .and_then(Value::as_u64)
                .and_then(|n| u16::try_from(n).ok())
                .and_then(|n| StatusCode::from_u16(n).ok())
                .zip(result.get("body"))
            {
                Some((status, body)) => (status, body.clone()),
                None => (UNAVAILABLE.0, json!({"error":UNAVAILABLE.1})),
            }
        }
        Err((status, error)) => (status, json!({ "error": error })),
    };
    reply(status, body, cookie)
}
#[derive(Deserialize)]
struct GiftRequest {
    receipt: String,
    redeem: bool,
}

async fn gift_admin(
    State(app): State<Arc<App>>,
    headers: HeaderMap,
    payload: Result<Json<GiftRequest>, JsonRejection>,
) -> Response {
    let lowercase_hex = |c: u8| c.is_ascii_digit() || (b'a'..=b'f').contains(&c);
    let Ok(key) = env::var("GIFT_STAFF_TOKEN") else {
        return reply(StatusCode::SERVICE_UNAVAILABLE, json!({"error":"Staff redemption is not configured."}), None);
    };
    if !(32..=128).contains(&key.len()) || !key.bytes().all(lowercase_hex) {
        return reply(StatusCode::SERVICE_UNAVAILABLE, json!({"error":"Staff redemption is not configured."}), None);
    }
    let expected = format!("Bearer {key}");
    let supplied = headers.get(header::AUTHORIZATION).map(HeaderValue::as_bytes).unwrap_or_default();
    let equal = supplied.len() == expected.len() && std::hint::black_box(
        supplied.iter().zip(expected.bytes()).fold(0u8, |bits, (&a, b)| bits | (a ^ b))
    ) == 0;
    if !equal {
        return reply(StatusCode::UNAUTHORIZED, json!({"error":"Staff key required."}), None);
    }
    let Ok(Json(body)) = payload else {
        return reply(StatusCode::BAD_REQUEST, json!({"error":"Invalid gift QR."}), None);
    };
    let receipt = body.receipt.to_ascii_lowercase();
    if receipt.len() != 36 || !receipt.bytes().enumerate().all(|(i,c)|
        if matches!(i,8|13|18|23) { c == b'-' } else { lowercase_hex(c) }
    ) {
        return reply(StatusCode::BAD_REQUEST, json!({"error":"Invalid gift QR."}), None);
    }
    if let Some(trail) = &app.trail {
        let result = timeout(Duration::from_secs(2), async {
            let client = trail.pool.get().await.ok()?;
            let result = client.query_one("SELECT trail_gift_receipt($1::text,$2::boolean)", &[&receipt,&body.redeem]).await.ok()?;
            Some(result.get::<_, Value>(0))
        }).await;
        if let Ok(Some(value)) = result {
            return reply(StatusCode::OK, value, None);
        }
    }
    reply(StatusCode::SERVICE_UNAVAILABLE, json!({"error":"Gift service is unavailable."}), None)
}

pub(super) fn router() -> Router<Arc<App>> {
    Router::new()
        .route("/gift-admin", post(gift_admin).layer(DefaultBodyLimit::max(1024)))
        .route("/{op}", post(action).layer(DefaultBodyLimit::max(16_000)))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn market() -> Market {
        serde_json::from_str(include_str!("../../data/market.json")).unwrap()
    }
    fn frame(at: u64) -> CameraFrame {
        CameraFrame {
            source: "flow-mqtt".into(),
            captured: at,
            counts: CAMERA_AREAS
                .into_iter()
                .map(|area| (area.into(), 0))
                .collect(),
        }
    }

    #[test]
    fn rejects_stale_future_or_incomplete_camera_frames() {
        let now = 20_000;
        assert!(checked_snapshot(frame(now), now).is_some());
        assert!(checked_snapshot(frame(now - 8001), now).is_none());
        assert!(checked_snapshot(frame(now + 1001), now).is_none());
        let mut negative = frame(now);
        negative.counts.insert("stage".into(), -1);
        assert!(checked_snapshot(negative, now).is_none());
        let mut incomplete = frame(now);
        incomplete.counts.remove("stage");
        assert!(checked_snapshot(incomplete, now).is_none());
    }

    #[test]
    fn local_plan_produces_limits_and_rejects_an_exhausted_gate() {
        let m = market();
        let gate = "gate-kauppakatu";
        let mut ctx = RoutingContext::default();
        let fallback = make_plan(&m, gate, None, &ctx, None).unwrap();
        assert_eq!(fallback["backend"], "rust");
        assert_eq!(fallback["path"][0], gate);
        assert!(fallback["cameraAt"].is_null());
        for edge in m.edges.iter().filter(|e| e.a == gate || e.b == gate) {
            ctx.assigned.insert(edge.id.clone(), limit(edge, None));
            assert_eq!(fallback["limits"][&edge.id], limit(edge, None));
        }
        assert_eq!(
            make_plan(&m, gate, None, &ctx, None).unwrap_err(),
            NO_CAPACITY
        );
        let snapshot = checked_snapshot(frame(20_000), 20_000).unwrap();
        let live = make_plan(&m, gate, None, &ctx, Some(&snapshot)).unwrap();
        assert_eq!(live["cameraAt"], 20_000);
    }

    #[test]
    fn browser_cookie_is_reused_and_new_cookie_has_security_attributes() {
        let id = "abcdef0123456789abcdef0123456789";
        let mut headers = HeaderMap::new();
        headers.insert(
            header::COOKIE,
            HeaderValue::from_str(&format!("foo=1; trail_browser={id}")).unwrap(),
        );
        assert_eq!(player_cookie(&headers), (id.into(), None));
        headers.insert(
            header::COOKIE,
            HeaderValue::from_static("trail_browser=invalid"),
        );
        headers.insert("x-forwarded-proto", HeaderValue::from_static("https"));
        let (replacement, cookie) = player_cookie(&headers);
        assert_eq!(replacement.len(), 32);
        assert_eq!(
            cookie.unwrap(),
            format!(
                "trail_browser={replacement}; Path=/api/trail; Max-Age=86400; HttpOnly; SameSite=Lax; Secure"
            )
        );
    }
}
