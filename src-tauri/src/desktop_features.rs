use serde::Serialize;
use std::{fs, sync::atomic::{AtomicBool, Ordering}};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewWindow};

pub struct TrayPreferences(AtomicBool);

impl Default for TrayPreferences {
    fn default() -> Self {
        Self(AtomicBool::new(true))
    }
}

impl TrayPreferences {
    pub fn close_to_tray(&self) -> bool {
        self.0.load(Ordering::Relaxed)
    }
}

#[tauri::command]
pub fn set_close_to_tray(window: WebviewWindow, enabled: bool) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Настройка доступна в главном окне.".into());
    }
    let app = window.app_handle();
    if let Some(tray) = app.tray_by_id("player") {
        tray.set_visible(enabled).map_err(|error| error.to_string())?;
    }
    app.state::<TrayPreferences>().0.store(enabled, Ordering::Relaxed);
    Ok(())
}

pub fn request_quit(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let quit = "if (window.quitFromTray) window.quitFromTray(); else window.__TAURI__.core.invoke('quit_player');";
        if main.eval(quit).is_ok() { return; }
    }
    exit_player(app);
}

pub fn exit_player(app: &AppHandle) {
    crate::discord_presence::close();
    crate::discord_voice::close();
    crate::room_relay::close();
    crate::room_files::close();
    app.exit(0);
}

#[derive(Default)]
pub struct DockVisibility(AtomicBool);

#[tauri::command]
pub fn set_dock_panels_hidden(window: WebviewWindow, hidden: bool) {
    if window.label() != "main" {
        return;
    }
    let app = window.app_handle();
    app.state::<DockVisibility>().0.store(hidden, Ordering::Relaxed);
    if hidden || window.is_visible().unwrap_or(false) {
        for (label, panel) in app.webview_windows() {
            if label.starts_with("panel-") {
                let _ = if hidden { panel.hide() } else { panel.show() };
            }
        }
    }
}

// Raw ShowWindow on a hidden Tao window leaves its cached visibility false.
// A duplicate launch must signal the live app to reveal via Tauri instead.
pub fn reopen_message() -> u32 {
    unsafe{windows::Win32::UI::WindowsAndMessaging::RegisterWindowMessageW(windows::core::w!("KrutoyPlayer.Main.Reveal"))}
}
pub fn install_reopen_listener(main:&WebviewWindow)->tauri::Result<()> {
    use windows::Win32::{Foundation::{HWND,LPARAM,LRESULT,WPARAM},UI::{Shell::{SetWindowSubclass,DefSubclassProc,RemoveWindowSubclass},WindowsAndMessaging::WM_NCDESTROY}};
    unsafe extern "system" fn listener(hwnd:HWND,msg:u32,wp:WPARAM,lp:LPARAM,id:usize,data:usize)->LRESULT {
        unsafe {
            if msg==reopen_message() && data!=0 {
                let window=(*(data as *const WebviewWindow)).clone();
                // Leave this WndProc before calling back into the event loop.
                std::thread::spawn(move||{let app=window.app_handle().clone();let _=window.run_on_main_thread(move||{let _=reveal_main(&app);});});
                return LRESULT(0);
            }
            if msg==WM_NCDESTROY { let _=RemoveWindowSubclass(hwnd,Some(listener),id);if data!=0{drop(Box::from_raw(data as *mut WebviewWindow));} }
            DefSubclassProc(hwnd,msg,wp,lp)
        }
    }
    let hwnd=main.hwnd()?;let data=Box::into_raw(Box::new(main.clone()));
    if !unsafe{SetWindowSubclass(hwnd,Some(listener),0x4b50,data as usize)}.as_bool(){unsafe{drop(Box::from_raw(data));}}
    Ok(())
}

pub fn reveal_main(app: &AppHandle) -> tauri::Result<()> {
    let _trace = crate::visualizer::trace::span("reveal_main");
    if let Some(main) = app.get_webview_window("main") {
        if !app.state::<DockVisibility>().0.load(Ordering::Relaxed) {
            for (label, panel) in app.webview_windows() {
                if label.starts_with("panel-") {
                    let _ = panel.show();
                }
            }
        }
        main.show()?;
        main.unminimize()?;
        let _ = main.emit_to("main", "scene-status", "resume");
        main.set_focus()?;
    }
    Ok(())
}

