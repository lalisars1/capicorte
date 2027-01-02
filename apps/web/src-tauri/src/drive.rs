//! The Google Drive of the user.
//!
//! The login happens in the browser of the system and comes back to a port of
//! this computer. The page never sees the keys: it asks for what it wants and
//! this adds them. The app can only see the files that it made itself.

use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader, Write},
    net::{Ipv4Addr, TcpListener, TcpStream},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Mutex,
    },
    thread,
    time::{Duration, Instant},
};

use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    State, Url,
};
use ureq::{
    tls::{RootCerts, TlsConfig, TlsProvider},
    Agent, Body,
};

use crate::folders::data_folder;

/// Made by the owner of the app at Google, see build.rs. Programs that run on
/// the computer of the user cannot keep this secret, and Google knows that.
const CLIENT: Option<(&str, &str)> = match (
    option_env!("CAPICORTE_GOOGLE_ID"),
    option_env!("CAPICORTE_GOOGLE_SECRET"),
) {
    (Some(id), Some(secret)) => Some((id, secret)),
    _ => None,
};
/// Only the files that the app makes, or that the user opens with it.
const SCOPE: &str = "https://www.googleapis.com/auth/drive.file";
const LOGIN_FILE: &str = "google-drive.dat";
const TEST_LOGIN_FILE: &str = "google-drive-test.dat";
const CONNECTED: &str = "Pronto! Volte para o Capicorte.";
const NOT_CONNECTED: &str = "O Google Drive não foi conectado. Volte para o Capicorte.";
const LOGIN_WAIT: Duration = Duration::from_secs(300);
const REQUEST_WAIT: Duration = Duration::from_secs(600);
const MAX_ATTEMPTS: u32 = 5;
const MAX_JSON_BYTES: u64 = 64 * 1024 * 1024;
const MAX_CHUNK_BYTES: u64 = 16 * 1024 * 1024;
const FILE_FIELDS: &str = "id,name,size,md5Checksum,modifiedTime,parents,appProperties";

/// The page tells the codes apart: "network", "signed-out", "full",
/// "cancelled", "denied", "missing" and "failed: ...".
type Result<T> = std::result::Result<T, String>;
type Reply = ureq::http::Response<Body>;

fn failed(error: impl std::fmt::Display) -> String {
    format!("failed: {error}")
}

/// Tests replace Google with a program on this same computer.
fn test_server() -> Option<String> {
    std::env::var("CAPICORTE_GOOGLE_TEST")
        .ok()
        .filter(|url| url.starts_with("http://127.0.0.1:"))
}

fn client() -> Option<(&'static str, &'static str)> {
    test_server().map(|_| ("test", "test")).or(CLIENT)
}

fn address(host: &str, path: &str) -> String {
    match test_server() {
        Some(server) => format!("{server}{path}"),
        None => format!("https://{host}{path}"),
    }
}

fn agent() -> Agent {
    Agent::config_builder()
        .timeout_global(Some(REQUEST_WAIT))
        .timeout_connect(Some(Duration::from_secs(20)))
        // What went wrong is in the body
        .http_status_as_error(false)
        // Google answers 308 to each part of a file, which is not a redirect
        .max_redirects(0)
        .max_redirects_will_error(false)
        .tls_config(
            TlsConfig::builder()
                .provider(TlsProvider::NativeTls)
                .root_certs(RootCerts::PlatformVerifier)
                .build(),
        )
        .build()
        .into()
}

