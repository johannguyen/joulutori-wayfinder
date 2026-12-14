use crate::visitor_boundary::{allows_approach, Point};
use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Clone, Copy)]
struct Leg {
    id: &'static str,
    endpoint: Point,
    mount: Point,
}

const fn leg(id: &'static str, endpoint: Point, mount: Point) -> Leg {
    Leg {
        id,
        endpoint,
        mount,
    }
}

struct Junction {
    display_id: u8,
    name: &'static str,
    position: Point,
    legs: [Leg; 3],
    primary_labels: [Option<&'static str>; 2],
}

// The north entrance derives its first-move arrows from the traced legs.
const NORTH_ENTRANCE: Junction = Junction {
    display_id: 9,
    name: "North market aisle",
    position: (629, 303),
    legs: [
        leg("north-market", (629, 269), (620, 278)),
        leg("north-market-via-1", (600, 303), (610, 309)),
        leg("north-market-via-2", (668, 303), (652, 309)),
    ],
    primary_labels: [Some("Right aisle"), Some("Left aisle")],
};

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct SignSnapshot {
    pub id: &'static str,
    pub display_id: u8,
    pub name: &'static str,
    pub x: u16,
    pub y: u16,
    pub branches: Vec<&'static str>,
    pub branch_labels: Vec<Option<&'static str>>,
    pub direction: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recommended_branch: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub route_counts: Option<Vec<u32>>,
    pub decision_point: Point,
    pub arrival_point: Point,
}

// Two destinations may share their first turn. A turn recommendation does not
// identify a specific destination unless the direction is unique.
struct WayfindingSign {
    display_id: u8,
    id: &'static str,
    name: &'static str,
    arrival: Point,
    mount: Point,
    decision: Point,
    routes: &'static [(&'static str, &'static str)],
}

const WAYFINDING_SIGNS: &[WayfindingSign] = &[
    WayfindingSign {
        display_id: 1,
        id: "kauppakatu",
        name: "Kauppakatu first fork · stall 4",
        arrival: (366, 274),
        mount: (361, 277),
        decision: (367, 289),
        routes: &[("→", "Stall 9"), ("↑", "Stall 14"), ("↑", "Stall 34")],
    },
    WayfindingSign {
        display_id: 2,
        id: "fountain-stall-15",
        name: "Fountain approach · stall 15",
        arrival: (300, 385),
        mount: (303, 375),
        decision: (316, 366),
        routes: &[
            ("↑", "Stall 4 road"),
            ("→", "Turn at stall 14"),
            ("→", "Turn at stall 34"),
        ],
    },
    WayfindingSign {
        display_id: 4,
        id: "central",
        name: "Central junction",
        arrival: (414, 385),
        mount: (402, 375),
        decision: (414, 355),
        routes: &[("←", "Stall 4"), ("←", "Stall 9"), ("→", "Stall 34")],
    },
    WayfindingSign {
        display_id: 8,
        id: "donut-east-via-2",
        name: "Donut cafe east",
        arrival: (516, 414),
        mount: (510, 401),
        decision: (516, 378),
        routes: &[
            ("↑", "Right aisle"),
            ("←", "Stall 14"),
            ("←", "Far left: stall 9"),
            ("↖", "Stall 4"),
        ],
    },
    WayfindingSign {
        display_id: 11,
        id: "sauna-via-2",
        name: "Stage-side fork · sauna approach",
        arrival: (727, 514),
        mount: (704, 508),
        decision: (681, 514),
        routes: &[("←", "Left aisle"), ("→", "Right aisle")],
    },
    WayfindingSign {
        display_id: 13,
        id: "raatihuone-entry",
        name: "Raatihuone entrance",
        arrival: (178, 497),
        mount: (192, 494),
        decision: (191, 481),
        routes: &[("←", "Fountain side"), ("→", "Stall 24 side")],
    },
    WayfindingSign {
        display_id: 14,
        id: "stall-47-fork",
        name: "Stall 47 · westbound approach",
        arrival: (562, 311),
        mount: (551, 309),
        decision: (533, 322),
        routes: &[
            ("↖", "Stall 34"),
            ("↖", "Stall 14"),
            ("↖", "Stall 9"),
            ("↖", "Stall 4"),
        ],
    },
];

impl WayfindingSign {
    fn plate(&self) -> Option<SignSnapshot> {
        if !valid_mount(self.arrival, self.mount, self.decision) {
            return None;
        }
        let (x, y) = self.mount;
        Some(SignSnapshot {
            id: self.id,
            display_id: self.display_id,
            name: self.name,
            x,
            y,
            branches: self.routes.iter().map(|(arrow, _)| *arrow).collect(),
            branch_labels: self.routes.iter().map(|(_, label)| Some(*label)).collect(),
            direction: None,
            recommended_branch: None,
            route_counts: None,
            decision_point: self.decision,
            arrival_point: self.arrival,
        })
    }
}

// Map Y increases down the page. A positive signed angle therefore turns
// clockwise (to the visitor's right), irrespective of the map orientation.
fn visitor_arrow(arrival: Point, junction: Point, onward: Point) -> Option<&'static str> {
    let (fx, fy) = vector(arrival, junction);
    let (ox, oy) = vector(junction, onward);
    if (fx, fy) == (0.0, 0.0) || (ox, oy) == (0.0, 0.0) {
        return None;
    }
    let clockwise = (fx * oy - fy * ox).atan2(fx * ox + fy * oy);
    let sector = (clockwise / std::f64::consts::FRAC_PI_4).round() as i32;
    // A branch pointing back down the approach is not a valid onward choice.
    ["↑", "↗", "→", "↘", "", "↙", "←", "↖"]
        .get(sector.rem_euclid(8) as usize)
        .copied()
        .filter(|arrow| !arrow.is_empty())
}

