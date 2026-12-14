use serde::Deserialize;
use std::sync::LazyLock;

pub type Point = (u16, u16);

#[derive(Deserialize)]
struct VenueBoundary {
    outline: Vec<Point>,
}

// Inferred from the marked gates and market aisles in the bundled reference.
static VENUE: LazyLock<VenueBoundary> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../web/assets/visitor-boundary.json"))
        .expect("valid visitor boundary")
});

fn edges() -> impl Iterator<Item = (Point, Point)> {
    let outline = &VENUE.outline;
    outline
        .iter()
        .copied()
        .zip(outline.iter().copied().cycle().skip(1))
}

fn cross(a: Point, b: Point, c: Point) -> i32 {
    let (ax, ay) = (i32::from(a.0), i32::from(a.1));
    let (bx, by) = (i32::from(b.0), i32::from(b.1));
    let (cx, cy) = (i32::from(c.0), i32::from(c.1));
    (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
}

fn on_segment(a: Point, b: Point, p: Point) -> bool {
    cross(a, b, p) == 0
        && (a.0.min(b.0)..=a.0.max(b.0)).contains(&p.0)
        && (a.1.min(b.1)..=a.1.max(b.1)).contains(&p.1)
}

pub fn contains(p: Point) -> bool {
    let mut inside = false;
    for (a, b) in edges() {
        if on_segment(a, b, p) {
            return false;
        }
        // Count crossings of the ray extending to the right of p.
        if (a.1 > p.1) != (b.1 > p.1) && (cross(a, b, p) > 0) == (b.1 > a.1) {
            inside = !inside;
        }
    }
    inside
}

fn segments_intersect(a: Point, b: Point, c: Point, d: Point) -> bool {
    let opposite = |left: i32, right: i32| left.signum() * right.signum() == -1;
    (opposite(cross(a, b, c), cross(a, b, d)) && opposite(cross(c, d, a), cross(c, d, b)))
        || on_segment(a, b, c)
        || on_segment(a, b, d)
        || on_segment(c, d, a)
        || on_segment(c, d, b)
}

pub fn allows_approach(start: Point, end: Point) -> bool {
    start != end
        && contains(start)
        && contains(end)
        && !edges().any(|(a, b)| segments_intersect(start, end, a, b))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_the_old_j02_and_an_approach_across_the_gate() {
        assert!(!contains((165, 303)));
        assert!(contains((236, 340)));
        assert!(!allows_approach((208, 197), (140, 171)));
        assert!(allows_approach((236, 340), (194, 340)));
        assert!(!contains((864, 284)));
    }

    #[test]
    fn rejects_a_segment_through_the_service_area_even_with_interior_endpoints() {
        let start = (639, 258);
        let end = (935, 305);
        assert!(contains(start) && contains(end));
        assert!(!allows_approach(start, end));
    }
}