fn read_json(reply: &mut Reply) -> Result<Value> {
    let bytes = reply
        .body_mut()
        .with_config()
        .limit(MAX_JSON_BYTES)
        .read_to_vec()
        .map_err(|_| "network")?;
    Ok(serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

fn to_error(reply: &mut Reply) -> String {
    let status = reply.status().as_u16();
    let body = read_json(reply).unwrap_or_default();
    let reason = body["error"]["errors"][0]["reason"].as_str().unwrap_or("");
    match (status, reason) {
        (_, "storageQuotaExceeded") => "full".into(),
        (404 | 410, _) => "missing".into(),
        (401, _) => "signed-out".into(),
        (429 | 500..=599, _) | (_, "rateLimitExceeded" | "userRateLimitExceeded") => {
            "network".into()
        }
        _ => format!("failed: Google answered {status} {reason}"),
    }
}

struct Access {
    token: String,
    until: Instant,
}

struct Upload {
    url: String,
    size: u64,
    sent: u64,
}

#[derive(Default)]
pub struct Drive {
    access: Mutex<Option<Access>>,
    uploads: Mutex<HashMap<u64, Upload>>,
    last_upload: AtomicU64,
    is_connecting: AtomicBool,
    is_cancelled: AtomicBool,
}

/// A test never gets to see the login of the user.
fn login_path() -> Option<PathBuf> {
    let name = match test_server() {
        Some(_) => TEST_LOGIN_FILE,
        None => LOGIN_FILE,
    };
    Some(data_folder()?.join(name))
}

fn save_login(refresh_token: &str) -> Result<()> {
    let path = login_path().ok_or("failed: no data folder")?;
    if let Some(folder) = path.parent() {
        fs::create_dir_all(folder).map_err(failed)?;
    }
    let bytes = system::protect(refresh_token.as_bytes())?;
    crate::mcp::write_private(&path, &bytes).map_err(failed)
}

fn load_login() -> Option<String> {
    let bytes = fs::read(login_path()?).ok()?;
    String::from_utf8(system::unprotect(&bytes).ok()?).ok()
}

impl Drive {
    fn forget(&self) {
        if let Ok(mut access) = self.access.lock() {
            *access = None;
        }
        if let Some(path) = login_path() {
            let _ = fs::remove_file(path);
        }
    }

    /// Asks Google for keys, and keeps them.
    fn fetch_keys(&self, form: &[(&str, &str)]) -> Result<(String, Value)> {
        let (id, secret) = client().ok_or("failed: no client")?;
        let form = form
            .iter()
            .copied()
            .chain([("client_id", id), ("client_secret", secret)]);
        let mut reply = agent()
            .post(address("oauth2.googleapis.com", "/token"))
            .send_form(form)
            .map_err(|_| "network")?;
        let status = reply.status().as_u16();
        let body = read_json(&mut reply)?;
        let Some(token) = body["access_token"].as_str().filter(|_| status == 200) else {
            return Err(match (status, body["error"].as_str()) {
                // The user took the permission back, or it is too old
                (_, Some("invalid_grant")) => "signed-out".into(),
                (429 | 500..=599, _) => "network".into(),
                (_, error) => format!("failed: login answered {status} {}", error.unwrap_or("")),
            });
        };
        let seconds = body["expires_in"].as_u64().unwrap_or(3600);
        *self.access.lock().map_err(failed)? = Some(Access {
            token: token.into(),
            until: Instant::now() + Duration::from_secs(seconds.saturating_sub(120)),
        });
        Ok((token.into(), body))
    }

    fn token(&self) -> Result<String> {
        if let Some(access) = self.access.lock().map_err(failed)?.as_ref() {
            if access.until > Instant::now() {
                return Ok(access.token.clone());
            }
        }
        let login = load_login().ok_or("signed-out")?;
        let result = self.fetch_keys(&[("grant_type", "refresh_token"), ("refresh_token", &login)]);
        if matches!(&result, Err(error) if error == "signed-out") {
            self.forget();
        }
        result.map(|(token, _)| token)
    }

    /// Tries again when the connection fails for a moment, or the key is old.
    fn ask(&self, send: impl Fn(&str) -> std::result::Result<Reply, ureq::Error>) -> Result<Reply> {
        let mut has_renewed = false;
        let mut attempt = 0;
        loop {
            let error = match self.token() {
                Ok(token) => match send(&format!("Bearer {token}")) {
                    Ok(reply) if reply.status().is_success() => return Ok(reply),
                    Ok(mut reply) => to_error(&mut reply),
                    Err(_) => "network".into(),
                },
                // The connection may also fail while the key is renewed
                Err(error) if error == "network" => error,
                Err(error) => return Err(error),
            };
            if error == "signed-out" && !has_renewed {
                has_renewed = true;
                *self.access.lock().map_err(failed)? = None;
                continue;
            }
            attempt += 1;
            if error != "network" || attempt == MAX_ATTEMPTS {
                return Err(error);
            }
            wait(attempt);
        }
    }
}

fn wait(attempt: u32) {
    thread::sleep(Duration::from_millis(400 << attempt));
}

fn encode(bytes: &[u8]) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut text = String::new();
    for part in bytes.chunks(3) {
        let group = part
            .iter()
            .chain([&0; 2])
            .take(3)
            .fold(0usize, |all, byte| all << 8 | *byte as usize);
        for position in 0..=part.len() {
            text.push(LETTERS[group >> (18 - 6 * position) & 63] as char);
        }
    }
    text
}

fn random_text() -> Result<String> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).map_err(failed)?;
    Ok(encode(&bytes))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// False in a build without the client from Google.
    is_available: bool,
    is_connected: bool,
}

