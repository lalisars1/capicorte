//! Lets an AI on this computer edit the open project, through the Model
//! Context Protocol.
//!
//! The AI's program runs `Capicorte --mcp` (see `bridge.rs`), which passes each
//! call to the open window over a local connection. The window does the work,
//! with the same commands as the buttons, so the user sees and can undo it.
//!
//! Off until the user turns it on. Only programs that can read the user's own
//! files know the key of the connection, and only media files of the folders
//! that the user chose can be read.

pub mod bridge;

use std::{
    collections::HashMap,
    fs,
    io::{self, BufRead, BufReader, Read, Seek, SeekFrom, Write},
    net::{Ipv4Addr, Shutdown, TcpListener, TcpStream},
    path::{Component, Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
    time::{Duration, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{
    ipc::{Channel, Response},
    AppHandle, Manager, State,
};

const SETTINGS_FILE: &str = "mcp.json";
const SESSION_FILE: &str = "mcp-session.json";
const MAX_CHUNK_BYTES: u64 = 16 * 1024 * 1024;
const MAX_LINE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_CLIENTS: usize = 8;
const MAX_LISTED_FILES: usize = 300;
const MAX_FOLDER_DEPTH: usize = 4;
const KEY_WAIT: Duration = Duration::from_secs(5);
const CALL_WAIT: Duration = Duration::from_secs(600);

const EXTENSIONS: [&str; 22] = [
    "mp4", "m4v", "webm", "mov", "mkv", "avi", "mp3", "wav", "m4a", "aac", "ogg", "opus", "flac",
    "png", "jpg", "jpeg", "webp", "gif", "bmp", "svg", "avif", "ico",
];

type Result<T> = std::result::Result<T, String>;

fn failed(error: impl std::fmt::Display) -> String {
    error.to_string()
}

/// The answer to a call that did not reach a tool.
fn failure(text: &str) -> Value {
    json!({ "content": [{ "type": "text", "text": text }], "isError": true })
}

/// Found without a window, because the bridge has none. Next to the browser
/// profile, also when that one is moved.
fn data_folder() -> Option<PathBuf> {
    let variable = |name| std::env::var_os(name).filter(|value| !value.is_empty());
    if let Some(path) = variable("WEBVIEW2_USER_DATA_FOLDER") {
        return Some(path.into());
    }
    #[cfg(windows)]
    let base = variable("LOCALAPPDATA").map(PathBuf::from).or_else(|| {
        variable("USERPROFILE").map(|home| PathBuf::from(home).join("AppData").join("Local"))
    });
    #[cfg(not(windows))]
    let base = variable("XDG_DATA_HOME")
        .map(PathBuf::from)
        .or_else(|| variable("HOME").map(|home| PathBuf::from(home).join(".local").join("share")));
    Some(base?.join("local.opencut.classic"))
}

fn data_file(name: &str) -> Result<PathBuf> {
    let folder = data_folder().ok_or("no data folder")?;
    fs::create_dir_all(&folder).map_err(failed)?;
    Ok(folder.join(name))
}

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Settings {
    enabled: bool,
    folders: Vec<PathBuf>,
}

impl Settings {
    fn load() -> Self {
        data_file(SETTINGS_FILE)
            .ok()
            .and_then(|path| fs::read(path).ok())
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    fn save(&self) -> Result<()> {
        let bytes = serde_json::to_vec_pretty(self).map_err(failed)?;
        fs::write(data_file(SETTINGS_FILE)?, bytes).map_err(failed)
    }
}

/// Where the open window listens, and the key it asks for.
#[derive(Serialize, Deserialize)]
struct Session {
    port: u16,
    token: String,
}

fn write_private(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let _ = fs::remove_file(path);
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    // On Windows the folder already belongs to the user alone
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(path)?.write_all(bytes)
}

fn is_same(left: &str, right: &str) -> bool {
    left.len() == right.len()
        && left
            .bytes()
            .zip(right.bytes())
            .fold(0, |difference, (a, b)| difference | (a ^ b))
            == 0
}

/// One message per line. `None` once the other side is gone or says too much.
fn read_message(reader: &mut BufReader<TcpStream>, max_bytes: u64) -> Option<Value> {
    let mut line = Vec::new();
    reader.take(max_bytes).read_until(b'\n', &mut line).ok()?;
    if line.last() != Some(&b'\n') {
        return None;
    }
    serde_json::from_slice(&line).ok()
}

fn write_message(mut stream: &TcpStream, message: &Value) -> io::Result<()> {
    let mut line = serde_json::to_vec(message)?;
    line.push(b'\n');
    stream.write_all(&line)
}

/// What the window receives.
#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Message {
    Call {
        id: u64,
        tool: String,
        arguments: Value,
    },
    Clients {
        names: Vec<String>,
    },
}

struct Client {
    id: u64,
    name: String,
    stream: TcpStream,
}

struct Running {
    session: Session,
    has_stopped: Arc<AtomicBool>,
}

#[derive(Default)]
struct Shared {
    window: Mutex<Option<Channel<Message>>>,
    calls: Mutex<HashMap<u64, mpsc::Sender<Value>>>,
    clients: Mutex<Vec<Client>>,
    running: Mutex<Option<Running>>,
    last_id: AtomicU64,
}

#[derive(Default)]
pub struct Mcp(Arc<Shared>);

impl Shared {
    fn next_id(&self) -> u64 {
        self.last_id.fetch_add(1, Ordering::Relaxed) + 1
    }

    fn send(&self, message: Message) -> bool {
        let Ok(window) = self.window.lock() else {
            return false;
        };
        window
            .as_ref()
            .is_some_and(|window| window.send(message).is_ok())
    }

    fn client_names(&self) -> Vec<String> {
        self.clients
            .lock()
            .map(|clients| clients.iter().map(|client| client.name.clone()).collect())
            .unwrap_or_default()
    }

    fn announce_clients(&self) {
        self.send(Message::Clients {
            names: self.client_names(),
        });
    }

    fn call(&self, tool: String, arguments: Value) -> Value {
        let id = self.next_id();
        let (sender, receiver) = mpsc::channel();
        match self.calls.lock() {
            Ok(mut calls) => calls.insert(id, sender),
            Err(error) => return failure(&failed(error)),
        };
        let was_sent = self.send(Message::Call {
            id,
            tool,
            arguments,
        });
        let answer = if was_sent {
            receiver.recv_timeout(CALL_WAIT)
        } else {
            return failure("O Capicorte ainda está abrindo. Tente de novo em alguns segundos.");
        };
        if let Ok(mut calls) = self.calls.lock() {
            calls.remove(&id);
        }
        answer.unwrap_or_else(|error| {
            failure(match error {
                mpsc::RecvTimeoutError::Timeout => {
                    "O Capicorte demorou demais para responder. Veja o projeto antes de repetir."
                }
                mpsc::RecvTimeoutError::Disconnected => {
                    "O Capicorte foi recarregado no meio do pedido. Veja o projeto antes de repetir."
                }
            })
        })
    }

    fn serve(&self, stream: TcpStream, token: &str, has_stopped: &AtomicBool) -> Option<()> {
        let mut reader = BufReader::new(stream.try_clone().ok()?);
        // On the one that reads: Windows keeps a limit for each copy
        reader.get_ref().set_read_timeout(Some(KEY_WAIT)).ok()?;
        let hello = read_message(&mut reader, 4096)?;
        if !is_same(hello["token"].as_str()?, token) {
            return None;
        }
        reader.get_ref().set_read_timeout(None).ok()?;
        let name: String = hello["client"]
            .as_str()
            .unwrap_or("")
            .chars()
            .filter(|c| !c.is_control())
            .take(40)
            .collect();

        let id = self.next_id();
        {
            let mut clients = self.clients.lock().ok()?;
            // Checked with the list in hand, which is also how it is emptied
            if has_stopped.load(Ordering::SeqCst) || clients.len() >= MAX_CLIENTS {
                return None;
            }
            clients.push(Client {
                id,
                name: if name.trim().is_empty() { "IA".into() } else { name },
                stream: stream.try_clone().ok()?,
            });
        }
        self.announce_clients();
        let _ = write_message(&stream, &json!({ "ok": true }));
        while let Some(mut call) = read_message(&mut reader, MAX_LINE_BYTES) {
            if has_stopped.load(Ordering::SeqCst) {
                break;
            }
            let tool = call["tool"].as_str().unwrap_or("").to_string();
            let answer = self.call(tool, call["arguments"].take());
            if write_message(&stream, &answer).is_err() {
                break;
            }
        }
        if let Ok(mut clients) = self.clients.lock() {
            clients.retain(|client| client.id != id);
        }
        self.announce_clients();
        Some(())
    }

    fn start(self: &Arc<Self>) -> Result<()> {
        let mut running = self.running.lock().map_err(failed)?;
        if running.is_some() {
            return Ok(());
        }
        let mut key = [0; 32];
        getrandom::fill(&mut key).map_err(failed)?;
        let token: String = key.iter().map(|byte| format!("{byte:02x}")).collect();
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(failed)?;
        let session = Session {
            port: listener.local_addr().map_err(failed)?.port(),
            token: token.clone(),
        };
        let bytes = serde_json::to_vec(&session).map_err(failed)?;
        write_private(&data_file(SESSION_FILE)?, &bytes).map_err(failed)?;

        let has_stopped = Arc::new(AtomicBool::new(false));
        *running = Some(Running {
            session,
            has_stopped: has_stopped.clone(),
        });
        let shared = self.clone();
        thread::spawn(move || {
            for stream in listener.incoming() {
                if has_stopped.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(stream) = stream else { continue };
                let (shared, token) = (shared.clone(), token.clone());
                let has_stopped = has_stopped.clone();
                thread::spawn(move || shared.serve(stream, &token, &has_stopped));
            }
        });
        Ok(())
    }

    /// Also ends the connections that are open.
    fn stop(&self) -> Result<()> {
        let Some(running) = self.running.lock().map_err(failed)?.take() else {
            return Ok(());
        };
        running.has_stopped.store(true, Ordering::SeqCst);
        // Not left to their threads, which Windows may only wake up later
        for client in self.clients.lock().map_err(failed)?.drain(..) {
            let _ = client.stream.shutdown(Shutdown::Both);
        }
        self.announce_clients();
        // Wakes the listener up, so that it can end
        let _ = TcpStream::connect((Ipv4Addr::LOCALHOST, running.session.port));
        // Another window of the app may have written its own since
        let path = data_file(SESSION_FILE)?;
        if bridge::read_session().is_some_and(|saved| saved.token == running.session.token) {
            let _ = fs::remove_file(path);
        }
        Ok(())
    }
}

/// Called when the app opens.
pub fn start_if_enabled(app: &AppHandle) {
    if Settings::load().enabled {
        if let Err(error) = app.state::<Mcp>().0.start() {
            eprintln!("could not start the MCP connection: {error}");
        }
    }
}

/// Called when the app closes.
pub fn stop(app: &AppHandle) {
    let _ = app.state::<Mcp>().0.stop();
}

/// Without the prefix that Windows adds to the real path of a file.
fn plain(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with("UNC") => PathBuf::from(rest),
        _ => path.to_path_buf(),
    }
}

/// Just opening a path of another computer would already send it who the user
/// is, so those are refused before the system sees them.
fn is_local(path: &Path) -> bool {
    #[cfg(windows)]
    return path.is_absolute()
        && matches!(
            path.components().next(),
            Some(Component::Prefix(prefix)) if matches!(prefix.kind(), std::path::Prefix::Disk(_))
        );
    #[cfg(not(windows))]
    return matches!(path.components().next(), Some(Component::RootDir));
}

fn is_media(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| EXTENSIONS.contains(&extension.to_lowercase().as_str()))
}

/// The real path, after every link, if it is inside one of the folders.
fn inside(path: &Path, folders: &[PathBuf]) -> Option<PathBuf> {
    if !is_local(path) {
        return None;
    }
    let real = fs::canonicalize(path).ok()?;
    folders
        .iter()
        .filter_map(|folder| fs::canonicalize(folder).ok())
        .any(|folder| real.starts_with(folder))
        .then_some(real)
}

#[derive(Serialize)]
pub struct Suggestion {
    name: &'static str,
    path: PathBuf,
}

#[derive(Serialize)]
pub struct Status {
    enabled: bool,
    folders: Vec<PathBuf>,
    suggestions: Vec<Suggestion>,
    executable: PathBuf,
    clients: Vec<String>,
}

#[tauri::command(async)]
pub fn mcp_status(app: AppHandle, mcp: State<Mcp>) -> Result<Status> {
    let settings = Settings::load();
    let path = app.path();
    let suggestions = [
        ("Vídeos", path.video_dir()),
        ("Imagens", path.picture_dir()),
        ("Músicas", path.audio_dir()),
        ("Downloads", path.download_dir()),
    ];
    Ok(Status {
        enabled: mcp.0.running.lock().map_err(failed)?.is_some(),
        folders: settings.folders,
        suggestions: suggestions
            .into_iter()
            .filter_map(|(name, path)| {
                let path = plain(&fs::canonicalize(path.ok()?).ok()?);
                Some(Suggestion { name, path })
            })
            .collect(),
        executable: std::env::current_exe().map_err(failed)?,
        clients: mcp.0.client_names(),
    })
}

/// The window takes the calls from now on, also after it was reloaded.
#[tauri::command(async)]
pub fn mcp_listen(mcp: State<Mcp>, channel: Channel<Message>) -> Result<()> {
    *mcp.0.window.lock().map_err(failed)? = Some(channel);
    // Nobody is left to answer these
    mcp.0.calls.lock().map_err(failed)?.clear();
    mcp.0.announce_clients();
    Ok(())
}

#[tauri::command(async)]
pub fn mcp_answer(mcp: State<Mcp>, id: u64, answer: Value) -> Result<()> {
    if let Some(call) = mcp.0.calls.lock().map_err(failed)?.remove(&id) {
        let _ = call.send(answer);
    }
    Ok(())
}

#[tauri::command(async)]
pub fn mcp_enable(mcp: State<Mcp>, enabled: bool) -> Result<()> {
    if enabled {
        mcp.0.start()?;
    } else {
        mcp.0.stop()?;
    }
    Settings {
        enabled,
        ..Settings::load()
    }
    .save()
}

/// Errors are codes that the page turns into text.
#[tauri::command(async)]
pub fn mcp_allow_folder(path: PathBuf) -> Result<()> {
    if !is_local(&path) {
        return Err("not-local".into());
    }
    let real = plain(&fs::canonicalize(&path).map_err(|_| "missing")?);
    if !real.is_dir() {
        return Err("missing".into());
    }
    if !is_local(&real) {
        return Err("not-local".into());
    }
    if real.parent().is_none() {
        return Err("whole-disk".into());
    }
    let mut settings = Settings::load();
    if !settings.folders.contains(&real) {
        settings.folders.push(real);
    }
    settings.save()
}

#[tauri::command(async)]
pub fn mcp_forget_folder(path: PathBuf) -> Result<()> {
    let mut settings = Settings::load();
    settings.folders.retain(|folder| *folder != path);
    settings.save()
}

#[derive(Serialize)]
pub struct FoundFile {
    path: PathBuf,
    size: u64,
    #[serde(skip)]
    modified: u64,
}

/// Does not follow links, which could lead out of the folder.
fn find_files(folder: &Path, search: &str, depth: usize, found: &mut Vec<FoundFile>) {
    let Ok(entries) = fs::read_dir(folder) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(kind) = entry.file_type() else { continue };
        let path = entry.path();
        if kind.is_dir() && depth > 0 {
            find_files(&path, search, depth - 1, found);
        }
        let name = entry.file_name().to_string_lossy().to_lowercase();
        if !kind.is_file() || !is_media(&path) || !name.contains(search) {
            continue;
        }
        let Ok(details) = entry.metadata() else { continue };
        found.push(FoundFile {
            path: plain(&path),
            size: details.len(),
            modified: details
                .modified()
                .ok()
                .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                .map_or(0, |time| time.as_secs()),
        });
    }
}

