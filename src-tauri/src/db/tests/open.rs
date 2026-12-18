//! Opening, moving and relocating the database file.

use super::*;

#[test]
fn move_db_file_relocates_the_file() {
    let dir = std::env::temp_dir();
    let src = dir.join(format!("copy_src_{}.db", new_id()));
    let dst = dir.join(format!("copy_dst_{}.db", new_id()));
    std::fs::write(&src, b"hello").unwrap();

    move_db_file(&src, &dst).unwrap();

    assert!(!src.exists());
    assert_eq!(std::fs::read(&dst).unwrap(), b"hello");
    std::fs::remove_file(&dst).ok();
}

#[test]
fn move_db_file_refuses_to_overwrite_an_existing_destination() {
    // Belt and braces: `apply_pending_move` (lib.rs) already refuses a
    // taken target before ever calling this, but `rename` replaces an
    // existing destination outright, so this is the second, independent
    // guard against the same mistake — for whatever reason the first one
    // missed it (a file that appeared in between the two checks).
    let dir = std::env::temp_dir();
    let src = dir.join(format!("copy_src_{}.db", new_id()));
    let dst = dir.join(format!("copy_dst_{}.db", new_id()));
    std::fs::write(&src, b"original").unwrap();
    std::fs::write(&dst, b"already here").unwrap();

    let err = move_db_file(&src, &dst).unwrap_err();

    assert!(err.contains("already exists"), "{err}");
    assert_eq!(
        std::fs::read(&dst).unwrap(),
        b"already here",
        "the existing file at the destination must survive untouched"
    );
    assert_eq!(
        std::fs::read(&src).unwrap(),
        b"original",
        "the source must not have moved"
    );
    std::fs::remove_file(&src).ok();
    std::fs::remove_file(&dst).ok();
}

#[test]
fn moving_the_database_takes_its_wal_and_shm_along() {
    let dir = tempfile::tempdir().unwrap();
    let from = dir.path().join("a.db");
    let to = dir.path().join("b.db");
    std::fs::write(&from, b"main").unwrap();
    std::fs::write(sidecar(&from, "-wal"), b"wal").unwrap();
    std::fs::write(sidecar(&from, "-shm"), b"shm").unwrap();

    move_db_file(&from, &to).unwrap();

    assert_eq!(std::fs::read(&to).unwrap(), b"main");
    assert_eq!(std::fs::read(sidecar(&to, "-wal")).unwrap(), b"wal");
    assert_eq!(std::fs::read(sidecar(&to, "-shm")).unwrap(), b"shm");
    assert!(!from.exists());
    assert!(!sidecar(&from, "-wal").exists());
    assert!(!sidecar(&from, "-shm").exists());
}

#[test]
fn a_stale_sidecar_at_the_target_counts_as_taken() {
    let dir = tempfile::tempdir().unwrap();
    let target = dir.path().join(crate::identity::DB_FILE_NAME);
    assert!(!db_target_is_taken(&target));
    std::fs::write(sidecar(&target, "-wal"), b"old").unwrap();
    assert!(db_target_is_taken(&target));
    std::fs::remove_file(sidecar(&target, "-wal")).unwrap();
    std::fs::write(sidecar(&target, "-shm"), b"old").unwrap();
    assert!(db_target_is_taken(&target));
}

#[tokio::test]
async fn relocating_moves_the_file_and_opens_it_there() {
    let (from, to) = temp_db_pair();
    {
        let c = Connection::open(&from).unwrap();
        init(&c).unwrap();
        let ws = crate::test_rows::workspace(&c);
        crate::test_rows::client(&c, &ws);
    }

    let moved = relocate(&from, &to).await.unwrap();

    let clients: i64 = moved
        .db
        .reader()
        .await
        .unwrap()
        .query_row("SELECT count(*) FROM clients", [], |r| r.get(0))
        .unwrap();
    assert_eq!(clients, 1, "data must travel");
    assert!(!from.exists());
    drop(moved);
    std::fs::remove_file(&from).ok();
    std::fs::remove_file(&to).ok();
}

