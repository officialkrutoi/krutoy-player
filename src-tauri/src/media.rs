use serde::Serialize;
use std::{
    collections::{hash_map::DefaultHasher, HashMap, HashSet},
    fs,
    hash::{Hash, Hasher},
    io,
    os::windows::{ffi::OsStrExt, process::CommandExt},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{LazyLock, Mutex},
};
use tauri::{AppHandle, DragDropEvent, Emitter, Manager, WebviewWindow, Window};
use walkdir::WalkDir;
use windows::{
    core::PCWSTR,
    Win32::{
        Foundation::ERROR_NOT_SAME_DEVICE,
        Storage::FileSystem::{MoveFileExW, MOVE_FILE_FLAGS},
        UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_CONTROL},
    },
};

static FORMATS: LazyLock<HashMap<String, String>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../ui/media-formats.json")).expect("media format table")
});
static CONVERSION: Mutex<()> = Mutex::new(());
static IMPORT_DROP: Mutex<ImportDrop> = Mutex::new(ImportDrop {
    files: false,
    folders: false,
    preview_move: false,
    pending_move: Vec::new(),
});

struct ImportDrop {
    files: bool,
    folders: bool,
    preview_move: bool,
    pending_move: Vec<PathBuf>,
}

pub fn external_drop(window: &Window, event: &DragDropEvent) {
    let mut state = IMPORT_DROP
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let control = unsafe { GetAsyncKeyState(i32::from(VK_CONTROL.0)) < 0 };
    let payload = match event {
        DragDropEvent::Enter { paths, .. } => {
            state.files = paths
                .iter()
                .any(|path| media_type(path).is_some() && path.is_file());
            state.folders = paths.iter().any(|path| path.is_dir());
            state.preview_move = control && state.files;
            serde_json::json!({ "type": "preview", "files": state.files, "folders": state.folders, "moveFiles": state.preview_move })
        }
        DragDropEvent::Over { .. } if state.files && state.preview_move != control => {
            state.preview_move = control;
            serde_json::json!({ "type": "preview", "files": true, "folders": state.folders, "moveFiles": control })
        }
        DragDropEvent::Drop { paths, .. } => {
            let files: Vec<_> = paths
                .iter()
                .filter(|path| media_type(path).is_some() && path.is_file())
                .cloned()
                .collect();
            let folders: Vec<_> = paths.iter().filter(|path| path.is_dir()).collect();
            let move_files = control && !files.is_empty();
            state.pending_move = if move_files {
                files.clone()
            } else {
                Vec::new()
            };
            state.files = false;
            serde_json::json!({ "type": "drop", "files": files, "folders": folders, "moveFiles": move_files })
        }
        DragDropEvent::Leave => {
            state.files = false;
            serde_json::json!({ "type": "leave" })
        }
        _ => return,
    };
    drop(state);
    let _ = window.emit_to(window.label(), "library-external-drop", payload);
}

pub fn supported_extension(extension: &str) -> bool {
    FORMATS.contains_key(extension)
}

pub fn media_type(path: &Path) -> Option<bool> {
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    FORMATS
        .get(&format!(".{extension}"))
        .map(|mime| mime.starts_with("video/") || matches!(extension.as_str(), "rm" | "rmvb"))
}

fn decoder() -> Result<Command, String> {
    let mut command = Command::new(crate::waveform::ffmpeg().ok_or("FFmpeg недоступен.")?);
    command
        .creation_flags(0x08000000)
        .args([
            "-nostdin",
            "-hide_banner",
            "-protocol_whitelist",
            "file,pipe",
        ])
        .stdin(Stdio::null());
    Ok(command)
}

pub fn probe_duration(path: &Path) -> f64 {
    let Ok(mut command) = decoder() else {
        return 0.0;
    };
    let Ok(info) = command.arg("-i").arg(path).output() else {
        return 0.0;
    };
    String::from_utf8_lossy(&info.stderr)
        .lines()
        .find_map(|line| {
            let time = line
                .trim_start()
                .strip_prefix("Duration: ")?
                .split(',')
                .next()?;
            let values: Vec<f64> = time
                .split(':')
                .map(str::parse)
                .collect::<Result<_, _>>()
                .ok()?;
            (values.len() == 3).then(|| values[0] * 3600.0 + values[1] * 60.0 + values[2])
        })
        .unwrap_or(0.0)
}