#[tauri::command(async)]
pub fn drive_status() -> Status {
    Status {
        is_available: client().is_some(),
        is_connected: client().is_some() && load_login().is_some(),
    }
}

/// Opens the login in the browser and waits for its answer.
#[tauri::command(async)]
pub fn drive_connect(drive: State<Drive>) -> Result<()> {
    if drive.is_connecting.swap(true, Ordering::SeqCst) {
        return Err("busy".into());
    }
    drive.is_cancelled.store(false, Ordering::SeqCst);
    let result = connect(&drive);
    drive.is_connecting.store(false, Ordering::SeqCst);
    result
}

fn connect(drive: &Drive) -> Result<()> {
    let (id, _) = client().ok_or("failed: no client")?;
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(failed)?;
    listener.set_nonblocking(true).map_err(failed)?;
    let port = listener.local_addr().map_err(failed)?.port();
    let redirect = format!("http://127.0.0.1:{port}");
    let (verifier, state) = (random_text()?, random_text()?);
    let url = Url::parse_with_params(
        &address("accounts.google.com", "/o/oauth2/v2/auth"),
        [
            ("client_id", id),
            ("redirect_uri", &redirect),
            ("response_type", "code"),
            ("scope", SCOPE),
            ("code_challenge", &encode(&Sha256::digest(verifier.as_bytes()))),
            ("code_challenge_method", "S256"),
            ("state", &state),
            ("access_type", "offline"),
            // Without this Google only gives the lasting key the first time
            ("prompt", "consent"),
        ],
    )
    .map_err(failed)?;
    match test_server() {
        // Goes where the browser would be sent to
        Some(_) => drop(thread::spawn(move || {
            let reply = agent().get(url.as_str()).call().ok()?;
            let next = reply.headers().get("location")?.to_str().ok()?.to_owned();
            agent().get(next).call().ok()
        })),
        None => system::open(url.as_str())?,
    }

    let (code, mut browser) = wait_for_code(drive, &listener, &state)?;
    let result = finish(drive, &code, &verifier, &redirect);
    // Only now, because Google may still refuse
    let text = match result {
        Ok(()) => CONNECTED,
        Err(_) => NOT_CONNECTED,
    };
    answer(&mut browser, "200 OK", text);
    result
}

fn finish(drive: &Drive, code: &str, verifier: &str, redirect: &str) -> Result<()> {
    let (_, body) = drive.fetch_keys(&[
        ("grant_type", "authorization_code"),
        ("code", code),
        ("code_verifier", verifier),
        ("redirect_uri", redirect),
    ])?;
    let scopes = body["scope"].as_str().unwrap_or("");
    let login = body["refresh_token"].as_str();
    match login.filter(|_| scopes.split(' ').any(|scope| scope == SCOPE)) {
        Some(login) => save_login(login),
        None => {
            drive.forget();
            Err("denied".into())
        }
    }
}

