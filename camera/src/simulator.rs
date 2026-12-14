use crate::{
    coverage::AREAS,
    junctions::{RouteCounts, RouteZone, ROUTE_LAYOUT},
};
use serde::Serialize;
use std::collections::BTreeMap;

pub const REPORT_INTERVAL_SECS: u64 = 2;
// Keep the gate schedule in market time and compress playback for the demo.
pub const MARKET_SECONDS_PER_REPORT: u64 = 10;
const WALK_SPEED_DECIMETRES_PER_SECOND: u64 = 12;
const EXIT_HEADWAY_SECS: u64 = 2;
// The first 12 m of each journey is the approach just inside its gate.
const ENTRANCE_WALK_SECS: u64 = 10;
// Deterministic short and long gaps mimic small groups without changing
// the average gate rate. Each gate starts at a different point in the pattern.
const ARRIVAL_GAP_OFFSETS: [i64; 4] = [-2, 1, -1, 2];

#[derive(Clone, Copy, Default, PartialEq, Eq, Debug, Serialize)]
pub struct GateFlow {
    pub entered: u64,
    pub exited: u64,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
pub struct OpeningQueue {
    pub area: usize,
    pub waiting: u32,
}

#[derive(Clone, Copy)]
enum Gate {
    Kauppakatu,
    Raatihuone,
    Southeast,
    North,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Area {
    Northwest = 0,
    Info = 1,
    NorthMarket = 2,
    Northeast = 3,
    Fountain = 4,
    SouthAisle = 5,
    MarketRing = 6,
    Stage = 7,
}

use Area::*;

struct Stop {
    area: Area,
    metres_to_next: u16,
    dwell_secs: u16,
    route_zones: &'static [RouteZone],
}

const fn stop(area: Area, metres_to_next: u16, dwell_secs: u16) -> Stop {
    Stop {
        area,
        metres_to_next,
        dwell_secs,
        route_zones: match area {
            Northwest => &[RouteZone::Stall9],
            // Café frontage is in the headcount, not in any exit lane.
            Info => &[],
            NorthMarket => &[RouteZone::NorthWest],
            Northeast => &[RouteZone::NorthEast],
            Fountain => &[RouteZone::FountainSide, RouteZone::Stall24],
            SouthAisle => &[RouteZone::Stall14],
            MarketRing => &[RouteZone::EastAisle, RouteZone::SaunaNorth],
            Stage => &[RouteZone::SaunaSouth],
        },
    }
}

// This lane sits before the café junction, in the stalls 1–9 aisle.
const fn stall_4_stop(metres_to_next: u16, dwell_secs: u16) -> Stop {
    Stop {
        route_zones: &[RouteZone::Stall4],
        ..stop(Northwest, metres_to_next, dwell_secs)
    }
}

const fn stall_34_stop(metres_to_next: u16, dwell_secs: u16) -> Stop {
    Stop {
        route_zones: &[RouteZone::Stall34],
        ..stop(SouthAisle, metres_to_next, dwell_secs)
    }
}

impl Stop {
    fn walk_secs(&self) -> u64 {
        (u64::from(self.metres_to_next) * 10).div_ceil(WALK_SPEED_DECIMETRES_PER_SECOND)
    }

