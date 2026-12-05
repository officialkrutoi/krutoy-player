use serde::Serialize;
use std::{
    io::{BufRead, BufReader, Read},
    os::windows::process::CommandExt,
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{mpsc, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};

#[derive(Serialize)]
pub struct Connection {
    local: String,
    public: String,
    key: String,
}

struct Relay {
    node: Child,
    tunnel: Option<Child>,
    storage: PathBuf,
    local_port: u16,
}

impl Drop for Relay {
    fn drop(&mut self) {
        for child in self
            .tunnel
            .iter_mut()
            .chain(std::iter::once(&mut self.node))
        {
            let _ = child.kill();
            let _ = child.wait();
        }
        let _ = std::fs::remove_dir_all(&self.storage);
    }
}

static RELAY: Mutex<Option<Relay>> = Mutex::new(None);

fn lines(reader: impl Read + Send + 'static) -> mpsc::Receiver<String> {
    let (tx, rx) = mpsc::sync_channel(32);
    std::thread::spawn(move || {
        for line in BufReader::new(reader).lines().map_while(Result::ok) {
            let _ = tx.try_send(line);
        }
    });
    rx
}

fn find_line<T>(
    rx: mpsc::Receiver<String>,
    seconds: u64,
    parse: impl Fn(&str) -> Option<T>,
) -> Option<T> {
    let deadline = Instant::now() + Duration::from_secs(seconds);
    while let Some(wait) = deadline.checked_duration_since(Instant::now()) {
        let line = rx.recv_timeout(wait).ok()?;
        if let Some(result) = parse(&line) {
            return Some(result);
        }
    }
    None
}

fn start(app: AppHandle) -> Result<Connection, String> {
    crate::discord_voice::close();
    let mut state = RELAY.lock().map_err(|_| "Не удалось запустить комнату.")?;
    *state = None;
    let executable = std::env::current_exe().map_err(|_| "Не найдена папка плеера.")?;
    let runtime = executable
        .parent()
        .ok_or("Не найдена папка плеера.")?
        .join("room-runtime");
    let storage = crate::room_files::temporary_directory("relay")?;
    app.asset_protocol_scope()
        .allow_directory(&storage, true)
        .map_err(|error| error.to_string())?;
    let node = Command::new(runtime.join("node.exe"))
        .arg(runtime.join("room-relay.mjs"))
        .env("HOST", "127.0.0.1")
        .env("PORT", "0")
        .env("PLAYER_MANAGED_RELAY", "1")
        .env("PLAYER_ROOM_STORAGE", &storage)
        .creation_flags(0x08000000)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Распакуй всю папку сборки перед запуском плеера.")?;
    let mut relay = Relay {
        node,
        tunnel: None,
        storage,
        local_port: 0,
    };
    let port_key = find_line(lines(relay.node.stdout.take().unwrap()), 5, |line| {
        let (port, key) = line.strip_prefix("PLAYER_RELAY ")?.split_once(' ')?;
        Some((port.parse::<u16>().ok()?, key.to_owned()))
    })
    .ok_or("Не удалось открыть локальную комнату.")?;
    relay.local_port = port_key.0;
    let local = format!("http://127.0.0.1:{}", port_key.0);
    let tunnel = Command::new(runtime.join("cloudflared.exe"))
        .args(["tunnel", "--protocol", "http2", "--url", &local])
        .current_dir(&runtime)
        .creation_flags(0x08000000)
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| "В распакованной сборке отсутствует компонент подключения.")?;
    relay.tunnel = Some(tunnel);
    let log = lines(relay.tunnel.as_mut().unwrap().stderr.take().unwrap());
    let public = find_line(log, 30, |line| {
        let prefix = "https://";
        let suffix = ".trycloudflare.com";
        line.split_whitespace().find_map(|word| {
            let name = word.strip_prefix(prefix)?.strip_suffix(suffix)?;
            (!name.is_empty()
                && name
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-'))
            .then(|| word.to_owned())
        })
    })
    .ok_or("Не удалось открыть подключение через интернет. Попробуй ещё раз.")?;
    *state = Some(relay);
    Ok(Connection {
        local,
        public,
        key: port_key.1,
    })
}

#[tauri::command]
pub async fn start_room_relay(window: tauri::WebviewWindow) -> Result<Connection, String> {
    if window.label() != "main" {
        return Err("Комната доступна в главном окне.".into());
    }
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || start(app))
        .await
        .map_err(|_| "Не удалось запустить комнату.")?
}

pub fn close() {
    crate::discord_voice::close();
    if let Ok(mut state) = RELAY.lock() {
        *state = None;
    }
}

pub(crate) fn local_address() -> Option<String> {
    let state = RELAY.lock().ok()?;
    Some(format!("http://127.0.0.1:{}", state.as_ref()?.local_port))
}

#[tauri::command]
pub async fn stop_room_relay(window: tauri::WebviewWindow) {
    if window.label() == "main" {
        let _ = tauri::async_runtime::spawn_blocking(close).await;
    }
}
