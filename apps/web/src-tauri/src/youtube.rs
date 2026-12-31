//! Downloads videos with yt-dlp, which is not part of the app.
//!
//! The first use fetches yt-dlp and the small JavaScript engine it needs from
//! their official releases into the app's data folder. Only the id of a
//! YouTube video ever reaches the command line, never the text that was typed.

use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader, Read, Seek, SeekFrom, Write},
    os::windows::{
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
        process::CommandExt,
    },
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
    thread,
    time::Duration,
};

use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use tauri::{
    ipc::{Channel, Response},
    AppHandle, Manager, State, Url,
};
use windows_sys::Win32::System::{
    JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    },
    Threading::CREATE_NO_WINDOW,
};

use crate::updater::agent;

const YTDLP: &str = "yt-dlp.exe";
const YTDLP_URL: &str = "https://github.com/yt-dlp/yt-dlp/releases/latest/download";
const ENGINE: &str = "qjs.exe";
const ENGINE_URL: &str =
    "https://github.com/quickjs-ng/quickjs/releases/download/v0.19.0/qjs-windows-x86_64.exe";
const ENGINE_SHA256: &str = "b1315b129faab4fd7fa466946289f33446917476e86cbb5ad523124318e6628c";
const MAX_TOOL_BYTES: u64 = 100 * 1024 * 1024;
const MAX_CHUNK_BYTES: u64 = 16 * 1024 * 1024;

/// Errors are codes that the page turns into text.
type Result<T> = std::result::Result<T, String>;

fn failed(error: impl std::fmt::Display) -> String {
    format!("failed: {error}")
}