fn wait_for_code(
    drive: &Drive,
    listener: &TcpListener,
    state: &str,
) -> Result<(String, TcpStream)> {
    let start = Instant::now();
    loop {
        if drive.is_cancelled.load(Ordering::SeqCst) || start.elapsed() > LOGIN_WAIT {
            return Err("cancelled".into());
        }
        match listener.accept() {
            Ok((mut stream, _)) => match read_answer(&stream, state) {
                Some(Ok(code)) => return Ok((code, stream)),
                Some(Err(error)) => {
                    answer(&mut stream, "200 OK", NOT_CONNECTED);
                    return Err(error);
                }
                None => answer(&mut stream, "404 Not Found", "Nada aqui."),
            },
            Err(_) => thread::sleep(Duration::from_millis(100)),
        }
    }
}

/// None for whatever else knocks at the port.
fn read_answer(stream: &TcpStream, state: &str) -> Option<Result<String>> {
    stream.set_nonblocking(false).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(3))).ok()?;
    let mut line = String::new();
    BufReader::new(stream.take_bytes()).read_line(&mut line).ok()?;
    parse_answer(&line, state)
}

fn answer(stream: &mut TcpStream, status: &str, text: &str) {
    let page = format!(
        "<!doctype html><html lang=\"pt-BR\"><meta charset=\"utf-8\"><title>Capicorte</title>\
         <body style=\"font:18px 'Segoe UI',sans-serif;background:#141414;color:#f2f2f2;\
         display:grid;place-items:center;height:100vh;margin:0\">{text}"
    );
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\n\
         Content-Length: {}\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{page}",
        page.len()
    );
}

/// A request line is short, and nobody else gets to fill the memory.
trait TakeBytes: std::io::Read + Sized {
    fn take_bytes(self) -> std::io::Take<Self> {
        self.take(8192)
    }
}
impl TakeBytes for &TcpStream {}

fn parse_answer(line: &str, state: &str) -> Option<Result<String>> {
    let path = line.strip_prefix("GET ")?.split(' ').next()?;
    let url = Url::parse("http://127.0.0.1").ok()?.join(path).ok()?;
    let value = |name: &str| {
        url.query_pairs()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.into_owned())
    };
    // Another page could send an answer of its own
    if value("state")? != state {
        return None;
    }
    match value("code") {
        Some(code) => Some(Ok(code)),
        None => Some(Err("denied".into())),
    }
}

#[tauri::command(async)]
pub fn drive_cancel_connect(drive: State<Drive>) {
    drive.is_cancelled.store(true, Ordering::SeqCst);
}

/// Forgets the login, and asks Google to do the same.
#[tauri::command(async)]
pub fn drive_disconnect(drive: State<Drive>) {
    if let Some(login) = load_login() {
        let _ = agent()
            .post(address("oauth2.googleapis.com", "/revoke"))
            .send_form([("token", login.as_str())]);
    }
    drive.forget();
}

fn is_id(text: &str) -> bool {
    !text.is_empty() && text.chars().all(|c| c.is_ascii_alphanumeric() || "-_".contains(c))
}

fn url_with(path: &str, query: &[(String, String)]) -> Result<String> {
    let url = address("www.googleapis.com", path);
    Url::parse_with_params(&url, query).map(Into::into).map_err(failed)
}

