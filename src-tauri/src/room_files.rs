use serde::Serialize;
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{Read, Seek, SeekFrom},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, LazyLock, Mutex, OnceLock,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{Emitter, Manager, WebviewWindow};

const PIECE_SIZE: u32 = 4 * 1024 * 1024;
static TEMP_ROOT: OnceLock<PathBuf> = OnceLock::new();
static DOWNLOADS: LazyLock<Mutex<HashMap<String, Download>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

struct Download {
    path: PathBuf,
    cancelled: Arc<AtomicBool>,
}

pub fn temporary_directory(kind: &str) -> Result<PathBuf, String> {
    let root = TEMP_ROOT.get_or_init(|| {
        let time = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        std::env::temp_dir().join(format!(
            "krutoy-player-{}-{}",
            std::process::id(),
            time.as_nanos()
        ))
    });
    let path = root.join(kind);
    fs::create_dir_all(&path).map_err(|error| error.to_string())?;
    Ok(path)
}

pub fn validate_room_media_url(url: &str) -> Result<(), String> {
    let parsed = tauri::Url::parse(url).map_err(|_| "Некорректный адрес трека.")?;
    let allowed = match (parsed.scheme(), parsed.host_str()) {
        ("http", Some("127.0.0.1")) => parsed.port().is_some(),
        ("https", Some(host)) => host
            .strip_suffix(".trycloudflare.com")
            .is_some_and(|name| !name.is_empty() && !name.contains('.')),
        _ => false,
    };
    let path: Vec<_> = parsed.path().split('/').collect();
    if !allowed
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || path.len() != 5
        || path[1] != "rooms"
        || !matches!(path[3], "audio" | "proposal-media")
    {
        return Err("Разрешены только файлы текущего формата комнаты.".into());
    }
    Ok(())
}

pub fn curl() -> Command {
    let windows = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
    let mut command = Command::new(PathBuf::from(windows).join("System32").join("curl.exe"));
    command
        .creation_flags(0x08000000)
        .args([
            "-q",
            "--fail",
            "--silent",
            "--connect-timeout",
            "15",
            "--speed-time",
            "90",
            "--speed-limit",
            "1",
        ])
        .stdin(Stdio::null())
        .stderr(Stdio::null());
    command
}

fn local_source(window: &WebviewWindow, path: &str) -> Result<PathBuf, String> {
    let file = Path::new(path);
    if window.label() != "main"
        || !file.is_absolute()
        || !window.app_handle().asset_protocol_scope().is_allowed(file)
    {
        return Err("Файл вне подключённой медиатеки.".into());
    }
    Ok(file.to_owned())
}

#[tauri::command]
pub async fn room_file_size(window: WebviewWindow, path: String) -> Result<u64, String> {
    let path = local_source(&window, &path)?;
    tauri::async_runtime::spawn_blocking(move || {
        let file = fs::metadata(path).map_err(|error| error.to_string())?;
        if !file.is_file() || file.len() == 0 {
            return Err("Файл пуст или недоступен.".into());
        }
        Ok(file.len())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn read_room_piece(
    window: WebviewWindow,
    path: String,
    offset: u64,
    length: u32,
) -> Result<tauri::ipc::Response, String> {
    if length == 0 || length > PIECE_SIZE {
        return Err("Недопустимый размер части файла.".into());
    }
    let path = local_source(&window, &path)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut source = File::open(path).map_err(|error| error.to_string())?;
        source
            .seek(SeekFrom::Start(offset))
            .map_err(|error| error.to_string())?;
        let mut buffer = vec![0; length as usize];
        source
            .read_exact(&mut buffer)
            .map_err(|error| error.to_string())?;
        Ok(tauri::ipc::Response::new(buffer))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[derive(Clone, Serialize)]
struct BufferProgress<'a> {
    id: &'a str,
    bytes: u64,
}

#[tauri::command]
pub async fn buffer_room_track(
    window: WebviewWindow,
    url: String,
    id: String,
    extension: String,
) -> Result<String, String> {
    if window.label() != "main"
        || id.len() != 36
        || !id
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
        || !crate::media::supported_extension(&extension)
    {
        return Err("Недопустимая загрузка комнаты.".into());
    }
    validate_room_media_url(&url)?;
    let path = temporary_directory("playback")?.join(format!("{id}{extension}"));
    let cancelled = Arc::new(AtomicBool::new(false));
    {
        let mut jobs = DOWNLOADS.lock().map_err(|error| error.to_string())?;
        if jobs.contains_key(&id) {
            return Err("Файл уже загружается.".into());
        }
        jobs.insert(
            id.clone(),
            Download {
                path: path.clone(),
                cancelled: cancelled.clone(),
            },
        );
    }
    tauri::async_runtime::spawn_blocking(move || {
        let result = (|| {
            let file = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&path)?;
            let mut child = curl()
                .args(["--url", &url])
                .stdout(Stdio::from(file))
                .spawn()?;
            let mut last_bytes = 0;
            loop {
                if cancelled.load(Ordering::Relaxed) {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(std::io::Error::other("Загрузка остановлена."));
                }
                if let Some(status) = child.try_wait()? {
                    if !status.success() || fs::metadata(&path)?.len() == 0 {
                        return Err(std::io::Error::other("Не удалось скачать файл."));
                    }
                    break;
                }
                let bytes = fs::metadata(&path)
                    .map(|file| file.len())
                    .unwrap_or_default();
                if bytes != last_bytes {
                    let _ = window.emit("room-buffer-progress", BufferProgress { id: &id, bytes });
                    last_bytes = bytes;
                }
                std::thread::sleep(Duration::from_millis(200));
            }
            Ok::<_, std::io::Error>(())
        })()
        .map_err(|error| error.to_string())
        .and_then(|_| {
            window
                .app_handle()
                .asset_protocol_scope()
                .allow_file(&path)
                .map_err(|error| error.to_string())
        });
        if result.is_err() || cancelled.load(Ordering::Relaxed) {
            let _ = release_download(&id);
            let _ = fs::remove_file(&path);
        }
        result.map(|_| path.to_string_lossy().into_owned())
    })
    .await
    .map_err(|error| error.to_string())?
}

fn release_download(id: &str) -> Result<(), String> {
    let job = DOWNLOADS
        .lock()
        .map_err(|error| error.to_string())?
        .remove(id);
    if let Some(job) = job {
        job.cancelled.store(true, Ordering::Relaxed);
        let _ = fs::remove_file(job.path);
    }
    Ok(())
}

#[tauri::command]
pub async fn discard_room_buffer(window: WebviewWindow, id: String) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Загрузка доступна из главного окна.".into());
    }
    release_download(&id)
}

pub fn close() {
    if let Ok(jobs) = DOWNLOADS.lock() {
        for job in jobs.values() {
            job.cancelled.store(true, Ordering::Relaxed);
        }
    }
    if let Some(root) = TEMP_ROOT.get() {
        for _ in 0..4 {
            if !root.exists() || fs::remove_dir_all(root).is_ok() {
                break;
            }
            std::thread::sleep(Duration::from_millis(200));
        }
    }
}
