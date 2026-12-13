use axum::{Json, Router, extract::{Query, State}, http::{StatusCode, header}, response::IntoResponse, routing::get};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{cmp::Reverse, collections::{BTreeMap, BinaryHeap, HashMap}, env, fs, sync::Arc, time::{SystemTime, UNIX_EPOCH}};
use tower_http::services::ServeDir;

#[derive(Deserialize)]
struct Node { id: String }
#[derive(Deserialize)]
struct Edge { id: String, a: String, b: String, meters: i64, lane: String, capacity: i64 }
#[derive(Deserialize)]
struct Market { nodes: Vec<Node>, edges: Vec<Edge> }
struct App { market: Market, raw: String }
#[derive(Deserialize)]
struct RouteQuery { from: String, to: String, scenario: Option<String> }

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
fn plan(market: &Market, from: &str, to: &str, counts: &[i64], quiet: bool) -> Option<Value> {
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
            let other = if edge.a == node { edge.b.as_str() }
                else if edge.b == node { edge.a.as_str() } else { continue };
            let penalty = if quiet { (3 * edge.meters * counts[i] + edge.capacity - 1) / edge.capacity } else { 0 };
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
    let market = &app.market;
    if [&query.from, &query.to].iter().any(|id| !market.nodes.iter().any(|node| &node.id == *id)) {
        return bad("Unknown start or destination");
    }
    let counts = camera_counts(market, phase);
    let Some(shortest) = plan(market, &query.from, &query.to, &counts, false) else { return bad("No route"); };
    let quiet = plan(market, &query.from, &query.to, &counts, true).expect("same connected graph");
    let occupancy: BTreeMap<_,_> = market.edges.iter().map(|e| &e.id).zip(counts).collect();
    (StatusCode::OK, Json(json!({"backend":"rust","source":"simulated","scenario":scenario,"phase":phase,"counts":occupancy,"shortest":shortest,"quiet":quiet})))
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
                && e.a != e.b && (1..=10_000).contains(&e.meters) && (1..=10_000).contains(&e.capacity));
    }
    let app = Arc::new(App {market,raw});
    let web = env::var("WEB_ROOT").unwrap_or_else(|_| "/app/web".into());
    let addr = env::var("LISTEN").unwrap_or_else(|_| "0.0.0.0:7991".into());
    let router = Router::new()
        .route("/health", get(|| async {Json(json!({"backend":"rust"}))}))
        .route("/api/market", get(|State(app): State<Arc<App>>| async move {
            ([(header::CONTENT_TYPE, "application/json")], app.raw.clone())
        }))
        .route("/api/route", get(route))
        .fallback_service(ServeDir::new(web)).with_state(app);
    axum::serve(tokio::net::TcpListener::bind(addr).await.expect("bind"),router).await.expect("serve");
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn west_crowd_changes_path_and_does_not_change_distance_optimum() {
        let market: Market = serde_json::from_str(include_str!("../../data/market.json")).unwrap();
        let counts = camera_counts(&market, "west");
        let from = "gate-kauppakatu";
        let target = "stall-36";
        let shortest = plan(&market, from, target, &counts, false).unwrap();
        let quiet = plan(&market, from, target, &counts, true).unwrap();
        assert_ne!(shortest["nodes"], quiet["nodes"]);
        assert!(shortest["meters"].as_i64() <= quiet["meters"].as_i64());
        assert_eq!(plan(&market, target, target, &counts, true).unwrap()["meters"], 0);
    }
}