/// Media of the allowed folders, or of one folder inside them, newest first.
#[tauri::command(async)]
pub fn mcp_files(folder: Option<PathBuf>, search: String) -> Result<Vec<FoundFile>> {
    let allowed = Settings::load().folders;
    let folders = match folder {
        Some(folder) => vec![inside(&folder, &allowed).ok_or("not-allowed")?],
        None => allowed,
    };
    let mut found = Vec::new();
    for folder in folders {
        find_files(&folder, &search.to_lowercase(), MAX_FOLDER_DEPTH, &mut found);
    }
    found.sort_by(|a, b| b.modified.cmp(&a.modified).then(a.path.cmp(&b.path)));
    found.dedup_by(|a, b| a.path == b.path);
    found.truncate(MAX_LISTED_FILES);
    Ok(found)
}

/// Hands a file to the page, in parts. An empty part is the end.
#[tauri::command(async)]
pub fn mcp_read(path: PathBuf, offset: u64) -> Result<Response> {
    let real = inside(&path, &Settings::load().folders).ok_or("not-allowed")?;
    if !is_media(&real) {
        return Err("not-media".into());
    }
    let mut file = fs::File::open(real).map_err(failed)?;
    file.seek(SeekFrom::Start(offset)).map_err(failed)?;
    let mut bytes = Vec::new();
    file.take(MAX_CHUNK_BYTES)
        .read_to_end(&mut bytes)
        .map_err(failed)?;
    Ok(Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_reads_inside_the_folders() {
        let base = std::env::temp_dir().join(format!("capicorte-mcp-{}", std::process::id()));
        let (open, closed) = (base.join("a"), base.join("ab"));
        fs::create_dir_all(open.join("sub")).unwrap();
        fs::create_dir_all(&closed).unwrap();
        fs::write(open.join("sub").join("x.mp4"), "x").unwrap();
        fs::write(open.join("note.txt"), "x").unwrap();
        fs::write(closed.join("y.mp4"), "y").unwrap();
        let folders = [open.clone()];

        assert!(inside(&open.join("sub").join("x.mp4"), &folders).is_some());
        assert!(inside(&closed.join("y.mp4"), &folders).is_none());
        assert!(inside(&open.join("..").join("ab").join("y.mp4"), &folders).is_none());
        assert!(inside(Path::new("sub/x.mp4"), &folders).is_none());
        assert!(inside(&open.join("sub").join("x.mp4"), &[]).is_none());

        let mut found = Vec::new();
        find_files(&open, "", 4, &mut found);
        assert_eq!(found.len(), 1);
        found.clear();
        find_files(&open, "nada", 4, &mut found);
        assert!(found.is_empty());
        fs::remove_dir_all(base).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn refuses_other_computers() {
        for path in [
            r"\\server\share\x.mp4",
            "//server/share/x.mp4",
            r"\\?\UNC\server\share\x.mp4",
            r"\\.\pipe\x",
            r"\Windows\x.mp4",
            "C:x.mp4",
            "x.mp4",
        ] {
            assert!(!is_local(Path::new(path)), "{path}");
        }
        assert!(is_local(Path::new(r"C:\Videos\x.mp4")));
        assert!(is_local(Path::new("C:/Videos/x.mp4")));
    }

    #[test]
    fn knows_media_and_keys() {
        assert!(is_media(Path::new("a.MP4")));
        assert!(!is_media(Path::new("a.mp4.exe")));
        assert!(!is_media(Path::new("mp4")));
        assert!(is_same("abc", "abc"));
        assert!(!is_same("abc", "abd"));
        assert!(!is_same("abc", "ab"));
    }
}
