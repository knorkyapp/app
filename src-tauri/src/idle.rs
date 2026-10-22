use serde::Serialize;
use tauri::{AppHandle, Emitter};

/// Seconds since the last keyboard/mouse input, or `None` when the OS could not
/// be asked. A failed query must never be reported as "0 seconds idle": that
/// reads as "the user is right here", which ends a real away episode early and
/// throws away everything before it.
#[cfg(windows)]
pub fn os_idle_seconds() -> Option<u64> {
    use winapi::um::sysinfoapi::GetTickCount;
    use winapi::um::winuser::{GetLastInputInfo, LASTINPUTINFO};
    let mut info = LASTINPUTINFO {
        cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
        dwTime: 0,
    };
    unsafe {
        if GetLastInputInfo(&mut info) != 0 {
            // both are 32-bit tick counts, so wrapping_sub survives the 49.7-day roll-over
            let idle_ms = GetTickCount().wrapping_sub(info.dwTime);
            Some((idle_ms / 1000) as u64)
        } else {
            None
        }
    }
}

#[cfg(not(windows))]
pub fn os_idle_seconds() -> Option<u64> {
    None
}

/// How often the watcher samples the OS idle counter while the user is present.
pub const POLL_SECS: i64 = 15;

/// How often it samples during an away episode, so the question is there the
/// moment the user is back. The query is one cheap system call.
pub const AWAY_POLL_SECS: i64 = 1;

/// How long to sleep before the next sample.
pub fn poll_secs(state: &IdleState) -> i64 {
    if state.away_start_ms.is_some() {
        AWAY_POLL_SECS
    } else {
        POLL_SECS
    }
}

#[derive(Clone, Copy)]
pub struct IdleConfig {
    /// How long without input before an away episode starts being tracked.
    pub floor_secs: i64,
    /// A wall-clock jump larger than this between two consecutive polls means
    /// the machine was suspended: no polls ran, so nobody was using it.
    pub suspend_gap_secs: i64,
}

