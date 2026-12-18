//! Moving the database file, with its WAL sidecars, and opening it in its new
//! place.

use std::path::{Path, PathBuf};

use super::{open, Opened};

/// The files SQLite keeps beside a WAL-mode database: `<name>-wal`, `<name>-shm`.
const SIDECAR_SUFFIXES: [&str; 2] = ["-wal", "-shm"];

pub(super) fn sidecar(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

/// Whether `path` — or a `-wal`/`-shm` left beside it — already exists. A stale
/// sidecar at the target would be read as part of whatever file is moved in.
pub fn db_target_is_taken(path: &Path) -> bool {
    path.exists() || SIDECAR_SUFFIXES.iter().any(|s| sidecar(path, s).exists())
}

/// Move one file, falling back to copy+remove across filesystems/drives.
///
/// Refuses outright when `new` already exists, rather than attempting the
/// move at all: `rename` silently *replaces* an existing destination (on
/// every platform this runs on), which would merge or clobber whatever is
/// there. The caller (`move_db_file`, and above it `apply_pending_move` at
/// launch) is expected to have already refused a taken target — this is the
/// second, independent check for the same rule, in case a file appeared
/// between that check and this call.
fn move_one(current: &Path, new: &Path) -> Result<(), String> {
    if new.exists() {
        return Err(format!(
            "{} already exists; refusing to overwrite it.",
            new.display()
        ));
    }
    if std::fs::rename(current, new).is_ok() {
        return Ok(());
    }
    std::fs::copy(current, new).map_err(|e| e.to_string())?;
    std::fs::remove_file(current).ok();
    Ok(())
}

/// Move the database file and, when they exist, its `-wal` and `-shm`
/// sidecars — a WAL-mode database is those files together. If any part fails
/// to move, the parts already moved are moved back and the error returned.
pub fn move_db_file(current: &Path, new: &Path) -> Result<(), String> {
    let mut parts = vec![(current.to_path_buf(), new.to_path_buf())];
    for suffix in SIDECAR_SUFFIXES {
        let from = sidecar(current, suffix);
        if from.exists() {
            parts.push((from, sidecar(new, suffix)));
        }
    }
    for (i, (from, to)) in parts.iter().enumerate() {
        if let Err(e) = move_one(from, to) {
            for (back_from, back_to) in parts[..i].iter().rev() {
                move_one(back_to, back_from).ok();
            }
            return Err(e);
        }
    }
    Ok(())
}

/// The name `set_aside` gives a file a newer build wrote: beside it, named
/// for its schema version and the time, e.g. `knorky-schema-v19-20261218-141500.db`.
pub(super) fn set_aside_name(path: &Path, file_version: i64, at: &str) -> PathBuf {
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let name = match path.extension() {
        Some(ext) => format!(
            "{stem}-schema-v{file_version}-{at}.{}",
            ext.to_string_lossy()
        ),
        None => format!("{stem}-schema-v{file_version}-{at}"),
    };
    path.with_file_name(name)
}

/// Move a database file a newer build wrote out of the way, with its
/// sidecars, so the next launch starts with an empty one. Nothing is deleted:
/// the file keeps its data beside the old name, for the newer version to open
/// or for a backup. Returns where it went.
pub fn set_aside(path: &Path, file_version: i64) -> Result<PathBuf, String> {
    let at = chrono::Local::now().format("%Y%m%d-%H%M%S").to_string();
    let target = set_aside_name(path, file_version, &at);
    if db_target_is_taken(&target) {
        return Err(format!("{} already exists.", target.display()));
    }
    move_db_file(path, &target)?;
    Ok(target)
}

/// Why `relocate` could not open the database at `new_path`, and — critically
/// — where the file actually is as a result.
#[derive(Debug, Clone)]
pub struct RelocateError {
    pub message: String,
    /// `true` when the move back to `current` also failed, after `open`
    /// already refused the file at `new_path`: the file is still at
    /// `new_path`, not `current`. The caller must follow the data there —
    /// never open (which, for a path that does not exist, means *create*) a
    /// fresh, empty database at `current`, believing nothing happened.
    /// `false` for every other failure: the forward move itself failing (in
    /// which case nothing moved), or `open` refusing but the move back
    /// succeeding (the ordinary case, where `current` is exactly as it was).
    pub stuck_at_target: bool,
}

impl std::fmt::Display for RelocateError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for RelocateError {}

fn relocate_error(message: impl Into<String>) -> RelocateError {
    RelocateError {
        message: message.into(),
        stuck_at_target: false,
    }
}

/// Move the database to `new_path` and open it there, putting it back if the
/// open is refused.
///
/// `open` can refuse a file outright (a schema version this build does not
/// understand, a corrupt file). Without the move back, the caller is left with
/// the data at `new_path` while the app still believes — and, on the next
/// launch, still reads — `current`: it would create a fresh empty database
/// there and the real one would be effectively lost. Nothing is deleted on
/// either path; the file only ever changes location — except in the one case
/// neither this function nor its caller can undo: the move back itself
/// failing too, which `RelocateError::stuck_at_target` reports rather than
/// hides.
pub async fn relocate(current: &Path, new_path: &Path) -> Result<Opened, RelocateError> {
    move_db_file(current, new_path).map_err(relocate_error)?;
    match open(new_path).await {
        Ok(opened) => Ok(opened),
        Err(e) => Err(after_open_refused(current, new_path, e)),
    }
}

/// The second half of `relocate`, once `open(new_path)` has already refused
/// the file: try to move it back, and report the whole outcome. A separate
/// function so a test can drive the move back *also* failing
/// deterministically, by handing it a `current` that is already reoccupied,
/// instead of racing `open`'s async I/O to plant a file there.
pub(super) fn after_open_refused(
    current: &Path,
    new_path: &Path,
    open_err: String,
) -> RelocateError {
    match move_db_file(new_path, current) {
        Ok(()) => relocate_error(open_err),
        Err(back) => RelocateError {
            message: format!(
                "{open_err} The database could also not be moved back to {}: {back} \
                 It is now at {}.",
                current.display(),
                new_path.display()
            ),
            stuck_at_target: true,
        },
    }
}
