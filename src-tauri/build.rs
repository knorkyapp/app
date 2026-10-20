fn main() {
    compile_in_app_identity();
    tauri_build::build()
}

/// The app's name lives in one file the frontend also reads,
/// `src/config/app-identity.json`. Its fields become compile-time
/// environment variables, which `src/identity.rs` turns into constants.
fn compile_in_app_identity() {
    const PATH: &str = "../src/config/app-identity.json";
    println!("cargo:rerun-if-changed={PATH}");
    let text = std::fs::read_to_string(PATH).unwrap_or_else(|e| panic!("reading {PATH}: {e}"));
    let identity: serde_json::Value =
        serde_json::from_str(&text).unwrap_or_else(|e| panic!("parsing {PATH}: {e}"));
    let field = |key: &str| -> String {
        identity[key]
            .as_str()
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| panic!("{PATH} needs a non-empty string `{key}`"))
            .to_string()
    };
    let slug = field("slug");
    println!("cargo:rustc-env=APP_IDENTITY_NAME={}", field("name"));
    println!("cargo:rustc-env=APP_IDENTITY_SLUG={slug}");
    println!(
        "cargo:rustc-env=APP_IDENTITY_SLUG_UPPER={}",
        slug.to_uppercase()
    );
    println!(
        "cargo:rustc-env=APP_IDENTITY_RELEASES={}",
        field("releases")
    );
}