fn vector(start: Point, end: Point) -> (f64, f64) {
    (
        f64::from(end.0) - f64::from(start.0),
        f64::from(end.1) - f64::from(start.1),
    )
}

fn valid_mount(arrival: Point, mount: Point, decision: Point) -> bool {
    let (fx, fy) = vector(arrival, decision);
    let (mx, my) = vector(arrival, mount);
    let distance = fx.hypot(fy);
    if distance == 0.0 {
        return false;
    }
    let progress = (fx * mx + fy * my) / distance;
    let lateral = (fx * my - fy * mx).abs() / distance;
    // The face belongs on the approach side, with a small buffer before the turn.
    progress >= 0.0
        && distance - progress >= 6.0
        && (3.0..=14.0).contains(&lateral)
        && allows_approach(arrival, decision)
        && allows_approach(arrival, mount)
        && allows_approach(mount, decision)
}

impl Junction {
    fn plate(&self, incoming: usize) -> Option<SignSnapshot> {
        let arrival = &self.legs[incoming];
        let mut onward = self
            .legs
            .iter()
            .enumerate()
            .filter(|(index, _)| *index != incoming);
        let (_, first_leg) = onward.next()?;
        let (_, second_leg) = onward.next()?;
        let first = visitor_arrow(arrival.endpoint, self.position, first_leg.endpoint)?;
        let second = visitor_arrow(arrival.endpoint, self.position, second_leg.endpoint)?;
        if first == second
            || !valid_mount(arrival.endpoint, arrival.mount, self.position)
            || self
                .legs
                .iter()
                .any(|leg| !allows_approach(self.position, leg.endpoint))
        {
            return None;
        }
        let branches = [first, second];
        let (x, y) = arrival.mount;
        Some(SignSnapshot {
            id: arrival.id,
            display_id: self.display_id,
            name: self.name,
            x,
            y,
            branches: branches.to_vec(),
            branch_labels: if incoming == 0 {
                self.primary_labels.to_vec()
            } else {
                vec![None; 2]
            },
            direction: None,
            recommended_branch: None,
            route_counts: None,
            decision_point: self.position,
            arrival_point: arrival.endpoint,
        })
    }
}

pub type RouteCounts = BTreeMap<String, Vec<u32>>;

// A live source reports all the routes for one face in the same capture. It
// must measure the individual onward lanes, not copy the large map area totals.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum RouteZone {
    Stall4,
    Stall9,
    Stall14,
    Stall34,
    EastAisle,
    NorthWest,
    NorthEast,
    SaunaSouth,
    SaunaNorth,
    FountainSide,
    Stall24,
}

use RouteZone::*;

// Order matches each visitor board. The camera IDs are proposed source
// assignments for the demo, not evidence of installed camera coverage.
pub const ROUTE_LAYOUT: &[(&str, &str, &[RouteZone])] = &[
    ("kauppakatu", "west", &[Stall9, Stall14, Stall34]),
    ("fountain-stall-15", "west", &[Stall4, Stall14, Stall34]),
    ("central", "central", &[Stall4, Stall9, Stall34]),
    (
        "donut-east-via-2",
        "central",
        &[EastAisle, Stall14, Stall9, Stall4],
    ),
    ("north-market", "central", &[NorthWest, NorthEast]),
    ("sauna-via-2", "east", &[SaunaSouth, SaunaNorth]),
    ("raatihuone-entry", "west", &[FountainSide, Stall24]),
    (
        "stall-47-fork",
        "central",
        &[Stall34, Stall14, Stall9, Stall4],
    ),
];