impl Default for IdleConfig {
    fn default() -> Self {
        Self {
            floor_secs: 60,
            suspend_gap_secs: POLL_SECS * 4,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct IdleState {
    /// Wall clock of the user's last confirmed input. Carried across polls and
    /// only ever moves forward, so a suspend (which freezes the OS idle
    /// counter's frame of reference) cannot rewrite history.
    pub last_input_ms: i64,
    /// Start of the away episode currently being tracked; `None` while present.
    pub away_start_ms: Option<i64>,
    /// Wall clock of the previous poll; `None` before the first one.
    pub last_poll_ms: Option<i64>,
}

impl IdleState {
    /// Fresh state at app start. The user counts as present right now: we cannot
    /// attribute time from before the process existed.
    pub fn new(now_ms: i64) -> Self {
        Self {
            last_input_ms: now_ms,
            away_start_ms: None,
            last_poll_ms: None,
        }
    }
}

#[derive(Clone, Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IdleEnded {
    pub idle_start_ms: i64,
    pub away_seconds: i64,
}

/// Pure transition: given the previous state and a fresh idle sample (`None`
/// when the OS query failed), return the next state and — once the first input
/// back closes an away episode — the event to emit.
///
/// A stray input in a long absence (a nudged mouse) closes the episode too,
/// and the rest of the absence becomes a second one starting at that input.
/// The two meet there, and the app adds a report to the question not answered
/// yet, so the whole absence is asked about once.
pub fn step_idle(
    state: IdleState,
    sample: Option<u64>,
    now_ms: i64,
    cfg: IdleConfig,
) -> (IdleState, Option<IdleEnded>) {
    let mut s = state;
    let prev_poll = s.last_poll_ms.replace(now_ms);

    // Suspend/resume: the polling thread is frozen while the machine sleeps, so
    // a wall-clock jump means the whole gap was away time. Resuming normally
    // takes a key press or a lid open, which refreshes the OS idle counter —
    // without this check a night of sleep looks like the user never left.
    if prev_poll.is_some_and(|p| now_ms - p >= cfg.suspend_gap_secs * 1000) {
        let gap_start = s.last_input_ms.min(prev_poll.unwrap_or(now_ms));
        s.away_start_ms = Some(s.away_start_ms.map_or(gap_start, |a| a.min(gap_start)));
    }

    // No sample: hold the state rather than guess. Reporting an episode one poll
    // late beats ending it on a query failure.
    let Some(idle_secs) = sample else {
        return (s, None);
    };
    s.last_input_ms = s.last_input_ms.max(now_ms - idle_secs as i64 * 1000);

    if now_ms - s.last_input_ms >= cfg.floor_secs * 1000 {
        // Away. Opens the episode, or keeps the one in progress (and its start).
        let start = s
            .away_start_ms
            .map_or(s.last_input_ms, |a| a.min(s.last_input_ms));
        s.away_start_ms = Some(start);
        return (s, None);
    }

    let Some(away_start) = s.away_start_ms.take() else {
        return (s, None); // present, and was present — nothing to report
    };
    let payload = IdleEnded {
        idle_start_ms: away_start,
        away_seconds: (s.last_input_ms - away_start) / 1000,
    };
    (s, Some(payload))
}

/// Spawn a background thread that polls OS idle and emits `idle-ended` when the
/// user returns from an away episode.
pub fn spawn_idle_watcher(app: AppHandle) {
    std::thread::spawn(move || {
        let cfg = IdleConfig::default();
        let mut state = IdleState::new(chrono::Utc::now().timestamp_millis());
        loop {
            std::thread::sleep(std::time::Duration::from_secs(poll_secs(&state) as u64));
            let sample = os_idle_seconds();
            let now = chrono::Utc::now().timestamp_millis();
            let (next, emit) = step_idle(state, sample, now, cfg);
            state = next;
            if let Some(payload) = emit {
                let _ = app.emit("idle-ended", payload);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    const T0: i64 = 1_700_000_000_000;
    const MIN: i64 = 60_000;
    const POLL_MS: i64 = POLL_SECS * 1000;
    const AWAY_POLL_MS: i64 = AWAY_POLL_SECS * 1000;

    /// Drive the machine over a script of `(ms_since_T0, sample)` polls,
    /// returning the final state and every event emitted along the way.
    fn run(script: &[(i64, Option<u64>)]) -> (IdleState, Vec<IdleEnded>) {
        let cfg = IdleConfig::default();
        let mut s = IdleState::new(T0);
        let mut events = vec![];
        for &(at, sample) in script {
            let (next, e) = step_idle(s, sample, T0 + at, cfg);
            s = next;
            events.extend(e);
        }
        (s, events)
    }

    /// Polls every 15s over `from..=to` with nobody touching the machine, so the
    /// idle counter keeps growing from the input at `last_input`.
    fn idling(from: i64, to: i64, last_input: i64) -> Vec<(i64, Option<u64>)> {
        let mut out = vec![];
        let mut t = from;
        while t <= to {
            out.push((t, Some(((t - last_input) / 1000) as u64)));
            t += POLL_MS;
        }
        out
    }

    /// Polls every 15s over `from..=to` with the user back at the keyboard since
    /// `returned_at`: the first poll still sees the gap to that input, every one
    /// after it finds a freshly reset counter.
    fn present(from: i64, to: i64, returned_at: i64) -> Vec<(i64, Option<u64>)> {
        let mut out = vec![];
        let mut t = from;
        while t <= to {
            let idle = if t == from {
                (t - returned_at) / 1000
            } else {
                0
            };
            out.push((t, Some(idle as u64)));
            t += POLL_MS;
        }
        out
    }

    /// The question comes with the first input back, not after a while of
    /// working: by then the user has started and the dialog interrupts them.
    #[test]
    fn reports_an_away_episode_at_the_first_input_back() {
        let mut script = idling(AWAY_POLL_MS, 10 * MIN, 0);
        script.push((10 * MIN + AWAY_POLL_MS, Some(0))); // back at 10m + 1s
        let (s, events) = run(&script);
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].idle_start_ms, T0);
        assert_eq!(events[0].away_seconds, 10 * 60 + 1);
        assert_eq!(s.away_start_ms, None);
    }

    #[test]
    fn a_return_is_reported_once() {
        let mut script = idling(POLL_MS, 10 * MIN, 0);
        script.extend(present(10 * MIN + POLL_MS, 12 * MIN, 10 * MIN));
        let (_, events) = run(&script);
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].away_seconds, 10 * 60);
    }

    /// While away, the watcher looks every second, so the return is seen at
    /// once; while the user works, every 15 seconds is enough.
    #[test]
    fn polls_every_second_while_away() {
        let (away, _) = run(&idling(POLL_MS, 2 * MIN, 0));
        assert_eq!(poll_secs(&away), AWAY_POLL_SECS);
        let (back, _) = run(&[(POLL_MS, Some(0))]);
        assert_eq!(poll_secs(&back), POLL_SECS);
    }

    #[test]
    fn brief_inactivity_below_the_floor_never_fires() {
        let (s, events) = run(&idling(POLL_MS, 45_000, 0));
        assert!(events.is_empty());
        assert_eq!(s.away_start_ms, None);
    }

    /// One stray input in the middle of a long absence splits it in two. The
    /// two reports meet at the blip and add up to the whole absence; the app
    /// folds a report into the question not answered yet (`mergeAway`).
    #[test]
    fn a_single_input_blip_splits_a_long_absence_into_two_that_add_up() {
        let mut script = idling(POLL_MS, 4 * 60 * MIN, 0); // away from T0
        let blip = 4 * 60 * MIN + POLL_MS; // mouse twitches at 04:00
        script.push((blip, Some(0)));
        script.extend(idling(blip + POLL_MS, 8 * 60 * MIN, blip)); // then away again
        script.extend(present(
            8 * 60 * MIN + POLL_MS,
            8 * 60 * MIN + 3 * MIN,
            8 * 60 * MIN,
        ));
        let (_, events) = run(&script);
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].idle_start_ms, T0);
        assert_eq!(events[1].idle_start_ms, T0 + blip);
        assert_eq!(
            events[0].idle_start_ms + events[0].away_seconds * 1000,
            T0 + blip
        );
        assert_eq!(events[0].away_seconds + events[1].away_seconds, 8 * 60 * 60);
    }

