use crate::{
    coverage::{minimum_camera_plan, Camera, AREAS},
    mqtt::CameraReport,
};
use serde::Serialize;
use std::collections::{BTreeMap, HashSet};

pub const MAX_AGE_MS: u64 = 8_000;
const MAX_FUTURE_MS: u64 = 2_000;

pub enum Input {
    Broker(bool),
    Report(String, CameraReport),
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Counts {
    pub captured_at_ms: u64,
    pub counts: BTreeMap<String, u32>,
    pub source: &'static str,
}

impl Counts {
    pub fn fresh(&self, now: u64) -> bool {
        admissible(self.captured_at_ms, now)
    }
}

fn admissible(capture: u64, now: u64) -> bool {
    capture != 0
        && capture <= now.saturating_add(MAX_FUTURE_MS)
        && now.saturating_sub(capture) <= MAX_AGE_MS
}

struct PartialCapture {
    stamp: u64,
    cameras: HashSet<&'static str>,
    counts: BTreeMap<String, u32>,
}

pub struct Assembler {
    plan: Vec<Camera>,
    partial: Option<PartialCapture>,
    last_complete: u64,
}

impl Assembler {
    pub fn new() -> Self {
        Self {
            plan: minimum_camera_plan(),
            partial: None,
            last_complete: 0,
        }
    }

    pub fn clear_partial(&mut self) {
        self.partial = None;
    }

    pub fn ingest(&mut self, camera: &str, report: CameraReport, now: u64) -> Option<Counts> {
        let stamp = report.captured_at_ms;
        if !admissible(stamp, now) || stamp <= self.last_complete {
            return None;
        }
        let assigned = self.plan.iter().find(|item| item.id == camera)?;
        if report.areas.len() != assigned.areas.len()
            || assigned
                .areas
                .iter()
                .any(|&area| !report.areas.contains_key(AREAS[area]))
        {
            return None;
        }
        if self.partial.as_ref().is_some_and(|p| p.stamp > stamp) {
            return None;
        }
        if self.partial.as_ref().is_none_or(|p| p.stamp < stamp) {
            self.partial = Some(PartialCapture {
                stamp,
                cameras: HashSet::new(),
                counts: BTreeMap::new(),
            });
        }
        let pending = self
            .partial
            .as_mut()
            .expect("an accepted report creates a capture");
        if !pending.cameras.insert(assigned.id) {
            return None;
        }
        pending.counts.extend(report.areas);
        if pending.cameras.len() != self.plan.len() || pending.counts.len() != AREAS.len() {
            return None;
        }
        let capture = self.partial.take().expect("completed capture");
        self.last_complete = capture.stamp;
        Some(Counts {
            captured_at_ms: capture.stamp,
            counts: capture.counts,
            source: "flow-mqtt",
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn report(camera: &Camera, stamp: u64, count: u32) -> CameraReport {
        CameraReport {
            captured_at_ms: stamp,
            areas: camera
                .areas
                .iter()
                .map(|&id| (AREAS[id].into(), count))
                .collect(),
            routes: BTreeMap::new(),
        }
    }

    #[test]
    fn one_capture_requires_every_owner_and_does_not_double_count() {
        let cameras = minimum_camera_plan();
        let now = 100_000;
        let mut a = Assembler::new();
        assert!(a
            .ingest(cameras[0].id, report(&cameras[0], now, 12), now)
            .is_none());
        assert!(a
            .ingest(cameras[0].id, report(&cameras[0], now, 999), now)
            .is_none());
        assert!(a
            .ingest(cameras[2].id, report(&cameras[2], now, 20), now)
            .is_none());
        let snapshot = a
            .ingest(cameras[1].id, report(&cameras[1], now, 15), now)
            .unwrap();
        assert_eq!(snapshot.counts["northwest"], 12);
        assert_eq!(snapshot.counts.len(), AREAS.len());
        assert!(snapshot.fresh(now + MAX_AGE_MS));
        assert!(!snapshot.fresh(now + MAX_AGE_MS + 1));
        assert!(a
            .ingest(cameras[0].id, report(&cameras[0], now, 13), now)
            .is_none());
    }

    #[test]
    fn invalid_and_interleaved_captures_cannot_mix() {
        let cameras = minimum_camera_plan();
        let now = 100_000;
        let mut a = Assembler::new();
        assert!(a
            .ingest(cameras[0].id, report(&cameras[0], now, 1), now)
            .is_none());
        assert!(a
            .ingest(cameras[1].id, report(&cameras[1], now + 1, 21), now)
            .is_none());
        assert!(a
            .ingest(cameras[2].id, report(&cameras[2], now, 1), now)
            .is_none());
        assert!(a
            .ingest(cameras[2].id, report(&cameras[0], now + 1, 999), now)
            .is_none());
        assert!(a
            .ingest("not-a-camera", report(&cameras[2], now + 1, 999), now)
            .is_none());
        assert!(a
            .ingest(cameras[2].id, report(&cameras[2], now + 1, 22), now)
            .is_none());
        assert!(a
            .ingest(cameras[0].id, report(&cameras[0], now + 9_000, 999), now)
            .is_none());
        let snapshot = a
            .ingest(cameras[0].id, report(&cameras[0], now + 1, 23), now)
            .unwrap();
        assert_eq!(snapshot.captured_at_ms, now + 1);
        assert_eq!(snapshot.counts["northwest"], 23);
    }
}