    fn time_to_next(&self) -> u64 {
        self.walk_secs() + u64::from(self.dwell_secs)
    }
}

struct Journey {
    stops: &'static [Stop],
    exit: Gate,
}

struct GateSchedule {
    gate: Gate,
    first_arrival: u64,
    arrival_headway: u64,
    journeys: [Journey; 2],
}

// Distances and dwell times are demo estimates for local aisle connections.
// The final leg in each journey ends at one of the four active gates.
const GATES: [GateSchedule; 4] = [
    GateSchedule {
        gate: Gate::Kauppakatu,
        first_arrival: 1,
        arrival_headway: 3,
        journeys: [
            Journey {
                stops: &[
                    stall_4_stop(24, 0),
                    stop(Info, 28, 24),
                    stop(NorthMarket, 24, 8),
                    stop(MarketRing, 26, 20),
                    stop(Stage, 23, 8),
                ],
                exit: Gate::Southeast,
            },
            Journey {
                stops: &[stop(Northwest, 27, 8), stop(Fountain, 14, 30)],
                exit: Gate::Raatihuone,
            },
        ],
    },
    GateSchedule {
        gate: Gate::Raatihuone,
        first_arrival: 4,
        arrival_headway: 4,
        journeys: [
            Journey {
                stops: &[
                    stop(Fountain, 24, 18),
                    stop(SouthAisle, 29, 10),
                    stop(MarketRing, 28, 24),
                    stop(Stage, 23, 12),
                ],
                exit: Gate::Southeast,
            },
            Journey {
                stops: &[stop(Fountain, 27, 24), stop(Northwest, 17, 7)],
                exit: Gate::Kauppakatu,
            },
        ],
    },
    GateSchedule {
        gate: Gate::Southeast,
        first_arrival: 7,
        arrival_headway: 3,
        journeys: [
            Journey {
                stops: &[
                    stop(Stage, 26, 12),
                    stop(Northeast, 28, 35),
                    stop(NorthMarket, 14, 6),
                ],
                exit: Gate::North,
            },
            Journey {
                stops: &[
                    stop(Stage, 30, 30),
                    stop(MarketRing, 28, 8),
                    stall_34_stop(24, 12),
                    stop(Fountain, 14, 8),
                ],
                exit: Gate::Raatihuone,
            },
        ],
    },
    GateSchedule {
        gate: Gate::North,
        first_arrival: 3,
        arrival_headway: 3,
        journeys: [
            Journey {
                stops: &[
                    stop(NorthMarket, 28, 8),
                    stop(Info, 24, 0),
                    stall_4_stop(17, 5),
                ],
                exit: Gate::Kauppakatu,
            },
            Journey {
                stops: &[
                    stop(NorthMarket, 28, 5),
                    stop(Northeast, 26, 24),
                    stop(Stage, 23, 12),
                ],
                exit: Gate::Southeast,
            },
        ],
    },
];

struct Visitor {
    journey: &'static Journey,
    stop: usize,
    admitted_at: u64,
    next_move_at: u64,
}

pub struct Simulation {
    elapsed_secs: u64,
    visitors: Vec<Visitor>,
    gate_flow: [GateFlow; GATES.len()],
    arrivals: [usize; GATES.len()],
    next_arrival_at: [u64; GATES.len()],
    next_exit_at: [u64; GATES.len()],
}

impl Default for Simulation {
    fn default() -> Self {
        Self {
            elapsed_secs: 0,
            visitors: Vec::new(),
            gate_flow: [GateFlow::default(); GATES.len()],
            arrivals: [0; GATES.len()],
            next_arrival_at: GATES.map(|schedule| schedule.first_arrival),
            next_exit_at: [0; GATES.len()],
        }
    }
}

impl Visitor {
    fn near_entrance(&self, now: u64) -> bool {
        self.stop == 0 && now - self.admitted_at < ENTRANCE_WALK_SECS
    }
}

impl Simulation {
    pub fn advance_to(&mut self, elapsed_secs: u64) {
        while self.elapsed_secs < elapsed_secs {
            self.elapsed_secs += 1;
            self.step(self.elapsed_secs);
        }
    }

    fn step(&mut self, now: u64) {
        self.visitors.retain_mut(|visitor| {
            if visitor.next_move_at > now {
                return true;
            }
            if let Some(next) = visitor.journey.stops.get(visitor.stop + 1) {
                visitor.stop += 1;
                visitor.next_move_at = now + next.time_to_next();
                return true;
            }
            let gate = visitor.journey.exit as usize;
            if self.next_exit_at[gate] > now {
                visitor.next_move_at = self.next_exit_at[gate];
                return true;
            }
            self.next_exit_at[gate] = now + EXIT_HEADWAY_SECS;
            self.gate_flow[gate].exited += 1;
            false
        });

        for schedule in &GATES {
            let gate = schedule.gate as usize;
            if now != self.next_arrival_at[gate] {
                continue;
            }
            let arrival = self.arrivals[gate];
            let journey = &schedule.journeys[arrival % schedule.journeys.len()];
            let offset = ARRIVAL_GAP_OFFSETS[(arrival + gate) % ARRIVAL_GAP_OFFSETS.len()];
            self.next_arrival_at[gate] = now
                + schedule
                    .arrival_headway
                    .saturating_add_signed(offset)
                    .max(1);
            self.arrivals[gate] += 1;
            self.admit(schedule.gate, journey, now);
        }
    }

