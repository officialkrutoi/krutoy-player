use std::{
    collections::HashMap,
    os::windows::ffi::OsStrExt,
    path::Path,
    ptr::null,
    sync::{mpsc, OnceLock},
    time::Duration,
};
use windows::{
    core::{w, Interface, PCWSTR, PWSTR},
    Win32::{
        Foundation::CloseHandle,
        Media::Audio::{
            eRender, IAudioSessionControl, IAudioSessionControl2, IAudioSessionManager2,
            IMMDeviceEnumerator, MMDeviceEnumerator, DEVICE_STATE_ACTIVE,
        },
        System::{
            Com::{
                CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
                COINIT_MULTITHREADED,
            },
            Diagnostics::ToolHelp::{
                CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
                TH32CS_SNAPPROCESS,
            },
        },
    },
};

fn process_parents() -> windows::core::Result<HashMap<u32, u32>> {
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)?;
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut parents = HashMap::new();
        let mut next = Process32FirstW(snapshot, &mut entry);
        while next.is_ok() {
            parents.insert(entry.th32ProcessID, entry.th32ParentProcessID);
            next = Process32NextW(snapshot, &mut entry);
        }
        let _ = CloseHandle(snapshot);
        Ok(parents)
    }
}

fn belongs_to_player(mut pid: u32, parents: &HashMap<u32, u32>) -> bool {
    for _ in 0..32 {
        if pid == std::process::id() {
            return true;
        }
        let Some(parent) = parents.get(&pid) else {
            break;
        };
        if *parent == 0 || *parent == pid {
            break;
        }
        pid = *parent;
    }
    false
}

fn session_value_is(value: windows::core::Result<PWSTR>, expected: &[u16]) -> bool {
    let Ok(value) = value else {
        return false;
    };
    if value.is_null() {
        return false;
    }
    unsafe {
        let matches = value.as_wide() == expected;
        CoTaskMemFree(Some(value.0.cast()));
        matches
    }
}

fn update_sessions(icon: &[u16]) -> windows::core::Result<Vec<IAudioSessionControl>> {
    let parents = process_parents()?;
    let mut held = Vec::new();
    unsafe {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let devices = enumerator.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)?;
        for index in 0..devices.GetCount()? {
            let Ok(device) = devices.Item(index) else {
                continue;
            };
            let Ok(manager) = device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else {
                continue;
            };
            let Ok(sessions) = manager.GetSessionEnumerator() else {
                continue;
            };
            for session in 0..sessions.GetCount().unwrap_or_default() {
                let Ok(control) = sessions.GetSession(session) else {
                    continue;
                };
                let Ok(session) = control.cast::<IAudioSessionControl2>() else {
                    continue;
                };
                if !session
                    .GetProcessId()
                    .is_ok_and(|pid| belongs_to_player(pid, &parents))
                {
                    continue;
                }
                let name = w!("Крутой Player");
                if !session_value_is(control.GetDisplayName(), name.as_wide()) {
                    let _ = control.SetDisplayName(name, null());
                }
                if !session_value_is(control.GetIconPath(), &icon[..icon.len() - 1]) {
                    let _ = control.SetIconPath(PCWSTR(icon.as_ptr()), null());
                }
                held.push(control);
            }
        }
    }
    Ok(held)
}

static WAKE: OnceLock<mpsc::SyncSender<()>> = OnceLock::new();

pub fn start(cache: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(cache)?;
    let path = cache.join("mixer-icon.ico");
    let icon_bytes = include_bytes!("../icons/icon.ico");
    if std::fs::read(&path).ok().as_deref() != Some(icon_bytes) {
        std::fs::write(&path, icon_bytes)?;
    }
    let icon: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(",0".encode_utf16())
        .chain([0])
        .collect();
    let (wake, events) = mpsc::sync_channel(1);
    if WAKE.set(wake).is_err() {
        return Ok(());
    }
    std::thread::spawn(move || {
        if unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_err() {
            return;
        }
        let mut held = Vec::new();
        loop {
            if let Ok(next) = update_sessions(&icon) {
                // The icon belongs to the lifetime of the Windows session control.
                held = next;
            }
            let interval = if held.is_empty() { 1500 } else { 650 };
            if events.recv_timeout(Duration::from_millis(interval))
                == Err(mpsc::RecvTimeoutError::Disconnected)
            {
                break;
            }
        }
        drop(held);
        unsafe { CoUninitialize() };
    });
    Ok(())
}

#[tauri::command]
pub fn label_audio_session() {
    if let Some(wake) = WAKE.get() {
        let _ = wake.try_send(());
    }
}
