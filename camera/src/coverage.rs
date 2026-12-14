use serde::Serialize;

pub const AREAS: [&str; 8] = [
    "northwest",
    "info",
    "north-market",
    "northeast",
    "fountain",
    "south-aisle",
    "market-ring",
    "stage",
];

struct Candidate {
    id: &'static str,
    name: &'static str,
    position: (u16, u16),
    visible: &'static [usize],
}

// Proposed usable views on the 1050 × 668 reference map. An area is included
// only if the modeled footprint covers the whole area.
const CANDIDATES: &[Candidate] = &[
    Candidate {
        id: "west",
        name: "West overhead",
        position: (198, 360),
        visible: &[0, 1, 4],
    },
    Candidate {
        id: "central",
        name: "Central overhead",
        position: (471, 449),
        visible: &[1, 2, 5, 6],
    },
    Candidate {
        id: "east",
        name: "East overhead",
        position: (815, 451),
        visible: &[2, 3, 7],
    },
    Candidate {
        id: "northwest",
        name: "Kauppakatu overhead",
        position: (235, 222),
        visible: &[0, 1],
    },
    Candidate {
        id: "north",
        name: "North stalls overhead",
        position: (574, 300),
        visible: &[1, 2, 3],
    },
    Candidate {
        id: "southwest",
        name: "Fountain overhead",
        position: (244, 449),
        visible: &[4, 5],
    },
    Candidate {
        id: "southeast",
        name: "Stage overhead",
        position: (767, 507),
        visible: &[6, 7],
    },
];

#[derive(Clone, Debug, Serialize)]
pub struct Camera {
    pub id: &'static str,
    pub name: &'static str,
    pub x: u16,
    pub y: u16,
    pub areas: Vec<usize>,
}

// Exhaustive search is small here. Visit sets by increasing cardinality. A
// fixed candidate order breaks ties and assigns overlapping areas exactly once.
pub fn minimum_camera_plan() -> Vec<Camera> {
    let full = (1_u16 << AREAS.len()) - 1;
    let masks: Vec<u16> = CANDIDATES
        .iter()
        .map(|camera| {
            camera
                .visible
                .iter()
                .fold(0, |mask, area| mask | (1 << area))
        })
        .collect();
    let sets = 1..(1_usize << CANDIDATES.len());
    let best = sets
        .filter(|set| {
            masks.iter().enumerate().fold(0, |covered, (index, mask)| {
                if set & (1 << index) != 0 {
                    covered | mask
                } else {
                    covered
                }
            }) == full
        })
        .min_by_key(|set| (set.count_ones(), *set))
        .expect("candidate views cover the map");

    let mut assigned = 0;
    CANDIDATES
        .iter()
        .enumerate()
        .filter(|(index, _)| best & (1 << index) != 0)
        .map(|(index, candidate)| {
            let owned = masks[index] & !assigned;
            assigned |= owned;
            let (x, y) = candidate.position;
            Camera {
                id: candidate.id,
                name: candidate.name,
                x,
                y,
                areas: (0..AREAS.len())
                    .filter(|area| owned & (1 << area) != 0)
                    .collect(),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn minimum_plan_covers_all_areas_once() {
        let cameras = minimum_camera_plan();
        assert_eq!(
            cameras.iter().map(|camera| camera.id).collect::<Vec<_>>(),
            ["west", "central", "east"]
        );
        let mut assigned: Vec<_> = cameras
            .iter()
            .flat_map(|camera| camera.areas.iter().copied())
            .collect();
        assigned.sort_unstable();
        assert!(assigned.into_iter().eq(0..AREAS.len()));
    }
}