    fn admit(&mut self, gate: Gate, journey: &'static Journey, now: u64) {
        self.gate_flow[gate as usize].entered += 1;
        self.visitors.push(Visitor {
            journey,
            stop: 0,
            admitted_at: now,
            next_move_at: now + journey.stops[0].time_to_next(),
        });
    }

    pub fn opening_queue(&self) -> Option<OpeningQueue> {
        let waiting = self
            .visitors
            .iter()
            .filter(|visitor| {
                let stop = &visitor.journey.stops[visitor.stop];
                stop.area == Info && self.elapsed_secs < visitor.next_move_at - stop.walk_secs()
            })
            .count() as u32;
        (waiting > 0).then_some(OpeningQueue {
            area: Info as usize,
            waiting,
        })
    }

    pub fn counts(&self) -> [u32; AREAS.len()] {
        let mut counts = [0; AREAS.len()];
        for visitor in &self.visitors {
            counts[visitor.journey.stops[visitor.stop].area as usize] += 1;
        }
        counts
    }

    // A subset of the camera headcounts, used only to place dots by the gates.
    pub fn entrance_counts(&self) -> [u32; AREAS.len()] {
        let mut counts = [0; AREAS.len()];
        for visitor in &self.visitors {
            if visitor.near_entrance(self.elapsed_secs) {
                counts[visitor.journey.stops[0].area as usize] += 1;
            }
        }
        counts
    }

    pub fn route_counts(&self) -> RouteCounts {
        // Count modeled visitors where they actually are at this tick.
        // Fine sections split an existing stop's time; they are not added to
        // the broader camera totals or to the market's headcount.
        let mut by_zone = BTreeMap::<RouteZone, u32>::new();
        for visitor in &self.visitors {
            let stop = &visitor.journey.stops[visitor.stop];
            if stop.route_zones.is_empty() || visitor.near_entrance(self.elapsed_secs) {
                continue;
            }
            let duration = stop.time_to_next().max(1);
            let remaining = visitor.next_move_at.saturating_sub(self.elapsed_secs);
            let elapsed = duration.saturating_sub(remaining).min(duration - 1);
            let slot = (elapsed as usize * stop.route_zones.len()) / duration as usize;
            *by_zone.entry(stop.route_zones[slot]).or_default() += 1;
        }
        ROUTE_LAYOUT
            .iter()
            .map(|&(face, _, zones)| {
                let readings = zones
                    .iter()
                    .map(|zone| *by_zone.get(zone).unwrap_or(&0))
                    .collect();
                (face.into(), readings)
            })
            .collect()
    }

