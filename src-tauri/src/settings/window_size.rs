use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, LogicalSize, Manager, RunEvent, WebviewWindow, WindowEvent};

use super::{read_json, write_json};

const MAIN_WINDOW: &str = "main";

#[derive(Clone, Copy, Deserialize, PartialEq, Serialize)]
struct WindowSize {
    width: f64,
    height: f64,
}

impl WindowSize {
    fn is_valid(self) -> bool {
        self.width.is_finite() && self.height.is_finite() && self.width > 0.0 && self.height > 0.0
    }

    fn fit(self, minimum: LogicalSize<f64>, available: LogicalSize<f64>) -> LogicalSize<f64> {
        LogicalSize::new(
            self.width
                .clamp(minimum.width, available.width.max(minimum.width)),
            self.height
                .clamp(minimum.height, available.height.max(minimum.height)),
        )
    }
}

struct WindowSizeStore {
    path: PathBuf,
    sizes: Mutex<WindowSizes>,
}

struct WindowSizes {
    last_normal: Option<WindowSize>,
    saved: Option<WindowSize>,
}

pub fn restore(app: &AppHandle, directory: &Path) {
    let path = directory.join("window-size.json");
    let saved = load(&path);
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        return;
    };
    if let Some(size) = saved.and_then(|size| restored_size(app, &window, size)) {
        if let Err(error) = window.set_size(size) {
            eprintln!("Could not restore the Packview window size: {error}");
        }
    }
    app.manage(WindowSizeStore {
        path,
        sizes: Mutex::new(WindowSizes {
            last_normal: normal_size(&window),
            saved,
        }),
    });
}

fn load(path: &Path) -> Option<WindowSize> {
    read_json::<WindowSize>(path)
        .ok()
        .flatten()
        .filter(|size| size.is_valid())
}

fn restored_size(
    app: &AppHandle,
    window: &WebviewWindow,
    size: WindowSize,
) -> Option<LogicalSize<f64>> {
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten())?;
    let window_scale = window.scale_factor().ok()?;
    let inner = window.inner_size().ok()?.to_logical::<f64>(window_scale);
    let outer = window.outer_size().ok()?.to_logical::<f64>(window_scale);
    let work_area = monitor
        .work_area()
        .size
        .to_logical::<f64>(monitor.scale_factor());
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|config| config.label == MAIN_WINDOW)?;
    let minimum = LogicalSize::new(
        config.min_width.unwrap_or(1.0),
        config.min_height.unwrap_or(1.0),
    );
    let available = LogicalSize::new(
        work_area.width - (outer.width - inner.width).max(0.0),
        work_area.height - (outer.height - inner.height).max(0.0),
    );
    Some(size.fit(minimum, available))
}

fn normal_size(window: &WebviewWindow) -> Option<WindowSize> {
    if window.is_fullscreen().ok()? || window.is_minimized().ok()? || window.is_maximized().ok()? {
        return None;
    }
    let inner = window
        .inner_size()
        .ok()?
        .to_logical(window.scale_factor().ok()?);
    let size = WindowSize {
        width: inner.width,
        height: inner.height,
    };
    size.is_valid().then_some(size)
}

pub fn handle_event(app: &AppHandle, event: RunEvent) {
    let exiting = matches!(event, RunEvent::Exit);
    let save = match event {
        RunEvent::WindowEvent { label, event, .. } if label == MAIN_WINDOW => match event {
            WindowEvent::Resized(_) => false,
            WindowEvent::CloseRequested { .. } => true,
            _ => return,
        },
        // The native macOS Quit menu can reach Exit directly.
        RunEvent::ExitRequested { .. } | RunEvent::Exit => true,
        _ => return,
    };
    let Some(store) = app.try_state::<WindowSizeStore>() else {
        return;
    };
    let current = if exiting {
        None
    } else {
        app.get_webview_window(MAIN_WINDOW)
            .and_then(|window| normal_size(&window))
    };
    let Ok(mut sizes) = store.sizes.lock() else {
        return;
    };
    if let Some(current) = current {
        sizes.last_normal = Some(current);
    }
    if save {
        if let Some(size) = sizes.last_normal.filter(|size| Some(*size) != sizes.saved) {
            match write_json(&store.path, &size) {
                Ok(()) => sizes.saved = Some(size),
                Err(error) => eprintln!("{error}"),
            }
        }
    }
}

#[cfg(test)]
mod tests;