#[tokio::test]
async fn relocating_to_a_database_that_refuses_to_open_puts_the_file_back() {
    // `open` refuses a file it cannot migrate. If the move is not undone,
    // DbPath and the persisted setting still name the old location, so the
    // next launch creates a fresh empty database there while the real one
    // sits, forgotten, at the new path.
    let (from, to) = temp_db_pair();
    {
        let c = Connection::open(&from).unwrap();
        init(&c).unwrap();
        // a file written by a build newer than this one, which older builds
        // must refuse
        c.execute_batch(
            "UPDATE schema_version SET version = 99;
             UPDATE schema_compat SET min_version = 99;",
        )
        .unwrap();
    }

    let err = relocate(&from, &to)
        .await
        .err()
        .expect("relocate must refuse");

    let from_exists = from.exists();
    let to_exists = to.exists();
    std::fs::remove_file(&from).ok();
    std::fs::remove_file(&to).ok();
    assert!(err.message.contains("schema version 99"), "{err}");
    assert!(
        !err.stuck_at_target,
        "the move back succeeded, so this is not the stuck case"
    );
    assert!(
        from_exists,
        "the data must be back where the app still expects it"
    );
    assert!(!to_exists, "nothing may be left at the new location");
}

/// The other outcome `relocate` can reach when `open` refuses the file:
/// the move back *also* fails. Driven through `after_open_refused`
/// directly, with `from` already reoccupied, rather than racing `open`'s
/// async I/O to plant a file there.
#[test]
fn after_open_refused_reports_stuck_when_the_move_back_also_fails() {
    let (from, to) = temp_db_pair();
    std::fs::write(&to, b"the real database, now stranded here").unwrap();
    std::fs::write(&from, b"something reoccupied the old path meanwhile").unwrap();

    let err = after_open_refused(&from, &to, "the file is not a database".into());

    assert!(
        err.stuck_at_target,
        "the move back could not complete either"
    );
    assert!(err.message.contains("the file is not a database"), "{err}");
    assert!(
        err.message.contains("could also not be moved back"),
        "{err}"
    );
    assert_eq!(
        std::fs::read(&to).unwrap(),
        b"the real database, now stranded here",
        "the data must stay exactly where it actually is"
    );
    assert_eq!(
        std::fs::read(&from).unwrap(),
        b"something reoccupied the old path meanwhile",
        "whatever reoccupied the old path must not be overwritten either"
    );
    std::fs::remove_file(&from).ok();
    std::fs::remove_file(&to).ok();
}

#[test]
fn a_poisoned_db_error_lock_is_reported_not_read_as_healthy() {
    let state = std::sync::Arc::new(DbError(Mutex::new(None)));
    let held = state.clone();
    // Poison the lock the way a real panic would, while a guard is alive.
    let _ = std::thread::spawn(move || {
        let _guard = held.0.lock().unwrap();
        panic!("deliberate panic to poison the lock");
    })
    .join();

    let reason = state.reason();

    let reason = reason.expect("a poisoned lock must not read as a healthy database");
    assert!(
        reason.contains("restart"),
        "the message must tell the user what to do: {reason}"
    );
}

fn temp_db_pair() -> (std::path::PathBuf, std::path::PathBuf) {
    let dir = std::env::temp_dir();
    let stamp = new_id();
    (
        dir.join(format!("relocate-from-{stamp}.db")),
        dir.join(format!("relocate-to-{stamp}.db")),
    )
}

#[tokio::test]
async fn opening_a_file_that_is_not_a_database_reports_it() {
    let path = std::env::temp_dir().join(format!("not-a-db-{}", new_id()));
    std::fs::write(&path, b"this is a text file, not a database").unwrap();

    let err = open(&path).await.err().expect("open must refuse");

    std::fs::remove_file(&path).ok();
    assert!(
        err.to_lowercase().contains("not a database"),
        "the message must say what is wrong: {err}"
    );
}

#[test]
fn a_set_aside_file_keeps_its_name_its_version_and_the_time() {
    let path = std::path::Path::new("/data/knorky.db");
    assert_eq!(
        set_aside_name(path, 19, "20261218-141500"),
        std::path::PathBuf::from("/data/knorky-schema-v19-20261218-141500.db")
    );
}

#[tokio::test]
async fn setting_a_file_aside_moves_it_with_its_sidecars_and_keeps_its_data() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("z.db");
    std::fs::write(&path, b"db").unwrap();
    std::fs::write(sidecar(&path, "-wal"), b"wal").unwrap();

    let target = set_aside(&path, 19).unwrap();

    assert!(!path.exists() && !sidecar(&path, "-wal").exists());
    assert_eq!(std::fs::read(&target).unwrap(), b"db");
    assert_eq!(std::fs::read(sidecar(&target, "-wal")).unwrap(), b"wal");
    assert!(target
        .file_name()
        .unwrap()
        .to_string_lossy()
        .starts_with("z-schema-v19-"));
}
