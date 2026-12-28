//! `podium-host lid-hold` and `lid-clear` (macOS, POD-29): the watchdog behind the daemon's
//! "Stay awake with the lid closed" setting. It has nothing to do with sessions; it lives here
//! because this binary is native, signed and outlives a daemon that crashes.
//!
//! It sets the kernel's lid switch, which stops a lid close from putting the Mac to sleep and
//! stops nothing else, and clears it at the first of: no byte on stdin for a lease, stdin closed
//! (the daemon is gone), a power or lid reading that fails, unplugged without leave, charge below
//! the floor, or the lid shut for too long.
//!
//! The switch is one bit for the whole Mac with no owner, and it stays set when its setter dies.
//! So a hold STARTS ONLY WHILE THE LID IS OPEN: once let go with the lid shut, a Mac that wakes
//! for a moment in a bag cannot be held awake again.
//!
//! If lid sleep is already off when a hold would start (another app, or an external display), the
//! switch is left alone, so that this never clears somebody else's. macOS refreshes that reading
//! only on lid, power and display events, so after a hold it can still show our own setting; the
//! ending line then says `stale`, and the daemon passes `--ignore-block` next time.
//!
//! A marker file exists from before the switch is set until it is cleared. A daemon that finds one
//! at its start, or whose watchdog was killed, runs `lid-clear`.
//!
//! UNPROVEN: the calls succeed for an ordinary process on macOS 26, and Apple's published kernel
//! source says what they do. No run with the lid shut has confirmed it.
//!
//! Exit status: 0 the switch was set and is cleared again; 3 it was never set; 1 it could not be
//! cleared. The reason is the first word on stdout.

use std::io::{Read, Write};
use std::os::fd::AsFd;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use rustix::event::{PollFd, PollFlags, Timespec, poll};

use crate::sys;

