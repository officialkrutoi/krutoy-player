use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Write},
    os::windows::process::CommandExt,
    path::Path,
    process::{Child, ChildStdin, Command, Stdio},
    ptr,
    sync::Mutex,
    thread,
    time::Duration,
};
use tauri::{Emitter, Manager, WebviewWindow};
use windows::{
    core::{w, PWSTR},
    Win32::{
        Foundation::ERROR_NOT_FOUND,
        Security::Credentials::{
            CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE,
            CRED_TYPE_GENERIC,
        },
    },
};

const CREDENTIAL_NAME: windows::core::PCWSTR = w!("Krutoy Player/Discord bot");
static VOICE: Mutex<Option<VoiceWorker>> = Mutex::new(None);

#[derive(Deserialize, Serialize)]
struct Credential {
    token: String,
    app_id: String,
}

struct VoiceWorker {
    broadcast: Option<String>,
    child: Child,
    input: Option<ChildStdin>,
}

impl Drop for VoiceWorker {
    fn drop(&mut self) {
        drop(self.input.take());
        for _ in 0..30 {
            if matches!(self.child.try_wait(), Ok(Some(_))) {
                return;
            }
            thread::sleep(Duration::from_millis(20));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn main_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("Discord-бот доступен в главном окне.".into())
    }
}

fn credential() -> Result<Option<Credential>, String> {
    read_discord_credential(CREDENTIAL_NAME)
}

pub(crate) fn read_discord_credential<T: serde::de::DeserializeOwned>(
    key: windows::core::PCWSTR,
) -> Result<Option<T>, String> {
    let mut raw = ptr::null_mut::<CREDENTIALW>();
    unsafe {
        if let Err(error) = CredReadW(key, CRED_TYPE_GENERIC, None, &mut raw) {
            if error.code() == ERROR_NOT_FOUND.to_hresult() {
                return Ok(None);
            }
            return Err("Не удалось прочитать токен из диспетчера учётных данных Windows.".into());
        }
        let data = &*raw;
        let content = if data.CredentialBlobSize == 0 {
            &[]
        } else {
            std::slice::from_raw_parts(data.CredentialBlob, data.CredentialBlobSize as usize)
        };
        let result =
            serde_json::from_slice(content).map_err(|_| "Сохрани токен бота заново.".into());
        CredFree(raw.cast());
        result.map(Some)
    }
}

fn save_credential(value: &Credential) -> Result<(), String> {
    write_discord_credential(CREDENTIAL_NAME, value)
}

pub(crate) fn write_discord_credential(
    key: windows::core::PCWSTR,
    value: &impl Serialize,
) -> Result<(), String> {
    let mut content =
        serde_json::to_vec(value).map_err(|_| "Не удалось подготовить токен бота.")?;
    let info = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: PWSTR(key.as_ptr().cast_mut()),
        CredentialBlob: content.as_mut_ptr(),
        CredentialBlobSize: content.len() as u32,
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        ..Default::default()
    };
    unsafe { CredWriteW(&info, 0) }.map_err(|_| "Не удалось сохранить токен в Windows.".into())
}

pub(crate) fn remove_discord_credential(key: windows::core::PCWSTR) -> Result<(), String> {
    if let Err(error) = unsafe { CredDeleteW(key, CRED_TYPE_GENERIC, None) } {
        if error.code() != ERROR_NOT_FOUND.to_hresult() {
            return Err("Не удалось удалить токен из Windows.".into());
        }
    }
    Ok(())
}

fn worker(mode: &str) -> Result<Command, String> {
    let (node, script, _) = crate::discord_presence::node_script("discord-voice/index.mjs")?;
    let mut command = Command::new(node);
    command
        .arg(script)
        .arg(mode)
        .creation_flags(0x08000000)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    Ok(command)
}

fn send(input: &mut ChildStdin, value: &Value) -> Result<(), String> {
    serde_json::to_writer(&mut *input, value).map_err(|_| "Не удалось передать настройки боту.")?;
    input
        .write_all(b"\n")
        .map_err(|_| "Не удалось передать настройки боту.".into())
}

