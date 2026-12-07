mod installation;
mod network;

use installation::{InstallKind, StagedUpdate};
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::{BufWriter, Read, Write},
    sync::{Mutex, MutexGuard},
};
use tauri::{ipc::Channel, Manager, WebviewWindow};

const REPO: &str = "officialkrutoi/krutoy-player";
const RELEASE_API: &str =
    "https://api.github.com/repos/officialkrutoi/krutoy-player/releases/latest";
const MAX_PACKAGE_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const PACKAGE_FILE: &str = "package";

#[derive(Deserialize)]
struct GitHubRelease {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    assets: Vec<GitHubAsset>,
}

#[derive(Deserialize)]
struct GitHubAsset {
    name: String,
    state: String,
    size: u64,
    digest: Option<String>,
}

struct Package {
    version: Version,
    kind: InstallKind,
    url: String,
    size: u64,
    digest: String,
}

struct PendingUpdate {
    available: Option<Package>,
    staged: Option<StagedUpdate>,
    reported_failure: bool,
}

static PENDING: Mutex<PendingUpdate> = Mutex::new(PendingUpdate {
    available: None,
    staged: None,
    reported_failure: false,
});

#[derive(Serialize, Clone)]
#[serde(tag = "phase", rename_all = "camelCase")]
pub enum UpdateProgress {
    Downloading { percent: u8 },
    Verifying,
    Preparing,
}

fn pending() -> Result<MutexGuard<'static, PendingUpdate>, String> {
    PENDING
        .try_lock()
        .map_err(|_| "Проверка или загрузка обновления уже идёт.".into())
}

fn require_main(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("Обновления доступны в главном окне.".into())
    }
}

fn current_version() -> Version {
    let current = Version::parse(env!("CARGO_PKG_VERSION")).expect("invalid package version");
    Version::new(current.major, current.minor, current.patch)
}

fn package_for(
    release: GitHubRelease,
    current: &Version,
    kind: InstallKind,
) -> Result<Option<Package>, String> {
    if release.draft || release.prerelease {
        return Ok(None);
    }
    let version = release
        .tag_name
        .strip_prefix('v')
        .and_then(|tag| Version::parse(tag).ok())
        .filter(|version| version.pre.is_empty() && version.build.is_empty())
        .ok_or("GitHub вернул некорректный номер версии.")?;
    if &version <= current {
        return Ok(None);
    }

    let file_name = format!("Krutoy-Player-{version}-win-x64-{}", kind.asset_suffix());
    let asset = release
        .assets
        .into_iter()
        .find(|asset| {
            asset.name == file_name
                && asset.state == "uploaded"
                && (1..=MAX_PACKAGE_BYTES).contains(&asset.size)
        })
        .ok_or("Файл обновления для этой сборки ещё недоступен.")?;
    let digest = asset
        .digest
        .as_deref()
        .and_then(|value| value.strip_prefix("sha256:"))
        .filter(|value| value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit()))
        .ok_or("GitHub не предоставил контрольную сумму обновления.")?;

    Ok(Some(Package {
        url: format!("https://github.com/{REPO}/releases/download/v{version}/{file_name}"),
        version,
        kind,
        size: asset.size,
        digest: digest.to_ascii_lowercase(),
    }))
}

fn find_package(kind: InstallKind) -> Result<Option<Package>, String> {
    let response = network::Response::get(RELEASE_API, false)
        .map_err(|_| "Не удалось проверить обновления. Проверь подключение к интернету.")?;
    let release = serde_json::from_reader(response.take(1024 * 1024))
        .map_err(|_| "Не удалось прочитать данные о последнем релизе.")?;
    package_for(release, &current_version(), kind)
}