pub fn route_layout(id: &str) -> Option<(&'static str, usize)> {
    ROUTE_LAYOUT
        .iter()
        .find(|(face, _, _)| *face == id)
        .map(|&(_, source, zones)| (source, zones.len()))
}

// Difference as a share of the larger reading. Equal values (including zero)
// are similar; exactly ten percent is not. Use u64 to avoid overflow.
fn similar(first: u32, second: u32) -> bool {
    first == second || u64::from(first.abs_diff(second)) * 10 < u64::from(first.max(second))
}

fn recommend(branches: &[&'static str], counts: &[u32]) -> (Option<&'static str>, Option<usize>) {
    if counts.len() != branches.len() {
        return (None, None);
    }
    let Some((best_index, &best)) = counts.iter().enumerate().min_by_key(|(_, count)| *count)
    else {
        return (None, None);
    };
    let direction = branches[best_index];
    let mut shared = false;
    for (index, &count) in counts.iter().enumerate() {
        if index != best_index && similar(best, count) {
            if branches[index] != direction {
                return (None, None);
            }
            shared = true;
        }
    }
    (Some(direction), (!shared).then_some(best_index))
}

pub fn signs(counts: &RouteCounts) -> Vec<SignSnapshot> {
    WAYFINDING_SIGNS
        .iter()
        .filter_map(WayfindingSign::plate)
        .chain(NORTH_ENTRANCE.plate(0))
        .map(|mut sign| {
            if let Some(readings) = counts
                .get(sign.id)
                .filter(|r| r.len() == sign.branches.len())
            {
                (sign.direction, sign.recommended_branch) = recommend(&sign.branches, readings);
                sign.route_counts = Some(readings.clone());
            }
            sign
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn left_and_right_follow_the_visitor_not_the_map() {
        let junction = (100, 100);
        for (arrival, left, right, ahead) in [
            ((100, 130), (70, 100), (130, 100), (100, 70)),
            ((100, 70), (130, 100), (70, 100), (100, 130)),
            ((70, 100), (100, 70), (100, 130), (130, 100)),
            ((130, 100), (100, 130), (100, 70), (70, 100)),
        ] {
            assert_eq!(visitor_arrow(arrival, junction, left), Some("←"));
            assert_eq!(visitor_arrow(arrival, junction, right), Some("→"));
            assert_eq!(visitor_arrow(arrival, junction, ahead), Some("↑"));
            assert_eq!(visitor_arrow(arrival, junction, arrival), None);
        }
    }

    #[test]
    fn only_the_eight_marked_approaches_publish_a_screen() {
        let plates = signs(&RouteCounts::new());
        let mut ids = std::collections::BTreeSet::new();
        let mut mounts = std::collections::HashSet::new();
        for sign in &plates {
            assert!(ids.insert(sign.id));
            assert!(mounts.insert((sign.x, sign.y)));
            assert!(valid_mount(
                sign.arrival_point,
                (sign.x, sign.y),
                sign.decision_point
            ));
        }
        assert_eq!(
            ids.into_iter().collect::<Vec<_>>(),
            [
                "central",
                "donut-east-via-2",
                "fountain-stall-15",
                "kauppakatu",
                "north-market",
                "raatihuone-entry",
                "sauna-via-2",
                "stall-47-fork",
            ]
        );
    }

    #[test]
    fn stall_47_monitor_is_before_the_turn_on_the_westbound_approach() {
        let start = (562, 311);
        let turn = (533, 322);
        assert!(valid_mount(start, (551, 309), turn));
        assert!(!valid_mount(start, (524, 337), turn));
        assert!(!valid_mount(start, (536, 317), turn));
        let readings = RouteCounts::from([("stall-47-fork".into(), vec![12, 12])]);
        let stale_shape = signs(&readings)
            .into_iter()
            .find(|s| s.display_id == 14)
            .unwrap();
        assert_eq!(
            stale_shape.direction, None,
            "old inward readings must not be used"
        );
    }

    #[test]
    fn entrance_faces_publish_named_routes_in_the_visitors_frame() {
        let plates = signs(&RouteCounts::new());
        for (id, arrows, labels) in [
            (
                "raatihuone-entry",
                &["←", "→"][..],
                &["Fountain side", "Stall 24 side"][..],
            ),
            (
                "fountain-stall-15",
                &["↑", "→", "→"][..],
                &["Stall 4 road", "Turn at stall 14", "Turn at stall 34"][..],
            ),
            (
                "kauppakatu",
                &["→", "↑", "↑"][..],
                &["Stall 9", "Stall 14", "Stall 34"][..],
            ),
            (
                "central",
                &["←", "←", "→"][..],
                &["Stall 4", "Stall 9", "Stall 34"][..],
            ),
            (
                "donut-east-via-2",
                &["↑", "←", "←", "↖"][..],
                &["Right aisle", "Stall 14", "Far left: stall 9", "Stall 4"][..],
            ),
            (
                "stall-47-fork",
                &["↖", "↖", "↖", "↖"][..],
                &["Stall 34", "Stall 14", "Stall 9", "Stall 4"][..],
            ),
            (
                "sauna-via-2",
                &["←", "→"][..],
                &["Left aisle", "Right aisle"][..],
            ),
        ] {
            let sign = plates
                .iter()
                .find(|sign| sign.id == id)
                .unwrap_or_else(|| panic!("missing {id}"));
            assert!(valid_mount(
                sign.arrival_point,
                (sign.x, sign.y),
                sign.decision_point
            ));
            assert_eq!(sign.branches, arrows);
            assert_eq!(
                sign.branch_labels
                    .iter()
                    .copied()
                    .flatten()
                    .collect::<Vec<_>>(),
                labels
            );
            assert_eq!(sign.direction, None);
        }
        assert_eq!(plates.iter().filter(|sign| sign.display_id == 1).count(), 1);
    }

    #[test]
    fn recommends_stall_34_or_the_shared_right_turn_from_independent_counts() {
        let turns = ["↑", "→", "→"];
        assert_eq!(recommend(&turns, &[12, 5, 1]), (Some("→"), Some(2)));
        assert_eq!(recommend(&turns, &[12, 11, 10]), (Some("→"), None));
        assert_eq!(recommend(&turns, &[12, 10, 9]), (Some("→"), Some(2)));
        assert_eq!(recommend(&turns, &[12, 0, 0]), (Some("→"), None));
        assert_eq!(recommend(&turns, &[10, 11, 50]), (None, None));
        assert_eq!(recommend(&turns, &[1, 5, 12]), (Some("↑"), Some(0)));
        assert_eq!(recommend(&turns, &[12, 1]), (None, None));
    }

    #[test]
    fn every_screen_uses_each_independent_route_count() {
        for empty in signs(&RouteCounts::new()) {
            let (_, count) = route_layout(empty.id).unwrap();
            assert_eq!(count, empty.branches.len());
            assert!(empty.direction.is_none());
            for winner in 0..count {
                let mut readings = vec![20; count];
                readings[winner] = 1;
                let measured = signs(&RouteCounts::from([(empty.id.into(), readings)]));
                let measured = measured.iter().find(|sign| sign.id == empty.id).unwrap();
                assert_eq!(measured.recommended_branch, Some(winner));
                assert_eq!(measured.direction, Some(empty.branches[winner]));
            }
        }
        for &(_, _, zones) in ROUTE_LAYOUT {
            assert_eq!(
                zones
                    .iter()
                    .collect::<std::collections::BTreeSet<_>>()
                    .len(),
                zones.len()
            );
        }
    }

    #[test]
    fn north_gate_screen_shows_left_and_right_to_arriving_visitors() {
        let plates = signs(&RouteCounts::new());
        let gate = plates
            .iter()
            .find(|sign| sign.id == "north-market")
            .unwrap();
        assert_eq!(gate.branches, ["→", "←"]);
        assert_eq!(
            gate.branch_labels,
            [Some("Right aisle"), Some("Left aisle")]
        );
        assert_eq!(gate.direction, None);

        let measured = signs(&RouteCounts::from([("north-market".into(), vec![30, 10])]));
        let measured = measured
            .iter()
            .find(|sign| sign.id == "north-market")
            .unwrap();
        assert_eq!(measured.direction, Some("←"));
    }

    #[test]
    fn invalid_mounts_and_backtracking_are_rejected() {
        let source = &NORTH_ENTRANCE;
        let mut fake = Junction {
            legs: source.legs,
            ..*source
        };
        fake.legs[0].mount = fake.position;
        assert!(fake.plate(0).is_none());
        fake.legs[0].mount = source.legs[0].mount;
        fake.legs[1].endpoint = fake.legs[0].endpoint;
        assert!(fake.plate(0).is_none());
    }
}
