use axum::{Json, Router, extract::{DefaultBodyLimit, Query, State, rejection::JsonRejection}, http::{StatusCode, header}, response::IntoResponse, routing::{get, post}};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{cmp::Reverse, collections::{BTreeMap, BTreeSet, BinaryHeap, HashMap}, env, fs, sync::Arc, time::{SystemTime, UNIX_EPOCH}};
use tower_http::services::ServeDir;

mod trail;

#[derive(Deserialize)]
struct Node { id: String, kind: String, x: f64, y: f64 }
#[derive(Deserialize)]
struct Edge { id: String, a: String, b: String, meters: i64, lane: String, capacity: i64, area: String }
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Market { nodes: Vec<Node>, edges: Vec<Edge>, #[serde(default)] layout_version: u32 }
struct App { market: Market, raw: String, trail: Option<trail::TrailService> }
#[derive(Deserialize)]
struct RouteQuery { from: String, to: String, scenario: Option<String> }
#[derive(Deserialize)]
struct CameraRoute { from: String, to: String, areas: Option<BTreeMap<String, i64>>, assigned: Option<BTreeMap<String, i64>>, blocked: Option<Vec<String>> }
const CAMERA_AREAS: [&str; 8] = ["northwest", "info", "north-market", "northeast", "fountain", "south-aisle", "market-ring", "stage"];

fn area_weights(market: &Market, areas: Option<&BTreeMap<String, i64>>) -> Option<Vec<i64>> {
    if let Some(areas) = areas {
        if areas.len() != CAMERA_AREAS.len()
            || !CAMERA_AREAS.iter().all(|id| areas.get(*id).is_some_and(|count| (0..=10_000).contains(count))) {
            return None;
        }
    }
    Some(market.edges.iter().map(|edge| {
        // Flow's café frontage is counted separately, not used as an exit lane load.
        if edge.area == "info" { return 0; }
        areas.and_then(|m| m.get(&edge.area)).copied().unwrap_or(0)
    }).collect())
}

fn valid_assigned(market: &Market, assigned: Option<&BTreeMap<String, i64>>) -> bool {
    assigned.is_none_or(|assigned| assigned.iter().all(|(id, count)|
        (0..=2_000).contains(count) && market.edges.iter().any(|edge| edge.id == *id)))
}

fn phase(scenario: &str, seconds: u64) -> Option<&str> {
    match scenario {
        "auto" => Some(["west", "east", "calm"][(seconds / 18 % 3) as usize]),
        "west" | "east" | "calm" => Some(scenario),
        _ => None,
    }
}
fn camera_counts(market: &Market, phase: &str) -> Vec<i64> {
    market.edges.iter().enumerate().map(|(i, e)| {
        let i = i as i64;
        if phase != "calm" && e.lane == phase { e.capacity + 4 + (i*3)%7 }
        else { 2+(i*3)%5 }
    }).collect()
}
fn plan(market: &Market, from: &str, to: &str, counts: &[i64], assigned: Option<&BTreeMap<String, i64>>, blocked: Option<&BTreeSet<&str>>, quiet: bool) -> Option<Value> {
    let mut cost = HashMap::from([(from, 0)]);
    let mut previous: HashMap<&str, (&str, usize)> = HashMap::new();
    let mut queue = BinaryHeap::from([Reverse((0, from))]);
    let mut ordered: Vec<_> = market.edges.iter().enumerate().collect();
    ordered.sort_by_key(|(_, e)| &e.id);
    while let Some(Reverse((total, node))) = queue.pop() {
        if total != cost[node] { continue; }
        if node == to {
            let mut cursor = to;
            let mut nodes = vec![to];
            let mut edges = Vec::new();
            let mut meters = 0;
            while let Some(&(parent, edge)) = previous.get(cursor) {
                edges.push(&market.edges[edge].id);
                meters += market.edges[edge].meters;
                nodes.push(parent);
                cursor = parent;
            }
            nodes.reverse(); edges.reverse();
            return Some(json!({"nodes":nodes, "edges":edges, "meters":meters, "score":total}));
        }
        for &(i, edge) in &ordered {
            if quiet && blocked.is_some_and(|ids| ids.contains(edge.id.as_str())) { continue; }
            let other = if edge.a == node { edge.b.as_str() }
                else if edge.b == node { edge.a.as_str() } else { continue };
            let penalty = if quiet {
                let crowd = (3 * edge.meters * counts[i] + edge.capacity - 1) / edge.capacity;
                let players = assigned.and_then(|m| m.get(&edge.id)).copied().unwrap_or(0);
                crowd + (edge.meters * players.min(24) + 2) / 3
            } else { 0 };
            let next_cost = total + edge.meters + penalty;
            if cost.get(other).is_none_or(|&known| next_cost < known) {
                cost.insert(other, next_cost);
                previous.insert(other, (node, i));
                queue.push(Reverse((next_cost, other)));
            }
        }
    }
    None
}

async fn route(State(app): State<Arc<App>>, Query(query): Query<RouteQuery>) -> impl IntoResponse {
    let bad = |message| (StatusCode::BAD_REQUEST, Json(json!({"error":message})));
    let scenario = query.scenario.as_deref().unwrap_or("auto");
    let seconds = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
    let Some(phase) = phase(scenario, seconds) else { return bad("Unknown scenario"); };
    let counts = camera_counts(&app.market, phase);
    route_response(&app.market, &query.from, &query.to, counts, None, None, "simulated", scenario, phase)
}

async fn route_with_camera(State(app): State<Arc<App>>, payload: Result<Json<CameraRoute>, JsonRejection>) -> (StatusCode, Json<Value>) {
    let query = match payload {
        Ok(Json(query)) => query,
        Err(error) => {
            let status = match error.status() {
                StatusCode::PAYLOAD_TOO_LARGE | StatusCode::UNSUPPORTED_MEDIA_TYPE => error.status(),
                _ => StatusCode::BAD_REQUEST,
            };
            return (status, Json(json!({"error":"Invalid route request"})));
        }
    };
    let assigned = query.assigned.as_ref();
    if !valid_assigned(&app.market, assigned) {
        return (StatusCode::BAD_REQUEST, Json(json!({"error":"Invalid assigned player counts"})));
    }
    let blocked = query.blocked.as_deref().map(|ids| ids.iter().map(String::as_str).collect::<BTreeSet<_>>());
    if let Some((ids, unique)) = query.blocked.as_ref().zip(blocked.as_ref()) {
        if ids.len() != unique.len() || !unique.iter().all(|id| app.market.edges.iter().any(|edge| edge.id == *id)) {
            return (StatusCode::BAD_REQUEST, Json(json!({"error":"Invalid blocked edges"})));
        }
    }
    let Some(counts) = area_weights(&app.market, query.areas.as_ref()) else {
        return (StatusCode::BAD_REQUEST, Json(json!({"error":"Invalid camera area counts"})));
    };
    let source = if query.areas.is_some() {
        "flow-mqtt"
    } else if assigned.is_some_and(|map| map.values().any(|&count| count > 0)) {
        "projected-players"
    } else {
        "distance-only"
    };
    route_response(&app.market, &query.from, &query.to, counts, assigned, blocked.as_ref(), source, "camera", source)
}

fn route_response(market: &Market, from: &str, to: &str, counts: Vec<i64>, assigned: Option<&BTreeMap<String, i64>>, blocked: Option<&BTreeSet<&str>>, source: &str, scenario: &str, phase: &str) -> (StatusCode, Json<Value>) {
    let bad = |message| (StatusCode::BAD_REQUEST, Json(json!({"error":message})));
    if [from,to].iter().any(|id| !market.nodes.iter().any(|node| node.id == *id)) {
        return bad("Unknown start or destination");
    }
    let Some(shortest) = plan(market, from, to, &counts, assigned, None, false) else { return bad("No route"); };
    let Some(quiet) = plan(market, from, to, &counts, assigned, blocked, true) else {
        return (StatusCode::TOO_MANY_REQUESTS, Json(json!({"error":"No route with available capacity"})));
    };
    let occupancy: BTreeMap<_,_> = market.edges.iter().map(|e| &e.id).zip(counts).collect();
    (StatusCode::OK, Json(json!({"backend":"rust","source":source,"scenario":scenario,"phase":phase,"counts":occupancy,"shortest":shortest,"quiet":quiet})))
}
#[tokio::main]
async fn main() {
    let market_path = env::var("MARKET_FILE").unwrap_or_else(|_| "/app/data/market.json".into());
    let raw = fs::read_to_string(market_path).expect("read market graph");
    let market: Market = serde_json::from_str(&raw).expect("parse market graph");
    let mut nodes = std::collections::BTreeSet::new();
    for n in &market.nodes { assert!(nodes.insert(&n.id)); }
    let mut edges = std::collections::BTreeSet::new();
    for e in &market.edges {
        assert!(edges.insert(&e.id) && nodes.contains(&e.a) && nodes.contains(&e.b)
                && CAMERA_AREAS.contains(&e.area.as_str()) && e.a != e.b && (1..=10_000).contains(&e.meters) && (1..=10_000).contains(&e.capacity));
    }
    let trail = trail::TrailService::from_env().expect("configure game");
    if let Some(service) = &trail { service.spawn_sweep(); }
    let app = Arc::new(App {market,raw,trail});
    let web = env::var("WEB_ROOT").unwrap_or_else(|_| "/app/web".into());
    let addr = env::var("LISTEN").unwrap_or_else(|_| "0.0.0.0:7991".into());
    let router = Router::new()
        .route("/health", get(|| async {Json(json!({"backend":"rust"}))}))
        .route("/api/market", get(|State(app): State<Arc<App>>| async move {
            ([(header::CONTENT_TYPE, "application/json")], app.raw.clone())
        }))
        .route("/api/route", get(route))
        .route("/internal/route", post(route_with_camera).layer(DefaultBodyLimit::max(8192)))
        .nest("/api/trail", trail::router())
        .fallback_service(ServeDir::new(web)).with_state(app);
    axum::serve(tokio::net::TcpListener::bind(addr).await.expect("bind"),router).await.expect("serve");
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mqtt_crowd_changes_path_and_does_not_change_distance_optimum() {
        let market: Market = serde_json::from_str(include_str!("../../data/market.json")).unwrap();
        let zero = area_weights(&market, None).unwrap();
        let mut areas: BTreeMap<_,_> = CAMERA_AREAS.iter().map(|id|(id.to_string(),0)).collect();
        areas.insert("north-market".into(), 90);
        let counts = area_weights(&market, Some(&areas)).unwrap();
        let from = "gate-kauppakatu";
        let target = "stall-50";
        let shortest = plan(&market, from, target, &zero, None, None, false).unwrap();
        let quiet = plan(&market, from, target, &counts, None, None, true).unwrap();
        assert_ne!(shortest["nodes"], quiet["nodes"]);
        assert!(shortest["meters"].as_i64() <= quiet["meters"].as_i64());
        assert_eq!(plan(&market, target, target, &counts, None, None, true).unwrap()["meters"], 0);
        areas.remove("stage");
        assert!(area_weights(&market, Some(&areas)).is_none());
    }

    #[test]
    fn reservations_change_only_quiet_route_and_not_reported_counts() {
        let market: Market = serde_json::from_str(include_str!("../../data/market.json")).unwrap();
        let zero = area_weights(&market, None).unwrap();
        let from = "gate-kauppakatu";
        let target = "stall-50";
        let baseline = route_response(&market, from, target, zero.clone(), None, None, "distance-only", "camera", "distance-only").1.0;
        let suggested = baseline["quiet"]["edges"].as_array().unwrap();
        let assigned: BTreeMap<_, _> = suggested.iter().map(|edge| (edge.as_str().unwrap().to_owned(), 2000)).collect();
        assert!(valid_assigned(&market, Some(&assigned)));
        let capped: BTreeMap<_, _> = assigned.keys().map(|id| (id.clone(), 24)).collect();
        let forecast = route_response(&market, from, target, zero.clone(), Some(&assigned), None, "projected-players", "camera", "projected-players").1.0;
        assert_ne!(baseline["quiet"]["edges"], forecast["quiet"]["edges"]);
        assert_eq!(forecast["quiet"], plan(&market, from, target, &zero, Some(&capped), None, true).unwrap());
        assert_eq!(baseline["shortest"], forecast["shortest"]);
        assert_eq!(baseline["counts"], forecast["counts"]);
        assert!(!valid_assigned(&market, Some(&BTreeMap::from([("missing".to_owned(), 0)]))));
        let edge = assigned.keys().next().unwrap();
        assert!(!valid_assigned(&market, Some(&BTreeMap::from([(edge.clone(), -1)]))));
        assert!(!valid_assigned(&market, Some(&BTreeMap::from([(edge.clone(), 2001)]))));
    }
}


