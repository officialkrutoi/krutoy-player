#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod audio_session;
mod database;
mod personal_art;
mod desktop_features;
mod discord_presence;
mod discord_voice;
mod media;
mod library_files;
mod taskbar;
mod updater;
mod visualizer;
mod waveform;

use lofty::{
    file::{AudioFile, TaggedFileExt},
    probe::Probe,
    tag::{Accessor, ItemKey},
};
use matroska_demuxer::MatroskaFile;
use serde::{Deserialize, Serialize};
use std::{
    collections::{hash_map::DefaultHasher, HashMap, HashSet},
    fs,
    hash::{Hash, Hasher},
    io::BufReader,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use walkdir::WalkDir;

static SCAN_LOCK: Mutex<()> = Mutex::new(());

#[tauri::command]
fn reveal_track(app: AppHandle, path: String) -> Result<(), String> {
    if !app.asset_protocol_scope().is_allowed(Path::new(&path)) {
        return Err("Файл не найден в подключённой медиатеке.".into());
    }
    reveal_file(&path)
}

fn reveal_file(path: &str) -> Result<(), String> {
    use std::{os::windows::process::CommandExt, process::Command};
    let file = Path::new(path);
    if !file.is_absolute() || path.contains('"') || !file.is_file() {
        return Err("Файл больше не найден на диске.".into());
    }
    let windows = std::env::var_os("SystemRoot").ok_or("Не найдена папка Windows.")?;
    // Select in the existing Explorer view, including off-screen items.
    let script = r#"
$ErrorActionPreference = 'Stop'
$p = $env:PLAYER_REVEAL
$dir = [IO.Path]::GetDirectoryName($p)
$name = [IO.Path]::GetFileName($p)
try { $shell = New-Object -ComObject Shell.Application } catch {
    & explorer.exe "/select,`"$p`""
    exit
}
try {
    Add-Type -Namespace Player -Name Focus -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h,int n);'
} catch {}
for ($i=0; $i -lt 24; $i++) {
    $matched = $false
    foreach ($w in $shell.Windows()) {
        try {
            if ($w.Document.Folder.Self.Path -ne $dir) { continue }
            $matched = $true
            $item = $w.Document.Folder.ParseName($name)
            if (!$item) { continue }
            $w.Document.SelectItem($item, 29)
            try {
                $h = [IntPtr]([long]$w.HWND)
                if ([Player.Focus]::IsIconic($h)) { [void][Player.Focus]::ShowWindow($h,9) }
                [void][Player.Focus]::SetForegroundWindow($h)
            } catch {}
            $w.Document.SelectItem($item, 29)
            exit 0
        } catch { continue }
    }
    if ($i -eq 0 -and !$matched) { $shell.Open($dir) }
    Start-Sleep -Milliseconds 100
}
"#;
    if Command::new(PathBuf::from(&windows).join(r"System32\WindowsPowerShell\v1.0\powershell.exe"))
        .args(["-NoProfile","-NonInteractive","-Command",script]).env("PLAYER_REVEAL",path)
        .creation_flags(0x08000000).spawn().is_ok() { return Ok(()); }
    Command::new(PathBuf::from(windows).join("explorer.exe"))
        .raw_arg(format!("/select,\"{}\"", path))
        .spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[tauri::command]
fn open_library_folder(app: AppHandle, path: String) -> Result<(), String> {
    let folder = Path::new(&path);
    if !folder.is_absolute()
        || path.contains('"')
        || !folder.is_dir()
        || !app.asset_protocol_scope().is_allowed(folder)
    {
        return Err("Папка не найдена в подключённой медиатеке.".into());
    }
    let windows = std::env::var_os("SystemRoot").ok_or("Не найдена папка Windows.")?;
    std::process::Command::new(PathBuf::from(windows).join("explorer.exe"))
        .arg(folder)
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Track {
    path: String,
    title: String,
    artist: String,
    artist_credits: Vec<String>,
    album: String,
    album_from_folder: bool,
    bitrate: Option<u32>,
    sample_rate: Option<u32>,
    bit_depth: Option<u8>,
    album_artist: String,
    year: Option<u32>,
    disc: u32,
    number: u32,
    duration: f64,
    video: bool,
    cover: Option<String>,
    #[serde(default)]
    artwork_key: Option<String>,
    genre: String,
    mood: String,
    file_date: u64,
}

#[derive(Serialize)]
struct Library {
    tracks: Vec<Track>,
    unavailable: Vec<String>,
    skipped: usize,
}

#[derive(Deserialize, Serialize)]
struct IndexedTrack {
    modified: Duration,
    size: u64,
    track: Track,
}

fn path_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn embedded_cover(cache: &Path, data: &[u8]) -> Option<String> {
    let extension = if data.starts_with(b"\x89PNG\r\n\x1a\n") {
        "png"
    } else if data.starts_with(b"\xff\xd8\xff") {
        "jpg"
    } else {
        return None;
    };
    let mut hash = DefaultHasher::new();
    data.hash(&mut hash);
    let path = cache.join(format!("{:016x}.{extension}", hash.finish()));
    if !path.is_file() {
        fs::write(&path, data).ok()?;
    }
    Some(path_string(&path))
}

fn inspect(path: &Path, video: bool, matroska: bool, cache: Option<&Path>) -> Track {
    let file = Probe::open(path).and_then(Probe::read).ok();
    let tag = file
        .as_ref()
        .and_then(|file| file.primary_tag().or_else(|| file.first_tag()));
    let folder = path
        .parent()
        .and_then(Path::file_name)
        .and_then(|name| name.to_str());
    let title = tag
        .and_then(|tag| tag.title())
        .map(|value| value.into_owned());
    let artist = tag
        .and_then(|tag| tag.artist())
        .map(|value| value.into_owned());
    let album = tag
        .and_then(|tag| tag.album())
        .map(|value| value.into_owned());
    let cover = tag
        .and_then(|tag| tag.pictures().first())
        .and_then(|picture| embedded_cover(cache?, picture.data()))
        .or_else(|| {
            let parent = path.parent()?;
            [
                "cover.jpg",
                "cover.png",
                "folder.jpg",
                "folder.png",
                "front.jpg",
            ]
            .iter()
            .map(|name| parent.join(name))
            .find(|candidate| candidate.is_file() && !candidate.is_symlink())
            .as_deref()
            .map(path_string)
        });

    let mut track = Track {
        path: path_string(path),
        title: title.unwrap_or_else(|| {
            path.file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned()
        }),
        artist: artist.unwrap_or_default(),
        artist_credits: tag.map(|tag| {
            let credits: Vec<String> = tag.get_strings(&ItemKey::TrackArtists).map(str::to_owned).collect();
            if credits.is_empty() {
                tag.get_strings(&ItemKey::TrackArtist).map(str::to_owned).collect()
            } else {
                credits
            }
        }).unwrap_or_default(),
        album_from_folder: album.as_deref().is_none_or(|title| title.trim().is_empty()),
        bitrate: file.as_ref().and_then(|file| file.properties().audio_bitrate()),
        sample_rate: file.as_ref().and_then(|file| file.properties().sample_rate()),
        bit_depth: file.as_ref().and_then(|file| file.properties().bit_depth()),
        album: album.filter(|title| !title.trim().is_empty()).unwrap_or_else(|| folder.unwrap_or("Без альбома").to_owned()),
        album_artist: tag
            .and_then(|tag| tag.get_string(&ItemKey::AlbumArtist))
            .unwrap_or_default()
            .to_owned(),
        year: tag.and_then(|tag| tag.year()),
        disc: tag.and_then(|tag| tag.disk()).unwrap_or(1),
        number: tag.and_then(|tag| tag.track()).unwrap_or(0),
        duration: file
            .as_ref()
            .map(|file| file.properties().duration().as_secs_f64())
            .unwrap_or(0.0),
        video,
        cover,
        artwork_key: None,
        genre: tag
            .map(|tag| tag.get_strings(&ItemKey::Genre).collect::<Vec<_>>().join("; "))
            .unwrap_or_default(),
        mood: tag
            .map(|tag| tag.get_strings(&ItemKey::Mood).collect::<Vec<_>>().join("; "))
            .unwrap_or_default(),
        file_date: 0,
    };
    if matroska {
        read_matroska(path, &mut track);
    }
    if track.duration <= 0.0 {
        track.duration = media::probe_duration(path);
    }
    track
}

fn read_matroska(path: &Path, track: &mut Track) {
    let Ok(file) = fs::File::open(path) else {
        return;
    };
    let Ok(file) = MatroskaFile::open(BufReader::new(file)) else {
        return;
    };
    let tags: Vec<_> = file
        .tags()
        .unwrap_or_default()
        .iter()
        .flat_map(|tag| tag.simple_tags())
        .collect();
    let read_tag = |name: &str| {
        tags.iter()
            .filter(|tag| tag.name().eq_ignore_ascii_case(name))
            .filter_map(|tag| tag.string())
            .map(str::trim)
            .find(|value| !value.is_empty())
    };
    let info = file.info();
    if let Some(title) = info
        .title()
        .filter(|value| !value.trim().is_empty())
        .or_else(|| read_tag("TITLE"))
    {
        track.title = title.to_owned();
    }
    if let Some(artist) = read_tag("ARTIST").or_else(|| read_tag("PERFORMER")) {
        track.artist = artist.to_owned();
    }
    if let Some(album) = read_tag("ALBUM") {
        track.album = album.to_owned();
        track.album_from_folder = false;
    }
    if let Some(artist) = read_tag("ALBUM_ARTIST") {
        track.album_artist = artist.to_owned();
    }
    track.year = read_tag("DATE_RELEASED")
        .or_else(|| read_tag("DATE"))
        .and_then(|value| value.get(..4))
        .and_then(|year| year.parse().ok());
    track.number = read_tag("PART_NUMBER")
        .and_then(|value| value.parse().ok())
        .unwrap_or(0);
    track.genre = read_tag("GENRE").unwrap_or_default().to_owned();
    track.mood = read_tag("MOOD").unwrap_or_default().to_owned();
    track.duration = info
        .duration()
        .map(|units| units * info.timestamp_scale().get() as f64 / 1_000_000_000.0)
        .filter(|duration| duration.is_finite() && *duration >= 0.0)
        .unwrap_or_default();
}

fn artwork_key(path: &Path, cache: Option<&Path>) -> Option<String> {
    if cache == path.parent() {
        return path.file_stem()?.to_str().map(str::to_owned);
    }
    let data = fs::read(path).ok()?;
    let mut hash = DefaultHasher::new();
    data.hash(&mut hash);
    Some(format!("{:016x}", hash.finish()))
}

fn scan(app: &AppHandle, roots: Vec<String>, force: bool, request: u32) -> Library {
    let cache = app
        .path()
        .app_cache_dir()
        .ok()
        .map(|path| path.join("covers"))
        .filter(|path| {
            fs::create_dir_all(path).is_ok()
                && app
                    .asset_protocol_scope()
                    .allow_directory(path, false)
                    .is_ok()
        });
    let mut previous = database::read_library_cache(app).unwrap_or_default();
    let mut seen = HashSet::new();
    let mut changed = Vec::new();
    let mut artwork_keys = HashMap::new();
    let mut scanned_roots = Vec::new();
    let mut library = Library {
        tracks: Vec::new(),
        unavailable: Vec::new(),
        skipped: 0,
    };
    let total = roots.len();
    let mut checked = 0usize;
    let mut tick = std::time::Instant::now();
    let progress = |stage, root: &str, index, checked, found, skipped| {
        let _ = app.emit_to("main", "library-scan-progress", serde_json::json!({
            "request":request,"stage":stage,"root":root,"index":index,"total":total,
            "checked":checked,"found":found,"skipped":skipped
        }));
    };
    for (index, root) in roots.into_iter().enumerate() {
        progress("files", &root, index + 1, checked, library.tracks.len(), library.skipped);
        let folder = PathBuf::from(&root);
        if !folder.is_absolute()
            || !folder.is_dir()
            || app
                .asset_protocol_scope()
                .allow_directory(&folder, true)
                .is_err()
        {
            library.unavailable.push(root);
            continue;
        }
        let skipped_before = library.skipped;
        for entry in WalkDir::new(&folder).follow_links(false) {
            let entry = match entry {
                Ok(entry) => entry,
                Err(_) => {
                    library.skipped += 1;
                    continue;
                }
            };
            if !entry.file_type().is_file() {
                continue;
            }
            checked += 1;
            if tick.elapsed().as_millis() >= 200 {
                progress("files", &root, index + 1, checked, library.tracks.len(), library.skipped);
                tick = std::time::Instant::now();
            }
            let path = entry.path();
            let extension = path
                .extension()
                .and_then(|ext| ext.to_str())
                .unwrap_or_default()
                .to_ascii_lowercase();
            let Some(video) = media::media_type(path) else { continue; };
            let key = path_string(path).to_lowercase();
            if seen.contains(&key) {
                continue;
            }
            let Ok(metadata) = entry.metadata() else {
                library.skipped += 1;
                continue;
            };
            let modified = metadata
                .modified()
                .ok()
                .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                .unwrap_or_default();
            let size = metadata.len();
            let cached = previous
                .remove(&key)
                .filter(|entry| {
                    !force
                        && !modified.is_zero()
                        && entry.modified == modified
                        && entry.size == size
                        && entry.track.cover.as_ref().is_none_or(|cover| {
                            let image = Path::new(cover);
                            image.parent() != cache.as_deref() || image.is_file()
                        })
                });
            let needs_write = cached.is_none();
            let mut entry = cached.unwrap_or_else(|| IndexedTrack {
                modified,
                size,
                track: inspect(
                    path,
                    video,
                    extension == "mkv" || extension == "webm",
                    cache.as_deref(),
                ),
            });
            entry.track.file_date = metadata
                .created()
                .or_else(|_| metadata.modified())
                .ok()
                .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                .map(|time| time.as_secs())
                .unwrap_or_default();
            let mut track = entry.track.clone();
            if let Some(cover) = &track.cover {
                track.artwork_key = artwork_keys
                    .entry(cover.clone())
                    .or_insert_with(|| artwork_key(Path::new(cover), cache.as_deref()))
                    .clone();
            }
            library.tracks.push(track);
            if needs_write {
                changed.push((key.clone(), entry));
            }
            seen.insert(key);
        }
        if library.skipped == skipped_before {
            scanned_roots.push(PathBuf::from(path_string(&folder).to_lowercase()));
        }
    }
    progress("index", "", total, checked, library.tracks.len(), library.skipped);
    let removed = previous.into_keys().filter(|key| {
        scanned_roots.iter().any(|root| Path::new(key).starts_with(root))
    }).collect();
    let _ = database::write_library_cache(app, changed, removed);
    library_files::remember(seen);
    library
}

#[tauri::command]
async fn select_folders(app: AppHandle) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("Подключить папки с музыкой")
            .blocking_pick_folders()
            .unwrap_or_default()
            .into_iter()
            .filter_map(|item| item.into_path().ok())
            .map(|path| path_string(&path))
            .collect()
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
async fn scan_library(
    app: AppHandle,
    roots: Vec<String>,
    force: Option<bool>,
    request: Option<u32>,
) -> Result<Library, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = SCAN_LOCK.lock().map_err(|error| error.to_string())?;
        Ok(scan(&app, roots, force.unwrap_or_default(), request.unwrap_or_default()))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
fn filter_folders(paths: Vec<String>) -> Vec<String> {
    paths
        .into_iter()
        .filter(|path| Path::new(path).is_dir())
        .collect()
}

#[tauri::command]
async fn set_fullscreen(window: tauri::WebviewWindow, fullscreen: bool) -> Result<(), String> {
    let _trace = visualizer::trace::span(if fullscreen {"set_fullscreen.true"} else {"set_fullscreen.false"});
    if fullscreen {window.show().map_err(|e|e.to_string())?;}
    window.set_fullscreen(fullscreen).map_err(|error| error.to_string())?;
    if fullscreen && window.hwnd().map(|h|unsafe{!windows::Win32::UI::WindowsAndMessaging::IsWindowVisible(h).as_bool()}).unwrap_or(false) {
        window.show().map_err(|e|e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn index_translations(
    app: AppHandle,
    titles: Vec<String>,
) -> Result<HashMap<String, Vec<String>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use std::{
            io::Write,
            process::{Command, Stdio},
        };
        let directory = app
            .path()
            .app_config_dir()
            .map_err(|error| error.to_string())?;
        let script = directory.join("translation").join("index_titles.py");
        if !script.is_file() {
            return Ok(HashMap::new());
        }
        let interpreter =
            std::fs::read_to_string(directory.join("translation").join("python-path.txt"))
                .ok()
                .map(|value| value.trim().to_owned())
                .filter(|value| !value.is_empty());
        let mut command = Command::new(interpreter.as_deref().unwrap_or("python"));
        command
            .arg("-X")
            .arg("utf8")
            .arg(script)
            .arg(directory.join("translation-index-v1.json"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let input = serde_json::to_vec(&titles).map_err(|error| error.to_string())?;
        let mut child = command.spawn().map_err(|error| error.to_string())?;
        let mut stdin = child
            .stdin
            .take()
            .ok_or("Не удалось открыть ввод переводчика")?;
        let writer = std::thread::spawn(move || stdin.write_all(&input));
        let output = child
            .wait_with_output()
            .map_err(|error| error.to_string())?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).trim().to_owned());
        }
        writer
            .join()
            .map_err(|_| "Ошибка отправки названий")?
            .map_err(|error| error.to_string())?;
        serde_json::from_slice(&output.stdout).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

mod telegram;
mod room_relay;
mod room_files;
mod room_link;

#[tauri::command]
fn close_panel_window(window: tauri::WebviewWindow, panel: &str) -> Result<(), String> {
    if window.label() != "main" || !matches!(panel, "library" | "browse" | "now") {
        return Err("Неизвестная панель.".into());
    }
    if let Some(child) = window
        .app_handle()
        .get_webview_window(&format!("panel-{panel}"))
    {
        child.destroy().map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn display_player_version(version: &str) -> String {
    match version.split_once("-dev.") {
        Some((release, revision)) => format!("{release}.{revision}"),
        None => version.strip_suffix(".0").unwrap_or(version).to_owned(),
    }
}

#[tauri::command]
fn open_project_repositories(window: tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "main" { return Err("Ссылка доступна в главном окне.".into()); }
    use windows::{core::{w, PCWSTR}, Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL}};
    let result = unsafe { ShellExecuteW(None, w!("open"), w!("https://github.com/officialkrutoi?tab=repositories"), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL) };
    if result.0 as usize <= 32 { Err("Не удалось открыть ссылку в браузере.".into()) } else { Ok(()) }
}

#[cfg(all(windows, target_env = "gnu"))]
mod webview2_loader;

fn main() {
    #[cfg(all(windows, target_env = "gnu"))]
    if std::env::args_os().nth(1).is_some_and(|arg| arg == "--verify-webview-runtime") {
        std::process::exit(if webview2_loader::verify() { 0 } else { 1 });
    }
    if updater::finish_from_command_line() { return; }
    room_link::forward_launch_invite();
    let Some(_instance) = single_instance() else { return; };
    let context = tauri::generate_context!();
    tauri::Builder::default()
        .setup(|app| {
            room_link::register();
            let handle = app.handle().clone();
            if let Ok(cache) = handle.path().app_cache_dir() {
                let _ = audio_session::start(&cache);
            }
            let version = display_player_version(&app.package_info().version.to_string());
            let app_title = format!("Крутой Player {version}");
            if let Some(popup) = app.get_webview_window("now-playing") {
                popup.set_title(&format!("{app_title} — Сейчас играет"))?;
            }
            desktop_features::install_tray(&handle, &app_title)?;
            let config = &app.config().app.windows[0];
            let main = tauri::WebviewWindowBuilder::from_config(app, config)?
                .title(app_title.clone())
                .on_new_window(move |url, features| {
                    use tauri::webview::NewWindowResponse;
                    let Some(panel) = url.query().and_then(|value| value.strip_prefix("panel="))
                    else {
                        return NewWindowResponse::Deny;
                    };
                    let title = match panel {
                        "library" => "Медиатека",
                        "browse" => "Треки",
                        "now" => "Сейчас играет",
                        _ => return NewWindowResponse::Deny,
                    };
                    if url.path() != "/panel-window.html"
                        || !matches!(url.host_str(), Some("tauri.localhost" | "127.0.0.1"))
                    {
                        return NewWindowResponse::Deny;
                    }
                    tauri::WebviewWindowBuilder::new(
                        &handle,
                        format!("panel-{panel}"),
                        tauri::WebviewUrl::App("panel-window.html".into()),
                    )
                    .window_features(features)
                    .title(format!("{app_title} — {title}"))
                    .min_inner_size(270.0, 230.0)
                    .build()
                    .map(|window| NewWindowResponse::Create { window })
                    .unwrap_or(NewWindowResponse::Deny)
                })
                .build()?;
            visualizer::trace::init(&main);
            desktop_features::install_reopen_listener(&main)?;
            Ok(())
        })
        .manage(waveform::WaveformJobs::default())
        .manage(database::ProfileDatabase::default())
        .manage(desktop_features::TrayPreferences::default())
        .manage(desktop_features::DockVisibility::default())
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if matches!(event, tauri::WindowEvent::Resized(_)) {
                    let _trace = visualizer::trace::frequent("window.resized");
                    // Restoring without a focus transition must also wake the scene.
                    use std::sync::atomic::{AtomicBool, Ordering};
                    static MINIMIZED: AtomicBool = AtomicBool::new(false);
                    let minimized = window.hwnd().map(|h|unsafe{windows::Win32::UI::WindowsAndMessaging::IsIconic(h).as_bool()}).unwrap_or(false);
                    if MINIMIZED.swap(minimized, Ordering::Relaxed) != minimized {
                        if minimized { visualizer::suspend(); }
                        let state = if minimized { "suspend" } else { "resume" };
                        let _ = window.emit_to("main", "scene-status", state);
                    }
                }
                if let tauri::WindowEvent::Focused(focused) = event {
                    let _trace = visualizer::trace::span(if *focused {"window.focus.true"} else {"window.focus.false"});
                    // A child WebView2 or a native picker may take focus without hiding the window.
                    // GetForegroundWindow is also unreliable on inactive Win32 desktops. Suspend
                    // from actual minimize/hide events, not from focus loss alone.
                    if *focused && window.hwnd().map(|h|unsafe{windows::Win32::UI::WindowsAndMessaging::IsWindowVisible(h).as_bool()&&!windows::Win32::UI::WindowsAndMessaging::IsIconic(h).as_bool()}).unwrap_or(false) {
                        let _ = window.emit_to("main", "scene-status", "resume");
                    }
                }
            }
            if let ("main", tauri::WindowEvent::DragDrop(drop)) = (window.label(), event) {
                media::external_drop(window, drop);
            }
            if let ("main", tauri::WindowEvent::CloseRequested { api, .. }) = (window.label(), event) {
                let _trace = visualizer::trace::span("window.close_requested");
                api.prevent_close();
                if !window.state::<desktop_features::TrayPreferences>().close_to_tray() {
                    desktop_features::request_quit(window.app_handle());
                    return;
                }
                for (label, detached) in window.app_handle().webview_windows() {
                    if label.starts_with("panel-") {
                        let _ = detached.hide();
                    }
                }
                visualizer::suspend();
                let _ = window.emit_to("main", "scene-status", "suspend");
                { let _trace=visualizer::trace::span("window.hide_to_tray"); let _ = window.hide(); }
                return;
            }
            if let (Some(panel), tauri::WindowEvent::CloseRequested { api, .. }) =
                (window.label().strip_prefix("panel-"), event)
            {
                if let Some(main) = window.app_handle().get_webview_window("main") {
                    let panel = serde_json::to_string(panel).unwrap_or_default();
                    if main
                        .eval(format!("window.returnDockPanel?.({panel})"))
                        .is_ok()
                    {
                        api.prevent_close();
                    }
                }
            }
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                visualizer::destroy();
                desktop_features::exit_player(window.app_handle());
            }
        })
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            open_project_repositories,
            visualizer::import_scene,
            visualizer::trace::visual_trace,
            visualizer::scene_artwork,
            visualizer::open_scene,
            visualizer::position_scene,
            visualizer::scene_signal,
            visualizer::close_scene,
            reveal_track,
            open_library_folder,
            updater::check_player_update,
            updater::prepare_player_update,
            updater::apply_player_update,
            room_relay::start_room_relay,
            room_relay::stop_room_relay,
            room_link::take_room_link,
            room_files::room_file_size,
            room_files::read_room_piece,
            room_files::buffer_room_track,
            room_files::discard_room_buffer,
            audio_session::label_audio_session,
            taskbar::update_taskbar,
            taskbar::set_popup_shortcuts,
            close_panel_window,
            discord_presence::discord_presence_update,
            discord_presence::discord_room_reply,
            discord_presence::discord_voice_volume,
            discord_voice::discord_bot_configure,
            discord_voice::discord_bot_icon,
            discord_voice::discord_voice_resolve_invite,
            discord_voice::discord_voice_start,
            discord_voice::discord_voice_update,
            discord_voice::discord_voice_invite,
            discord_voice::discord_voice_stop,
            telegram::telegram_token,
            telegram::telegram_request,
            desktop_features::notify_track,
            library_files::history::apply_file_change,
            library_files::history::forget_change,
            library_files::write_metadata,
            library_files::recycle_tracks,
            desktop_features::download_room_track,
            desktop_features::find_room_download,
            desktop_features::reveal_room_download,
            desktop_features::dismiss_status_popup,
            desktop_features::set_close_to_tray,
            desktop_features::set_dock_panels_hidden,
            desktop_features::quit_player,
            desktop_features::hide_track_popup,
            desktop_features::popup_transport,
            desktop_features::popup_volume,
            personal_art::personal_art_dir,
            personal_art::store_personal_art,
            database::backup::list_profile_backups,
            database::backup::create_profile_backup,
            database::backup::schedule_profile_restore,
            database::backup::cancel_profile_restore,
            database::read_player_profile,
            database::import_player_preferences,
            database::save_player_preferences,
            database::read_track_stats,
            database::save_track_stats,
            database::journal::import_listening_journal,
            database::journal::save_listening_journal,
            database::journal::read_listening_spans,
            database::journal::read_listening_moods,
            database::recap::import_yearly_recaps,
            database::recap::save_recap_years,
            database::recap::read_recap_year,
            database::recap::read_recap_archive,
            database::recap::seed_recap_archive,
            index_translations,
            select_folders,
            media::import_media_files,
            media::library_storage,
            media::video_frames,
            media::prepare_compatible_media,
            media::video_thumbnail,
            scan_library,
            filter_folders,
            set_fullscreen,
            waveform::album_waveforms,
            waveform::track_waveform,
            waveform::recap_accents
        ])
        .run(context)
        .expect("could not launch Крутой Player");
}

const PLAYER_INSTANCE_NAME: windows::core::PCWSTR = windows::core::w!("Local\\KrutoyPlayer.Main");

struct PlayerInstance(windows::Win32::Foundation::HANDLE);

impl Drop for PlayerInstance {
    fn drop(&mut self) {
        let _ = unsafe { windows::Win32::Foundation::CloseHandle(self.0) };
    }
}

fn single_instance() -> Option<PlayerInstance> {
    use windows::{
        core::PCWSTR,
        Win32::{
            Foundation::{ERROR_ALREADY_EXISTS, GetLastError},
            System::Threading::CreateMutexW,
            UI::WindowsAndMessaging::FindWindowW,
        },
    };
    unsafe {
        let mutex = PlayerInstance(CreateMutexW(None, false, PLAYER_INSTANCE_NAME).ok()?);
        if GetLastError() != ERROR_ALREADY_EXISTS { return Some(mutex); }
        let version = display_player_version(env!("CARGO_PKG_VERSION"));
        let title: Vec<u16> = format!("Крутой Player {version}\0").encode_utf16().collect();
        if let Ok(window) = FindWindowW(PCWSTR::null(), PCWSTR(title.as_ptr())) {
            use windows::Win32::{Foundation::{WPARAM, LPARAM}, UI::WindowsAndMessaging::PostMessageW};
            let _ = PostMessageW(Some(window), desktop_features::reopen_message(), WPARAM(0), LPARAM(0));
        }
        None
    }
}