/// Reads and changes what is known about the files. Nothing can be deleted
/// for good this way, only sent to the trash.
#[tauri::command(async)]
pub fn drive_call(
    drive: State<Drive>,
    method: String,
    path: String,
    query: HashMap<String, String>,
    body: Option<Value>,
) -> Result<Value> {
    let is_known = match path.split_once('/') {
        None => path == "about" || path == "files",
        Some((first, id)) => first == "files" && is_id(id),
    };
    if !is_known {
        return Err("failed: unknown path".into());
    }
    let query: Vec<_> = query.into_iter().collect();
    let url = url_with(&format!("/drive/v3/{path}"), &query)?;
    let body = body.unwrap_or_else(|| json!({})).to_string();
    let mut reply = drive.ask(|token| match method.as_str() {
        "POST" => agent()
            .post(&url)
            .header("Authorization", token)
            .content_type("application/json")
            .send(&body),
        "PATCH" => agent()
            .patch(&url)
            .header("Authorization", token)
            .content_type("application/json")
            .send(&body),
        _ => agent().get(&url).header("Authorization", token).call(),
    })?;
    read_json(&mut reply)
}

/// Starts to send a file, new or in the place of the one with `id`.
#[tauri::command(async)]
pub fn drive_upload_start(
    drive: State<Drive>,
    id: Option<String>,
    metadata: Value,
    mime: String,
    size: u64,
) -> Result<u64> {
    if id.as_deref().is_some_and(|id| !is_id(id)) {
        return Err("failed: unknown path".into());
    }
    let path = match &id {
        Some(id) => format!("/upload/drive/v3/files/{id}"),
        None => "/upload/drive/v3/files".into(),
    };
    let query = [("uploadType", "resumable"), ("fields", FILE_FIELDS)]
        .map(|(key, value)| (key.to_string(), value.to_string()));
    let url = url_with(&path, &query)?;
    let body = metadata.to_string();
    let reply = drive.ask(|token| {
        let request = match id {
            Some(_) => agent().patch(&url),
            None => agent().post(&url),
        };
        request
            .header("Authorization", token)
            .header("X-Upload-Content-Type", &mime)
            .header("X-Upload-Content-Length", size.to_string())
            .content_type("application/json; charset=UTF-8")
            .send(&body)
    })?;
    let url = reply
        .headers()
        .get("location")
        .and_then(|url| url.to_str().ok())
        .filter(|url| url.starts_with(&address("www.googleapis.com", "/")))
        .ok_or("failed: no address for the file")?
        .to_owned();
    let key = drive.last_upload.fetch_add(1, Ordering::SeqCst) + 1;
    let upload = Upload { url, size, sent: 0 };
    drive.uploads.lock().map_err(failed)?.insert(key, upload);
    Ok(key)
}

/// How much of the file Google has, or the file when it has all of it.
enum Progress {
    Until(u64),
    Done(Value),
}

/// `range` is what goes in this request, or nothing to only ask.
fn put(upload: &Upload, bytes: &[u8]) -> Result<Progress> {
    let range = match bytes.len() as u64 {
        0 => format!("bytes */{}", upload.size),
        length => format!("bytes {}-{}/{}", upload.sent, upload.sent + length - 1, upload.size),
    };
    let mut reply = agent()
        .put(&upload.url)
        .header("Content-Range", range)
        .send(bytes)
        .map_err(|_| "network")?;
    match reply.status().as_u16() {
        200 | 201 => Ok(Progress::Done(read_json(&mut reply)?)),
        308 => {
            let end = reply
                .headers()
                .get("range")
                .and_then(|range| range.to_str().ok()?.rsplit('-').next()?.parse::<u64>().ok());
            Ok(Progress::Until(end.map_or(0, |end| end + 1)))
        }
        _ => Err(to_error(&mut reply)),
    }
}

