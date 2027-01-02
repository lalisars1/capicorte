//! Records a microphone of the computer into a WAV file, for the page to add
//! to the project.

use std::{
    fs,
    io::{self, BufWriter, Read, Seek, SeekFrom, Write},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::Duration,
};

use serde::Serialize;
use tauri::{
    ipc::{Channel, Response},
    AppHandle, Manager, State,
};

use crate::youtube::data_folder;

const SAMPLE_RATE: u32 = 48_000;
const WAV_HEADER_BYTES: u32 = 44;
/// A WAV file counts its bytes in 32 bits. This is over twelve hours.
const MAX_DATA_BYTES: u32 = u32::MAX - 1024 * 1024;
const SAMPLES_PER_REPORT: u32 = SAMPLE_RATE / 20;
const MAX_CHUNK_BYTES: u64 = 16 * 1024 * 1024;
/// Wireless ones take seconds to wake up, and one that is off may never do.
const START_TIME: Duration = Duration::from_secs(10);
const LEFTOVER_AGE: Duration = Duration::from_secs(24 * 60 * 60);

/// Errors are codes that the page turns into text.
type Result<T> = std::result::Result<T, String>;

fn failed(error: impl std::fmt::Display) -> String {
    format!("failed: {error}")
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Microphone {
    id: String,
    name: String,
    is_default: bool,
}

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Event {
    /// The loudest recent sound, from 0 to 1.
    Level { seconds: f64, level: f32 },
    /// The recording ended by itself. What was recorded can still be used.
    Ended { code: String },
}

#[derive(Serialize)]
pub struct Recording {
    size: u64,
    seconds: f64,
}

struct Session {
    stop: Arc<AtomicBool>,
    thread: JoinHandle<Result<Recording>>,
}

impl Session {
    fn finish(self) -> Result<Recording> {
        self.stop.store(true, Ordering::Relaxed);
        self.thread.join().map_err(|_| failed("recorder crashed"))?
    }
}

#[derive(Default)]
pub struct Recorder(Mutex<Option<Session>>);

trait Source {
    /// Adds the samples that arrived, waiting a little when there are none.
    fn read(&mut self, samples: &mut Vec<i16>) -> Result<()>;
}

fn file_path(app: &AppHandle) -> Result<PathBuf> {
    // Two windows of the app can record at the same time
    Ok(data_folder(app, "recordings")?.join(format!("{}.wav", std::process::id())))
}

/// What an app that was closed by force left behind.
fn remove_leftovers(app: &AppHandle) -> Result<()> {
    for entry in fs::read_dir(data_folder(app, "recordings")?).map_err(failed)?.flatten() {
        let age = entry.metadata().and_then(|data| data.modified()).ok();
        if age.and_then(|time| time.elapsed().ok()).is_some_and(|age| age > LEFTOVER_AGE) {
            let _ = fs::remove_file(entry.path());
        }
    }
    Ok(())
}

fn wav_header(data_bytes: u32) -> Vec<u8> {
    let mut header = Vec::with_capacity(WAV_HEADER_BYTES as usize);
    header.extend(b"RIFF");
    header.extend((WAV_HEADER_BYTES - 8 + data_bytes).to_le_bytes());
    header.extend(b"WAVEfmt ");
    header.extend(16u32.to_le_bytes());
    header.extend(1u16.to_le_bytes()); // PCM
    header.extend(1u16.to_le_bytes()); // One channel
    header.extend(SAMPLE_RATE.to_le_bytes());
    header.extend((SAMPLE_RATE * 2).to_le_bytes());
    header.extend(2u16.to_le_bytes());
    header.extend(16u16.to_le_bytes());
    header.extend(b"data");
    header.extend(data_bytes.to_le_bytes());
    header
}

/// From -60 dB, a quiet room, to the loudest that fits in the file.
fn to_level(peak: u16) -> f32 {
    let decibels = 20.0 * (f32::from(peak) / 32_768.0).max(1e-6).log10();
    ((decibels + 60.0) / 60.0).clamp(0.0, 1.0)
}

fn record(
    source: &mut dyn Source,
    mut output: impl Write + Seek,
    stop: &AtomicBool,
    report: &dyn Fn(Event),
) -> io::Result<Recording> {
    output.write_all(&wav_header(0))?;
    let mut samples = Vec::new();
    let (mut count, mut reported, mut peak) = (0u32, 0u32, 0u16);
    while !stop.load(Ordering::Relaxed) {
        samples.clear();
        let result = source.read(&mut samples);
        for sample in &samples {
            output.write_all(&sample.to_le_bytes())?;
            peak = peak.max(sample.unsigned_abs());
        }
        count += samples.len() as u32;
        if count - reported >= SAMPLES_PER_REPORT {
            let seconds = f64::from(count) / f64::from(SAMPLE_RATE);
            report(Event::Level { seconds, level: to_level(peak) });
            (reported, peak) = (count, 0);
        }
        if let Err(code) = result {
            report(Event::Ended { code });
            break;
        }
        if count > MAX_DATA_BYTES / 2 {
            report(Event::Ended { code: "long".to_owned() });
            break;
        }
    }
    output.seek(SeekFrom::Start(0))?;
    output.write_all(&wav_header(count * 2))?;
    output.flush()?;
    Ok(Recording {
        size: u64::from(WAV_HEADER_BYTES) + u64::from(count) * 2,
        seconds: f64::from(count) / f64::from(SAMPLE_RATE),
    })
}

/// Read each time, as microphones come and go while the app is open.
#[tauri::command(async)]
pub fn recording_devices() -> Result<Vec<Microphone>> {
    // Its own thread, as the sound system of Windows is set up for each one
    thread::spawn(system::list)
        .join()
        .map_err(|_| failed("listing crashed"))?
}

/// Resolves once the microphone is on. Without an id, it is the system's.
#[tauri::command(async)]
pub fn recording_start(
    app: AppHandle,
    recorder: State<Recorder>,
    id: Option<String>,
    channel: Channel<Event>,
) -> Result<()> {
    let previous = recorder.0.lock().map_err(failed)?.take();
    if let Some(previous) = previous {
        let _ = previous.finish();
    }
    remove_leftovers(&app)?;
    let path = file_path(&app)?;
    let stop = Arc::new(AtomicBool::new(false));
    let (ready, is_ready) = mpsc::channel();
    let thread = thread::spawn({
        let stop = stop.clone();
        move || {
            let opened = system::open(id.as_deref()).and_then(|source| {
                // Too late, and the file may be of another recording by now
                if stop.load(Ordering::Relaxed) {
                    return Err("asleep".to_owned());
                }
                Ok((source, fs::File::create(path).map_err(failed)?))
            });
            let (mut source, file) = match opened {
                Ok(opened) => opened,
                Err(code) => {
                    let _ = ready.send(Err(code.clone()));
                    return Err(code);
                }
            };
            let _ = ready.send(Ok(()));
            let report = |event| {
                let _ = channel.send(event);
            };
            record(&mut source, BufWriter::new(file), &stop, &report).map_err(|error| {
                let code = match error.kind() {
                    io::ErrorKind::StorageFull => "space".to_owned(),
                    _ => failed(error),
                };
                report(Event::Ended { code: code.clone() });
                code
            })
        }
    });
    is_ready.recv_timeout(START_TIME).unwrap_or_else(|_| {
        stop.store(true, Ordering::Relaxed);
        Err("asleep".to_owned())
    })?;
    *recorder.0.lock().map_err(failed)? = Some(Session { stop, thread });
    Ok(())
}

#[tauri::command(async)]
pub fn recording_stop(recorder: State<Recorder>) -> Result<Recording> {
    let session = recorder.0.lock().map_err(failed)?.take();
    session.ok_or("idle")?.finish()
}

/// Hands the recorded file to the page, in parts.
#[tauri::command(async)]
pub fn recording_read(app: AppHandle, offset: u64) -> Result<Response> {
    let mut file = fs::File::open(file_path(&app)?).map_err(failed)?;
    file.seek(SeekFrom::Start(offset)).map_err(failed)?;
    let mut bytes = Vec::new();
    file.take(MAX_CHUNK_BYTES)
        .read_to_end(&mut bytes)
        .map_err(failed)?;
    Ok(Response::new(bytes))
}

/// Turns the microphone off and deletes the file, if there is one.
#[tauri::command(async)]
pub fn recording_discard(app: AppHandle) {
    discard(&app);
}

pub fn discard(app: &AppHandle) {
    let session = match app.state::<Recorder>().0.lock() {
        Ok(mut session) => session.take(),
        Err(_) => None,
    };
    if let Some(session) = session {
        let _ = session.finish();
    }
    if let Ok(path) = file_path(app) {
        let _ = fs::remove_file(path);
    }
}

#[cfg(windows)]
mod system {
    use super::{failed, Microphone, Result, SAMPLE_RATE};
    use std::{marker::PhantomData, slice, thread, time::Duration};
    use windows::{
        core::{Error, HSTRING, PWSTR},
        Win32::{
            Devices::FunctionDiscovery::PKEY_Device_FriendlyName,
            Foundation::{E_ACCESSDENIED, ERROR_NOT_FOUND},
            Media::Audio::{
                eCapture, eConsole, IAudioCaptureClient, IAudioClient, IMMDevice,
                IMMDeviceEnumerator, MMDeviceEnumerator, AUDCLNT_BUFFERFLAGS_SILENT,
                AUDCLNT_E_DEVICE_INVALIDATED, AUDCLNT_E_DEVICE_IN_USE,
                AUDCLNT_E_EXCLUSIVE_MODE_ONLY, AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM, AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
                DEVICE_STATE_ACTIVE, WAVEFORMATEX, WAVE_FORMAT_PCM,
            },
            System::Com::{
                CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
                COINIT_MULTITHREADED, STGM_READ,
            },
        },
    };

    /// In units of 100 nanoseconds: one second, so that a busy computer does
    /// not lose sound.
    const BUFFER_TIME: i64 = 10_000_000;
    const WAIT: Duration = Duration::from_millis(10);

    fn to_code(error: Error) -> String {
        match error.code() {
            E_ACCESSDENIED => "denied".to_owned(),
            AUDCLNT_E_DEVICE_IN_USE | AUDCLNT_E_EXCLUSIVE_MODE_ONLY => "busy".to_owned(),
            AUDCLNT_E_DEVICE_INVALIDATED => "missing".to_owned(),
            code if code == ERROR_NOT_FOUND.to_hresult() => "missing".to_owned(),
            _ => failed(error),
        }
    }

    /// Keeps COM on for this thread. It cannot move to another one.
    struct Com(PhantomData<*const ()>);

    impl Com {
        fn start() -> Result<Self> {
            // SAFETY: paired with the call in drop, on the same thread
            unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.ok().map_err(to_code)?;
            Ok(Self(PhantomData))
        }
    }

    impl Drop for Com {
        fn drop(&mut self) {
            // SAFETY: only exists after CoInitializeEx worked
            unsafe { CoUninitialize() }
        }
    }

    unsafe fn take_text(text: PWSTR) -> String {
        let copy = text.to_string().unwrap_or_default();
        CoTaskMemFree(Some(text.0.cast()));
        copy
    }

    unsafe fn read_name(device: &IMMDevice) -> windows::core::Result<String> {
        let properties = device.OpenPropertyStore(STGM_READ)?;
        Ok(properties.GetValue(&PKEY_Device_FriendlyName)?.to_string())
    }

    pub fn list() -> Result<Vec<Microphone>> {
        let _com = Com::start()?;
        // SAFETY: only calls on the objects that Windows returns
        unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(to_code)?;
            let default = enumerator
                .GetDefaultAudioEndpoint(eCapture, eConsole)
                .and_then(|device| device.GetId())
                .map(|id| take_text(id))
                .ok();
            let devices = enumerator
                .EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE)
                .map_err(to_code)?;
            let mut microphones = Vec::new();
            for index in 0..devices.GetCount().map_err(to_code)? {
                // One may be unplugged meanwhile
                let Ok(device) = devices.Item(index) else { continue };
                let Ok(id) = device.GetId().map(|id| take_text(id)) else { continue };
                let name = read_name(&device).unwrap_or_default();
                microphones.push(Microphone {
                    is_default: default.as_ref() == Some(&id),
                    name: if name.is_empty() { "Microfone".to_owned() } else { name },
                    id,
                });
            }
            Ok(microphones)
        }
    }

    pub struct Source {
        capture: IAudioCaptureClient,
        client: IAudioClient,
        // Last, so that it goes after the objects above
        _com: Com,
    }

    pub fn open(id: Option<&str>) -> Result<Source> {
        let com = Com::start()?;
        let format = WAVEFORMATEX {
            wFormatTag: WAVE_FORMAT_PCM as u16,
            nChannels: 1,
            nSamplesPerSec: SAMPLE_RATE,
            nAvgBytesPerSec: SAMPLE_RATE * 2,
            nBlockAlign: 2,
            wBitsPerSample: 16,
            cbSize: 0,
        };
        // SAFETY: the format lives through the call that reads it
        let open = || unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let device = match id {
                Some(id) => enumerator.GetDevice(&HSTRING::from(id))?,
                None => enumerator.GetDefaultAudioEndpoint(eCapture, eConsole)?,
            };
            let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
            client.Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                // Windows converts from whatever the microphone uses
                AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
                BUFFER_TIME,
                0,
                &format,
                None,
            )?;
            let capture: IAudioCaptureClient = client.GetService()?;
            client.Start()?;
            Ok((capture, client))
        };
        let (capture, client) = open().map_err(to_code)?;
        Ok(Source { capture, client, _com: com })
    }

    impl super::Source for Source {
        fn read(&mut self, samples: &mut Vec<i16>) -> Result<()> {
            // SAFETY: Windows says how many samples each buffer has, and it is
            // given back before asking for the next one
            let mut read_all = || unsafe {
                while self.capture.GetNextPacketSize()? > 0 {
                    let (mut data, mut count, mut flags) = (std::ptr::null_mut(), 0, 0);
                    self.capture.GetBuffer(&mut data, &mut count, &mut flags, None, None)?;
                    let length = count as usize;
                    if flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 || data.is_null() {
                        samples.resize(samples.len() + length, 0);
                    } else {
                        samples.extend_from_slice(slice::from_raw_parts(data.cast::<i16>(), length));
                    }
                    self.capture.ReleaseBuffer(count)?;
                }
                Ok(())
            };
            read_all().map_err(to_code)?;
            if samples.is_empty() {
                thread::sleep(WAIT);
            }
            Ok(())
        }
    }

    impl Drop for Source {
        fn drop(&mut self) {
            // SAFETY: the client was started and is still alive
            let _ = unsafe { self.client.Stop() };
        }
    }
}

