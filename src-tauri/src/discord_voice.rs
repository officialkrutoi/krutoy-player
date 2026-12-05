use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Write},
    os::windows::process::CommandExt,
    process::{Child, ChildStdin, Command, Stdio},
    ptr,
    sync::Mutex,
    thread,
    time::Duration,
};
use tauri::{Emitter, WebviewWindow};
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
    id: String,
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
    let mut raw = ptr::null_mut::<CREDENTIALW>();
    unsafe {
        if let Err(error) = CredReadW(CREDENTIAL_NAME, CRED_TYPE_GENERIC, None, &mut raw) {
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

fn save_credential(value: Credential) -> Result<(), String> {
    let mut content =
        serde_json::to_vec(&value).map_err(|_| "Не удалось подготовить токен бота.")?;
    let info = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: PWSTR(CREDENTIAL_NAME.as_ptr().cast_mut()),
        CredentialBlob: content.as_mut_ptr(),
        CredentialBlobSize: content.len() as u32,
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        ..Default::default()
    };
    unsafe { CredWriteW(&info, 0) }.map_err(|_| "Не удалось сохранить токен в Windows.".into())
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
        id: String::new(),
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

fn is_snowflake(value: &str) -> bool {
    (17..=20).contains(&value.len())
        && value.bytes().all(|byte| byte.is_ascii_digit())
        && value.parse::<u64>().is_ok_and(|id| id > 0)
}

#[tauri::command]
pub async fn discord_bot_configure(
    window: WebviewWindow,
    token: Option<String>,
) -> Result<Option<String>, String> {
    main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(token) = token else {
            return Ok(credential()?.map(|value| value.app_id));
        };
        let token = token.trim();
        if token.is_empty() {
            close();
            if let Err(error) = unsafe { CredDeleteW(CREDENTIAL_NAME, CRED_TYPE_GENERIC, None) } {
                if error.code() != ERROR_NOT_FOUND.to_hresult() {
                    return Err("Не удалось удалить токен бота из Windows.".into());
                }
            }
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
        save_credential(Credential {
            token: token.to_owned(),
            app_id: app_id.clone(),
        })?;
        Ok(Some(app_id))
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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceTarget {
    id: String,
    room_code: String,
    room_key: String,
    server_id: String,
    channel_id: String,
}

fn is_room_token(value: &str) -> bool {
    value.len() == 24
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"_-".contains(&byte))
}

#[tauri::command]
pub async fn discord_voice_start(window: WebviewWindow, target: VoiceTarget) -> Result<(), String> {
    main_window(&window)?;
    if !is_snowflake(&target.server_id) || !is_snowflake(&target.channel_id) {
        return Err("Укажи ссылку на голосовой канал в настройках Discord-бота.".into());
    }
    if !is_room_token(&target.room_code)
        || !is_room_token(&target.room_key)
        || target.id.len() != 36
    {
        return Err("Трансляцию запускает ведущий открытой комнаты.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let relay = crate::room_relay::local_address().ok_or("Сначала создай онлайн-комнату.")?;
        let credential = credential()?.ok_or("Сначала сохрани токен бота в настройках Discord.")?;
        let ffmpeg = crate::waveform::ffmpeg().ok_or("Для звука в Discord нужен FFmpeg из папки сборки.")?;
        let mut voice = VOICE.lock().map_err(|_| "Не удалось запустить бота Discord.")?;
        voice.take();
        let child = worker("broadcast")?.spawn().map_err(|_| "Не удалось запустить Discord-бота.")?;
        let mut active = VoiceWorker { id: target.id, child, input: None };
        active.input = active.child.stdin.take();
        let output = active.child.stdout.take().ok_or("Бот Discord не запустился.")?;
        send(active.input.as_mut().ok_or("Бот Discord не запустился.")?, &json!({
            "token": credential.token, "roomCode": target.room_code, "roomKey": target.room_key,
            "serverId": target.server_id, "channelId": target.channel_id, "relay": relay, "ffmpeg": ffmpeg,
        }))?;
        let id = active.id.clone();
        thread::spawn(move || {
            let mut failed = false;
            for line in BufReader::new(output).lines().map_while(Result::ok) {
                let Ok(status) = serde_json::from_str::<Value>(&line) else { continue; };
                let (Some(phase), Some(message)) = (status["phase"].as_str(), status["message"].as_str()) else { continue; };
                if phase == "error" { failed = true; }
                let _ = window.emit("discord-voice-status", (&id, phase, message));
            }
            if !failed { let _ = window.emit("discord-voice-status", (&id, "closed", "Трансляция в Discord остановлена.")); }
        });
        *voice = Some(active);
        Ok(())
    }).await.map_err(|_| "Не удалось запустить бота Discord.")?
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
        if let Ok(mut voice) = VOICE.lock() {
            if voice.as_ref().is_some_and(|active| active.id == id) {
                voice.take();
            }
        }
    })
    .await
    .map_err(|_| "Не удалось остановить бота Discord.".to_owned())
}
