use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Write},
    os::windows::process::CommandExt,
    path::PathBuf,
    process::{Child, ChildStdin, Command, Stdio},
    sync::{Arc, Mutex},
    thread,
    time::Duration,
};
use tauri::{Emitter, Manager, WebviewWindow};
use windows::{
    core::{w, PCWSTR},
    Win32::System::Registry::{RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ},
};
use crate::discord_voice::{is_snowflake, read_discord_credential, remove_discord_credential, write_discord_credential};

const PLAYER_APPLICATION_ID: &str = "1578518058916511756";
const VOICE_VOLUME_CREDENTIAL: PCWSTR = w!("Krutoy Player/Discord voice volume");
static PRESENCE: Mutex<[Option<Bridge>; 2]> = Mutex::new([None, None]);

#[derive(Deserialize, Serialize)]
pub struct PresenceTrack {
    title: String,
    artist: String,
    start: u64,
    end: Option<u64>,
    #[serde(default)]
    paused: bool,
    position: Option<u64>,
    thumbnail: Option<String>,
}

#[derive(Deserialize, Serialize)]
pub struct PresenceRoom {
    invite: String,
    members: u8,
    capacity: u8,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct PresenceUpdate {
    track: Option<PresenceTrack>,
    room: Option<PresenceRoom>,
    visible: bool,
    hosting: bool,
    artist_status: bool,
}

pub(crate) fn is_invite(invite: &str) -> bool {
    invite.split_once('.').is_some_and(|(host, code)| {
        (1..=63).contains(&host.len())
            && host
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
            && code.len() == 24
            && code
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"-_".contains(&byte))
    })
}

pub(crate) fn register_player_protocol(scheme: &str) -> windows::core::Result<()> {
    let exe = std::env::current_exe()?;
    let key = format!("Software\\Classes\\{scheme}");
    let key_name: Vec<u16> = key.encode_utf16().chain([0]).collect();
    let command_key: Vec<u16> = format!("{key}\\shell\\open\\command")
        .encode_utf16()
        .chain([0])
        .collect();
    let command: Vec<u16> = format!("\"{}\" \"%1\"", exe.display())
        .encode_utf16()
        .chain([0])
        .collect();
    let empty = [0u16];
    let description: Vec<u16> = "URL:Крутой Player\0".encode_utf16().collect();
    unsafe {
        RegSetKeyValueW(
            HKEY_CURRENT_USER,
            PCWSTR(key_name.as_ptr()),
            PCWSTR::null(),
            REG_SZ.0,
            Some(description.as_ptr().cast()),
            (description.len() * 2) as u32,
        )
        .ok()?;
        RegSetKeyValueW(
            HKEY_CURRENT_USER,
            PCWSTR(key_name.as_ptr()),
            w!("URL Protocol"),
            REG_SZ.0,
            Some(empty.as_ptr().cast()),
            2,
        )
        .ok()?;
        RegSetKeyValueW(
            HKEY_CURRENT_USER,
            PCWSTR(command_key.as_ptr()),
            PCWSTR::null(),
            REG_SZ.0,
            Some(command.as_ptr().cast()),
            (command.len() * 2) as u32,
        )
        .ok()
    }
}

struct Bridge {
    client_id: String,
    child: Child,
    input: Option<ChildStdin>,
    desktop_user: Arc<Mutex<Option<String>>>,
}

