//! The fonts installed on this computer, for the font choice in Settings →
//! Appearance. Read on request only: scanning every font file takes a moment.

use std::collections::BTreeSet;

/// The family names, each once and sorted, without the hidden ones: macOS
/// names its system-internal families with a leading dot.
fn family_names<'a>(names: impl IntoIterator<Item = &'a str>) -> Vec<String> {
    names
        .into_iter()
        .map(str::trim)
        .filter(|n| !n.is_empty() && !n.starts_with('.'))
        .map(String::from)
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect()
}

#[tauri::command]
pub async fn list_system_fonts() -> Vec<String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut db = fontdb::Database::new();
        db.load_system_fonts();
        // a face's first family name is its English one when it has one
        family_names(
            db.faces()
                .filter_map(|f| f.families.first().map(|(name, _)| name.as_str())),
        )
    })
    .await
    .unwrap_or_else(|e| {
        log::warn!("listing the installed fonts failed: {e}");
        Vec::new()
    })
}

#[cfg(test)]
mod tests {
    use super::family_names;

    #[test]
    fn lists_each_family_once_sorted_without_hidden_or_blank_ones() {
        let names = family_names([
            "Segoe UI",
            "Arial",
            "Segoe UI",
            ".SF NS",
            "  ",
            " Consolas ",
        ]);
        assert_eq!(names, ["Arial", "Consolas", "Segoe UI"]);
    }
}
