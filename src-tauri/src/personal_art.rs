//! User-picked art is immutable and independent from the scanner's thumbnails.
use sha2::{Digest, Sha256};
use std::{fs, path::{Path, PathBuf}};
use tauri::{Manager, WebviewWindow};

pub(crate) fn file_id(bytes: &[u8]) -> Result<String, String> {
    let ext = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") { "png" }
        else if bytes.starts_with(b"\xff\xd8\xff") { "jpg" }
        else { return Err("Выбери JPG или PNG.".into()); };
    if bytes.len() > 12*1024*1024 { return Err("Обложка больше 12 МБ.".into()); }
    Ok(format!("{:x}.{ext}", Sha256::digest(bytes)))
}

pub(crate) fn publish(dir: &Path, data: &[u8]) -> Result<String,String> {
    let id = file_id(data)?;
    let dest = dir.join(&id);
    fs::create_dir_all(dir).map_err(|e|e.to_string())?;
    if fs::read(&dest).is_ok_and(|bytes| bytes==data) { return Ok(id); }
    let tmp = dir.join(format!("{}.partial", id));
    fs::write(&tmp, data).map_err(|e|e.to_string())?;
    fs::rename(tmp, dest).map_err(|e|e.to_string())?;
    Ok(id)
}

fn directory(window: &WebviewWindow) -> Result<PathBuf,String> {
    if window.label()!="main" { return Err("Доступно только в главном окне.".into()); }
    let path=window.path().app_data_dir().map_err(|e|e.to_string())?.join("personal-art");
    fs::create_dir_all(&path).map_err(|e|e.to_string())?;
    window.asset_protocol_scope().allow_directory(&path,false).map_err(|e|e.to_string())?;
    Ok(path)
}

#[tauri::command]
pub fn personal_art_dir(window: WebviewWindow) -> Result<String,String> {
    Ok(directory(&window)?.to_string_lossy().to_string())
}

#[tauri::command]
pub fn store_personal_art(window: WebviewWindow, request: tauri::ipc::Request<'_>) -> Result<String,String> {
    let tauri::ipc::InvokeBody::Raw(data)=request.body() else { return Err("Нет данных изображения.".into()); };
    publish(&directory(&window)?, data)
}