fn run(mode: &str, data: Value) -> Result<Value, String> {
    let child = worker(mode)?
        .spawn()
        .map_err(|_| "Не удалось запустить компонент Discord.")?;
    let mut child = VoiceWorker {
        broadcast: None,
        child,
        input: None,
    };
    child.input = child.child.stdin.take();
    let output = child
        .child
        .stdout
        .take()
        .ok_or("Компонент Discord не запустился.")?;
    let mut input = child
        .input
        .take()
        .ok_or("Компонент Discord не запустился.")?;
    send(&mut input, &data)?;
    drop(input);
    let line = BufReader::new(output)
        .lines()
        .next()
        .transpose()
        .map_err(|_| "Не удалось получить ответ от компонента Discord.")?;
    let result: Value = line
        .and_then(|line| serde_json::from_str(&line).ok())
        .ok_or("Компонент Discord не ответил. Нужна полная папка сборки.")?;
    if result["phase"] == "error" {
        return Err(result["message"]
            .as_str()
            .unwrap_or("Ошибка подключения к Discord.")
            .to_owned());
    }
    Ok(result)
}

pub(crate) fn is_snowflake(value: &str) -> bool {
    (17..=20).contains(&value.len())
        && value.bytes().all(|byte| byte.is_ascii_digit())
        && value.parse::<u64>().is_ok_and(|id| id > 0)
}

fn voice_worker<'a>(
    state: &'a mut Option<VoiceWorker>,
    window: WebviewWindow,
    token: &str,
) -> Result<&'a mut VoiceWorker, String> {
    if !state.as_mut().is_some_and(|active| matches!(active.child.try_wait(), Ok(None))) {
        state.take();
        let child = worker("gateway")?.spawn().map_err(|_| "Не удалось запустить Discord-бота.")?;
        let mut active = VoiceWorker { broadcast: None, child, input: None };
        active.input = active.child.stdin.take();
        let output = active.child.stdout.take().ok_or("Бот Discord не запустился.")?;
        send(active.input.as_mut().ok_or("Бот Discord не запустился.")?, &json!({ "token": token }))?;
        let pid = active.child.id();
        thread::spawn(move || {
            let mut failed = false;
            for line in BufReader::new(output).lines().map_while(Result::ok) {
                let Ok(status) = serde_json::from_str::<Value>(&line) else { continue; };
                if let Some(sample) = status["listening"].as_object() {
                    let _ = window.emit("discord-voice-listening", sample);
                    continue;
                }
                if let (Some(id), Some(output)) = (status["id"].as_str(), status["output"].as_object()) {
                    let _ = window.emit("discord-voice-output", (id, output));
                    continue;
                }
                let Some(message) = status["message"].as_str() else { continue; };
                if let Some(phase) = status["bot"].as_str() {
                    failed |= phase == "error";
                    let _ = window.emit("discord-bot-status", (phase, message));
                    continue;
                }
                let Some(id) = status["id"].as_str() else { continue; };
                if let Some(request) = status["inviteRequest"].as_str() {
                    let _ = window.emit("discord-voice-invite-result", (id, request, message));
                } else if let Some(phase) = status["phase"].as_str() {
                    let _ = window.emit("discord-voice-status", (id, phase, message, &status["channel"]));
                }
            }
            let Ok(voice) = VOICE.lock() else { return; };
            if let Some(active) = voice.as_ref().filter(|active| active.child.id() == pid) {
                if let Some(id) = active.broadcast.as_deref() {
                    let _ = window.emit("discord-voice-status", (id, "closed", "Трансляция в Discord остановлена."));
                }
                if !failed { let _ = window.emit("discord-bot-status", ("offline", "Бот отключён.")); }
            }
        });
        *state = Some(active);
    }
    state.as_mut().ok_or_else(|| "Не удалось запустить Discord-бота.".into())
}

fn keep_bot_online(window: WebviewWindow, credential: &Credential) -> Result<(), String> {
    let mut voice = VOICE.lock().map_err(|_| "Бот Discord недоступен.")?;
    voice_worker(&mut voice, window, &credential.token)?;
    Ok(())
}

