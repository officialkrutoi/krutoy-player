use std::{env, fs, path::PathBuf, time::Duration};
use tauri::WebviewWindow;

const SCHEME: &str = "krutoy-player";
const PREFIX: &str = "krutoy-player://join/";

fn pending() -> Option<PathBuf> {
    let appdata = PathBuf::from(env::var_os("LOCALAPPDATA")?);
    Some(appdata.join("local.music.player").join("room-invite"))
}

pub fn forward_launch_invite() {
    let args: Vec<_> = env::args_os().skip(1).collect();
    let Some(invite) = args.iter().find_map(|arg| {
        arg.to_str()?.strip_prefix(PREFIX).filter(|invite| crate::discord_presence::is_invite(invite))
    }) else {
        return;
    };
    let Some(path) = pending() else { return };
    let Some(parent) = path.parent() else { return };
    let temporary = parent.join(format!("room-invite-{}.tmp", std::process::id()));
    let _ = fs::create_dir_all(parent);
    if fs::write(&temporary, invite).is_ok() {
        let _ = fs::rename(&temporary, path);
    }
    let _ = fs::remove_file(temporary);
}

pub fn register() {
    let _ = crate::discord_presence::register_player_protocol(SCHEME);
}

#[tauri::command]
pub fn take_room_link(window: WebviewWindow) -> Option<String> {
    if window.label() != "main" { return None }
    let path = pending()?;
    let mut name = path.clone();
    name.set_extension(format!("{}.reading", std::process::id()));
    fs::rename(path, &name).ok()?;
    let invite = (|| {
        let metadata = fs::metadata(&name).ok()?;
        if metadata.len() > 88
            || metadata.modified().ok()?.elapsed().ok()? > Duration::from_secs(120)
        {
            return None;
        }
        let invite = fs::read_to_string(&name).ok()?;
        crate::discord_presence::is_invite(&invite).then_some(invite)
    })();
    let _ = fs::remove_file(name);
    invite
}
