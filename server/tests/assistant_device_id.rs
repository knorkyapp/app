//! The apps label the AI's timers and changes by this id; the two copies
//! must never drift apart.
#[test]
fn the_apps_assistant_device_id_matches_the_servers() {
    let ts = std::fs::read_to_string(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../src/sync/assistant.ts"
    ))
    .expect("reading src/sync/assistant.ts");
    let expected = format!(
        "export const ASSISTANT_DEVICE_ID = '{}'",
        sync_api::ops::ASSISTANT_DEVICE_ID
    );
    assert!(
        ts.contains(&expected),
        "src/sync/assistant.ts must contain: {expected}"
    );
}

#[test]
fn the_apps_api_device_id_matches_the_servers() {
    let ts = std::fs::read_to_string(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../src/sync/assistant.ts"
    ))
    .expect("reading src/sync/assistant.ts");
    let expected = format!(
        "export const API_DEVICE_ID = '{}'",
        sync_api::ops::API_DEVICE_ID
    );
    assert!(
        ts.contains(&expected),
        "src/sync/assistant.ts must contain: {expected}"
    );
}

#[test]
fn the_apps_guest_device_id_matches_the_servers() {
    let ts = std::fs::read_to_string(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../src/sync/assistant.ts"
    ))
    .expect("reading src/sync/assistant.ts");
    let expected = format!(
        "export const GUEST_DEVICE_ID = '{}'",
        sync_api::ops::GUEST_DEVICE_ID
    );
    assert!(
        ts.contains(&expected),
        "src/sync/assistant.ts must contain: {expected}"
    );
}
