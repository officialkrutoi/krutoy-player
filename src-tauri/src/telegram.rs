use serde_json::Value;
use std::{
    fs,
    io::Write,
    process::{Command, Stdio},
};
use tauri::{Manager, WebviewWindow};

fn token_path(window: &WebviewWindow) -> Result<std::path::PathBuf, String> {
    if window.label() != "main" {
        return Err("Пульт доступен в главном окне.".into());
    }
    window
        .path()
        .app_config_dir()
        .map(|path| path.join("telegram-token"))
        .map_err(|e| e.to_string())
}

fn valid_token(token: &str) -> bool {
    token.split_once(':').is_some_and(|(id, secret)| {
        !id.is_empty()
            && id.bytes().all(|byte| byte.is_ascii_digit())
            && !secret.is_empty()
            && secret
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"_-".contains(&byte))
    })
}

#[tauri::command]
pub fn telegram_token(window: WebviewWindow, token: Option<String>) -> Result<bool, String> {
    let path = token_path(&window)?;
    if let Some(token) = token {
        if token.is_empty() {
            if path.exists() {
                fs::remove_file(&path).map_err(|e| e.to_string())?;
            }
        } else {
            if !valid_token(&token) {
                return Err("Проверь токен от BotFather.".into());
            }
            fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
            fs::write(&path, token).map_err(|e| e.to_string())?;
        }
    }
    Ok(path.is_file())
}

#[tauri::command]
pub async fn telegram_request(
    window: WebviewWindow,
    method: String,
    body: Value,
) -> Result<Value, String> {
    let path = token_path(&window)?;
    if !matches!(
        method.as_str(),
        "getMe" | "getUpdates" | "setMyCommands" | "sendMessage" | "editMessageText" | "answerCallbackQuery"
    ) {
        return Err("Неизвестная команда Telegram.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        use std::os::windows::process::CommandExt;
        let token = fs::read_to_string(path).map_err(|_| "Введи токен от BotFather.")?;
        if !valid_token(&token) { return Err("Проверь токен от BotFather.".into()); }
        let system = std::env::var_os("SystemRoot").ok_or("Папка Windows недоступна.")?;
        let curl = std::path::PathBuf::from(system).join("System32").join("curl.exe");
        let mut child = Command::new(curl)
            .args(["-q", "--ipv4", "--silent", "--connect-timeout", "8", "--max-time", "30", "--config", "-"])
            .creation_flags(0x08000000)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
            .spawn().map_err(|_| "Не удалось запустить системный curl.")?;
        let config = format!(
            "url = \"https://api.telegram.org/bot{token}/{method}\"\nheader = \"Content-Type: application/json\"\ndata-binary = {}\n",
            serde_json::to_string(&body.to_string()).map_err(|_| "Ошибка данных команды.")?,
        );
        child.stdin.take().unwrap().write_all(config.as_bytes()).map_err(|_| "Ошибка подключения к Telegram.")?;
        let output = child.wait_with_output().map_err(|_| "Ошибка подключения к Telegram.")?;
        if !output.status.success() {
            let message = match output.status.code() {
                Some(6) => "Не удалось найти адрес Telegram (DNS).",
                Some(28) => "Telegram не ответил вовремя. Плеер повторит подключение.",
                Some(35 | 60) => "Не удалось установить защищённое соединение с Telegram.",
                _ => "Нет соединения с Telegram.",
            };
            return Err(message.into());
        }
        let response: Value = serde_json::from_slice(&output.stdout).map_err(|_| "Некорректный ответ Telegram.")?;
        if response["ok"] == true { return Ok(response["result"].clone()); }
        let error = match response["error_code"].as_u64() {
            Some(401 | 404) => "Telegram отклонил токен.",
            Some(409) => "Этот бот уже подключён к другому пульту или серверу.",
            Some(400) if response["description"].as_str().is_some_and(|text| text.contains("message is not modified")) => return Ok(Value::Null),
            _ => "Telegram отклонил запрос.",
        };
        Err(error.into())
    }).await.map_err(|_| "Ошибка фонового запроса.")?
}
