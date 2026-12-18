use super::*;

#[test]
fn saves_and_replaces_logical_window_size() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("window-size.json");
    assert!(load(&path).is_none());

    for width in [800.5, 930.0] {
        let size = WindowSize {
            width,
            height: 600.0,
        };
        write_json(&path, &size).unwrap();
        assert!(load(&path) == Some(size));
    }
}

#[test]
fn ignores_invalid_saved_sizes() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("window-size.json");
    for invalid in [
        "{",
        r#"{"width":0,"height":600}"#,
        r#"{"width":810,"height":-600}"#,
        r#"{"width":810}"#,
    ] {
        std::fs::write(&path, invalid).unwrap();
        assert!(load(&path).is_none());
    }
}

#[test]
fn fits_each_dimension_to_the_display_and_window_minimum() {
    let size = WindowSize {
        width: 1340.0,
        height: 340.0,
    };
    let minimum = LogicalSize::new(520.0, 420.0);
    assert_eq!(
        size.fit(minimum, LogicalSize::new(1120.0, 750.0)),
        LogicalSize::new(1120.0, 420.0)
    );
    assert_eq!(size.fit(minimum, LogicalSize::new(400.0, 350.0)), minimum);
}