fn write_package(
    mut source: impl Read,
    mut target: impl Write,
    package: &Package,
    mut progress: impl FnMut(UpdateProgress),
) -> Result<(), String> {
    let mut buffer = vec![0u8; 128 * 1024];
    let mut hash = Sha256::new();
    let mut received = 0;
    let mut percent = 0;
    progress(UpdateProgress::Downloading { percent });

    loop {
        let count = source
            .read(&mut buffer)
            .map_err(|_| "Загрузка прервалась. Попробуй ещё раз.")?;
        if count == 0 {
            break;
        }
        received += count as u64;
        if received > package.size {
            return Err("Размер обновления не совпал с данными релиза.".into());
        }
        let bytes = &buffer[..count];
        target
            .write_all(bytes)
            .map_err(|_| "Не удалось записать обновление на диск.")?;
        hash.update(bytes);
        let next = (received * 100 / package.size) as u8;
        if next != percent {
            percent = next;
            progress(UpdateProgress::Downloading { percent });
        }
    }

    progress(UpdateProgress::Verifying);
    target
        .flush()
        .map_err(|_| "Не удалось записать обновление на диск.")?;
    if received != package.size || format!("{:x}", hash.finalize()) != package.digest {
        return Err(
            "Проверка целостности обновления не прошла. Попробуй скачать его ещё раз.".into(),
        );
    }
    Ok(())
}

#[tauri::command]
pub async fn check_player_update(window: WebviewWindow) -> Result<Option<String>, String> {
    require_main(&window)?;
    tauri::async_runtime::spawn_blocking(|| {
        let mut state = pending()?;
        state.available = None;
        state.staged = None;
        if !state.reported_failure && installation::restarted_after_failure() {
            state.reported_failure = true;
            return Err("Установка не завершилась. Нажми, чтобы попробовать ещё раз.".into());
        }
        let executable = env::current_exe().map_err(|_| "Не удалось найти программу на диске.")?;
        let kind = InstallKind::detect(&executable)?;
        state.available = find_package(kind)?;
        Ok(state
            .available
            .as_ref()
            .map(|package| package.version.to_string()))
    })
    .await
    .map_err(|_| "Не удалось проверить обновления.".to_owned())?
}

#[tauri::command]
pub async fn prepare_player_update(
    window: WebviewWindow,
    on_progress: Channel<UpdateProgress>,
) -> Result<(), String> {
    require_main(&window)?;
    let cache = window
        .app_handle()
        .path()
        .app_cache_dir()
        .map_err(|_| "Не найдена папка кэша.")?
        .join("updates");
    tauri::async_runtime::spawn_blocking(move || {
        let mut state = pending()?;
        if state.staged.is_some() {
            return Ok(());
        }
        let package = state
            .available
            .as_ref()
            .ok_or("Сначала проверь наличие обновлений.")?;
        let executable = env::current_exe().map_err(|_| "Не удалось найти программу на диске.")?;
        let stage = StagedUpdate::new(cache, executable, package.kind, package.version.clone())
            .map_err(|_| {
                "Нет доступа к папке для обновления. Проверь свободное место и права записи."
            })?;
        let response = network::Response::get(&package.url, true)
            .map_err(|_| "Не удалось скачать обновление. Проверь подключение к интернету.")?;

        let file = fs::File::create(stage.path().join(PACKAGE_FILE))
            .map_err(|_| "Не удалось создать файл обновления.")?;
        write_package(response, BufWriter::new(file), package, |event| {
            let _ = on_progress.send(event);
        })?;
        let _ = on_progress.send(UpdateProgress::Preparing);
        stage.prepare().map_err(|error| {
            eprintln!("Не удалось подготовить обновление: {error}");
            "Не удалось подготовить обновление. Проверь свободное место на диске.".to_owned()
        })?;
        state.staged = Some(stage);
        Ok(())
    })
    .await
    .map_err(|_| "Не удалось подготовить обновление.".to_owned())?
}