const CHECK: Duration = Duration::from_secs(5);

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub struct Limits {
    /// Let go after this long without a byte on stdin.
    pub lease: Duration,
    /// Let go once the lid has been shut this long.
    pub shut: Duration,
    /// The lowest charge, and the longest time shut, on battery. None: only plugged in.
    pub battery: Option<(u8, Duration)>,
    /// Start although macOS says lid sleep is off: the last hold left that reading behind.
    pub ignore_block: bool,
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
struct Power {
    ac: bool,
    percent: Option<u8>,
}

#[derive(Clone, Copy)]
struct Facts {
    power: Option<Power>,
    lid_shut: Option<bool>,
    /// Closing the lid would put the Mac to sleep, as macOS last worked it out.
    lid_sleeps: Option<bool>,
}

/// `pmset -g batt`: the source on the first line, then one line per battery.
fn parse_power(text: &str) -> Option<Power> {
    let source = text.split("drawing from '").nth(1)?.split('\'').next()?;
    let percent = text
        .split('%')
        .next()
        .filter(|before| before.len() < text.len())
        .and_then(|before| before.rsplit(|c: char| !c.is_ascii_digit()).next())
        .and_then(|digits| digits.parse().ok());
    Some(Power {
        ac: source == "AC Power",
        percent,
    })
}

fn parse_flag(text: &str, key: &str) -> Option<bool> {
    let value = text.split(&format!("\"{key}\" = ")).nth(1)?;
    match value.split_whitespace().next()? {
        "Yes" => Some(true),
        "No" => Some(false),
        _ => None,
    }
}

/// What a short system command prints, or None when it fails or takes over three seconds: a
/// reading that hangs must not keep the switch set.
fn output_of(program: &str, args: &[&str]) -> Option<String> {
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut out = child.stdout.take()?;
    let end = Instant::now() + Duration::from_secs(3);
    let mut text = Vec::new();
    loop {
        let left = end.saturating_duration_since(Instant::now());
        let ready = wait_readable(&out, left);
        let mut buf = [0u8; 4096];
        match ready.then(|| out.read(&mut buf)) {
            Some(Ok(0)) => break,
            Some(Ok(n)) => text.extend_from_slice(&buf[..n]),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    child.wait().ok()?.success().then_some(())?;
    String::from_utf8(text).ok()
}

fn wait_readable(fd: &impl AsFd, timeout: Duration) -> bool {
    let timeout = Timespec::try_from(timeout).ok();
    let mut fds = [PollFd::new(fd, PollFlags::IN)];
    matches!(poll(&mut fds, timeout.as_ref()), Ok(n) if n > 0)
}

fn read_facts() -> Facts {
    let lid = output_of(
        "/usr/sbin/ioreg",
        &["-r", "-k", "AppleClamshellState", "-d", "1"],
    )
    .unwrap_or_default();
    Facts {
        power: output_of("/usr/bin/pmset", &["-g", "batt"]).and_then(|t| parse_power(&t)),
        lid_shut: parse_flag(&lid, "AppleClamshellState"),
        lid_sleeps: parse_flag(&lid, "AppleClamshellCausesSleep"),
    }
}

/// Why the switch may not be set now, or None when it may.
fn refusal(
    limits: &Limits,
    facts: Facts,
    shut_for: Duration,
    on_battery_for: Duration,
) -> Option<&'static str> {
    let Some(power) = facts.power else {
        return Some("power-unknown");
    };
    if facts.lid_shut.is_none() {
        return Some("lid-unknown");
    }
    if shut_for >= limits.shut {
        return Some("shut-too-long");
    }
    if power.ac {
        return None;
    }
    let Some((floor, longest)) = limits.battery else {
        return Some("unplugged");
    };
    if power.percent.is_none_or(|p| p < floor) {
        return Some("battery-low");
    }
    (on_battery_for >= longest).then_some("shut-on-battery-too-long")
}

/// Hold the switch until something says stop. Answers the reason, and whether it was ever set.
fn hold(
    limits: &Limits,
    mut beats: impl Read + AsFd,
    check: Duration,
    mut facts: impl FnMut() -> Facts,
    mut switch: impl FnMut(bool) -> bool,
) -> (&'static str, bool) {
    let first = facts();
    if first.lid_shut == Some(true) {
        return ("lid-already-shut", false);
    }
    if let Some(why) = refusal(limits, first, Duration::ZERO, Duration::ZERO) {
        return (why, false);
    }
    if first.lid_sleeps != Some(true) && !limits.ignore_block {
        return ("lid-sleep-already-off", false);
    }
    if !switch(true) {
        return ("switch-refused", false);
    }
    let (mut beat, mut shut_since, mut battery_since) = (Instant::now(), None, None);
    loop {
        if wait_readable(&beats, check) {
            match beats.read(&mut [0u8; 64]) {
                Ok(0) | Err(_) => return ("daemon-gone", true),
                Ok(_) => beat = Instant::now(),
            }
        }
        if beat.elapsed() >= limits.lease {
            return ("lease-ended", true);
        }
        let now = facts();
        let shut = now.lid_shut == Some(true);
        let on_battery = shut && now.power.is_some_and(|p| !p.ac);
        let since = |mark: &mut Option<Instant>, on: bool| {
            *mark = on.then(|| mark.unwrap_or_else(Instant::now));
            mark.map_or(Duration::ZERO, |at| at.elapsed())
        };
        let (shut_for, battery_for) = (
            since(&mut shut_since, shut),
            since(&mut battery_since, on_battery),
        );
        if let Some(why) = refusal(limits, now, shut_for, battery_for) {
            return (why, true);
        }
        // macOS clears the bit itself when an external display goes away.
        if !switch(true) {
            return ("switch-refused", true);
        }
    }
}

fn say(line: &str) {
    let _ = writeln!(std::io::stdout(), "{line}");
}

pub fn run_hold(limits: &Limits, marker: &Path) -> i32 {
    // `Stdin` buffers; the descriptor itself is what poll watches.
    let Ok(stdin) = rustix::io::dup(rustix::stdio::stdin()) else {
        return 3;
    };
    if std::fs::write(marker, b"").is_err() {
        say("no-marker");
        return 3;
    }
    let (why, was_set) = hold(
        limits,
        std::fs::File::from(stdin),
        CHECK,
        read_facts,
        sys::set_lid_switch,
    );
    let cleared = !was_set || sys::set_lid_switch(false);
    if cleared {
        let _ = std::fs::remove_file(marker);
    }
    // Read after clearing, which must not wait; with the lid open that does not refresh it.
    let last = read_facts();
    let stale = was_set && last.lid_shut == Some(false) && last.lid_sleeps == Some(false);
    say(&format!("{why}{}", if stale { " stale" } else { "" }));
    match (was_set, cleared) {
        (false, _) => 3,
        (true, true) => 0,
        (true, false) => 1,
    }
}

pub fn run_clear() -> i32 {
    i32::from(!sys::set_lid_switch(false))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    const AC: Option<Power> = Some(Power {
        ac: true,
        percent: Some(80),
    });
    const fn battery(percent: u8) -> Option<Power> {
        Some(Power {
            ac: false,
            percent: Some(percent),
        })
    }
    const LIMITS: Limits = Limits {
        lease: Duration::from_millis(400),
        shut: Duration::from_secs(60),
        battery: None,
        ignore_block: false,
    };
    const OPEN: Facts = Facts {
        power: AC,
        lid_shut: Some(false),
        lid_sleeps: Some(true),
    };
    const SHUT: Facts = Facts {
        lid_shut: Some(true),
        ..OPEN
    };

    /// Run a hold over `steps` of facts (the last repeats); answers it and the switch calls.
    fn run(
        limits: Limits,
        steps: &[Facts],
        close_stdin: bool,
    ) -> ((&'static str, bool), Vec<bool>) {
        let (read, write) = rustix::pipe::pipe().unwrap();
        let mut write = Some(write);
        if close_stdin {
            write.take();
        }
        let calls = RefCell::new(Vec::new());
        let mut at = 0;
        let result = hold(
            &limits,
            std::fs::File::from(read),
            Duration::from_millis(10),
            || {
                at += 1;
                steps[(at - 1).min(steps.len() - 1)]
            },
            |on| {
                calls.borrow_mut().push(on);
                true
            },
        );
        (result, calls.into_inner())
    }

    #[test]
    fn reads_power_and_lid() {
        let line = "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=22544483)\t63%; discharging\n";
        assert_eq!(parse_power(line), battery(63));
        let desktop = parse_power("Now drawing from 'AC Power'\n").unwrap();
        assert_eq!((desktop.ac, desktop.percent), (true, None));
        assert_eq!(parse_power(""), None);
        let lid = "  \"AppleClamshellState\" = Yes\n  \"AppleClamshellCausesSleep\" = No\n";
        assert_eq!(parse_flag(lid, "AppleClamshellState"), Some(true));
        assert_eq!(parse_flag(lid, "AppleClamshellCausesSleep"), Some(false));
        assert_eq!(parse_flag("", "AppleClamshellState"), None);
    }

    #[test]
    fn never_starts_with_the_lid_shut_or_unknown() {
        assert_eq!(
            run(LIMITS, &[SHUT], false),
            (("lid-already-shut", false), vec![])
        );
        let unknown = Facts {
            lid_shut: None,
            ..OPEN
        };
        assert_eq!(
            run(LIMITS, &[unknown], false),
            (("lid-unknown", false), vec![])
        );
    }

    #[test]
    fn leaves_somebody_elses_switch_alone() {
        let off = Facts {
            lid_sleeps: Some(false),
            ..OPEN
        };
        assert_eq!(
            run(LIMITS, &[off], false),
            (("lid-sleep-already-off", false), vec![])
        );
        let own = Limits {
            ignore_block: true,
            ..LIMITS
        };
        assert_eq!(run(own, &[off], true).0, ("daemon-gone", true));
    }

    #[test]
    fn ends_when_the_daemon_dies_or_hangs() {
        assert_eq!(run(LIMITS, &[OPEN], true).0, ("daemon-gone", true));
        assert_eq!(run(LIMITS, &[OPEN, SHUT], false).0, ("lease-ended", true));
    }

    #[test]
    fn ends_when_unplugged_or_unreadable() {
        let unplugged = Facts {
            power: battery(90),
            ..SHUT
        };
        assert_eq!(
            run(LIMITS, &[OPEN, SHUT, unplugged], false).0,
            ("unplugged", true)
        );
        let blind = Facts {
            power: None,
            ..SHUT
        };
        assert_eq!(
            run(LIMITS, &[OPEN, blind], false).0,
            ("power-unknown", true)
        );
    }

    #[test]
    fn ends_after_the_lid_was_shut_too_long() {
        let short = Limits {
            shut: Duration::from_millis(60),
            ..LIMITS
        };
        assert_eq!(run(short, &[OPEN, SHUT], false).0, ("shut-too-long", true));
        assert_eq!(run(short, &[OPEN], false).0, ("lease-ended", true));
    }

    #[test]
    fn on_battery_keeps_to_the_floor_and_the_shorter_time() {
        let limits = Limits {
            battery: Some((50, Duration::from_millis(60))),
            ..LIMITS
        };
        let at = |percent| Facts {
            power: battery(percent),
            ..SHUT
        };
        assert_eq!(run(limits, &[OPEN, at(49)], false).0, ("battery-low", true));
        assert_eq!(
            run(limits, &[OPEN, at(50)], false).0,
            ("shut-on-battery-too-long", true)
        );
    }
}
