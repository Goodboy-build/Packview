use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, LogicalPosition, LogicalRect, LogicalSize, Manager, PhysicalPosition, PhysicalSize,
    RunEvent, WebviewWindow, WindowEvent,
};

use super::{read_json, write_json};

const MAIN_WINDOW: &str = "main";

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
struct WindowPlacement {
    width: f64,
    height: f64,
    // Legacy window-size.json files store only width and height.
    position: Option<LogicalPosition<f64>>,
}

impl WindowPlacement {
    fn is_valid(self) -> bool {
        self.width.is_finite()
            && self.height.is_finite()
            && self.width > 0.0
            && self.height > 0.0
            && self
                .position
                .is_none_or(|position| position.x.is_finite() && position.y.is_finite())
    }

    fn fit(mut self, minimum: LogicalSize<f64>, area: LogicalRect<f64, f64>) -> Self {
        self.width = self.width.min(area.size.width).max(minimum.width);
        self.height = self.height.min(area.size.height).max(minimum.height);
        if let Some(position) = &mut self.position {
            let origin = area.position;
            let right = origin.x + (area.size.width - self.width).max(0.0);
            let bottom = origin.y + (area.size.height - self.height).max(0.0);
            position.x = position.x.clamp(origin.x, right);
            position.y = position.y.clamp(origin.y, bottom);
        }
        self
    }

    fn center_is_on_display(
        self,
        origin: PhysicalPosition<i32>,
        size: PhysicalSize<u32>,
        scale: f64,
    ) -> bool {
        let Some(position) = self.position else {
            return false;
        };
        // Compare in points since each monitor has its own backing scale.
        let origin = origin.to_logical::<f64>(scale);
        let size = size.to_logical::<f64>(scale);
        let x = position.x + self.width / 2.0;
        let y = position.y + self.height / 2.0;
        (origin.x..origin.x + size.width).contains(&x)
            && (origin.y..origin.y + size.height).contains(&y)
    }

    fn apply(self, window: &WebviewWindow) -> tauri::Result<()> {
        window.set_size(LogicalSize::new(self.width, self.height))?;
        if let Some(position) = self.position {
            window.set_position(position)?;
        }
        Ok(())
    }
}

struct WindowPlacementStore {
    path: PathBuf,
    placements: Mutex<WindowPlacements>,
}

struct WindowPlacements {
    last_normal: Option<WindowPlacement>,
    saved: Option<WindowPlacement>,
}

impl WindowPlacements {
    fn save_if_changed(&mut self, path: &Path) -> Result<(), String> {
        if let Some(placement) = self
            .last_normal
            .filter(|placement| Some(*placement) != self.saved)
        {
            write_json(path, &placement)?;
            self.saved = Some(placement);
        }
        Ok(())
    }
}

pub fn restore(app: &AppHandle, directory: &Path) {
    let path = directory.join("window-size.json");
    let saved = load(&path);
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        return;
    };
    if let Some(placement) = saved.and_then(|saved| restored_placement(app, &window, saved)) {
        if let Err(error) = placement.apply(&window) {
            eprintln!("Could not restore the Packview window placement: {error}");
        }
    }
    app.manage(WindowPlacementStore {
        path,
        placements: Mutex::new(WindowPlacements {
            last_normal: normal_placement(&window),
            saved,
        }),
    });
}

fn load(path: &Path) -> Option<WindowPlacement> {
    read_json::<WindowPlacement>(path)
        .ok()
        .flatten()
        .filter(|placement| placement.is_valid())
}

fn restored_placement(
    app: &AppHandle,
    window: &WebviewWindow,
    placement: WindowPlacement,
) -> Option<WindowPlacement> {
    let monitor = window
        .available_monitors()
        .unwrap_or_default()
        .into_iter()
        .find(|monitor| {
            placement.center_is_on_display(
                *monitor.position(),
                *monitor.size(),
                monitor.scale_factor(),
            )
        })
        .or_else(|| window.current_monitor().ok().flatten())
        .or_else(|| window.primary_monitor().ok().flatten())?;
    let scale = window.scale_factor().ok()?;
    let inner = window.inner_size().ok()?.to_logical::<f64>(scale);
    let outer = window.outer_size().ok()?.to_logical::<f64>(scale);
    let work_area = monitor.work_area();
    let mut area = LogicalRect {
        position: work_area.position.to_logical(monitor.scale_factor()),
        size: work_area.size.to_logical(monitor.scale_factor()),
    };
    area.size.width -= (outer.width - inner.width).max(0.0);
    area.size.height -= (outer.height - inner.height).max(0.0);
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
    Some(placement.fit(minimum, area))
}

fn normal_placement(window: &WebviewWindow) -> Option<WindowPlacement> {
    if window.is_fullscreen().ok()? || window.is_minimized().ok()? || window.is_maximized().ok()? {
        return None;
    }
    let scale = window.scale_factor().ok()?;
    let size = window.inner_size().ok()?.to_logical(scale);
    let placement = WindowPlacement {
        width: size.width,
        height: size.height,
        position: window
            .outer_position()
            .ok()
            .map(|position| position.to_logical(scale)),
    };
    placement.is_valid().then_some(placement)
}

pub fn handle_event(app: &AppHandle, event: RunEvent) {
    let exiting = matches!(event, RunEvent::Exit);
    let save = match event {
        RunEvent::WindowEvent { label, event, .. } if label == MAIN_WINDOW => match event {
            WindowEvent::Moved(_)
            | WindowEvent::Resized(_)
            | WindowEvent::ScaleFactorChanged { .. } => false,
            WindowEvent::CloseRequested { .. } => true,
            _ => return,
        },
        // The native macOS Quit menu can reach Exit directly.
        RunEvent::ExitRequested { .. } | RunEvent::Exit => true,
        _ => return,
    };
    let Some(store) = app.try_state::<WindowPlacementStore>() else {
        return;
    };
    let current = if exiting {
        None
    } else {
        app.get_webview_window(MAIN_WINDOW)
            .and_then(|window| normal_placement(&window))
    };
    let Ok(mut placements) = store.placements.lock() else {
        return;
    };
    if let Some(current) = current {
        placements.last_normal = Some(current);
    }
    if save {
        if let Err(error) = placements.save_if_changed(&store.path) {
            eprintln!("{error}");
        }
    }
}

#[cfg(test)]
mod tests;