/// Sends the next part. Gives the file back after the last one.
#[tauri::command(async)]
pub fn drive_upload_write(drive: State<Drive>, request: Request) -> Result<Option<Value>> {
    let key = request
        .headers()
        .get("upload")
        .and_then(|key| key.to_str().ok()?.parse().ok())
        .ok_or("failed: which file")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("failed: expected bytes".into());
    };
    // Kept out of the list meanwhile, so that other files do not wait for it
    let mut upload = drive
        .uploads
        .lock()
        .map_err(failed)?
        .remove(&key)
        .ok_or("cancelled")?;
    let start = upload.sent;
    let end = start + bytes.len() as u64;
    let mut attempt = 0;
    let mut is_asking = false;
    loop {
        let rest = &bytes[(upload.sent - start) as usize..];
        match put(&upload, if is_asking { &[] } else { rest }) {
            Ok(Progress::Done(file)) => return Ok(Some(file)),
            Ok(Progress::Until(sent)) => {
                if sent < start || sent > end {
                    return Err("failed: Google lost a part of the file".into());
                }
                if sent == upload.sent && !is_asking {
                    attempt += 1;
                    wait(attempt);
                }
                upload.sent = sent;
                is_asking = false;
            }
            Err(error) if error == "network" => {
                attempt += 1;
                wait(attempt);
                is_asking = true;
            }
            Err(error) => return Err(error),
        }
        if upload.sent == end && end < upload.size {
            drive.uploads.lock().map_err(failed)?.insert(key, upload);
            return Ok(None);
        }
        if attempt >= MAX_ATTEMPTS {
            return Err("network".into());
        }
    }
}

#[tauri::command(async)]
pub fn drive_upload_cancel(drive: State<Drive>, upload: u64) -> Result<()> {
    if let Some(upload) = drive.uploads.lock().map_err(failed)?.remove(&upload) {
        // Google throws it away by itself after a week
        thread::spawn(move || agent().delete(upload.url).call());
    }
    Ok(())
}

#[tauri::command(async)]
pub fn drive_read(drive: State<Drive>, id: String, offset: u64, length: u64) -> Result<Response> {
    if !is_id(&id) || length == 0 || length > MAX_CHUNK_BYTES {
        return Err("failed: unknown part".into());
    }
    let query = [("alt".to_string(), "media".to_string())];
    let url = url_with(&format!("/drive/v3/files/{id}"), &query)?;
    let range = format!("bytes={offset}-{}", offset + length - 1);
    let mut attempt = 0;
    loop {
        let mut reply = drive.ask(|token| {
            agent()
                .get(&url)
                .header("Authorization", token)
                .header("Range", &range)
                .call()
        })?;
        if offset > 0 && reply.status().as_u16() != 206 {
            return Err("failed: Google sent another part".into());
        }
        // The limit is not reached by what was asked for
        let bytes = reply.body_mut().with_config().limit(length + 1).read_to_vec();
        match bytes {
            Ok(bytes) => return Ok(Response::new(bytes)),
            Err(_) if attempt + 1 < MAX_ATTEMPTS => {
                attempt += 1;
                wait(attempt);
            }
            Err(_) => return Err("network".into()),
        }
    }
}

#[cfg(windows)]
mod system {
    use windows::{
        core::{w, HSTRING},
        Win32::{
            Foundation::{LocalFree, HLOCAL},
            Security::Cryptography::{
                CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
            },
            UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
        },
    };

    fn blob(bytes: &[u8]) -> CRYPT_INTEGER_BLOB {
        CRYPT_INTEGER_BLOB {
            cbData: bytes.len() as u32,
            pbData: bytes.as_ptr() as *mut u8,
        }
    }

    /// Copies what Windows gave, and gives it back.
    unsafe fn take(output: CRYPT_INTEGER_BLOB) -> Vec<u8> {
        let bytes = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(Some(HLOCAL(output.pbData as _)));
        bytes
    }

    /// Only this user of this computer can read it back.
    pub fn protect(bytes: &[u8]) -> super::Result<Vec<u8>> {
        let mut output = CRYPT_INTEGER_BLOB::default();
        // SAFETY: the input outlives the call, which does not change it
        unsafe {
            let flags = CRYPTPROTECT_UI_FORBIDDEN;
            CryptProtectData(&blob(bytes), None, None, None, None, flags, &mut output)
                .map_err(super::failed)?;
            Ok(take(output))
        }
    }