pub fn install_tray(app: &AppHandle, title: &str) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let open = MenuItem::with_id(app, "player-open", "Открыть плеер", true, None::<&str>)?;
    let exit = MenuItem::with_id(app, "player-quit", "Выйти", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &exit])?;
    let mut tray = TrayIconBuilder::with_id("player").tooltip(title).menu(&menu).show_menu_on_left_click(false);
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.on_menu_event(|app, event| match event.id().as_ref() {
        "player-open" => { let _ = reveal_main(app); }
        "player-quit" => request_quit(app),
        _ => {}
    }).on_tray_icon_event(|tray, event| {
        if matches!(event, TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. }) {
            let _ = reveal_main(tray.app_handle());
        }
    }).build(app)?;
    Ok(())
}

#[tauri::command]
pub fn quit_player(window: WebviewWindow) {
    if window.label() == "main" {
        exit_player(window.app_handle());
    }
}

#[tauri::command]
pub fn dismiss_status_popup(window: WebviewWindow) {
    if let ("main", Some(popup)) = (window.label(), window.get_webview_window("now-playing")) {
        let _ = popup.hide();
    }
}

#[tauri::command]
pub fn hide_track_popup(window: WebviewWindow) -> Result<(), String> {
    if window.label() != "now-playing" {
        return Err("Окно уведомления недоступно".into());
    }
    window.hide().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn popup_transport(window: WebviewWindow, direction: String) -> Result<(), String> {
    if window.label() != "now-playing" {
        return Err("Управление доступно из окна «Сейчас играет»".into());
    }
    let main = window.app_handle().get_webview_window("main")
        .ok_or("Окно плеера недоступно")?;
    if matches!(direction.as_str(), "cover" | "focus" | "bind") {
        reveal_main(window.app_handle()).map_err(|e| e.to_string())?;
        window.hide().map_err(|e| e.to_string())?;
        if direction == "bind" {
            return main.eval("window.dispatchEvent(new Event('edit-status-popup-shortcut'))").map_err(|e| e.to_string());
        }
        if direction == "cover" { return main.eval("window.openPlayingCover?.()").map_err(|e| e.to_string()); }
        return Ok(());
    }
    if direction == "play" {
        return main.eval("window.dispatchEvent(new Event('popup-toggle'))").map_err(|e| e.to_string());
    }
    let control = match direction.as_str() {
        "previous" => "previous",
        "next" => "next",
        _ => return Err("Неизвестная команда".into()),
    };
    main.eval(format!("document.getElementById('{control}')?.click()"))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn popup_volume(window: WebviewWindow, percent: u8) -> Result<(), String> {
    if window.label() != "now-playing" || percent > 200 {
        return Err("Недопустимое значение громкости".into());
    }
    window.app_handle().get_webview_window("main")
        .ok_or("Окно плеера недоступно")?
        .eval(format!("window.setPopupVolume?.({percent})"))
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn notify_track(
    window: WebviewWindow,
    title: String,
    artist: String,
    cover: Option<String>,
    manual: Option<bool>,
    sender: Option<String>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Ok(());
    }
    let manual = manual.unwrap_or(false);
    if !manual && window.is_visible().unwrap_or(true) && !window.is_minimized().unwrap_or(false) {
        return Ok(());
    }
    let app = window.app_handle();
    let popup = app
        .get_webview_window("now-playing")
        .ok_or("Окно уведомления недоступно")?;
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());
    if let Some(monitor) = monitor {
        let area = monitor.work_area();
        let size = popup.outer_size().map_err(|e| e.to_string())?;
        let margin = (16.0 * monitor.scale_factor()) as i32;
        popup
            .set_position(PhysicalPosition::new(
                area.position.x + (area.size.width as i32 - size.width as i32 - margin).max(0),
                area.position.y + (area.size.height as i32 - size.height as i32 - margin).max(0),
            ))
            .map_err(|e| e.to_string())?;
    }
    let payload = serde_json::json!({ "title": title, "artist": artist, "cover": cover, "manual": manual, "sender": sender });
    popup
        .eval(format!("window.showTrack?.({payload})"))
        .map_err(|e| e.to_string())?;
    popup.show().map_err(|e| e.to_string())
}

fn room_download_destination(
    window: &WebviewWindow, root: Option<String>, title: &str, sender: &str, extension: &str,
) -> Result<(std::path::PathBuf, String, String), String> {
    let extension = extension.to_lowercase();
    if !crate::media::supported_extension(&extension) {
        return Err("Неизвестный формат трека.".into());
    }
    let directory = match root {
        Some(path) => std::path::PathBuf::from(path),
        None => window.app_handle().path().download_dir().map_err(|e| e.to_string())?.join("Крутой Player"),
    };
    if !directory.is_absolute() { return Err("Выбери папку для загрузок.".into()); }
    let safe = |text: &str, fallback: &str| -> String {
        let value: String = text.chars().take(90).map(|c| {
            if c.is_control() || "<>:\"/\\|?*".contains(c) { '_' } else { c }
        }).collect();
        let value = value.trim_matches([' ', '.']);
        let upper = value.split('.').next().unwrap_or("").to_uppercase();
        if value.is_empty() { return fallback.to_owned(); }
        if matches!(upper.as_str(), "CON" | "PRN" | "AUX" | "NUL")
            || upper.starts_with("COM") && upper.len() == 4 || upper.starts_with("LPT") && upper.len() == 4 {
            return format!("_{value}");
        }
        value.to_owned()
    };
    let folder = directory.join(safe(sender, "Участник"));
    let title = safe(title, "Трек");
    Ok((folder, title, extension))
}

fn find_download_in(folder: &std::path::Path, title: &str, extension: &str) -> Option<std::path::PathBuf> {
    let exact = folder.join(format!("{title}{extension}"));
    if exact.is_file() { return Some(exact); }
    let prefix = format!("{title} (").to_lowercase();
    let suffix = format!("){extension}");
    fs::read_dir(folder).ok()?.filter_map(Result::ok).filter_map(|entry| {
        let name = entry.file_name().to_string_lossy().to_lowercase();
        let number = name.strip_prefix(&prefix)?.strip_suffix(&suffix)?.parse::<u16>().ok()?;
        entry.file_type().ok()?.is_file().then(|| (number, entry.path()))
    }).min_by_key(|(number, _)| *number).map(|(_, path)| path)
}

fn find_saved(folder: &std::path::Path, title: &str, extension: &str) -> Option<std::path::PathBuf> {
    find_download_in(folder, title, extension).or_else(|| {
        fs::read_dir(folder.parent()?).ok()?.filter_map(Result::ok)
            .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
            .map(|entry| entry.path()).filter(|path| path != folder)
            .find_map(|path| find_download_in(&path, title, extension))
    })
}

#[tauri::command]
pub async fn find_room_download(
    window: WebviewWindow, root: Option<String>, title: String, sender: String, extension: String,
) -> Result<Option<String>, String> {
    if window.label() != "main" { return Err("Загрузки доступны из главного окна.".into()); }
    let (folder, title, extension) = room_download_destination(&window, root, &title, &sender, &extension)?;
    tauri::async_runtime::spawn_blocking(move || {
        let path = find_saved(&folder, &title, &extension);
        path.map(|path| path.to_string_lossy().into_owned())
    }).await.map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn reveal_room_download(
    window: WebviewWindow, root: Option<String>, title: String, sender: String, extension: String,
) -> Result<(), String> {
    let path = find_room_download(window, root, title, sender, extension)
        .await?.ok_or("Скачанный файл больше не найден.")?;
    super::reveal_file(&path)
}

#[derive(Serialize)]
pub struct RoomDownload {
    path: String,
    existing: bool,
}

fn save_room_download(
    folder: &std::path::Path, title: &str, extension: &str,
    transfer: impl FnOnce(fs::File) -> Result<(), String>,
) -> Result<RoomDownload, String> {
    static DOWNLOAD: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = DOWNLOAD.lock().map_err(|e| e.to_string())?;
    if let Some(path) = find_saved(folder, title, extension) {
        return Ok(RoomDownload { path: path.to_string_lossy().into_owned(), existing: true });
    }
    fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    let output = folder.join(format!("{title}{extension}"));
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|e| e.to_string())?.as_nanos();
    let temporary = folder.join(format!(".player-download-{}-{stamp}.part", std::process::id()));
    let file = fs::OpenOptions::new().write(true).create_new(true).open(&temporary).map_err(|e| e.to_string())?;
    let result = (|| {
        transfer(file)?;
        // Publish only a complete file, without overwriting one created by another process.
        use windows::{core::HSTRING, Win32::Storage::FileSystem::MoveFileW};
        if let Err(error) = unsafe {
            MoveFileW(&HSTRING::from(temporary.as_os_str()), &HSTRING::from(output.as_os_str()))
        } {
            if let Some(path) = find_saved(folder, title, extension) {
                return Ok(RoomDownload { path: path.to_string_lossy().into_owned(), existing: true });
            }
            return Err(error.to_string());
        }
        Ok(RoomDownload { path: output.to_string_lossy().into_owned(), existing: false })
    })();
    if temporary.exists() { let _ = fs::remove_file(&temporary); }
    result
}

#[tauri::command]
pub async fn download_room_track(
    window: WebviewWindow, url: String, root: Option<String>, title: String, sender: String, extension: String,
) -> Result<RoomDownload, String> {
    if window.label() != "main" { return Err("Скачивание доступно из главного окна.".into()); }
    crate::room_files::validate_room_media_url(&url)?;
    let (folder, title, extension) = room_download_destination(&window, root, &title, &sender, &extension)?;
    tauri::async_runtime::spawn_blocking(move || {
        save_room_download(&folder, &title, &extension, |file| {
            let status = crate::room_files::curl().args(["--url", &url])
                .stdout(std::process::Stdio::from(file)).status();
            if !status.is_ok_and(|status| status.success()) {
                return Err("Не удалось скачать файл из комнаты.".into());
            }
            Ok(())
        })
    }).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod room_download_tests {
    use super::*;
    use std::{io::Write, sync::mpsc, time::Duration};

    #[test]
    fn parallel_downloads_publish_once() {
        let root = crate::room_files::temporary_directory("parallel-download-test").unwrap();
        let a = root.join("Friend A");
        let b = root.join("Friend B");
        let (started_tx, started_rx) = mpsc::channel();
        let (resume_tx, resume_rx) = mpsc::channel();
        std::thread::scope(|scope| {
            let a = &a;
            let first = scope.spawn(move || save_room_download(a, "Track", ".mp3", |mut file| {
                file.write_all(b"first").unwrap();
                started_tx.send(()).unwrap();
                resume_rx.recv_timeout(Duration::from_secs(5)).unwrap();
                Ok(())
            }).unwrap());
            started_rx.recv_timeout(Duration::from_secs(5)).unwrap();
            assert!(find_saved(&b, "Track", ".mp3").is_none());
            let second = scope.spawn(|| save_room_download(&b, "Track", ".mp3", |_| {
                panic!("Duplicate transfer");
            }).unwrap());
            resume_tx.send(()).unwrap();
            let first = first.join().unwrap();
            let second = second.join().unwrap();
            assert!(!first.existing);
            assert!(second.existing);
            assert_eq!(first.path, second.path);
            assert_eq!(fs::read(first.path).unwrap(), b"first");
        });
        assert!(save_room_download(&a, "Failed", ".mp3", |mut file| {
            file.write_all(b"truncated").unwrap();
            Err("Interrupted".into())
        }).is_err());
        assert!(find_saved(&b, "Failed", ".mp3").is_none());
        assert!(fs::read_dir(&a).unwrap().all(|entry| !entry.unwrap().path().extension().is_some_and(|ext| ext == "part")));
        assert!(find_saved(&b, "Track", ".flac").is_none());
    }
}