    pub fn flow(&self) -> GateFlow {
        self.gate_flow
            .iter()
            .fold(GateFlow::default(), |total, gate| GateFlow {
                entered: total.entered + gate.entered,
                exited: total.exited + gate.exited,
            })
    }
}

// Preview every named branch next to the others, without inventing a crowd.
pub const JUNCTION_TEST_HOLD_SECS: u64 = 4;
pub const JUNCTION_TEST_STAGES: usize = 5;

pub fn junction_test_counts(stage: usize) -> RouteCounts {
    let slot = stage % JUNCTION_TEST_STAGES;
    if slot == JUNCTION_TEST_STAGES - 1 {
        return RouteCounts::new();
    }
    ROUTE_LAYOUT
        .iter()
        .map(|&(face, _, routes)| {
            let mut counts = vec![12; routes.len()];
            counts[slot % routes.len()] = 1;
            (face.into(), counts)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn market_starts_empty_and_cafe_queue_builds_only_after_walking() {
        let mut sim = Simulation::default();
        assert_eq!(sim.flow(), GateFlow::default());
        assert_eq!(sim.counts(), [0; AREAS.len()]);
        assert_eq!(sim.entrance_counts(), [0; AREAS.len()]);
        sim.advance_to(20);
        assert!(sim.flow().entered > 0);
        assert_eq!(sim.counts()[Info as usize], 0);
        assert_eq!(sim.opening_queue(), None);
        sim.advance_to(21);
        assert_eq!(sim.counts()[Info as usize], 1);
        assert_eq!(sim.opening_queue().unwrap().waiting, 1);
        sim.advance_to(28);
        assert!(sim.opening_queue().unwrap().waiting > 1);
    }

    #[test]
    fn arrivals_build_up_in_gate_areas_before_the_interior() {
        let mut sim = Simulation::default();
        sim.advance_to(8);
        let counts = sim.counts();
        assert_eq!(counts, sim.entrance_counts());
        for (gate, area) in [Northwest, Fountain, Stage, NorthMarket]
            .into_iter()
            .enumerate()
        {
            assert!(counts[area as usize] > 0);
            assert_eq!(
                u64::from(counts[area as usize]),
                sim.gate_flow[gate].entered
            );
        }
        assert!(counts[Northwest as usize] > counts[Stage as usize]);
        assert!(sim
            .route_counts()
            .values()
            .flatten()
            .all(|count| *count == 0));

        sim.advance_to(12);
        assert!(sim.entrance_counts()[Northwest as usize] < sim.counts()[Northwest as usize]);
        assert!(sim.route_counts()["fountain-stall-15"][0] > 0);
        assert_eq!(sim.counts()[Info as usize], 0);
    }

    #[test]
    fn demo_measures_the_two_right_routes_separately() {
        let mut sim = Simulation::default();
        assert_eq!(sim.route_counts()["fountain-stall-15"], [0, 0, 0]);
        let mut saw_stall_14 = false;
        let mut saw_stall_34 = false;
        for second in 1..=240 {
            sim.advance_to(second);
            let counts = sim.route_counts();
            let at_j02 = &counts["fountain-stall-15"];
            assert_eq!(at_j02[1] + at_j02[2], sim.counts()[SouthAisle as usize]);
            saw_stall_14 |= at_j02[1] > 0;
            saw_stall_34 |= at_j02[2] > 0;
        }
        assert!(saw_stall_14 && saw_stall_34);
    }

    #[test]
    fn walking_between_areas_takes_time() {
        let mut sim = Simulation::default();
        sim.advance_to(20);
        assert_eq!(sim.counts()[Info as usize], 0);
        sim.advance_to(21);
        assert_eq!(sim.counts()[Info as usize], 1);
        assert_eq!(sim.flow().exited, 0);
    }

    #[test]
    fn busy_demo_admits_visitors_at_all_four_gates_in_the_first_minute() {
        let mut sim = Simulation::default();
        sim.advance_to(60);
        let arrivals = sim.gate_flow.map(|gate| gate.entered);
        assert_eq!(arrivals, [20, 15, 18, 19]); // Kauppakatu, Raatihuone, southeast, north
        assert_eq!(sim.flow().entered, 72);
    }

    #[test]
    fn only_gate_crossings_change_the_market_total() {
        let mut sim = Simulation::default();
        let mut prior = [GateFlow::default(); GATES.len()];
        let gate_areas = [Northwest, Fountain, Stage, NorthMarket];

        for schedule in &GATES {
            for journey in &schedule.journeys {
                assert_eq!(journey.stops[0].area, gate_areas[schedule.gate as usize]);
                assert_eq!(
                    journey.stops.last().unwrap().area,
                    gate_areas[journey.exit as usize]
                );
            }
        }

        for second in 0..900 {
            sim.advance_to(second);
            let flow = sim.flow();
            let counts = sim.counts();
            let occupancy: u64 = counts.into_iter().map(u64::from).sum();
            assert!(sim
                .entrance_counts()
                .into_iter()
                .zip(counts)
                .all(|(near, total)| near <= total));
            assert_eq!(occupancy, flow.entered - flow.exited);
            for (now, before) in sim.gate_flow.iter().zip(prior) {
                assert!(now.entered - before.entered <= 1);
                assert!(now.exited - before.exited <= 1);
            }
            prior = sim.gate_flow;
        }
        assert!(sim
            .gate_flow
            .iter()
            .all(|gate| gate.entered > 0 && gate.exited > 0));
    }
}
