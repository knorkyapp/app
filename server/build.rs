// `sqlx::migrate!` embeds the migrations at compile time, and Cargo does not
// know it reads that folder: without this, a new migration file is not picked
// up until something else triggers a rebuild. (What `sqlx migrate
// build-script` generates.)
fn main() {
    println!("cargo:rerun-if-changed=migrations");
}