#[tauri::command]
pub async fn discord_bot_configure(
    window: WebviewWindow,
    token: Option<String>,
) -> Result<Option<String>, String> {
    main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(token) = token else {
            let Some(saved) = credential()? else { return Ok(None); };
            keep_bot_online(window, &saved)?;
            return Ok(Some(saved.app_id));
        };
        let token = token.trim();
        if token.is_empty() {
            close();
            remove_discord_credential(CREDENTIAL_NAME)?;
            return Ok(None);
        }
        if !(30..=512).contains(&token.len())
            || !token
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"._-".contains(&byte))
        {
            return Err("Вставь токен бота из раздела Bot в Discord Developer Portal.".into());
        }
        let response = run("inspect", json!({ "token": token }))?;
        let app_id = response["appId"]
            .as_str()
            .filter(|id| is_snowflake(id))
            .ok_or("Не удалось определить приложение Discord.")?
            .to_owned();
        let changed = !credential()?.is_some_and(|saved| saved.token == token);
        let saved = Credential {
            token: token.to_owned(),
            app_id,
        };
        save_credential(&saved)?;
        if changed { close(); }
        keep_bot_online(window, &saved)?;
        Ok(Some(saved.app_id))
    })
    .await
    .map_err(|_| "Не удалось сохранить настройки Discord.")?
}

#[tauri::command]
pub async fn discord_bot_icon(
    window: WebviewWindow,
    application_id: String,
) -> Result<String, String> {
    main_window(&window)?;
    if !application_id.is_empty() && !is_snowflake(&application_id) {
        return Err("Проверь Application ID статуса Discord.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let credential = credential()?.ok_or("Сначала сохрани токен бота в настройках Discord.")?;
        let result = run(
            "icon",
            json!({ "token": credential.token, "applicationId": application_id }),
        )?;
        result["message"]
            .as_str()
            .map(str::to_owned)
            .ok_or_else(|| "Не удалось обновить иконку Discord.".into())
    })
    .await
    .map_err(|_| "Не удалось обновить иконку Discord.")?
}

#[tauri::command]
pub async fn discord_voice_resolve_invite(window: WebviewWindow, code: String) -> Result<Value, String> {
    main_window(&window)?;
    if !(1..=128).contains(&code.len())
        || !code.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"_-".contains(&byte))
    {
        return Err("Проверь ссылку приглашения Discord.".into());
    }
    tauri::async_runtime::spawn_blocking(move || run("resolve-invite", json!({ "code": code })))
        .await
        .map_err(|_| "Не удалось проверить приглашение Discord.")?
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct VoiceChannel {
    server_id: String,
    channel_id: String,
}

#[derive(Deserialize)]
pub struct VoiceTarget {
    id: String,
    channel: Option<VoiceChannel>,
    listening: Option<ListeningTotals>,
}