#[tauri::command]
pub async fn apply_player_update(window: WebviewWindow) -> Result<(), String> {
    require_main(&window)?;
    tauri::async_runtime::spawn_blocking(|| {
        let mut state = pending()?;
        let stage = state.staged.as_ref().ok_or("Обновление ещё не скачано.")?;
        stage
            .launch()
            .map_err(|_| "Не удалось запустить установку обновления.")?;
        state.staged.take().expect("checked staged update").keep();
        Ok::<(), String>(())
    })
    .await
    .map_err(|_| "Не удалось запустить установку обновления.".to_owned())??;
    crate::desktop_features::exit_player(window.app_handle());
    Ok(())
}

pub fn finish_from_command_line() -> bool {
    installation::finish_from_command_line()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release(version: &str) -> GitHubRelease {
        let digest = format!("sha256:{:x}", Sha256::digest(b"test package"));
        let assets = [InstallKind::Installed, InstallKind::Portable].map(|kind| GitHubAsset {
            name: format!("Krutoy-Player-{version}-win-x64-{}", kind.asset_suffix()),
            state: "uploaded".to_owned(),
            size: 12,
            digest: Some(digest.clone()),
        });
        GitHubRelease {
            tag_name: format!("v{version}"),
            draft: false,
            prerelease: false,
            assets: assets.into(),
        }
    }

    #[test]
    fn stable_update_selects_matching_release_asset() {
        let current = Version::new(0, 10, 8);
        for kind in [InstallKind::Installed, InstallKind::Portable] {
            let package = package_for(release("0.10.9"), &current, kind)
                .unwrap()
                .unwrap();
            assert!(package.url.ends_with(kind.asset_suffix()));
            assert_eq!(package.version, Version::new(0, 10, 9));
        }
        assert!(
            package_for(release("0.10.8"), &current, InstallKind::Portable)
                .unwrap()
                .is_none()
        );
        assert!(
            package_for(release("0.10.7"), &current, InstallKind::Portable)
                .unwrap()
                .is_none()
        );
        let mut prerelease = release("0.11.0-dev.1");
        prerelease.prerelease = true;
        assert!(package_for(prerelease, &current, InstallKind::Portable)
            .unwrap()
            .is_none());
        let mut no_digest = release("0.10.9");
        no_digest.assets[0].digest = None;
        assert!(package_for(no_digest, &current, InstallKind::Installed).is_err());
    }

    #[test]
    fn download_checks_length_and_hash() {
        let package = package_for(
            release("0.10.9"),
            &Version::new(0, 10, 8),
            InstallKind::Portable,
        )
        .unwrap()
        .unwrap();
        let mut destination = Vec::new();
        let mut progress = Vec::new();
        write_package(&b"test package"[..], &mut destination, &package, |event| {
            progress.push(event)
        })
        .unwrap();
        assert_eq!(destination, b"test package");
        assert!(matches!(
            progress.as_slice(),
            [
                UpdateProgress::Downloading { percent: 0 },
                UpdateProgress::Downloading { percent: 100 },
                UpdateProgress::Verifying,
            ]
        ));
        for wrong in [
            &b"test packag"[..],
            &b"test packages"[..],
            &b"bad package!"[..],
        ] {
            assert!(write_package(wrong, std::io::sink(), &package, |_| {}).is_err());
        }
    }

    #[test]
    #[ignore = "uses the public GitHub release and asset endpoints"]
    fn public_release_downloads_through_github_cdn() {
        let current = Version::new(0, 0, 0);
        for (kind, magic) in [
            (InstallKind::Installed, *b"MZ"),
            (InstallKind::Portable, *b"PK"),
        ] {
            let release = serde_json::from_reader(
                network::Response::get(RELEASE_API, false)
                    .unwrap()
                    .take(1024 * 1024),
            )
            .unwrap();
            let package = package_for(release, &current, kind).unwrap().unwrap();
            let mut first_bytes = [0; 2];
            let mut response = network::Response::get(&package.url, true).unwrap();
            response.read_exact(&mut first_bytes).unwrap();
            assert_eq!(first_bytes, magic);
            write_package(
                first_bytes.as_slice().chain(response),
                std::io::sink(),
                &package,
                |_| {},
            )
            .unwrap();
        }
    }
}