impl Drop for Bridge {
    fn drop(&mut self) {
        drop(self.input.take());
        for _ in 0..15 {
            if matches!(self.child.try_wait(), Ok(Some(_))) {
                return;
            }
            thread::sleep(Duration::from_millis(20));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Bridge {
    fn start(window: WebviewWindow, client_id: String) -> Result<Self, String> {
        let (node, script, runtime) = node_script("discord-presence.mjs")?;
        if register_player_protocol(&format!("discord-{client_id}")).is_err() {
            let _ = window.emit(
                "discord-room-event",
                (&client_id, json!({"type":"registration-error"})),
            );
        }
        let child = Command::new(node)
            .arg(script)
            .arg(&client_id)
            .arg(std::process::id().to_string())
            .arg(runtime.join("cloudflared.exe"))
            .creation_flags(0x08000000)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| format!("Не удалось запустить связь с Discord. {error}"))?;
        let desktop_user = Arc::new(Mutex::new(None));
        let mut bridge = Self {
            client_id,
            child,
            input: None,
            desktop_user: Arc::clone(&desktop_user),
        };
        bridge.input = bridge.child.stdin.take();
        let output = bridge.child.stdout.take().ok_or("Discord не запустился.")?;
        let id = bridge.client_id.clone();
        if id == PLAYER_APPLICATION_ID {
            if let Ok(Some(value)) = read_discord_credential::<Value>(VOICE_VOLUME_CREDENTIAL) {
                bridge.send(&json!({"voiceCredential": value}))?;
            }
        }
        thread::spawn(move || {
            for line in BufReader::new(output).lines().map_while(Result::ok) {
                if line == "waiting" {
                    if let Ok(mut user) = desktop_user.lock() {
                        *user = None;
                    }
                    if id == PLAYER_APPLICATION_ID {
                        let _ = window.emit("discord-desktop-account", Option::<String>::None);
                    }
                }
                if matches!(
                    line.as_str(),
                    "connected" | "waiting" | "rejected" | "cover-unavailable"
                ) {
                    let _ = window.emit("discord-presence-status", (&id, line));
                } else if let Ok(value) = serde_json::from_str::<Value>(&line) {
                    if value["type"] == "account" {
                        let account = value["userId"].as_str().filter(|id| is_snowflake(id)).map(str::to_owned);
                        if let Ok(mut user) = desktop_user.lock() {
                            *user = account.clone();
                        }
                        if id == PLAYER_APPLICATION_ID {
                            let _ = window.emit("discord-desktop-account", account);
                        }
                        continue;
                    }
                    if value["type"] == "voice-credential" {
                        let credential = &value["value"];
                        if id == PLAYER_APPLICATION_ID && credential.is_object() {
                            let _ = write_discord_credential(VOICE_VOLUME_CREDENTIAL, credential);
                        } else if id == PLAYER_APPLICATION_ID && credential.is_null() {
                            let _ = remove_discord_credential(VOICE_VOLUME_CREDENTIAL);
                        }
                        continue;
                    }
                    if value["type"] == "voice-volume" {
                        if id == PLAYER_APPLICATION_ID {
                            let _ = window.emit("discord-voice-volume", value);
                        }
                        continue;
                    }
                    if value["type"] == "join" && value["invite"].as_str().is_some_and(is_invite) {
                        let _ = crate::desktop_features::reveal_main(window.app_handle());
                    }
                    let _ = window.emit("discord-room-event", (&id, value));
                }
            }
            if let Ok(mut user) = desktop_user.lock() {
                *user = None;
            }
            if id == PLAYER_APPLICATION_ID {
                let _ = window.emit("discord-desktop-account", Option::<String>::None);
            }
        });
        Ok(bridge)
    }

    fn send(&mut self, value: &impl Serialize) -> Result<(), String> {
        let pipe = self.input.as_mut().ok_or("Отсутствует связь с Discord.")?;
        serde_json::to_writer(&mut *pipe, value).map_err(|error| error.to_string())?;
        pipe.write_all(b"\n").map_err(|error| error.to_string())
    }
}

pub(crate) fn desktop_user() -> Option<String> {
    let state = PRESENCE.lock().ok()?;
    let user = state[0].as_ref()?.desktop_user.lock().ok()?;
    user.clone()
}

pub(crate) fn node_script(name: &str) -> Result<(PathBuf, PathBuf, PathBuf), String> {
    let exe = std::env::current_exe().map_err(|_| "Не найдена папка плеера.")?;
    let parent = exe.parent().ok_or("Не найдена папка плеера.")?;
    let mut runtime = parent.join("room-runtime");
    let mut node = runtime.join("node.exe");
    let mut script = runtime.join(name);
    if cfg!(debug_assertions) && !script.is_file() {
        let source = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        script = source.join(name);
        runtime = source.join("room-runtime");
        node = std::env::var_os("PATH")
            .into_iter()
            .flat_map(|path| std::env::split_paths(&path).collect::<Vec<_>>())
            .filter(|directory| directory.is_absolute())
            .map(|directory| directory.join("node.exe"))
            .find(|path| path.is_file())
            .unwrap_or(node);
    }
    if !node.is_file() || !script.is_file() {
        return Err("Для Discord запусти плеер из полной папки сборки.".into());
    }
    Ok((node, script, runtime))
}

pub(crate) fn presence_text(value: &str, fallback: &str) -> String {
    let mut length = 0;
    let text: String = value
        .trim()
        .chars()
        .map(|character| {
            if character.is_control() {
                ' '
            } else {
                character
            }
        })
        .take_while(|character| {
            length += character.len_utf16();
            length <= 128
        })
        .collect();
    if text.is_empty() {
        fallback.to_owned()
    } else {
        text
    }
}

pub fn close() {
    if let Ok(mut state) = PRESENCE.lock() {
        *state = [None, None];
    }
}

fn update_bridge(slot: &mut Option<Bridge>, window: &WebviewWindow, id: &str, update: &PresenceUpdate) -> Result<(), String> {
    if slot.as_mut().is_some_and(|active| active.client_id == id && active.send(update).is_ok()) {
        return Ok(());
    }
    slot.take();
    let mut active = Bridge::start(window.clone(), id.to_owned())?;
    active.send(update)?;
    *slot = Some(active);
    Ok(())
}

#[tauri::command]
pub async fn discord_presence_update(
    window: WebviewWindow,
    client_id: Option<String>,
    mut track: Option<PresenceTrack>,
    room: Option<PresenceRoom>,
    visible: Option<bool>,
    hosting: Option<bool>,
    artist_status: Option<bool>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Статус Discord доступен в главном окне.".into());
    }
    if let Some(track) = track.as_mut() {
        track.title = presence_text(&track.title, "Без названия");
        track.artist = presence_text(&track.artist, "Неизвестный исполнитель");
        if track
            .thumbnail
            .as_ref()
            .is_some_and(|image| image.len() > 180000)
        {
            track.thumbnail = None;
        }
    }
    let visible = visible.unwrap_or(false);
    let update = PresenceUpdate {
        track,
        visible,
        hosting: visible && hosting.unwrap_or(false),
        artist_status: artist_status.unwrap_or(false),
        room: room.filter(|room| {
            is_invite(&room.invite)
                && (2..=10).contains(&room.capacity)
                && (1..=room.capacity).contains(&room.members)
        }),
    };
    tauri::async_runtime::spawn_blocking(move || {
        let mut bridge = PRESENCE
            .lock()
            .map_err(|_| "Не удалось обновить статус Discord.")?;
        let Some(id) = client_id else {
            *bridge = [None, None];
            return Ok(());
        };
        if !(17..=20).contains(&id.len())
            || id.parse::<u64>().is_err()
            || !id.bytes().all(|character| character.is_ascii_digit())
        {
            return Err("Введи Application ID из Discord Developer Portal.".into());
        }
        let [player, custom] = &mut *bridge;
        if id != PLAYER_APPLICATION_ID && update.visible && update.room.is_none() {
            update_bridge(player, &window, PLAYER_APPLICATION_ID, &PresenceUpdate::default())?;
            update_bridge(custom, &window, &id, &update)
        } else {
            custom.take();
            update_bridge(player, &window, PLAYER_APPLICATION_ID, &update)
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn discord_room_reply(
    window: WebviewWindow,
    user_id: String,
    accept: bool,
) -> Result<(), String> {
    if window.label() != "main"
        || !(17..=20).contains(&user_id.len())
        || !user_id.bytes().all(|byte| byte.is_ascii_digit())
    {
        return Err("Запрос Discord недоступен.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut state = PRESENCE
            .lock()
            .map_err(|_| "Не удалось ответить в Discord.")?;
        state[0]
            .as_mut()
            .ok_or("Плеер ещё не подключён к Discord.")?
            .send(&json!({"reply": {"userId": user_id, "accept": accept}}))
    })
    .await
    .map_err(|_| "Не удалось ответить в Discord.")?
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum VoiceVolumeAction {
    Authorize,
    Target { bot_id: Option<String>, channel_id: Option<String> },
    Set { bot_id: String, volume: Option<u8>, mute: Option<bool> },
}

#[tauri::command]
pub async fn discord_voice_volume(window: WebviewWindow, action: VoiceVolumeAction) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Громкость Discord доступна в главном окне.".into());
    }
    match &action {
        VoiceVolumeAction::Target { bot_id, channel_id }
            if bot_id.is_some() != channel_id.is_some() || bot_id.as_deref().is_some_and(|id| !is_snowflake(id))
                || channel_id.as_deref().is_some_and(|id| !is_snowflake(id)) =>
        {
            return Err("Не удалось определить бота и канал Discord.".into());
        }
        VoiceVolumeAction::Set { bot_id, volume, .. }
            if !is_snowflake(bot_id) || volume.is_some_and(|level| level > 200) =>
        {
            return Err("Проверь бота и значение громкости Discord.".into());
        }
        _ => {}
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut state = PRESENCE.lock().map_err(|_| "Связь с Discord недоступна.")?;
        state[0].as_mut().ok_or("Открой настольный Discord.")?
            .send(&json!({"voiceVolume": action}))
    })
    .await
    .map_err(|_| "Не удалось отправить настройки в Discord.")?
}