/// Processes that end with the app, together with the ones they start.
struct Job(#[allow(dead_code)] OwnedHandle);

impl Job {
    fn new(child: &Child) -> Result<Self> {
        // SAFETY: plain calls with a handle that is owned from here on, and a
        // zeroed struct of integers whose size is passed along
        unsafe {
            let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if handle.is_null() {
                return Err(failed(std::io::Error::last_os_error()));
            }
            let job = OwnedHandle::from_raw_handle(handle);
            let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let is_ready = SetInformationJobObject(
                handle,
                JobObjectExtendedLimitInformation,
                (&raw const limits).cast(),
                size_of_val(&limits) as u32,
            ) != 0
                && AssignProcessToJobObject(handle, child.as_raw_handle()) != 0;
            if !is_ready {
                return Err(failed(std::io::Error::last_os_error()));
            }
            Ok(Self(job))
        }
    }
}

/// The download in progress. Dropping its job stops it.
#[derive(Default)]
pub struct Downloads(Mutex<Option<Job>>);

fn folder(app: &AppHandle) -> Result<PathBuf> {
    // Kept next to the browser profile, also when that one is moved
    let base = match std::env::var_os("WEBVIEW2_USER_DATA_FOLDER") {
        Some(path) => PathBuf::from(path),
        None => app.path().app_local_data_dir().map_err(failed)?,
    };
    let folder = base.join("youtube");
    fs::create_dir_all(&folder).map_err(failed)?;
    Ok(folder)
}

fn work_folder(app: &AppHandle) -> Result<PathBuf> {
    Ok(folder(app)?.join("work"))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Downloads a program and only keeps it if it is the published one.
fn fetch_tool(url: &str, sha256: &str, target: &Path, mut on_bytes: impl FnMut(u64)) -> Result<()> {
    let mut response = agent(Duration::from_secs(900))
        .get(url)
        .call()
        .map_err(|_| "network")?;
    let mut reader = response.body_mut().as_reader().take(MAX_TOOL_BYTES);
    let part = target.with_extension("part");
    let mut file = fs::File::create(&part).map_err(failed)?;
    let mut hash = Sha256::new();
    let mut buffer = vec![0; 256 * 1024];
    loop {
        let count = reader.read(&mut buffer).map_err(|_| "network")?;
        if count == 0 {
            break;
        }
        hash.update(&buffer[..count]);
        file.write_all(&buffer[..count]).map_err(failed)?;
        on_bytes(count as u64);
    }
    drop(file);
    if hex(&hash.finalize()) != sha256 {
        let _ = fs::remove_file(&part);
        return Err("checksum".into());
    }
    fs::rename(&part, target).map_err(failed)
}

fn published_sha256(sums: &str) -> Option<&str> {
    sums.lines().find_map(|line| {
        let (sha256, name) = line.split_once("  ")?;
        (name.trim() == YTDLP).then_some(sha256)
    })
}

#[tauri::command(async)]
pub fn youtube_ready(app: AppHandle) -> Result<bool> {
    let folder = folder(&app)?;
    Ok(folder.join(YTDLP).is_file() && folder.join(ENGINE).is_file())
}

/// Installs or updates the programs. Returns whether there was anything new.
#[tauri::command(async)]
pub fn youtube_install(app: AppHandle, on_progress: Channel<u64>) -> Result<bool> {
    let folder = folder(&app)?;
    let sums = agent(Duration::from_secs(30))
        .get(format!("{YTDLP_URL}/SHA2-256SUMS"))
        .call()
        .and_then(|mut response| response.body_mut().read_to_string())
        .map_err(|_| "network")?;
    let sha256 = published_sha256(&sums).ok_or("checksum")?;

    let mut done = 0;
    let mut has_changed = false;
    for (name, url, sha256) in [
        (ENGINE, ENGINE_URL.to_string(), ENGINE_SHA256),
        (YTDLP, format!("{YTDLP_URL}/{YTDLP}"), sha256),
    ] {
        let target = folder.join(name);
        let current = fs::read(&target).map(|bytes| hex(&Sha256::digest(&bytes)));
        if current.is_ok_and(|current| current == sha256) {
            continue;
        }
        fetch_tool(&url, sha256, &target, |bytes| {
            done += bytes;
            let _ = on_progress.send(done);
        })?;
        has_changed = true;
    }
    Ok(has_changed)
}

fn video_id(link: &str) -> Option<String> {
    let link = link.trim();
    let url = match Url::parse(link) {
        Ok(url) if matches!(url.scheme(), "http" | "https") => url,
        _ => Url::parse(&format!("https://{link}")).ok()?,
    };
    let host = url.host_str()?;
    let host = ["www.", "m.", "music."]
        .iter()
        .find_map(|prefix| host.strip_prefix(prefix))
        .unwrap_or(host);
    let mut path = url.path_segments()?;
    let id = match host {
        "youtu.be" => path.next()?.to_string(),
        "youtube.com" | "youtube-nocookie.com" => match path.next()? {
            "watch" => url.query_pairs().find(|(key, _)| key == "v")?.1.into_owned(),
            "shorts" | "live" | "embed" | "v" => path.next()?.to_string(),
            _ => return None,
        },
        _ => return None,
    };
    let is_id = id.len() == 11
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'));
    is_id.then_some(id)
}

fn command(folder: &Path) -> Command {
    let mut command = Command::new(folder.join(YTDLP));
    command
        .args(["--ignore-config", "--no-plugin-dirs", "--no-js-runtimes"])
        .arg("--js-runtimes")
        .arg(format!("quickjs:{}", folder.join(ENGINE).display()))
        .arg("--cache-dir")
        .arg(folder.join("cache"))
        .args(["--encoding", "utf-8", "--no-playlist", "--no-warnings"])
        .args(["--socket-timeout", "20"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW);
    command
}

/// yt-dlp only explains what went wrong in English prose.
fn error_code(stderr: &str) -> String {
    let text = stderr.to_lowercase().replace('\u{2019}', "'");
    let has = |parts: &[&str]| parts.iter().any(|part| text.contains(part));
    if has(&["private video"]) {
        "private".into()
    } else if has(&["confirm your age", "age-restricted"]) {
        "age".into()
    } else if has(&["not a bot", "http error 429"]) {
        "blocked".into()
    } else if has(&["members-only", "join this channel", "requires payment", "purchase"]) {
        "paid".into()
    } else if has(&["in your country", "geo restriction", "geo-restricted"]) {
        "country".into()
    } else if has(&["live event will begin", "premieres in"]) {
        "live".into()
    } else if has(&["getaddrinfo", "timed out", "failed to resolve", "winerror 100"]) {
        "network".into()
    } else if has(&["no space left", "errno 28"]) {
        "space".into()
    } else if has(&["video unavailable", "is unavailable", "not available", "been removed", "terminated"]) {
        "unavailable".into()
    } else {
        failed(stderr.trim().chars().take(400).collect::<String>())
    }
}

/// Reads what the program says about errors without letting it get stuck.
fn collect_stderr(child: &mut Child) -> thread::JoinHandle<String> {
    let mut stderr = child.stderr.take().expect("stderr is piped");
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = stderr.read_to_end(&mut bytes);
        String::from_utf8_lossy(&bytes).into_owned()
    })
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    /// Lines of the picture, 0 for sound only.
    height: u64,
    fps: u64,
    /// Bytes, when YouTube tells.
    size: Option<u64>,
    formats: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Video {
    id: String,
    title: String,
    channel: String,
    seconds: f64,
    thumbnail: String,
    /// Best picture first.
    videos: Vec<Choice>,
    audio: Option<Choice>,
}

fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value[key].as_str().unwrap_or("")
}

fn size_of_format(format: &Value) -> Option<u64> {
    format["filesize"]
        .as_u64()
        .or_else(|| format["filesize_approx"].as_f64().map(|size| size as u64))
}

/// "1080p60" for YouTube is 1080 also for a wide film with fewer lines.
fn quality_of(format: &Value) -> u64 {
    let note = text(format, "format_note");
    let named = note
        .split_once('p')
        .and_then(|(lines, _)| lines.trim().parse().ok());
    let (width, height) = (format["width"].as_u64(), format["height"].as_u64());
    named.unwrap_or_else(|| width.unwrap_or(0).min(height.unwrap_or(0)))
}

/// H.264 plays smoothly everywhere, so it wins where there is a choice.
fn picture_rank(format: &Value) -> Option<u8> {
    let codec = text(format, "vcodec");
    [("av01", 1), ("vp09", 2), ("vp9", 2), ("avc1", 3)]
        .into_iter()
        .find_map(|(prefix, rank)| codec.starts_with(prefix).then_some(rank))
}

fn sound_rank(format: &Value) -> Option<u8> {
    let codec = text(format, "acodec");
    let is_stereo = format["audio_channels"].as_u64().unwrap_or(2) <= 2;
    match codec {
        "mp4a.40.2" | "mp4a.40.5" if is_stereo => Some(3),
        "opus" => Some(2),
        _ if codec.starts_with("mp4a") => Some(1),
        _ => None,
    }
}

fn choices(info: &Value) -> (Vec<Choice>, Option<Choice>) {
    let empty = Vec::new();
    let formats = info["formats"].as_array().unwrap_or(&empty);
    let direct = || {
        formats.iter().filter(|format| {
            text(format, "protocol") == "https" && format["has_drm"].as_bool() != Some(true)
        })
    };
    let number = |format: &Value, key: &str| format[key].as_f64().unwrap_or(0.0);

    let audio = direct()
        .filter(|format| text(format, "vcodec") == "none")
        .filter_map(|format| Some((sound_rank(format)?, format)))
        .max_by(|(rank_a, a), (rank_b, b)| {
            let key = |rank: &u8, format: &Value| {
                [
                    // The original language, then the original loudness
                    number(format, "language_preference"),
                    f64::from(u8::from(!text(format, "format_id").contains("drc"))),
                    f64::from(*rank),
                    number(format, "abr"),
                ]
            };
            key(rank_a, a)
                .partial_cmp(&key(rank_b, b))
                .unwrap_or(std::cmp::Ordering::Equal)
        })
        .map(|(_, format)| Choice {
            height: 0,
            fps: 0,
            size: size_of_format(format),
            formats: vec![text(format, "format_id").into()],
        });

    // Old videos may only exist as one file with picture and sound
    let pick = |has_own_sound: bool| {
        let mut best: HashMap<u64, ([f64; 4], &Value)> = HashMap::new();
        for format in direct() {
            let Some(rank) = picture_rank(format) else {
                continue;
            };
            if (text(format, "acodec") != "none") != has_own_sound {
                continue;
            }
            let is_standard = matches!(text(format, "dynamic_range"), "" | "SDR");
            let key = [
                f64::from(u8::from(is_standard)),
                number(format, "fps"),
                f64::from(rank),
                number(format, "tbr"),
            ];
            let quality = quality_of(format);
            if quality > 0 && best.get(&quality).is_none_or(|(other, _)| key > *other) {
                best.insert(quality, (key, format));
            }
        }
        best
    };
    let mut has_own_sound = false;
    let mut best = pick(false);
    if best.is_empty() {
        has_own_sound = true;
        best = pick(true);
    }
    let mut videos: Vec<Choice> = best
        .into_iter()
        .map(|(height, (_, format))| {
            let sound = audio.as_ref().filter(|_| !has_own_sound);
            let mut formats = vec![text(format, "format_id").to_string()];
            formats.extend(sound.iter().flat_map(|sound| sound.formats.clone()));
            Choice {
                height,
                fps: number(format, "fps").round() as u64,
                size: size_of_format(format)
                    .map(|size| size + sound.and_then(|sound| sound.size).unwrap_or(0)),
                formats,
            }
        })
        .collect();
    videos.sort_by_key(|choice| std::cmp::Reverse(choice.height));
    (videos, audio)
}

/// Looks up a video and keeps the answer for `youtube_download`.
#[tauri::command(async)]
pub fn youtube_info(app: AppHandle, link: String) -> Result<Video> {
    let id = video_id(&link).ok_or("link")?;
    let folder = folder(&app)?;
    let mut child = command(&folder)
        .arg("--dump-single-json")
        .arg(format!("https://www.youtube.com/watch?v={id}"))
        .spawn()
        .map_err(failed)?;
    let _job = Job::new(&child)?;
    let stderr = collect_stderr(&mut child);
    let mut json = Vec::new();
    child
        .stdout
        .take()
        .expect("stdout is piped")
        .read_to_end(&mut json)
        .map_err(failed)?;
    let status = child.wait().map_err(failed)?;
    let stderr = stderr.join().unwrap_or_default();
    if !status.success() {
        return Err(error_code(&stderr));
    }
    let info: Value = serde_json::from_slice(&json).map_err(failed)?;
    if matches!(text(&info, "live_status"), "is_live" | "is_upcoming") {
        return Err("live".into());
    }
    let (videos, audio) = choices(&info);
    if videos.is_empty() && audio.is_none() {
        return Err("formats".into());
    }
    fs::write(folder.join("info.json"), &json).map_err(failed)?;
    Ok(Video {
        id,
        title: text(&info, "title").into(),
        channel: text(&info, "channel").into(),
        seconds: info["duration"].as_f64().unwrap_or(0.0),
        thumbnail: text(&info, "thumbnail").into(),
        videos,
        audio,
    })
}

#[derive(Serialize)]
pub struct DownloadedFile {
    name: String,
    size: u64,
}

/// "@140 1048576", see `--progress-template` below.
fn parse_progress(line: &str) -> Option<(&str, u64)> {
    let (format, bytes) = line.trim().strip_prefix('@')?.split_once(' ')?;
    Some((format, bytes.parse::<f64>().ok()? as u64))
}

/// Downloads parts of the video that was looked up last, one file for each.
#[tauri::command(async)]
pub fn youtube_download(
    app: AppHandle,
    downloads: State<Downloads>,
    id: String,
    formats: Vec<String>,
    on_progress: Channel<u64>,
) -> Result<Vec<DownloadedFile>> {
    let is_format = |format: &String| {
        !format.is_empty()
            && format
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
    };
    if formats.is_empty() || !formats.iter().all(is_format) {
        return Err(failed("bad format"));
    }
    let folder = folder(&app)?;
    let info_path = folder.join("info.json");
    let info: Value =
        serde_json::from_slice(&fs::read(&info_path).map_err(failed)?).map_err(failed)?;
    if text(&info, "id") != id {
        return Err(failed("another video was looked up"));
    }

    let mut slot = downloads.0.lock().map_err(failed)?;
    if slot.is_some() {
        return Err("busy".into());
    }
    let work = work_folder(&app)?;
    let _ = fs::remove_dir_all(&work);
    fs::create_dir_all(&work).map_err(failed)?;
    let mut child = command(&folder)
        .current_dir(&work)
        .arg("--load-info-json")
        .arg(&info_path)
        // Picture and sound are put together by the page, without ffmpeg
        .args(["--format", &formats.join(","), "--fixup", "never"])
        .args(["--output", "%(format_id)s.%(ext)s", "--no-mtime"])
        .args(["--quiet", "--progress", "--newline", "--progress-delta", "0.2"])
        .arg("--progress-template")
        .arg("download:@%(info.format_id)s %(progress.downloaded_bytes)s")
        .spawn()
        .map_err(failed)?;
    *slot = Some(Job::new(&child)?);
    drop(slot);

    let stderr = collect_stderr(&mut child);
    let mut progress = HashMap::new();
    let stdout = BufReader::new(child.stdout.take().expect("stdout is piped"));
    for line in stdout.lines().map_while(std::result::Result::ok) {
        if let Some((format, bytes)) = parse_progress(&line) {
            progress.insert(format.to_string(), bytes);
            let _ = on_progress.send(progress.values().sum());
        }
    }
    let status = child.wait();
    let stderr = stderr.join().unwrap_or_default();
    // Cancelling is what empties the slot
    let was_cancelled = downloads.0.lock().map_err(failed)?.take().is_none();
    let result = (|| {
        if was_cancelled {
            return Err("cancelled".into());
        }
        if !status.map_err(failed)?.success() {
            return Err(error_code(&stderr));
        }
        formats
            .iter()
            .map(|format| {
                let prefix = format!("{format}.");
                fs::read_dir(&work)
                    .map_err(failed)?
                    .flatten()
                    .find_map(|entry| {
                        let name = entry.file_name().into_string().ok()?;
                        let size = entry.metadata().ok()?.len();
                        name.starts_with(&prefix)
                            .then_some(DownloadedFile { name, size })
                    })
                    .ok_or_else(|| failed("a file is missing"))
            })
            .collect()
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&work);
    }
    result
}

#[tauri::command(async)]
pub fn youtube_cancel(downloads: State<Downloads>) -> Result<()> {
    downloads.0.lock().map_err(failed)?.take();
    Ok(())
}

/// Hands a downloaded file to the page, in parts.
#[tauri::command(async)]
pub fn youtube_read(app: AppHandle, name: String, offset: u64) -> Result<Response> {
    if name.contains(['/', '\\', ':']) || name.contains("..") {
        return Err(failed("bad name"));
    }
    let mut file = fs::File::open(work_folder(&app)?.join(name)).map_err(failed)?;
    file.seek(SeekFrom::Start(offset)).map_err(failed)?;
    let mut bytes = Vec::new();
    file.take(MAX_CHUNK_BYTES)
        .read_to_end(&mut bytes)
        .map_err(failed)?;
    Ok(Response::new(bytes))
}

/// Deletes the downloaded files, once they are in the project.
#[tauri::command(async)]
pub fn youtube_clear(app: AppHandle) -> Result<()> {
    let work = work_folder(&app)?;
    if work.exists() {
        fs::remove_dir_all(work).map_err(failed)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn finds_the_video_in_every_kind_of_link() {
        for link in [
            "https://www.youtube.com/watch?v=aqz-KE-bpKQ",
            "  youtube.com/watch?list=PL1&v=aqz-KE-bpKQ&t=10s ",
            "https://youtu.be/aqz-KE-bpKQ?si=abc",
            "https://m.youtube.com/shorts/aqz-KE-bpKQ",
            "https://music.youtube.com/watch?v=aqz-KE-bpKQ",
            "http://youtube.com/live/aqz-KE-bpKQ",
        ] {
            assert_eq!(video_id(link).as_deref(), Some("aqz-KE-bpKQ"), "{link}");
        }
    }

    #[test]
    fn refuses_anything_else() {
        for link in [
            "",
            "--exec calc",
            "https://example.com/watch?v=aqz-KE-bpKQ",
            "https://youtube.com.example.com/watch?v=aqz-KE-bpKQ",
            "file:///C:/youtube.com/watch?v=aqz-KE-bpKQ",
            "https://www.youtube.com/@canal",
            "https://www.youtube.com/playlist?list=PL1",
            "https://youtu.be/curto",
            "https://youtu.be/aqz-KE-bp%22Q",
        ] {
            assert_eq!(video_id(link), None, "{link}");
        }
    }

    fn picture(id: &str, note: &str, codec: &str, fps: u64) -> Value {
        json!({"format_id": id, "format_note": note, "vcodec": codec, "acodec": "none",
            "fps": fps, "protocol": "https", "filesize": 100, "tbr": 10.0})
    }

    fn sound(id: &str, codec: &str, language: i64, abr: f64) -> Value {
        json!({"format_id": id, "vcodec": "none", "acodec": codec, "abr": abr,
            "language_preference": language, "audio_channels": 2, "protocol": "https", "filesize": 7})
    }

    #[test]
    fn picks_h264_and_the_original_sound() {
        let info = json!({"formats": [
            sound("140", "mp4a.40.2", 10, 129.0),
            sound("140-drc", "mp4a.40.2", 10, 129.0),
            sound("251", "opus", 10, 140.0),
            sound("140-1", "mp4a.40.2", -1, 200.0),
            sound("380", "ac-3", 10, 384.0),
            picture("299", "1080p60", "avc1.64002A", 60),
            picture("399", "1080p60", "av01.0.09M.08", 60),
            picture("137", "1080p", "avc1.64002A", 30),
            picture("315", "2160p60", "vp9", 60),
            picture("401", "2160p60", "av01.0.13M.08", 60),
        ]});
        let (videos, audio) = choices(&info);
        assert_eq!(audio.unwrap().formats, ["140"]);
        let found: Vec<_> = videos
            .iter()
            .map(|video| (video.height, video.fps, video.size, video.formats.join("+")))
            .collect();
        assert_eq!(
            found,
            [
                (2160, 60, Some(107), "315+140".into()),
                (1080, 60, Some(107), "299+140".into())
            ]
        );
    }

    #[test]
    fn falls_back_to_a_single_file() {
        let info = json!({"formats": [
            {"format_id": "18", "format_note": "360p", "vcodec": "avc1.42001E",
                "acodec": "mp4a.40.2", "protocol": "https"},
            {"format_id": "96", "height": 1080, "width": 1920, "vcodec": "avc1.64",
                "acodec": "mp4a.40.2", "protocol": "m3u8_native"},
        ]});
        let (videos, audio) = choices(&info);
        assert_eq!(audio, None);
        assert_eq!(videos.len(), 1);
        assert_eq!((videos[0].height, videos[0].formats.join("+")), (360, "18".into()));
    }

    #[test]
    fn reads_progress_and_checksums() {
        assert_eq!(parse_progress("@140-drc 1048576\r"), Some(("140-drc", 1_048_576)));
        assert_eq!(parse_progress("@140 NA"), None);
        assert_eq!(parse_progress("[download] 10%"), None);
        assert_eq!(
            published_sha256("aa  yt-dlp\nbb  yt-dlp.exe\ncc  yt-dlp_x86.exe\n"),
            Some("bb")
        );
    }

    #[test]
    fn explains_errors() {
        assert_eq!(error_code("ERROR: [youtube] x: Private video. Sign in"), "private");
        assert_eq!(error_code("Sign in to confirm you\u{2019}re not a bot"), "blocked");
        assert_eq!(error_code("ERROR: [youtube] x: Video unavailable"), "unavailable");
        assert_eq!(error_code("ERROR: [youtube] x: This video is unavailable"), "unavailable");
        assert!(error_code("boom").starts_with("failed: boom"));
    }
}
