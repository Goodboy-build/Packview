use super::*;

const MINIMUM: LogicalSize<f64> = LogicalSize::new(520.0, 420.0);

#[test]
fn saves_a_move_even_when_the_size_stays_the_same() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("window-size.json");
    let mut placements = WindowPlacements {
        last_normal: None,
        saved: None,
    };
    assert!(load(&path).is_none());

    for position in [
        LogicalPosition::new(80.0, 75.5),
        LogicalPosition::new(-1150.5, 120.0),
    ] {
        let placement = WindowPlacement {
            width: 900.5,
            height: 650.0,
            position: Some(position),
        };
        placements.last_normal = Some(placement);
        placements.save_if_changed(&path).unwrap();
        assert_eq!(load(&path), Some(placement));
    }
}

#[test]
fn restores_legacy_size_without_overriding_the_startup_position() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("window-size.json");
    std::fs::write(&path, r#"{"width": 900.5, "height": 650.0}"#).unwrap();

    let placement = load(&path).unwrap();
    let fitted = placement.fit(
        MINIMUM,
        LogicalRect {
            position: LogicalPosition::new(200.0, 24.0),
            size: LogicalSize::new(1500.0, 900.0),
        },
    );
    assert_eq!(
        fitted,
        WindowPlacement {
            width: 900.5,
            height: 650.0,
            position: None,
        }
    );
}

#[test]
fn ignores_invalid_saved_placements() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("window-size.json");
    for invalid in [
        "{",
        r#"{"width":0,"height":600}"#,
        r#"{"width":810,"height":-600}"#,
        r#"{"width":810}"#,
        r#"{"width":810,"height":600,"position":{"x":-200}}"#,
    ] {
        std::fs::write(&path, invalid).unwrap();
        assert!(load(&path).is_none());
    }
}

#[test]
fn fits_each_dimension_to_the_display_and_window_minimum() {
    let placement = WindowPlacement {
        width: 1340.0,
        height: 340.0,
        position: Some(LogicalPosition::new(2000.0, -60.0)),
    };
    let area = LogicalRect {
        position: LogicalPosition::new(20.0, 30.0),
        size: LogicalSize::new(1120.0, 750.0),
    };
    assert_eq!(
        placement.fit(MINIMUM, area),
        WindowPlacement {
            width: 1120.0,
            height: 420.0,
            position: Some(LogicalPosition::new(20.0, 30.0)),
        }
    );
    let smaller_area = LogicalRect {
        size: LogicalSize::new(400.0, 350.0),
        ..area
    };
    let fitted = placement.fit(MINIMUM, smaller_area);
    assert_eq!(
        (fitted.width, fitted.height),
        (MINIMUM.width, MINIMUM.height)
    );
    assert_eq!(fitted.position, Some(area.position));
}

#[test]
fn selects_a_display_left_of_the_primary_at_either_scale() {
    let placement = WindowPlacement {
        width: 900.5,
        height: 650.0,
        position: Some(LogicalPosition::new(-1150.5, 120.0)),
    };
    assert!(!placement.center_is_on_display(
        PhysicalPosition::new(0, 0),
        PhysicalSize::new(2880, 1800),
        2.0,
    ));
    for scale in [1.0, 2.0] {
        assert!(placement.center_is_on_display(
            LogicalPosition::new(-1440.0, 0.0).to_physical(scale),
            LogicalSize::new(1440.0, 900.0).to_physical(scale),
            scale,
        ));
    }
    let area = LogicalRect {
        position: LogicalPosition::new(-1440.0, 24.0),
        size: LogicalSize::new(1440.0, 850.0),
    };
    assert_eq!(placement.fit(MINIMUM, area), placement);
}

#[test]
fn clamps_a_window_from_a_disconnected_display_to_the_fallback_work_area() {
    let placement = WindowPlacement {
        width: 800.0,
        height: 600.0,
        position: Some(LogicalPosition::new(-1150.0, 940.0)),
    };
    let area = LogicalRect {
        position: LogicalPosition::new(60.0, 25.0),
        size: LogicalSize::new(1380.0, 850.0),
    };
    assert_eq!(
        placement.fit(MINIMUM, area).position,
        Some(LogicalPosition::new(60.0, 275.0))
    );
}
