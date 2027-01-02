//! Saves exported videos in "Videos\Capicorte", or where the user wants them.
//!
//! Not in the documents, which OneDrive often copies to the cloud.
//!
//! The page sends the video in parts and never chooses a path, only a name.

use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
};

use tauri::{
    ipc::{InvokeBody, Request},
    AppHandle, Manager, State,
};

use crate::folders;

const FOLDER: &str = "Capicorte";
const EXTENSIONS: [&str; 2] = ["mp4", "webm"];
const MAX_NAME_CHARS: usize = 120;

type Result<T> = std::result::Result<T, String>;

fn failed(error: impl std::fmt::Display) -> String {
    error.to_string()
}

struct Unfinished {
    file: fs::File,
    part: PathBuf,
    name: String,
    extension: String,
}

#[derive(Default)]
pub struct Exports {
    unfinished: Mutex<Option<Unfinished>>,
    last_saved: Mutex<Option<PathBuf>>,
}

/// A Linux system may not say where the videos are.
fn videos(app: &AppHandle) -> Result<PathBuf> {
    let path = app.path();
    path.video_dir()
        .or_else(|_| path.home_dir().map(|home| home.join("Videos")))
        .map_err(failed)
}

/// The folder can be replaced, so that tests leave the real one alone.
fn folder(app: &AppHandle) -> Result<PathBuf> {
    let folder = match std::env::var_os("CAPICORTE_EXPORTS_DIR") {
        Some(path) => PathBuf::from(path),
        None => match folders::exports_folder() {
            Some(path) => path,
            None => videos(app)?.join(FOLDER),
        },
    };
    fs::create_dir_all(&folder).map_err(failed)?;
    Ok(folder)
}

/// Turns the name of a project into one that Windows accepts.
fn file_name(name: &str) -> String {
    let clean: String = name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '-',
            c if c.is_control() => ' ',
            c => c,
        })
        .take(MAX_NAME_CHARS)
        .collect();
    let clean = clean.trim_matches([' ', '.']);
    let device = clean.split('.').next().unwrap_or("").trim_end().to_uppercase();
    let is_reserved = matches!(device.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (device.len() == 4
            && (device.starts_with("COM") || device.starts_with("LPT"))
            && device.ends_with(|c: char| c.is_ascii_digit()));
    match clean {
        "" => "Vídeo".into(),
        _ if is_reserved => format!("_{clean}"),
        _ => clean.into(),
    }
}

/// "Name.mp4", or "Name (2).mp4" when that one is taken.
fn free_path(folder: &Path, name: &str, extension: &str) -> PathBuf {
    let first = folder.join(format!("{name}.{extension}"));
    if !first.exists() {
        return first;
    }
    (2..)
        .map(|n| folder.join(format!("{name} ({n}).{extension}")))
        .find(|path| !path.exists())
        .expect("the numbers do not run out")
}

#[tauri::command(async)]
pub fn export_start(
    app: AppHandle,
    exports: State<Exports>,
    name: String,
    extension: String,
) -> Result<()> {
    if !EXTENSIONS.contains(&extension.as_str()) {
        return Err("unknown kind of file".into());
    }
    let mut slot = exports.unfinished.lock().map_err(failed)?;
    if slot.is_some() {
        return Err("busy".into());
    }
    let name = file_name(&name);
    let part = free_path(&folder(&app)?, &name, "part");
    *slot = Some(Unfinished {
        file: fs::File::create(&part).map_err(failed)?,
        part,
        name,
        extension,
    });
    Ok(())
}

#[tauri::command(async)]
pub fn export_write(exports: State<Exports>, request: Request) -> Result<()> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected bytes".into());
    };
    let mut slot = exports.unfinished.lock().map_err(failed)?;
    let unfinished = slot.as_mut().ok_or("nothing was started")?;
    unfinished.file.write_all(bytes).map_err(failed)
}

/// The video only gets its real name once it is complete. Returns that name.
#[tauri::command(async)]
pub fn export_finish(exports: State<Exports>) -> Result<String> {
    let Unfinished {
        file,
        part,
        name,
        extension,
    } = exports
        .unfinished
        .lock()
        .map_err(failed)?
        .take()
        .ok_or("nothing was started")?;
    let folder = part.parent().ok_or("no folder")?;
    let path = free_path(folder, &name, &extension);
    let result = file.sync_all().and_then(|()| {
        drop(file);
        fs::rename(&part, &path)
    });
    if let Err(error) = result {
        let _ = fs::remove_file(&part);
        return Err(failed(error));
    }
    let saved = path.file_name().unwrap_or_default().to_string_lossy().into();
    *exports.last_saved.lock().map_err(failed)? = Some(path);
    Ok(saved)
}

#[tauri::command(async)]
pub fn export_cancel(exports: State<Exports>) -> Result<()> {
    if let Some(Unfinished { file, part, .. }) = exports.unfinished.lock().map_err(failed)?.take() {
        drop(file);
        fs::remove_file(part).map_err(failed)?;
    }
    Ok(())
}

#[cfg(windows)]
fn show(path: &Path, folder: &Path) -> Command {
    use std::os::windows::process::CommandExt;
    let mut explorer = Command::new("explorer.exe");
    if path.exists() {
        // A file name cannot have quotes, so it cannot leave these
        explorer.raw_arg(format!("/select,\"{}\"", path.display()));
    } else {
        explorer.arg(folder);
    }
    explorer
}

/// File managers differ in how they select a file, so this only opens the folder.
#[cfg(target_os = "linux")]
fn show(_path: &Path, folder: &Path) -> Command {
    let mut opener = Command::new("xdg-open");
    opener.arg(folder);
    opener
}

/// Opens the folder of the last saved video.
#[tauri::command(async)]
pub fn export_show(exports: State<Exports>) -> Result<()> {
    let path = exports.last_saved.lock().map_err(failed)?.clone();
    let path = path.ok_or("nothing was saved")?;
    let folder = path.parent().ok_or("no folder")?;
    let mut child = show(&path, folder).spawn().map_err(failed)?;
    // Linux keeps an ended process around until somebody asks how it went
    std::thread::spawn(move || child.wait());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn makes_names_that_windows_accepts() {
        assert_eq!(file_name("Férias: praia / 2026?"), "Férias- praia - 2026-");
        assert_eq!(file_name("..\\..\\fora"), "-..-fora");
        assert_eq!(file_name(" .. "), "Vídeo");
        assert_eq!(file_name("con"), "_con");
        assert_eq!(file_name("LPT1.final"), "_LPT1.final");
        assert_eq!(file_name("Conto"), "Conto");
        assert_eq!(file_name(&"á".repeat(500)).chars().count(), MAX_NAME_CHARS);
    }

    #[test]
    fn never_reuses_a_name() {
        let folder = std::env::temp_dir().join(format!("capicorte-test-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let mut names = Vec::new();
        for _ in 0..3 {
            let path = free_path(&folder, "Novo projeto", "mp4");
            fs::write(&path, "x").unwrap();
            names.push(path.file_name().unwrap().to_string_lossy().into_owned());
        }
        fs::remove_dir_all(&folder).unwrap();
        assert_eq!(
            names,
            ["Novo projeto.mp4", "Novo projeto (2).mp4", "Novo projeto (3).mp4"]
        );
    }
}
