use axum::{
    extract::State,
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use std::sync::{Arc, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::mpsc;
use tokio::time::{self, MissedTickBehavior};

mod coverage;
#[allow(dead_code)]
mod junctions;
mod mqtt;
mod processing;
#[allow(dead_code)]
mod simulator;
#[allow(dead_code)]
mod visitor_boundary;

use coverage::minimum_camera_plan;
use processing::{Assembler, Counts, Input};
use simulator::{Simulation, MARKET_SECONDS_PER_REPORT, REPORT_INTERVAL_SECS};

type Shared = Arc<RwLock<Option<Counts>>>;

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

async fn counts(State(state): State<Shared>) -> Response {
    let frame = state
        .read()
        .expect("capture lock")
        .as_ref()
        .filter(|capture| capture.fresh(now_ms()))
        .cloned();
    let headers = [(header::CACHE_CONTROL, "no-store")];
    match frame {
        Some(snapshot) => (headers, Json(snapshot)).into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            headers,
            Json(serde_json::json!({ "error": "flow_mqtt_counts_unavailable" })),
        )
            .into_response(),
    }
}

async fn run_camera(state: Shared, config: mqtt::Config, live: bool) {
    let (sender, mut input) = mpsc::channel(32);
    let broker = mqtt::connect(config, sender);
    let cameras = minimum_camera_plan();
    let mut assemble = Assembler::new();
    let mut sim = Simulation::default();
    let mut connected = false;
    let mut market_time = 0u64;
    let mut last_publish = 0u64;
    let mut timer = time::interval(Duration::from_secs(REPORT_INTERVAL_SECS));
    timer.set_missed_tick_behavior(MissedTickBehavior::Delay);
    loop {
        tokio::select! {
            item = input.recv() => match item {
                Some(Input::Broker(status)) => {
                    let reconnect = status && !connected;
                    connected = status;
                    if !status {
                        *state.write().expect("capture lock") = None;
                        assemble.clear_partial();
                    }
                    if reconnect { timer.reset_immediately(); }
                },
                Some(Input::Report(camera, report)) if connected => {
                    if let Some(frame) = assemble.ingest(&camera, report, now_ms()) {
                        *state.write().expect("capture lock") = Some(frame);
                    }
                }
                Some(_) => {},
                None => return,
            },
            _ = timer.tick() => {
                if live || !connected { continue; }
                sim.advance_to(market_time);
                let capture = now_ms().max(last_publish.saturating_add(1));
                last_publish = capture;
                let measured = sim.counts();
                let routes = sim.route_counts();
                for camera in &cameras {
                    broker.publish(camera, capture, &measured, &routes);
                }
                market_time = market_time.saturating_add(MARKET_SECONDS_PER_REPORT);
            }
        }
    }
}

#[tokio::main]
async fn main() {
    let state = Shared::default();
    let live = std::env::var("CAMERA_SOURCE").as_deref() == Ok("live");
    let config = mqtt::Config {
        host: std::env::var("MQTT_HOST").unwrap_or_else(|_| "mqtt".into()),
        port: std::env::var("MQTT_PORT")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(1883),
        topic_prefix: std::env::var("MQTT_TOPIC_PREFIX")
            .unwrap_or_else(|_| "joulutori/cameras".into()),
    };
    tokio::spawn(run_camera(state.clone(), config, live));
    let port = std::env::var("HTTP_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(7983);
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port))
        .await
        .expect("listen on camera HTTP port");
    axum::serve(
        listener,
        Router::new()
            .route("/counts", get(counts))
            .with_state(state),
    )
    .await
    .expect("serve camera counts");
}