    /// Laptop lid closed before the floor was ever crossed, opened 8h later. The
    /// lid press refreshes the OS idle counter, so the only evidence the machine
    /// was asleep is the hole in the poll timeline.
    #[test]
    fn a_suspend_resume_gap_counts_as_away_time() {
        let mut script = vec![(POLL_MS, Some(POLL_SECS as u64))]; // last poll before sleep
        let wake = 8 * 60 * MIN;
        script.push((wake, Some(0))); // resumed; the lid press looks like fresh input
        script.extend(present(wake + POLL_MS, wake + 3 * MIN, wake));
        let (_, events) = run(&script);
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].idle_start_ms, T0); // last known input, not the wake
        assert_eq!(events[0].away_seconds, 8 * 60 * 60);
    }

    /// GetLastInputInfo failing must hold the episode open, not end it.
    #[test]
    fn a_failed_os_query_does_not_end_an_episode() {
        let mut script = idling(POLL_MS, 10 * MIN, 0);
        script.push((10 * MIN + POLL_MS, None));
        script.push((10 * MIN + 2 * POLL_MS, None));
        let (s, events) = run(&script);
        assert!(events.is_empty());
        assert_eq!(s.away_start_ms, Some(T0));
    }

    #[test]
    fn away_time_is_measured_to_the_returning_input_not_the_poll() {
        // away from T0, first input back at exactly 30m, seen by the poll after it
        let mut script = idling(POLL_MS, 30 * MIN, 0);
        script.extend(present(30 * MIN + POLL_MS, 32 * MIN, 30 * MIN));
        let (_, events) = run(&script);
        assert_eq!(events[0].away_seconds, 30 * 60);
    }

    #[test]
    fn two_separate_absences_are_reported_separately() {
        let mut script = idling(POLL_MS, 10 * MIN, 0);
        script.extend(present(10 * MIN + POLL_MS, 20 * MIN, 10 * MIN)); // present 10m..20m
        script.extend(idling(20 * MIN + POLL_MS, 35 * MIN, 20 * MIN)); // away again
        script.extend(present(35 * MIN + POLL_MS, 37 * MIN, 35 * MIN));
        let (_, events) = run(&script);
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].away_seconds, 10 * 60);
        assert_eq!(events[1].idle_start_ms, T0 + 20 * MIN);
        assert_eq!(events[1].away_seconds, 15 * 60);
    }
}