/// Through the programs of PulseAudio, which PipeWire also answers to.
#[cfg(not(windows))]
mod system {
    use super::{failed, Microphone, Result, SAMPLE_RATE};
    use serde_json::Value;
    use std::{
        io::Read,
        process::{Child, ChildStdout, Command, Stdio},
    };

    fn ask(arguments: &[&str]) -> Result<Vec<u8>> {
        let output = Command::new("pactl").args(arguments).output().map_err(failed)?;
        Ok(output.stdout)
    }

    pub fn list() -> Result<Vec<Microphone>> {
        let default = ask(&["get-default-source"])?;
        let default = String::from_utf8_lossy(&default).trim().to_owned();
        let sources: Value =
            serde_json::from_slice(&ask(&["--format=json", "list", "sources"])?).map_err(failed)?;
        Ok(sources
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|source| {
                let id = source["name"].as_str()?;
                // These record what the computer plays
                (!id.ends_with(".monitor")).then(|| Microphone {
                    id: id.to_owned(),
                    name: source["description"].as_str().unwrap_or(id).to_owned(),
                    is_default: id == default,
                })
            })
            .collect())
    }

    pub struct Source {
        program: Child,
        output: ChildStdout,
    }

    pub fn open(id: Option<&str>) -> Result<Source> {
        if !list()?.iter().any(|one| id.is_none_or(|id| id == one.id)) {
            return Err("missing".to_owned());
        }
        let mut command = Command::new("parec");
        command.args(["--format=s16le", "--channels=1", "--latency-msec=50"]);
        command.arg(format!("--rate={SAMPLE_RATE}"));
        if let Some(id) = id {
            command.arg(format!("--device={id}"));
        }
        let mut program = command.stdout(Stdio::piped()).spawn().map_err(failed)?;
        let output = program.stdout.take().ok_or_else(|| failed("no output"))?;
        Ok(Source { program, output })
    }

    impl super::Source for Source {
        fn read(&mut self, samples: &mut Vec<i16>) -> Result<()> {
            let mut bytes = [0; 4800];
            self.output.read_exact(&mut bytes).map_err(|_| "missing".to_owned())?;
            samples.extend(bytes.chunks_exact(2).map(|pair| i16::from_le_bytes([pair[0], pair[1]])));
            Ok(())
        }
    }

    impl Drop for Source {
        fn drop(&mut self) {
            let _ = self.program.kill();
            let _ = self.program.wait();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::RefCell, io::Cursor};

    /// Gives one second of a steady sound and is then unplugged.
    struct Fake(u32);

    impl Source for Fake {
        fn read(&mut self, samples: &mut Vec<i16>) -> Result<()> {
            if self.0 == 10 {
                return Err("missing".to_owned());
            }
            self.0 += 1;
            samples.extend([16_384i16; 4_800]);
            Ok(())
        }
    }

    #[test]
    fn keeps_what_was_recorded_when_the_microphone_goes() {
        let mut file = Cursor::new(Vec::new());
        let events = RefCell::new(Vec::new());
        let report = |event| events.borrow_mut().push(event);
        let recording =
            record(&mut Fake(0), &mut file, &AtomicBool::new(false), &report).unwrap();
        let bytes = file.into_inner();
        assert_eq!(recording.seconds, 1.0);
        assert_eq!(recording.size, bytes.len() as u64);
        assert_eq!(bytes.len(), 44 + 96_000);
        assert_eq!(bytes[4..8], (36 + 96_000u32).to_le_bytes());
        assert_eq!(bytes[40..44], 96_000u32.to_le_bytes());
        assert_eq!(bytes[44..46], 16_384i16.to_le_bytes());
        let events = events.into_inner();
        assert!(matches!(events[0], Event::Level { level, .. } if (0.89..0.91).contains(&level)));
        assert!(matches!(events.last(), Some(Event::Ended { code }) if code == "missing"));
    }

    #[test]
    fn level_goes_from_silence_to_the_loudest() {
        assert_eq!(to_level(0), 0.0);
        assert_eq!(to_level(32_768), 1.0);
    }

    #[cfg(windows)]
    #[test]
    fn asks_windows_for_the_microphones() {
        let microphones = recording_devices().unwrap();
        assert!(microphones.iter().filter(|one| one.is_default).count() <= 1);
        assert!(microphones.iter().all(|one| !one.id.is_empty() && !one.name.is_empty()));
        // Opening one that does not exist never turns on another
        assert!(system::open(Some("{0.0.1.00000000}.{00000000-0000-0000-0000-000000000000}")).is_err());
    }
}