#[derive(Deserialize, Serialize)]
struct ListeningTotals {
    millis: u64,
    plays: u64,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct VoiceTrack {
    title: String,
    artist: String,
    album: String,
    album_artist: String,
    host: String,
    host_id: String,
}

#[derive(Deserialize, Serialize)]
pub struct VoicePlayback {
    current: String,
    path: String,
    track: Option<VoiceTrack>,
    position: f64,
    duration: f64,
    playing: bool,
    waiting: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceInvitation {
    invite: String,
    members: u8,
    capacity: u8,
    host_name: String,
    track: Option<InviteTrack>,
}

#[derive(Deserialize, Serialize)]
struct InviteTrack {
    title: String,
    artist: String,
    position: f64,
    duration: f64,
    paused: bool,
    thumbnail: Option<String>,
}

#[tauri::command]
pub async fn discord_voice_start(window: WebviewWindow, target: VoiceTarget) -> Result<(), String> {
    main_window(&window)?;
    if target.channel.as_ref().is_some_and(|channel| {
        !is_snowflake(&channel.server_id) || !is_snowflake(&channel.channel_id)
    }) {
        return Err("Проверь ссылку на голосовой канал в настройках Discord-бота.".into());
    }
    if target.id.len() != 36 {
        return Err("Проверь подключение Discord-бота.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let credential = credential()?.ok_or("Сначала сохрани токен бота в настройках Discord.")?;
        let user_id = if target.channel.is_none() {
            let user = (0..12).find_map(|_| {
                let account = crate::discord_presence::desktop_user();
                if account.is_none() {
                    thread::sleep(Duration::from_millis(100));
                }
                account
            });
            Some(user.ok_or("Открой настольный Discord и зайди в голосовой канал.")?)
        } else {
            None
        };
        let ffmpeg = crate::waveform::ffmpeg().ok_or("Для звука в Discord нужен FFmpeg из папки сборки.")?;
        let mut voice = VOICE.lock().map_err(|_| "Не удалось запустить бота Discord.")?;
        let active = voice_worker(&mut voice, window, &credential.token)?;
        send(active.input.as_mut().ok_or("Бот Discord не запустился.")?, &json!({ "start": {
            "id": target.id, "channel": target.channel, "userId": user_id, "ffmpeg": ffmpeg, "listening": target.listening,
        }}))?;
        active.broadcast = Some(target.id);
        Ok(())
    }).await.map_err(|_| "Не удалось запустить бота Discord.")?
}

fn send_to_voice(id: &str, mut value: Value) -> Result<(), String> {
    let mut voice = VOICE.lock().map_err(|_| "Бот Discord недоступен.")?;
    let input = voice.as_mut()
        .filter(|active| active.broadcast.as_deref() == Some(id))
        .and_then(|active| active.input.as_mut())
        .ok_or("Бот Discord отключён.")?;
    value["id"] = Value::String(id.to_owned());
    send(input, &value)
}

#[tauri::command]
pub async fn discord_voice_update(
    window: WebviewWindow,
    id: String,
    mut source: Option<VoicePlayback>,
) -> Result<(), String> {
    main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(track) = source.as_mut() {
            let file = Path::new(&track.path);
            if !file.is_absolute()
                || !window.app_handle().asset_protocol_scope().is_allowed(file)
                || track.position < 0.0
                || track.duration < 0.0
            {
                send_to_voice(&id, json!({ "playback": null }))?;
                return Err("Боту недоступен файл текущего трека.".into());
            }
            if let Some(info) = track.track.as_mut() {
                use crate::discord_presence::presence_text;
                info.title = presence_text(&info.title, "Без названия");
                info.artist = presence_text(&info.artist, "");
                info.album = presence_text(&info.album, "");
                info.album_artist = presence_text(&info.album_artist, "");
                info.host = presence_text(&info.host, "Ведущий");
                info.host_id = presence_text(&info.host_id, "");
            }
        }
        send_to_voice(&id, json!({ "playback": source }))
    })
    .await
    .map_err(|_| "Не удалось обновить звук бота.".to_owned())?
}

#[tauri::command]
pub async fn discord_voice_invite(
    window: WebviewWindow,
    id: String,
    request: String,
    mut invitation: VoiceInvitation,
) -> Result<(), String> {
    main_window(&window)?;
    if !crate::discord_presence::is_invite(&invitation.invite)
        || !(2..=10).contains(&invitation.capacity)
        || !(1..invitation.capacity).contains(&invitation.members)
        || request.len() != 36
    {
        return Err("Приглашение в комнату недоступно.".into());
    }
    if let Some(track) = invitation.track.as_mut() {
        if track.thumbnail.as_ref().is_some_and(|image| image.len() > 180000) {
            track.thumbnail = None;
        }
    }
    tauri::async_runtime::spawn_blocking(move || {
        let inviter = crate::discord_presence::desktop_user().filter(|id| is_snowflake(id));
        send_to_voice(&id, json!({
            "invitation": invitation,
            "inviter": inviter,
            "inviteRequest": request,
        }))
    })
    .await
    .map_err(|_| "Не удалось отправить приглашение в Discord.".to_owned())?
}

pub fn close() {
    if let Ok(mut voice) = VOICE.lock() {
        voice.take();
    }
}

#[tauri::command]
pub async fn discord_voice_stop(window: WebviewWindow, id: String) -> Result<(), String> {
    main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut voice = VOICE.lock().map_err(|_| "Бот Discord недоступен.")?;
        if let Some(active) = voice.as_mut().filter(|active| active.broadcast.as_deref() == Some(id.as_str())) {
            active.broadcast = None;
            let input = active.input.as_mut().ok_or("Бот Discord отключён.")?;
            send(input, &json!({ "id": id, "stop": true }))?;
        }
        Ok(())
    })
    .await
    .map_err(|_| "Не удалось остановить трансляцию в Discord.".to_owned())?
}
