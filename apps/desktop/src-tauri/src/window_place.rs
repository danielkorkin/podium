//! The window opens where it was closed: place, size and maximized.
//!
//! macOS lays its screens out in points, Windows and Linux in pixels, so a saved rectangle
//! is in whichever the desktop uses. Otherwise a window from a 1x screen comes back at half
//! its place on a 2x one.
//!
//! Not `tauri-plugin-window-state`: the release that saves the right height under an overlay
//! title bar needs a newer Tauri, and it neither resizes a window to a smaller screen nor
//! writes before the app exits.

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{Manager, Monitor, Position, Size, WebviewWindow, Window};

/// Enough of the title bar to grab.
const TITLE_BAR: f64 = 48.0;
const GRIP: f64 = 120.0;
/// Zooming is animated, so a frame counts as the window's own only after it has rested.
const SETTLED: Duration = Duration::from_millis(600);

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
struct Rect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl Rect {
    fn overlap(&self, other: &Rect) -> f64 {
        let across = (self.x + self.width).min(other.x + other.width) - self.x.max(other.x);
        let down = (self.y + self.height).min(other.y + other.height) - self.y.max(other.y);
        across.max(0.0) * down.max(0.0)
    }

    fn valid(&self) -> bool {
        [self.x, self.y, self.width, self.height]
            .iter()
            .all(|value| value.is_finite())
            && self.width > 0.0
            && self.height > 0.0
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
struct Place {
    #[serde(flatten)]
    rect: Rect,
    maximized: bool,
}

/// `screens` are the usable areas, the main one first. A window that can still be grabbed
/// and is mostly visible stays exactly where it was, across two screens too. One that lost
/// its screen, or whose screen shrank, is brought in whole.
fn fit(saved: Rect, screens: &[Rect]) -> Rect {
    let Some(main) = screens.first() else {
        return saved;
    };
    let title = Rect {
        height: TITLE_BAR.min(saved.height),
        ..saved
    };
    let grip: f64 = screens.iter().map(|screen| title.overlap(screen)).sum();
    let seen: f64 = screens.iter().map(|screen| saved.overlap(screen)).sum();
    if grip >= GRIP.min(saved.width) * title.height && seen >= saved.width * saved.height / 2.0 {
        return saved;
    }
    let nearest = screens
        .iter()
        .max_by(|a, b| saved.overlap(a).total_cmp(&saved.overlap(b)))
        .filter(|screen| saved.overlap(screen) > 0.0);
    let screen = nearest.unwrap_or(main);
    let width = saved.width.min(screen.width);
    let height = saved.height.min(screen.height);
    let (x, y) = match nearest {
        Some(_) => (
            saved.x.clamp(screen.x, screen.x + screen.width - width),
            saved.y.clamp(screen.y, screen.y + screen.height - height),
        ),
        None => (
            screen.x + (screen.width - width) / 2.0,
            screen.y + (screen.height - height) / 2.0,
        ),
    };
    Rect {
        x,
        y,
        width,
        height,
    }
}

/// What the window was before it was maximized, worked out from its move and resize events.
#[derive(Default)]
struct Track {
    own: Option<Rect>,
    last: Option<(Rect, Instant)>,
}

impl Track {
    fn moved(&mut self, now: Rect, maximized: bool, at: Instant) {
        if let Some((rect, since)) = self.last {
            if at.duration_since(since) >= SETTLED {
                self.own = Some(rect);
            }
        }
        self.last = (!maximized).then_some((now, at));
    }
}

pub struct WindowPlace(Mutex<Track>);

fn file() -> PathBuf {
    crate::bootstrap::state_dir().join("window.json")
}

/// Pixels per unit of the desktop's own layout.
fn unit(scale: f64) -> f64 {
    if cfg!(target_os = "macos") {
        scale
    } else {
        1.0
    }
}

fn area(monitor: &Monitor) -> Rect {
    let unit = unit(monitor.scale_factor());
    let area = monitor.work_area();
    Rect {
        x: f64::from(area.position.x) / unit,
        y: f64::from(area.position.y) / unit,
        width: f64::from(area.size.width) / unit,
        height: f64::from(area.size.height) / unit,
    }
}

fn current(window: &Window) -> tauri::Result<Rect> {
    let unit = unit(window.scale_factor()?);
    let position = window.outer_position()?;
    // `set_size` sets the content below the title bar. Under an overlay title bar macOS
    // reports the whole window as its inner size, so the bar is taken off here.
    #[cfg(target_os = "macos")]
    let (width, height) = {
        let outer = window.outer_size()?;
        let bar = (window.inner_position()?.y - position.y).max(0) as u32;
        (outer.width, outer.height.saturating_sub(bar))
    };
    #[cfg(not(target_os = "macos"))]
    let (width, height) = {
        let inner = window.inner_size()?;
        (inner.width, inner.height)
    };
    Ok(Rect {
        x: f64::from(position.x) / unit,
        y: f64::from(position.y) / unit,
        width: f64::from(width) / unit,
        height: f64::from(height) / unit,
    })
}

/// Put the still hidden window where it was, and follow it from here on.
pub fn restore(window: &WebviewWindow) {
    let saved = std::fs::read(file())
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Place>(&bytes).ok())
        .filter(|place| place.rect.valid());
    if let Some(place) = saved {
        if let Err(error) = apply(window, place) {
            log::warn!("could not restore the window's place: {error}");
        }
    }
    window.app_handle().manage(WindowPlace(Mutex::new(Track {
        own: saved.map(|place| place.rect),
        last: None,
    })));
}

/// Show the window where [`restore`] put it. macOS places and zooms a window on its main
/// queue, after this code returns, so showing it waits in the same line.
pub fn show(window: WebviewWindow) {
    let show = move || {
        if let Err(error) = window.show().and_then(|()| window.set_focus()) {
            log::error!("could not show the window: {error}");
        }
    };
    #[cfg(target_os = "macos")]
    dispatch2::DispatchQueue::main().exec_async(show);
    #[cfg(not(target_os = "macos"))]
    show();
}

fn apply(window: &WebviewWindow, place: Place) -> tauri::Result<()> {
    let mut screens: Vec<Rect> = window.primary_monitor()?.iter().map(area).collect();
    screens.extend(window.available_monitors()?.iter().map(area));
    screens.dedup();
    let rect = fit(place.rect, &screens);
    let (position, size): (Position, Size) = if cfg!(target_os = "macos") {
        (
            tauri::LogicalPosition::new(rect.x, rect.y).into(),
            tauri::LogicalSize::new(rect.width, rect.height).into(),
        )
    } else {
        (
            tauri::PhysicalPosition::new(rect.x as i32, rect.y as i32).into(),
            tauri::PhysicalSize::new(rect.width as u32, rect.height as u32).into(),
        )
    };
    // The size after the place: a move to another screen may rescale the window.
    window.set_position(position)?;
    window.set_size(size)?;
    if place.maximized {
        window.maximize()?;
    }
    Ok(())
}

/// The window moved or changed size.
pub fn follow(window: &Window) {
    let Some(place) = window.try_state::<WindowPlace>() else {
        return;
    };
    if window.is_minimized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false) {
        return;
    }
    if let (Ok(now), Ok(maximized)) = (current(window), window.is_maximized()) {
        place
            .0
            .lock()
            .unwrap()
            .moved(now, maximized, Instant::now());
    }
}

