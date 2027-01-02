//! Where the exported videos and the projects are kept.
//!
//! The projects live in the profile of the browser that draws the window,
//! which cannot be copied while it is open. So they move when the app starts:
//! everything is copied first, and the old copy stays until the user deletes it.

use std::{
    fs, io,
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

/// The name of the folder of the app.
const FOLDER: &str = if cfg!(windows) { "Capicorte" } else { "capicorte" };
/// Its name until version 0.10.0.
const OLD_FOLDER: &str = "local.opencut.classic";
const SETTINGS_FILE: &str = "folders.json";
/// Made inside the chosen folder, which may have other things in it.
const PROJECTS_FOLDER: &str = "Projetos do Capicorte";
/// The name that WebView2 gives to the folder of a profile.
const PROFILE: &str = "EBWebView";
const UNFINISHED: &str = "EBWebView.copiando";
/// Made again by the browser whenever they are missing.
const CACHES: [&str; 11] = [
    "Cache",
    "Code Cache",
    "GPUCache",
    "DawnGraphiteCache",
    "DawnWebGPUCache",
    "ShaderCache",
    "GPUPersistentCache",
    "GrShaderCache",
    "Crashpad",
    "component_crx_cache",
    "extensions_crx_cache",
];
/// How long the window that was open may take to let go of its files.
const CLOSE_WAIT: Duration = Duration::from_secs(20);
/// The same, when an old version closes to open this one.
const RENAME_WAIT: Duration = Duration::from_secs(10);
const RETRY: Duration = Duration::from_millis(250);

type Result<T> = std::result::Result<T, String>;

fn failed(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn variable(name: &str) -> Option<PathBuf> {
    std::env::var_os(name)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

/// Where the app keeps its own files, and the projects until they are moved.
/// Found without a window, because the bridge to AIs has none. It can be
/// replaced, so that tests leave the real one alone.
pub fn data_folder() -> Option<PathBuf> {
    chosen_folder().or_else(|| Some(folder_in(&base_folder()?)))
}

fn chosen_folder() -> Option<PathBuf> {
    variable("CAPICORTE_DATA_DIR").or_else(|| variable("WEBVIEW2_USER_DATA_FOLDER"))
}

fn base_folder() -> Option<PathBuf> {
    #[cfg(windows)]
    let base = variable("LOCALAPPDATA")
        .or_else(|| variable("USERPROFILE").map(|home| home.join("AppData").join("Local")));
    #[cfg(not(windows))]
    let base = variable("XDG_DATA_HOME")
        .or_else(|| variable("HOME").map(|home| home.join(".local").join("share")));
    base
}

/// The old folder stays in use until it gets its new name.
fn folder_in(base: &Path) -> PathBuf {
    let (new, old) = (base.join(FOLDER), base.join(OLD_FOLDER));
    let is_used = has_projects(&new) || new.join(SETTINGS_FILE).exists();
    match !is_used && old.is_dir() {
        true => old,
        false => new,
    }
}

/// Gives the folder of older versions its new name. If it is in use, the app
/// goes on with it as it is and tries again the next time.
pub fn adopt_old_folder() {
    if chosen_folder().is_some() {
        return;
    }
    if let Some(Err(error)) = base_folder().map(|base| rename_old_folder(&base, RENAME_WAIT)) {
        eprintln!("Could not rename the folder of the app: {error}");
    }
}

fn rename_old_folder(base: &Path, patience: Duration) -> io::Result<()> {
    let (new, old) = (base.join(FOLDER), base.join(OLD_FOLDER));
    if folder_in(base) != old {
        return Ok(());
    }
    if new.exists() {
        // Fails if there is anything in it
        fs::remove_dir(&new)?;
    }
    let start = Instant::now();
    loop {
        match fs::rename(&old, &new) {
            Err(error)
                if matches!(error.raw_os_error(), Some(5 | 32 | 33))
                    && start.elapsed() < patience =>
            {
                thread::sleep(RETRY);
            }
            result => return result,
        }
    }
}

/// A saved path into the old folder, now that it has another name.
fn renamed(path: PathBuf, base: &Path) -> PathBuf {
    let old = base.join(OLD_FOLDER);
    match path.strip_prefix(&old) {
        // Joining nothing would leave a slash at the end
        Ok(rest) if rest.as_os_str().is_empty() && !old.exists() => base.join(FOLDER),
        Ok(rest) if !old.exists() => base.join(FOLDER).join(rest),
        _ => path,
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Move {
    /// None is the folder of the app.
    to: Option<PathBuf>,
    /// Opens the projects that are there, instead of taking these along.
    use_existing: bool,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
struct Settings {
    exports: Option<PathBuf>,
    /// None is the folder of the app.
    projects: Option<PathBuf>,
    next: Option<Move>,
    /// Folders with a copy from before a move.
    previous: Vec<PathBuf>,
    /// What came of the last move, until the page has told it.
    outcome: Option<String>,
}

impl Settings {
    fn load() -> Self {
        let settings: Self = data_folder()
            .and_then(|folder| fs::read(folder.join(SETTINGS_FILE)).ok())
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        match base_folder() {
            Some(base) => settings.with_new_name(&base),
            None => settings,
        }
    }

    fn with_new_name(mut self, base: &Path) -> Self {
        let rename = |path: PathBuf| renamed(path, base);
        self.exports = self.exports.map(rename);
        self.projects = self.projects.map(rename);
        self.previous = self.previous.into_iter().map(rename).collect();
        if let Some(next) = &mut self.next {
            next.to = next.to.take().map(rename);
        }
        self
    }

    /// Never leaves half a file, which would hide where the projects are.
    fn save(&self) -> Result<()> {
        let folder = data_folder().ok_or("no data folder")?;
        fs::create_dir_all(&folder).map_err(failed)?;
        let bytes = serde_json::to_vec_pretty(self).map_err(failed)?;
        let part = folder.join(format!("{SETTINGS_FILE}.part"));
        fs::write(&part, bytes).map_err(failed)?;
        fs::rename(part, folder.join(SETTINGS_FILE)).map_err(failed)
    }
}

fn resolve(projects: &Option<PathBuf>) -> Result<PathBuf> {
    match projects {
        Some(path) => Ok(path.clone()),
        None => data_folder().ok_or_else(|| "no data folder".into()),
    }
}

pub fn exports_folder() -> Option<PathBuf> {
    Settings::load().exports
}

fn has_projects(folder: &Path) -> bool {
    folder.join(PROFILE).is_dir()
}

/// The folder for the browser.
pub fn profile_folder() -> Option<PathBuf> {
    Settings::load()
        .projects
        .or_else(data_folder)
}

/// Opening without the projects would look like they were lost, so the user
/// says what to do. False closes the app.
pub fn find_projects() -> bool {
    loop {
        let mut settings = Settings::load();
        let Some(folder) = settings.projects.clone().filter(|path| !has_projects(path)) else {
            return true;
        };
        match system::ask_about_missing(&folder) {
            system::Answer::Retry => {}
            system::Answer::UseDefault => {
                settings.projects = None;
                settings.next = None;
                if settings.save().is_err() {
                    return false;
                }
            }
            system::Answer::Close => return false,
        }
    }
}

pub fn is_moving() -> bool {
    Settings::load().next.is_some()
}

/// Does the move that was asked for. Whatever goes wrong, the projects stay
/// where they were.
pub fn finish_move(on_progress: impl FnMut(u64, u64)) {
    let mut settings = Settings::load();
    let Some(next) = settings.next.take() else {
        return;
    };
    let result = run_move(&settings.projects, &next, on_progress);
    settings.outcome = Some(match result {
        Ok(()) => {
            let old = resolve(&settings.projects).unwrap_or_default();
            let new = resolve(&next.to).unwrap_or_default();
            settings.previous.retain(|path| *path != new && *path != old);
            if !next.use_existing {
                settings.previous.push(old);
            }
            settings.projects = next.to;
            "moved".into()
        }
        Err(error) => {
            eprintln!("Could not move the projects: {error}");
            match error.raw_os_error() {
                // Full disk
                Some(112 | 39) => "full".into(),
                // Open in another program
                Some(32 | 33) => "busy".into(),
                _ => "failed".into(),
            }
        }
    });
    if let Err(error) = settings.save() {
        eprintln!("Could not save the folders: {error}");
    }
}

fn run_move(
    current: &Option<PathBuf>,
    next: &Move,
    on_progress: impl FnMut(u64, u64),
) -> io::Result<()> {
    let from = resolve(current).map_err(io::Error::other)?;
    let to = resolve(&next.to).map_err(io::Error::other)?;
    if next.use_existing {
        return match has_projects(&to) {
            true => Ok(()),
            false => Err(io::ErrorKind::NotFound.into()),
        };
    }
    wait_until_closed(&from.join(PROFILE))?;
    fs::create_dir_all(&to)?;
    let part = to.join(UNFINISHED);
    if part.exists() {
        fs::remove_dir_all(&part)?;
    }
    let copied = copy_profile(&from.join(PROFILE), &part, on_progress).and_then(|()| {
        set_aside(&to)?;
        fs::rename(&part, to.join(PROFILE))
    });
    if copied.is_err() {
        let _ = fs::remove_dir_all(&part);
    }
    copied
}

/// The browser deletes this file as its last step.
fn wait_until_closed(profile: &Path) -> io::Result<()> {
    let start = Instant::now();
    while profile.join("lockfile").exists() {
        if start.elapsed() > CLOSE_WAIT {
            return Err(io::Error::from_raw_os_error(32));
        }
        thread::sleep(RETRY);
    }
    Ok(())
}

/// Projects that are already in the folder are kept under another name.
fn set_aside(folder: &Path) -> io::Result<()> {
    let profile = folder.join(PROFILE);
    if !profile.exists() {
        return Ok(());
    }
    let free = (1..)
        .map(|n| folder.join(format!("{PROFILE} antigo {n}")))
        .find(|path| !path.exists())
        .expect("the numbers do not run out");
    fs::rename(profile, free)
}

fn copy_profile(
    from: &Path,
    to: &Path,
    mut on_progress: impl FnMut(u64, u64),
) -> io::Result<()> {
    let mut files = Vec::new();
    list_files(from, Path::new(""), &mut files)?;
    let total = files.iter().map(|(_, size)| size).sum();
    let mut done = 0;
    for (file, size) in files {
        let target = to.join(&file);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        let copied = copy_when_free(&from.join(&file), &target)?;
        if copied != size {
            return Err(io::Error::other("a file changed while it was copied"));
        }
        done += size;
        on_progress(done, total);
    }
    Ok(())
}

fn copy_when_free(from: &Path, to: &Path) -> io::Result<u64> {
    let start = Instant::now();
    loop {
        match fs::copy(from, to) {
            Err(error)
                if matches!(error.raw_os_error(), Some(32 | 33))
                    && start.elapsed() < CLOSE_WAIT =>
            {
                thread::sleep(RETRY);
            }
            result => return result,
        }
    }
}

/// Paths inside `root`, with their sizes.
fn list_files(root: &Path, inside: &Path, files: &mut Vec<(PathBuf, u64)>) -> io::Result<()> {
    for entry in fs::read_dir(root.join(inside))? {
        let entry = entry?;
        let path = inside.join(entry.file_name());
        let kind = entry.file_type()?;
        if kind.is_dir() {
            // Only the ones of the browser, and not something of the page
            let is_cache = path.components().count() <= 2
                && CACHES.iter().any(|name| entry.file_name() == *name);
            if !is_cache {
                list_files(root, &path, files)?;
            }
        } else if kind.is_file() {
            files.push((path, entry.metadata()?.len()));
        }
    }
    Ok(())
}

fn folder_size(folder: &Path) -> u64 {
    let mut files = Vec::new();
    let _ = list_files(folder, Path::new(""), &mut files);
    files.iter().map(|(_, size)| size).sum()
}

/// The last folder picked. The page cannot make up one of its own.
#[derive(Default)]
pub struct Picked(Mutex<Option<PathBuf>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Previous {
    path: PathBuf,
    bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// Null for the usual one.
    exports: Option<PathBuf>,
    /// Null for the usual one.
    projects: Option<PathBuf>,
    previous: Vec<Previous>,
}

#[tauri::command(async)]
pub fn folders_status() -> Status {
    let settings = Settings::load();
    Status {
        exports: settings.exports,
        projects: settings.projects,
        previous: settings
            .previous
            .into_iter()
            .filter(|path| has_projects(path))
            .map(|path| Previous {
                bytes: folder_size(&path.join(PROFILE)),
                path,
            })
            .collect(),
    }
}

/// What came of the last move. Only told once.
#[tauri::command(async)]
pub fn folders_outcome() -> Option<String> {
    let mut settings = Settings::load();
    let outcome = settings.outcome.take()?;
    settings.save().ok()?;
    Some(outcome)
}

/// Lets the user pick a folder. Null if they gave up.
#[tauri::command(async)]
pub fn folders_pick(
    window: tauri::WebviewWindow,
    picked: State<Picked>,
    title: String,
) -> Result<Option<PathBuf>> {
    let folder = match variable("CAPICORTE_PICK_DIR") {
        // Tests cannot use the window of the system
        Some(file) => Some(fs::read_to_string(file).map_err(failed)?.trim().into()),
        None => system::pick_folder(&window, &title)?,
    };
    *picked.0.lock().map_err(failed)? = folder.clone();
    Ok(folder)
}

/// Uses the folder that was picked, or the usual one.
#[tauri::command(async)]
pub fn folders_set_exports(picked: State<Picked>, use_default: bool) -> Result<()> {
    let folder = match use_default {
        true => None,
        false => Some(take_picked(&picked)?),
    };
    if let Some(folder) = &folder {
        check_writable(folder)?;
    }
    let mut settings = Settings::load();
    settings.exports = folder;
    settings.save()
}

/// Opens the app again, which moves the projects on its way. Without an
/// answer about projects that are already there, it only says that they are.
#[tauri::command(async)]
pub fn folders_move_projects(
    app: AppHandle,
    picked: State<Picked>,
    use_default: bool,
    use_existing: Option<bool>,
) -> Result<()> {
    let to = match use_default {
        true => None,
        false => {
            let folder = picked.0.lock().map_err(failed)?.clone().ok_or("nothing was picked")?;
            if is_synced(&folder) {
                return Err("synced".into());
            }
            check_writable(&folder)?;
            // Picking the folder that was made before means that same one
            Some(match folder.ends_with(PROJECTS_FOLDER) {
                true => folder,
                false => folder.join(PROJECTS_FOLDER),
            })
        }
    };
    let mut settings = Settings::load();
    let (from, target) = (resolve(&settings.projects)?, resolve(&to)?);
    if is_same_folder(&from, &target) {
        return Err("same".into());
    }
    if target.starts_with(from.join(PROFILE)) {
        return Err("inside".into());
    }
    if has_projects(&target) && use_existing.is_none() {
        return Err("has-projects".into());
    }
    settings.next = Some(Move {
        to,
        use_existing: use_existing.unwrap_or(false),
    });
    settings.save()?;
    let started = std::env::current_exe().and_then(|exe| Command::new(exe).spawn());
    if let Err(error) = started {
        settings.next = None;
        let _ = settings.save();
        return Err(failed(error));
    }
    app.exit(0);
    Ok(())
}

/// Deletes the copies from before a move, and nothing else in their folders.
#[tauri::command(async)]
pub fn folders_delete_previous() -> Result<()> {
    let mut settings = Settings::load();
    let current = resolve(&settings.projects)?;
    let mut left = Vec::new();
    for folder in std::mem::take(&mut settings.previous) {
        if is_same_folder(&folder, &current) || !has_projects(&folder) {
            continue;
        }
        if fs::remove_dir_all(folder.join(PROFILE)).is_err() {
            left.push(folder);
        } else if folder.ends_with(PROJECTS_FOLDER) {
            // Only works when nothing else is in it
            let _ = fs::remove_dir(&folder);
        }
    }
    let is_done = left.is_empty();
    settings.previous = left;
    settings.save()?;
    is_done.then_some(()).ok_or_else(|| "failed".into())
}

fn take_picked(picked: &State<Picked>) -> Result<PathBuf> {
    let folder = picked.0.lock().map_err(failed)?.take();
    folder.ok_or_else(|| "nothing was picked".into())
}

fn is_same_folder(left: &Path, right: &Path) -> bool {
    left == right
        || matches!(
            (fs::canonicalize(left), fs::canonicalize(right)),
            (Ok(left), Ok(right)) if left == right
        )
}

fn check_writable(folder: &Path) -> Result<()> {
    let file = folder.join(format!(".capicorte-{}", std::process::id()));
    fs::write(&file, "").map_err(|_| "read-only")?;
    fs::remove_file(file).map_err(failed)
}

/// Files that are always open and changing do not survive being synced.
fn is_synced(folder: &Path) -> bool {
    ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"]
        .into_iter()
        .filter_map(variable)
        .any(|synced| folder.starts_with(synced))
}

#[cfg(windows)]
mod system {
    use std::path::{Path, PathBuf};
    use windows::{
        core::{w, HSTRING},
        Win32::{
            Foundation::{ERROR_CANCELLED, HWND},
            System::Com::{
                CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize,
                CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
            },
            UI::{
                Shell::{
                    FileOpenDialog, IFileOpenDialog, FOS_FORCEFILESYSTEM, FOS_PICKFOLDERS,
                    SIGDN_FILESYSPATH,
                },
                WindowsAndMessaging::{
                    MessageBoxW, IDNO, IDYES, MB_ICONWARNING, MB_SETFOREGROUND, MB_YESNOCANCEL,
                },
            },
        },
    };

    pub enum Answer {
        Retry,
        UseDefault,
        Close,
    }

    pub fn ask_about_missing(folder: &Path) -> Answer {
        let text = HSTRING::from(format!(
            "Não encontrei a pasta dos seus projetos:\n{}\n\n\
             Se ela fica em um pendrive ou HD externo, conecte-o.\n\n\
             Sim: procurar de novo\n\
             Não: voltar para a pasta padrão do Capicorte\n\
             Cancelar: fechar",
            folder.display()
        ));
        // SAFETY: the texts outlive the call
        let answer = unsafe {
            MessageBoxW(
                None,
                &text,
                w!("Capicorte"),
                MB_YESNOCANCEL | MB_ICONWARNING | MB_SETFOREGROUND,
            )
        };
        match answer {
            IDYES => Answer::Retry,
            IDNO => Answer::UseDefault,
            _ => Answer::Close,
        }
    }

    pub fn pick_folder(
        window: &tauri::WebviewWindow,
        title: &str,
    ) -> Result<Option<PathBuf>, String> {
        let owner = window.hwnd().map_err(super::failed)?.0 as isize;
        let title = HSTRING::from(title);
        // The dialog needs a thread of its own kind
        std::thread::spawn(move || {
            // SAFETY: what is used here stays in this thread, and the objects
            // are gone before CoUninitialize
            unsafe {
                CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
                let result = show(HWND(owner as _), &title);
                CoUninitialize();
                result
            }
        })
        .join()
        .map_err(|_| "the dialog failed")?
        .map_err(super::failed)
    }

    unsafe fn show(owner: HWND, title: &HSTRING) -> windows::core::Result<Option<PathBuf>> {
        let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
        dialog.SetOptions(FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM)?;
        dialog.SetTitle(title)?;
        if let Err(error) = dialog.Show(Some(owner)) {
            return match error.code() == ERROR_CANCELLED.to_hresult() {
                true => Ok(None),
                false => Err(error),
            };
        }
        let name = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
        let path = name.to_string();
        CoTaskMemFree(Some(name.0 as _));
        Ok(Some(path?.into()))
    }
}

/// The page does not offer this on Linux yet.
#[cfg(not(windows))]
mod system {
    use std::path::{Path, PathBuf};

    #[allow(dead_code)]
    pub enum Answer {
        Retry,
        UseDefault,
        Close,
    }

    pub fn ask_about_missing(_folder: &Path) -> Answer {
        Answer::Close
    }

    pub fn pick_folder(
        _window: &tauri::WebviewWindow,
        _title: &str,
    ) -> Result<Option<PathBuf>, String> {
        Err("not available".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temporary(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("capicorte-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        fs::create_dir_all(&folder).unwrap();
        folder
    }

    fn write(path: PathBuf, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    #[test]
    fn the_old_folder_gets_the_new_name() {
        let base = temporary("rename");
        let (new, old) = (base.join(FOLDER), base.join(OLD_FOLDER));
        assert_eq!(folder_in(&base), new);
        rename_old_folder(&base, Duration::ZERO).unwrap();
        assert!(!new.exists());

        write(old.join(PROFILE).join("project"), "mine");
        fs::create_dir(&new).unwrap();
        assert_eq!(folder_in(&base), old);
        let settings = Settings {
            projects: Some(old.join("x")),
            previous: vec![old.clone(), base.join("other")],
            ..Default::default()
        };
        rename_old_folder(&base, Duration::ZERO).unwrap();
        assert!(!old.exists());
        assert_eq!(folder_in(&base), new);
        assert_eq!(fs::read_to_string(new.join(PROFILE).join("project")).unwrap(), "mine");
        let settings = settings.with_new_name(&base);
        assert_eq!(settings.projects, Some(new.join("x")));
        assert_eq!(settings.previous, [new.clone(), base.join("other")]);

        // An old version that is opened again does not hide the projects
        write(old.join(PROFILE).join("project"), "empty");
        rename_old_folder(&base, Duration::ZERO).unwrap();
        assert_eq!(folder_in(&base), new);
        assert_eq!(fs::read_to_string(new.join(PROFILE).join("project")).unwrap(), "mine");
        fs::remove_dir_all(base).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn a_folder_in_use_keeps_working_with_its_old_name() {
        let base = temporary("rename-busy");
        let old = base.join(OLD_FOLDER);
        write(old.join(PROFILE).join("project"), "mine");
        let open = fs::File::open(old.join(PROFILE).join("project")).unwrap();
        assert!(rename_old_folder(&base, Duration::ZERO).is_err());
        assert_eq!(folder_in(&base), old);
        drop(open);
        rename_old_folder(&base, Duration::ZERO).unwrap();
        assert_eq!(folder_in(&base), base.join(FOLDER));
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn copies_everything_but_the_caches_and_keeps_both_sides() {
        let root = temporary("move");
        let (from, to) = (root.join("a"), root.join("b").join(PROJECTS_FOLDER));
        let profile = from.join(PROFILE);
        write(profile.join("Local State"), "state");
        write(profile.join("Default/Cache/x"), "cache");
        write(profile.join("Default/IndexedDB/app/1.ldb"), "project");
        write(profile.join("Default/File System/000/Cache/v"), "media");
        write(to.join(PROFILE).join("other"), "already here");

        let next = Move { to: Some(to.clone()), use_existing: false };
        let mut last = (0, 0);
        run_move(&Some(from.clone()), &next, |done, total| last = (done, total)).unwrap();

        let read = |path: PathBuf| fs::read_to_string(path).unwrap();
        let moved = to.join(PROFILE);
        assert_eq!(last, (17, 17));
        assert_eq!(read(moved.join("Default/IndexedDB/app/1.ldb")), "project");
        assert_eq!(read(moved.join("Default/File System/000/Cache/v")), "media");
        assert!(!moved.join("Default/Cache").exists());
        assert!(!moved.join("other").exists());
        assert_eq!(read(to.join("EBWebView antigo 1/other")), "already here");
        assert_eq!(read(profile.join("Default/IndexedDB/app/1.ldb")), "project");
        assert!(!to.join(UNFINISHED).exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_failed_move_changes_nothing() {
        let root = temporary("fail");
        let to = root.join("b");
        write(to.join(PROFILE).join("other"), "already here");
        let next = Move { to: Some(to.clone()), use_existing: false };
        assert!(run_move(&Some(root.join("missing")), &next, |_, _| {}).is_err());
        assert!(to.join(PROFILE).join("other").exists());
        assert!(!to.join(UNFINISHED).exists());

        let next = Move { to: Some(root.join("empty")), use_existing: true };
        assert!(run_move(&Some(to), &next, |_, _| {}).is_err());
        fs::remove_dir_all(root).unwrap();
    }
}