    pub fn unprotect(bytes: &[u8]) -> super::Result<Vec<u8>> {
        let mut output = CRYPT_INTEGER_BLOB::default();
        // SAFETY: as above
        unsafe {
            let flags = CRYPTPROTECT_UI_FORBIDDEN;
            CryptUnprotectData(&blob(bytes), None, None, None, None, flags, &mut output)
                .map_err(super::failed)?;
            Ok(take(output))
        }
    }

    pub fn open(url: &str) -> super::Result<()> {
        // SAFETY: the texts outlive the call
        let result = unsafe {
            ShellExecuteW(None, w!("open"), &HSTRING::from(url), None, None, SW_SHOWNORMAL)
        };
        // Up to 32 are errors
        match result.0 as usize {
            0..=32 => Err("failed: no browser".into()),
            _ => Ok(()),
        }
    }
}

/// The file itself is only open to the user.
#[cfg(not(windows))]
mod system {
    pub fn protect(bytes: &[u8]) -> super::Result<Vec<u8>> {
        Ok(bytes.to_vec())
    }

    pub fn unprotect(bytes: &[u8]) -> super::Result<Vec<u8>> {
        Ok(bytes.to_vec())
    }

    pub fn open(url: &str) -> super::Result<()> {
        let mut child = std::process::Command::new("xdg-open")
            .arg(url)
            .spawn()
            .map_err(super::failed)?;
        std::thread::spawn(move || child.wait());
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_like_the_standard() {
        assert_eq!(encode(b""), "");
        assert_eq!(encode(b"f"), "Zg");
        assert_eq!(encode(b"fo"), "Zm8");
        assert_eq!(encode(b"foobar"), "Zm9vYmFy");
        assert_eq!(encode(&[0xfb, 0xff]), "-_8");
        // The example of RFC 7636
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        let challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
        assert_eq!(encode(&Sha256::digest(verifier)), challenge);
    }

    #[test]
    fn only_takes_its_own_answer() {
        let parse = |line| parse_answer(line, "abc");
        assert_eq!(parse("GET /?state=abc&code=4%2F0x HTTP/1.1"), Some(Ok("4/0x".into())));
        assert_eq!(parse("GET /?state=abc&error=access_denied HTTP/1.1"), Some(Err("denied".into())));
        assert_eq!(parse("GET /?state=other&code=x HTTP/1.1"), None);
        assert_eq!(parse("GET /favicon.ico HTTP/1.1"), None);
        assert_eq!(parse("POST /?state=abc&code=x HTTP/1.1"), None);
    }

    #[test]
    fn only_accepts_ids() {
        assert!(is_id("1AbC-_9"));
        assert!(!is_id("") && !is_id("a/b") && !is_id("a?b") && !is_id(".."));
    }

    #[test]
    fn the_browser_hears_the_result() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let address = listener.local_addr().unwrap();
        let browser = thread::spawn(move || {
            let mut stream = TcpStream::connect(address).unwrap();
            stream.write_all(b"GET /?state=abc&code=x HTTP/1.1\r\n\r\n").unwrap();
            std::io::read_to_string(stream).unwrap()
        });
        let (mut stream, _) = listener.accept().unwrap();
        assert_eq!(read_answer(&stream, "abc"), Some(Ok("x".into())));
        assert!(!browser.is_finished());
        answer(&mut stream, "200 OK", NOT_CONNECTED);
        drop(stream);
        assert!(browser.join().unwrap().contains(NOT_CONNECTED));
    }

    #[cfg(windows)]
    #[test]
    fn the_login_is_not_kept_in_the_open() {
        let kept = system::protect(b"a very secret login").unwrap();
        assert!(!kept.windows(6).any(|part| part == b"secret"));
        assert_eq!(system::unprotect(&kept).unwrap(), b"a very secret login");
    }
}
