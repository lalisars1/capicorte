use std::{env, fs, path::PathBuf};

/// The client that Google gave to the owner of the app, as downloaded from
/// there. It stays out of the repository. Without it the app works, only
/// without Google Drive.
fn read_google_client() {
    println!("cargo:rerun-if-env-changed=CAPICORTE_GOOGLE_CLIENT");
    let home = env::var_os("USERPROFILE").or_else(|| env::var_os("HOME"));
    let Some(path) = env::var_os("CAPICORTE_GOOGLE_CLIENT")
        .map(PathBuf::from)
        .or_else(|| home.map(|home| PathBuf::from(home).join(".capicorte/google-client.json")))
    else {
        return;
    };
    println!("cargo:rerun-if-changed={}", path.display());
    let Ok(text) = fs::read_to_string(path) else {
        return;
    };
    let file: serde_json::Value =
        serde_json::from_str(&text).expect("the client from Google is not valid JSON");
    let value = |name: &str| {
        file["installed"][name]
            .as_str()
            .unwrap_or_else(|| panic!("the client from Google is not of a desktop app: no {name}"))
    };
    println!("cargo:rustc-env=CAPICORTE_GOOGLE_ID={}", value("client_id"));
    println!("cargo:rustc-env=CAPICORTE_GOOGLE_SECRET={}", value("client_secret"));
}

fn main() {
    read_google_client();
    tauri_build::build()
}
