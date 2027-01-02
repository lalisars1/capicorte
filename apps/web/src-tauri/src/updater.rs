//! Updates the app from the releases on GitHub.
//!
//! A release carries `latest.json` and the bare executable. The signature in
//! `latest.json` covers the executable, and its trusted comment covers the
//! version, so that neither can be swapped without the private key. Each system
//! has its own signature, whose comment also tells them apart.

use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    thread,
    time::Duration,
};

use minisign_verify::{PublicKey, Signature};
use semver::Version;
use serde::Deserialize;
use tauri::AppHandle;
use ureq::{
    tls::{RootCerts, TlsConfig, TlsProvider},
    Agent,
};

#[cfg(windows)]
const EXE_NAME: &str = "Capicorte.exe";
#[cfg(target_os = "linux")]
const EXE_NAME: &str = "capicorte-linux-x64";

/// What the trusted comment has before the version.
#[cfg(windows)]
const COMMENT: &str = "capicorte";
#[cfg(target_os = "linux")]
const COMMENT: &str = "capicorte linux";

const PUBLIC_KEY: &str = include_str!("../update-key.pub");
const MAX_EXE_BYTES: u64 = 200 * 1024 * 1024;

/// The address can be replaced at compile time, to test against a local server.
const RELEASES_URL: &str = match option_env!("CAPICORTE_RELEASES_URL") {
    Some(url) => url,
    None => "https://github.com/lalisars1/capicorte/releases",
};

#[derive(Deserialize)]
struct Manifest {
    version: Version,
    /// Empty when a release has nothing for this system.
    #[cfg_attr(target_os = "linux", serde(rename = "signature_linux", default))]
    signature: String,
}

pub fn agent(timeout: Duration) -> Agent {
    Agent::config_builder()
        .timeout_global(Some(timeout))
        .tls_config(
            TlsConfig::builder()
                .provider(TlsProvider::NativeTls)
                .root_certs(RootCerts::PlatformVerifier)
                .build(),
        )
        .build()
        .into()
}

fn fetch_manifest() -> Result<Manifest, String> {
    let text = agent(Duration::from_secs(20))
        .get(format!("{RELEASES_URL}/latest/download/latest.json"))
        .call()
        .map_err(|e| e.to_string())?
        .body_mut()
        .read_to_string()
        .map_err(|e| e.to_string())?;
    serde_json::from_str(&text).map_err(|e| e.to_string())
}

fn verify(exe: &[u8], manifest: &Manifest) -> Result<(), String> {
    let key = PublicKey::decode(PUBLIC_KEY).map_err(|e| e.to_string())?;
    let signature = Signature::decode(&manifest.signature).map_err(|e| e.to_string())?;
    key.verify(exe, &signature, false)
        .map_err(|e| e.to_string())?;
    // Stops an older signed version from being offered as a new one
    if signature.trusted_comment() != format!("{COMMENT} {}", manifest.version) {
        return Err("the signature belongs to another version".into());
    }
    Ok(())
}

/// Where the replaced versions wait to be deleted. There are several because an
/// AI's program may still be running one, as its bridge to the app.
fn old_paths(exe: &Path) -> Vec<PathBuf> {
    ["old", "old2", "old3", "old4", "old5", "old6", "old7", "old8"]
        .map(|extension| exe.with_extension(extension))
        .into()
}

fn free_old_path(exe: &Path) -> Option<PathBuf> {
    old_paths(exe)
        .into_iter()
        .find(|old| !old.exists() || fs::remove_file(old).is_ok())
}

/// Returns the version on offer, if it is newer than this one.
#[tauri::command(async)]
pub fn check_update(app: AppHandle) -> Result<Option<String>, String> {
    let manifest = fetch_manifest()?;
    let is_newer = manifest.version > app.package_info().version && !manifest.signature.is_empty();
    Ok(is_newer.then(|| manifest.version.to_string()))
}

/// Downloads the new version, puts it in the place of this one and opens it.
#[tauri::command(async)]
pub fn install_update(app: AppHandle) -> Result<(), String> {
    let manifest = fetch_manifest()?;
    if manifest.version <= app.package_info().version {
        return Err("there is no newer version".into());
    }
    let url = format!("{RELEASES_URL}/download/v{}/{EXE_NAME}", manifest.version);
    let bytes = agent(Duration::from_secs(600))
        .get(url)
        .call()
        .map_err(|e| e.to_string())?
        .body_mut()
        .with_config()
        .limit(MAX_EXE_BYTES)
        .read_to_vec()
        .map_err(|e| e.to_string())?;
    verify(&bytes, &manifest)?;

    // A running program can be renamed, but not overwritten
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let new = exe.with_extension("new");
    fs::write(&new, &bytes).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&new, fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
    }
    let old = free_old_path(&exe).ok_or("the previous versions are still open")?;
    fs::rename(&exe, &old).map_err(|e| e.to_string())?;
    let started = fs::rename(&new, &exe).and_then(|()| Command::new(&exe).spawn());
    if let Err(error) = started {
        let _ = fs::remove_file(&exe);
        let _ = fs::rename(&old, &exe);
        return Err(error.to_string());
    }
    app.exit(0);
    Ok(())
}

/// Deletes the previous versions, once they have closed.
pub fn remove_previous_versions() {
    thread::spawn(|| {
        let Ok(exe) = std::env::current_exe() else {
            return;
        };
        let mut left = old_paths(&exe);
        for _ in 0..20 {
            left.retain(|old| old.exists() && fs::remove_file(old).is_err());
            if left.is_empty() {
                return;
            }
            thread::sleep(Duration::from_millis(500));
        }
    });
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::os::windows::fs::OpenOptionsExt;

    #[test]
    fn skips_versions_that_are_still_open() {
        let folder = std::env::temp_dir().join(format!("capicorte-old-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let exe = folder.join("Capicorte.exe");
        assert_eq!(free_old_path(&exe), Some(exe.with_extension("old")));
        fs::write(exe.with_extension("old"), "x").unwrap();
        let open = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(exe.with_extension("old"))
            .unwrap();
        assert_eq!(free_old_path(&exe), Some(exe.with_extension("old2")));
        drop(open);
        assert_eq!(free_old_path(&exe), Some(exe.with_extension("old")));
        fs::remove_dir_all(folder).unwrap();
    }
}