/// Written whenever Podium steps back, so a forced quit loses nothing either.
pub fn save(window: &Window) {
    let Some(place) = window.try_state::<WindowPlace>() else {
        return;
    };
    if window.is_minimized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false) {
        return;
    }
    let (Ok(now), Ok(maximized)) = (current(window), window.is_maximized()) else {
        return;
    };
    let rect = {
        let mut track = place.0.lock().unwrap();
        if !maximized {
            track.own = Some(now);
        }
        track.own.unwrap_or(now)
    };
    let written = serde_json::to_vec(&Place { rect, maximized })
        .map_err(std::io::Error::from)
        .and_then(|bytes| std::fs::write(file(), bytes));
    if let Err(error) = written {
        log::warn!("could not save the window's place: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn rect(x: f64, y: f64, width: f64, height: f64) -> Rect {
        Rect {
            x,
            y,
            width,
            height,
        }
    }
    const LAPTOP: Rect = rect(0.0, 25.0, 1440.0, 875.0);
    const DESK: Rect = rect(1440.0, 0.0, 2560.0, 1415.0);

    #[test]
    fn a_visible_window_stays_exactly_where_it_was() {
        for window in [
            rect(100.0, 80.0, 1200.0, 772.0),
            rect(2000.0, 200.0, 1800.0, 1100.0),
            // Across both screens, and a little past an edge.
            rect(1000.0, 100.0, 1200.0, 700.0),
            rect(-60.0, 200.0, 1200.0, 772.0),
        ] {
            assert_eq!(fit(window, &[LAPTOP, DESK]), window);
        }
    }

    #[test]
    fn a_window_whose_screen_is_gone_is_centred_whole_on_the_main_one() {
        assert_eq!(fit(rect(2000.0, 200.0, 1800.0, 1100.0), &[LAPTOP]), LAPTOP);
        assert_eq!(
            fit(rect(2000.0, 200.0, 1000.0, 675.0), &[LAPTOP]),
            rect(220.0, 125.0, 1000.0, 675.0)
        );
    }

    #[test]
    fn a_window_that_cannot_be_grabbed_is_brought_in() {
        assert_eq!(
            fit(rect(1400.0, 100.0, 1200.0, 772.0), &[LAPTOP]),
            rect(240.0, 100.0, 1200.0, 772.0)
        );
        assert_eq!(
            fit(rect(100.0, -40.0, 1200.0, 772.0), &[LAPTOP]),
            rect(100.0, 25.0, 1200.0, 772.0)
        );
    }

    #[test]
    fn maximizing_keeps_the_size_the_window_had_before() {
        let start = Instant::now();
        let at = |ms| start + Duration::from_millis(ms);
        let own = rect(100.0, 80.0, 1200.0, 772.0);
        let mut track = Track::default();
        track.moved(own, false, at(0));
        // The zoom animation reports frames that are neither one nor the other.
        track.moved(rect(60.0, 60.0, 1300.0, 800.0), false, at(5_000));
        track.moved(rect(20.0, 40.0, 1400.0, 840.0), false, at(5_050));
        track.moved(LAPTOP, true, at(5_100));
        assert_eq!(track.own, Some(own));
    }

    #[test]
    fn a_damaged_file_is_ignored() {
        assert!(!rect(0.0, 0.0, 0.0, 700.0).valid());
        assert!(serde_json::from_str::<Place>("{\"x\":1}").is_err());
        let place = Place {
            rect: LAPTOP,
            maximized: true,
        };
        let text = serde_json::to_string(&place).unwrap();
        assert_eq!(serde_json::from_str::<Place>(&text).unwrap(), place);
    }
}
