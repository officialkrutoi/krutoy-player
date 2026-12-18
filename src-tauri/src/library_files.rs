use lofty::{
    config::WriteOptions,
    file::TaggedFileExt,
    picture::{Picture, PictureType},
    tag::{Accessor, ItemKey, Tag, TagExt},
};
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex},
};
use windows::{
    core::HSTRING,
    Win32::{System::Com::*, UI::Shell::*},
};

static SCANNED: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Default::default);
pub fn remember(paths: HashSet<String>) {
    *SCANNED.lock().unwrap() = paths;
}

fn checked(path: &str) -> Result<&Path, String> {
    let file = Path::new(path);
    if !file.is_absolute()
        || !file.is_file()
        || file.is_symlink()
        || crate::media::media_type(file).is_none()
        || !SCANNED.lock().unwrap().contains(&path.to_lowercase())
    {
        return Err("Файл больше не доступен в медиатеке".into());
    }
    Ok(file)
}

#[derive(serde::Deserialize)]
pub struct Changes {
    title: Option<String>,
    artist: Option<String>,
    album: Option<String>,
    cover: Option<Vec<u8>>,
}

fn rewrite(path: &Path, changes: Changes) -> Result<(), Box<dyn std::error::Error>> {
    let original = fs::metadata(path)?;
    if original.permissions().readonly() {
        return Err("Файл доступен только для чтения".into());
    }
    let tmp = path.with_file_name(format!(
        ".player-{}-{}.tmp",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)?
            .as_nanos()
    ));
    let mut output = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&tmp)?;
    let result = (|| -> Result<(), Box<dyn std::error::Error>> {
        std::io::copy(&mut fs::File::open(path)?, &mut output)?;
        drop(output);
        let read = || lofty::probe::Probe::open(&tmp)?.guess_file_type()?.read();
        let file = read()?;
        let mut tag = file
            .primary_tag()
            .cloned()
            .unwrap_or_else(|| Tag::new(file.primary_tag_type()));
        if let Some(v) = &changes.title {
            tag.set_title(v.clone());
        }
        if let Some(v) = &changes.artist {
            tag.remove_key(&ItemKey::TrackArtists);
            tag.set_artist(v.clone());
        }
        if let Some(v) = &changes.album {
            tag.set_album(v.clone());
        }
        if let Some(bytes) = &changes.cover {
            let mut picture = Picture::from_reader(&mut &bytes[..])?;
            picture.set_pic_type(PictureType::CoverFront);
            tag.set_picture(0, picture);
        }
        tag.save_to_path(&tmp, WriteOptions::default())?;
        let check = read()?;
        let saved = check
            .primary_tag()
            .ok_or("Не удалось прочитать записанные теги")?;
        if changes
            .title
            .as_deref()
            .is_some_and(|s| saved.title().as_deref() != Some(s))
            || changes
                .album
                .as_deref()
                .is_some_and(|s| saved.album().as_deref() != Some(s))
            || changes
                .artist
                .as_deref()
                .is_some_and(|s| saved.artist().as_deref() != Some(s))
            || changes
                .cover
                .as_deref()
                .is_some_and(|b| saved.pictures().first().map(Picture::data) != Some(b))
        {
            return Err("Формат не поддерживает эти изменения".into());
        }
        let current = fs::metadata(path)?;
        if original.len() != current.len() || original.modified()? != current.modified()? {
            return Err("Файл изменился во время записи".into());
        }
        fs::File::options().write(true).open(&tmp)?.sync_all()?;
        fs::rename(&tmp, path)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
}

#[tauri::command]
pub async fn write_metadata(
    window: tauri::WebviewWindow,
    path: String,
    changes: Changes,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Недоступно".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let _lock = crate::SCAN_LOCK.lock().map_err(|e| e.to_string())?;
        rewrite(checked(&path)?, changes).map_err(|e| format!("Не удалось записать теги. {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

unsafe fn recycle(paths: &[PathBuf]) -> windows::core::Result<()> {
    let op: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_INPROC_SERVER)?;
    // The player has already confirmed the operation. Keep Windows' warning if
    // recycling is unavailable (for example on a network drive).
    op.SetOperationFlags(FOFX_RECYCLEONDELETE | FOF_ALLOWUNDO | FOF_SILENT | FOF_NOERRORUI | FOF_NOCONFIRMATION | FOF_WANTNUKEWARNING)?;
    for path in paths {
        let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(path.as_os_str()), None)?;
        op.DeleteItem(&item, None)?;
    }
    op.PerformOperations()?;
    if op.GetAnyOperationsAborted()?.as_bool() {
        return Err(windows::core::Error::empty());
    }
    Ok(())
}

#[tauri::command]
pub async fn recycle_tracks(
    window: tauri::WebviewWindow,
    paths: Vec<String>,
) -> Result<Vec<String>, String> {
    if window.label() != "main" {
        return Err("Недоступно".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let _lock = crate::SCAN_LOCK.lock().map_err(|e| e.to_string())?;
        let files = paths
            .iter()
            .map(|s| checked(s).map(Path::to_owned))
            .collect::<Result<Vec<_>, _>>()?;
        std::thread::spawn(move || unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED)
                .ok()
                .map_err(|e| e.to_string())?;
            let result = recycle(&files);
            CoUninitialize();
            let removed: Vec<_> = paths
                .into_iter()
                .filter(|s| matches!(Path::new(s).try_exists(), Ok(false)))
                .collect();
            if removed.is_empty() {
                result.map_err(|e| e.to_string())?;
            }
            Ok(removed)
        })
        .join()
        .map_err(|_| "Ошибка Проводника".to_owned())?
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "recycles a newly created synthetic MP3 file"]
    fn recycle_fixture() {
        let dir = PathBuf::from(std::env::var_os("PLAYER_TAG_TEST_DIR").unwrap());
        let path = dir.join(format!("player-recycle-fixture-{}.mp3", std::process::id()));
        assert!(!path.exists());
        fs::copy(dir.join("test.mp3"), &path).unwrap();
        remember(HashSet::from([path.to_string_lossy().to_lowercase()]));
        assert_eq!(checked(path.to_str().unwrap()).unwrap(), path);
        unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok().unwrap();
            let result = recycle(&[path.clone()]);
            CoUninitialize();
            result.unwrap();
        }
        assert!(!path.exists());
        assert!(dir.join("test.mp3").is_file());
        println!("Recycled {}", path.display());
    }

    #[test]
    #[ignore = "requires test.mp3, test.flac, test.m4a and cover.png fixtures"]
    fn edit_fixture() {
        let dir = PathBuf::from(std::env::var_os("PLAYER_TAG_TEST_DIR").unwrap());
        for name in ["test.mp3", "test.flac", "test.m4a"] {
            let path = dir.join(format!("copy-{}-{name}", std::process::id()));
            assert!(!path.exists());
            fs::copy(dir.join(name), &path).unwrap();
            let cover = fs::read(dir.join("cover.png")).unwrap();
            rewrite(
                &path,
                Changes {
                    title: Some("Тест".into()),
                    artist: Some("Artist".into()),
                    album: Some("Album".into()),
                    cover: Some(cover),
                },
            )
            .unwrap();
            rewrite(
                &path,
                Changes {
                    title: Some("Ещё".into()),
                    artist: None,
                    album: None,
                    cover: None,
                },
            )
            .unwrap();
            let f = lofty::read_from_path(&path).unwrap();
            let tag = f.primary_tag().unwrap();
            assert_eq!(tag.album().as_deref(), Some("Album"));
            assert_eq!(tag.pictures().len(), 1);
            fs::remove_file(path).unwrap();
        }
    }
}