fn checked_media(window: &WebviewWindow, path: String) -> Result<PathBuf, String> {
    let path = PathBuf::from(path);
    if window.label() != "main"
        || !path.is_absolute()
        || !path.is_file()
        || media_type(&path).is_none()
        || !window.app_handle().asset_protocol_scope().is_allowed(&path)
    {
        return Err("Файл вне подключённой медиатеки или недоступен.".into());
    }
    Ok(path)
}

#[tauri::command]
pub async fn video_frames(
    window: WebviewWindow,
    path: String,
    position: f64,
    keyframes: bool,
) -> Result<Vec<f64>, String> {
    let path = checked_media(&window, path)?;
    if !position.is_finite() || position < 0.0 {
        return Err("Некорректное время кадра.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let start = if keyframes {
            0.0
        } else {
            (position - 2.0).max(0.0)
        };
        let mut command = decoder()?;
        if keyframes {
            command.args(["-skip_frame", "nokey"]);
        } else {
            command.args(["-ss", &start.to_string()]);
        }
        command.arg("-i").arg(path).args([
            "-map",
            "0:v:0",
            "-an",
            "-sn",
            "-dn",
            "-vf",
            "showinfo=checksum=0",
            "-fps_mode",
            "passthrough",
        ]);
        if !keyframes {
            command.args(["-t", "4"]);
        }
        let output = command
            .args(["-f", "null", "-"])
            .output()
            .map_err(|error| error.to_string())?;
        if !output.status.success() {
            return Err("Не удалось прочитать кадры.".into());
        }
        let mut frames = Vec::new();
        let mut time_base = None;
        for line in String::from_utf8_lossy(&output.stderr).lines() {
            if !line.contains("Parsed_showinfo_") {
                continue;
            }
            if let Some((_, value)) = line.split_once("config in time_base: ") {
                time_base = value.split_once(',').and_then(|(ratio, _)| {
                    let (numerator, denominator) = ratio.split_once('/')?;
                    let unit = numerator.parse::<f64>().ok()? / denominator.parse::<f64>().ok()?;
                    (unit.is_finite() && unit > 0.0).then_some(unit)
                });
                continue;
            }
            if keyframes && !line.contains("iskey:1") {
                continue;
            }
            let pts = line
                .split_once(" pts:")
                .and_then(|(_, value)| value.split_whitespace().next()?.parse::<i64>().ok());
            if let Some((pts, unit)) = pts.zip(time_base) {
                frames.push(start + pts as f64 * unit);
            }
        }
        frames.sort_by(f64::total_cmp);
        frames.dedup();
        Ok(frames)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn prepare_compatible_media(
    window: WebviewWindow,
    path: String,
    video: bool,
) -> Result<String, String> {
    let path = checked_media(&window, path)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _conversion = CONVERSION.lock().map_err(|error| error.to_string())?;
        let metadata = fs::metadata(&path).map_err(|error| error.to_string())?;
        let mut key = DefaultHasher::new();
        path.hash(&mut key);
        metadata.len().hash(&mut key);
        metadata.modified().ok().hash(&mut key);
        let folder = app
            .path()
            .app_cache_dir()
            .map_err(|error| error.to_string())?
            .join("compatible-media");
        fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
        app.asset_protocol_scope()
            .allow_directory(&folder, false)
            .map_err(|error| error.to_string())?;
        let ext = if video { "mp4" } else { "flac" };
        let output = folder.join(format!("{:016x}.{ext}", key.finish()));
        if !output.is_file() {
            let temp = output.with_extension(format!("partial.{ext}"));
            let mut command = decoder()?;
            command.args(["-v", "error", "-y", "-i"]).arg(&path).args([
                "-map_metadata",
                "-1",
                "-sn",
                "-dn",
            ]);
            if video {
                command.args([
                    "-map",
                    "0:v:0",
                    "-map",
                    "0:a:0?",
                    "-vf",
                    "pad=ceil(iw/2)*2:ceil(ih/2)*2",
                    "-c:v",
                    "libx264",
                    "-preset",
                    "veryfast",
                    "-pix_fmt",
                    "yuv420p",
                    "-c:a",
                    "aac",
                    "-ac",
                    "2",
                    "-movflags",
                    "+faststart",
                ]);
            } else {
                command.args(["-map", "0:a:0", "-vn", "-c:a", "flac", "-ac", "2"]);
            }
            let encoded = command
                .arg(&temp)
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
            if !encoded.is_ok_and(|status| status.success()) {
                let _ = fs::remove_file(&temp);
                return Err("FFmpeg не смог открыть этот файл.".into());
            }
            fs::rename(&temp, &output).map_err(|error| error.to_string())?;
        }
        Ok(output.to_string_lossy().into_owned())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn video_thumbnail(window: WebviewWindow, path: String) -> Result<String, String> {
    let path = checked_media(&window, path)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let metadata = fs::metadata(&path).map_err(|error| error.to_string())?;
        let mut key = DefaultHasher::new();
        path.hash(&mut key);
        metadata.len().hash(&mut key);
        metadata.modified().ok().hash(&mut key);
        let folder = app
            .path()
            .app_cache_dir()
            .map_err(|error| error.to_string())?
            .join("clip-thumbnails");
        fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
        app.asset_protocol_scope()
            .allow_directory(&folder, false)
            .map_err(|error| error.to_string())?;
        let output = folder.join(format!("{:016x}.jpg", key.finish()));
        if !output.is_file() {
            let render = |position: &str| {
                decoder().and_then(|mut command| {
                    command
                        .args(["-v", "error", "-y", "-ss", position, "-i"])
                        .arg(&path)
                        .args([
                            "-map",
                            "0:v:0",
                            "-vf",
                            "scale=192:-2",
                            "-frames:v",
                            "1",
                            "-update",
                            "1",
                        ])
                        .arg(&output)
                        .stdout(Stdio::null())
                        .stderr(Stdio::null())
                        .status()
                        .map_err(|err| err.to_string())
                })
            };
            render("1")?;
            if !output.is_file() {
                render("0")?;
            }
        }
        output
            .is_file()
            .then(|| output.to_string_lossy().into_owned())
            .ok_or("Кадр недоступен.".into())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[derive(Serialize, Default)]
pub struct ImportResult {
    imported: usize,
    existing: usize,
    failed: usize,
}

#[tauri::command]
pub async fn import_media_files(
    window: WebviewWindow,
    paths: Vec<String>,
    destination: String,
    move_files: Option<bool>,
) -> Result<ImportResult, String> {
    if window.label() != "main" {
        return Err("Импорт доступен в главном окне.".into());
    }
    let move_files = move_files.unwrap_or_default();
    let paths: Vec<_> = paths.into_iter().map(PathBuf::from).collect();
    if move_files {
        let mut state = IMPORT_DROP
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if paths
            .iter()
            .any(|source| !state.pending_move.contains(source))
        {
            return Err("Перетащи файлы с зажатым Ctrl, чтобы переместить их.".into());
        }
        state.pending_move.clear();
    }
    tauri::async_runtime::spawn_blocking(move || {
        let target = PathBuf::from(destination);
        if !target.is_absolute() || !target.is_dir() {
            return Err("Папка для импорта недоступна.".into());
        }
        let target = fs::canonicalize(target).map_err(|error| error.to_string())?;
        let mut summary = ImportResult::default();
        for source in paths {
            if !source.is_absolute() || !source.is_file() || media_type(&source).is_none() {
                summary.failed += 1;
                continue;
            }
            let name = source.file_name().unwrap_or_default();
            let output = target.join(name);
            if fs::canonicalize(&source).ok().as_ref() == fs::canonicalize(&output).ok().as_ref()
                && output.is_file()
            {
                summary.existing += 1;
                continue;
            }
            match transfer_import(&source, &target, move_files) {
                Ok(()) => summary.imported += 1,
                Err(_) => summary.failed += 1,
            }
        }
        Ok(summary)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn transfer_import(source: &Path, target: &Path, move_file: bool) -> io::Result<()> {
    let stem = source.file_stem().unwrap_or_default().to_string_lossy();
    let extension = source.extension().unwrap_or_default().to_string_lossy();
    let mut try_rename = move_file;
    if move_file && !fs::symlink_metadata(source)?.is_file() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Expected a regular file",
        ));
    }
    for index in 0u64.. {
        let output = if index == 0 {
            target.join(source.file_name().unwrap_or_default())
        } else {
            target.join(format!("{stem} ({index}).{extension}"))
        };
        if try_rename {
            match rename_import(source, &output) {
                Ok(()) => return Ok(()),
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(error) if error.raw_os_error() == Some(ERROR_NOT_SAME_DEVICE.0 as i32) => {
                    try_rename = false
                }
                Err(error) => return Err(error),
            }
        }
        let mut input = fs::File::open(source)?;
        let mut file = match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&output)
        {
            Ok(file) => file,
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(err),
        };
        let result = io::copy(&mut input, &mut file).map(|_| ()).and_then(|()| {
            if move_file {
                file.sync_all()
            } else {
                Ok(())
            }
        });
        drop(file);
        drop(input);
        let result = result.and_then(|()| {
            if move_file {
                fs::remove_file(source)
            } else {
                Ok(())
            }
        });
        if result.is_err() {
            let _ = fs::remove_file(output);
        }
        return result;
    }
    unreachable!()
}

fn rename_import(source: &Path, output: &Path) -> io::Result<()> {
    let source: Vec<_> = source.as_os_str().encode_wide().chain([0]).collect();
    let output: Vec<_> = output.as_os_str().encode_wide().chain([0]).collect();
    unsafe {
        MoveFileExW(
            PCWSTR(source.as_ptr()),
            PCWSTR(output.as_ptr()),
            MOVE_FILE_FLAGS(0),
        )
    }
    .map_err(|error| io::Error::from_raw_os_error(error.code().0 & 0xffff))
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct StorageCount {
    bytes: u64,
    media_bytes: u64,
    tracks: u64,
    seconds: f64,
    available: bool,
}

#[derive(Serialize)]
pub struct StorageSummary {
    folders: Vec<StorageCount>,
    total: StorageCount,
    downloads: StorageCount,
}

fn windows_key(path: &Path) -> String {
    path.to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_lowercase()
}

#[tauri::command]
pub async fn library_storage(
    window: WebviewWindow,
    roots: Vec<String>,
    downloads: Option<String>,
) -> Result<StorageSummary, String> {
    if window.label() != "main" {
        return Err("Медиатека доступна в главном окне.".into());
    }
    let app: AppHandle = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        use lofty::{file::AudioFile, probe::Probe};
        let index: HashMap<String, crate::IndexedTrack> = app
            .path()
            .app_cache_dir()
            .ok()
            .and_then(|path| fs::read(path.join("library-index-v4.json")).ok())
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        let downloads = downloads.map(PathBuf::from).or_else(|| {
            app.path()
                .download_dir()
                .ok()
                .map(|path| path.join("Крутой Player"))
        });
        let mut indexed_durations = HashMap::new();
        let mut counted = HashSet::new();
        let mut total = StorageCount {
            available: true,
            ..Default::default()
        };
        let mut folder = |root: &Path| {
            let mut info = StorageCount {
                available: root.is_absolute() && root.is_dir(),
                ..Default::default()
            };
            if !info.available {
                return info;
            }
            for item in WalkDir::new(root)
                .follow_links(false)
                .into_iter()
                .filter_map(Result::ok)
            {
                if !item.file_type().is_file() {
                    continue;
                }
                let Ok(metadata) = item.metadata() else {
                    continue;
                };
                info.bytes = info.bytes.saturating_add(metadata.len());
                if media_type(item.path()).is_none() {
                    continue;
                }
                let key = windows_key(item.path());
                let duration = *indexed_durations.entry(key.clone()).or_insert_with(|| {
                    index
                        .get(&key)
                        .map(|entry| entry.track.duration)
                        .filter(|seconds| *seconds > 0.0)
                        .or_else(|| {
                            Probe::open(item.path())
                                .and_then(Probe::read)
                                .ok()
                                .map(|file| file.properties().duration().as_secs_f64())
                                .filter(|seconds| *seconds > 0.0)
                        })
                        .unwrap_or_else(|| probe_duration(item.path()))
                });
                info.tracks += 1;
                info.seconds += duration;
                info.media_bytes = info.media_bytes.saturating_add(metadata.len());
                if counted.insert(key) {
                    total.tracks += 1;
                    total.seconds += duration;
                    total.media_bytes = total.media_bytes.saturating_add(metadata.len());
                }
            }
            info
        };
        let folders = roots.iter().map(|path| folder(Path::new(path))).collect();
        let downloads = downloads.as_deref().map(&mut folder).unwrap_or_default();
        Ok(StorageSummary {
            folders,
            total,
            downloads,
        })
    })
    .await
    .map_err(|error| error.to_string())?
}
