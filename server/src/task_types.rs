//! The two kinds of task: `timed` tasks hold tracked time, `todo` tasks do
//! not. A kind this server does not know (one written by a newer app) counts
//! as not tracking time.

/// Every task type this server knows.
pub const KNOWN: [&str; 2] = ["timed", "todo"];

/// Why time on a to-do (or an unknown type) is refused. Shown by the app.
pub const HOLDS_NO_TIME: &str = "the task is a to-do and holds no time";

/// Why a change of a task's type is refused. Shown by the app.
pub const TYPE_FIXED: &str = "a task's type cannot change";

/// Whether tasks of `task_type` hold tracked time: only `"timed"` does.
pub fn tracks_time(task_type: &str) -> bool {
    task_type == "timed"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_timed_tracks_time() {
        assert!(tracks_time("timed"));
        assert!(!tracks_time("todo"));
        assert!(!tracks_time("later-kind"));
        assert!(!tracks_time(""));
    }

    #[test]
    fn known_lists_both_types() {
        assert_eq!(KNOWN, ["timed", "todo"]);
    }
}
