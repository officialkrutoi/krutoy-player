use super::*;
use sha2::{Digest, Sha256};
use std::collections::VecDeque;
use std::io::{self, Seek};
use std::os::windows::io::AsRawHandle;
use windows::Win32::{Foundation::HANDLE, Storage::FileSystem::GetFinalPathNameByHandleW};

type Hash = [u8; 32];
fn digest(file: &mut fs::File) -> Result<Hash, String> {
    file.rewind().map_err(err)?;
    let mut hash = Sha256::new();
    io::copy(file, &mut hash).map_err(err)?;
    Ok(hash.finalize().into())
}
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

pub(super) enum Change {
    Tags {
        path: PathBuf,
        old: fs::File,
        expected: Hash,
    },
    Bin(Vec<Deleted>),
}
pub(super) struct Deleted {
    path: PathBuf,
    expected: Hash,
    bin: Option<PathBuf>,
}
static HISTORY: LazyLock<Mutex<VecDeque<(String, Change, bool)>>> = LazyLock::new(Default::default);
pub(super) fn save(id: String, change: Change) {
    let mut history = HISTORY.lock().unwrap();
    if history.len() >= 50 {
        history.pop_front();
    }
    history.push_back((id, change, true));
}
#[tauri::command]
pub fn forget_change(window: tauri::WebviewWindow, id: String) {
    if window.label() == "main" {
        HISTORY.lock().unwrap().retain(|(key, _, _)| key != &id);
    }
}

fn verify(path: &Path, expected: &Hash) -> Result<fs::File, String> {
    let mut file = fs::File::open(path).map_err(err)?;
    if path.is_symlink() || digest(&mut file)? != *expected {
        return Err("Файл изменён вне плеера. Действие отменено.".into());
    }
    Ok(file)
}

pub(super) fn edit(path: &Path, changes: Changes) -> Result<Change, String> {
    // The original handle keeps the exact bytes (including unknown tags) until eviction.
    let old = fs::File::open(path).map_err(err)?;
    rewrite(path, changes).map_err(|e| format!("Не удалось записать теги. {e}"))?;
    let expected = digest(&mut fs::File::open(path).map_err(err)?)?;
    Ok(Change::Tags {
        path: path.into(),
        old,
        expected,
    })
}

fn swap_tags(path: &Path, old: &mut fs::File, expected: &mut Hash) -> Result<(), String> {
    let current = verify(path, expected)?;
    let tmp = path.with_file_name(format!(".player-undo-{}.tmp", std::process::id()));
    let mut output = fs::File::options()
        .write(true)
        .create_new(true)
        .open(&tmp)
        .map_err(err)?;
    let result = (|| {
        old.rewind().map_err(err)?;
        io::copy(old, &mut output).map_err(err)?;
        output
            .set_modified(old.metadata().map_err(err)?.modified().map_err(err)?)
            .map_err(err)?;
        output.sync_all().map_err(err)?;
        drop(output);
        let next = digest(old)?;
        verify(path, expected)?;
        fs::rename(&tmp, path).map_err(err)?;
        *old = current;
        *expected = next;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
}

// Ask Windows where this very file went, never search by its display name.
fn location(file: &fs::File) -> Option<PathBuf> {
    let mut buf = vec![0; 32768];
    let len = unsafe {
        GetFinalPathNameByHandleW(HANDLE(file.as_raw_handle()), &mut buf, Default::default())
    } as usize;
    if len == 0 || len >= buf.len() {
        return None;
    }
    let name = String::from_utf16(&buf[..len]).ok()?;
    Some(PathBuf::from(name.strip_prefix(r"\\?\").unwrap_or(&name)))
}

pub(super) fn delete(files: &[PathBuf]) -> Result<Vec<Deleted>, String> {
    let handles = files
        .iter()
        .map(|p| {
            let mut file = fs::File::open(p).map_err(err)?;
            let hash = digest(&mut file)?;
            Ok((file, hash))
        })
        .collect::<Result<Vec<_>, String>>()?;
    let result = unsafe { recycle(files) };
    let removed: Vec<_> = files
        .iter()
        .zip(handles)
        .filter_map(|(path, (file, expected))| {
            if !matches!(path.try_exists(), Ok(false)) {
                return None;
            }
            Some(Deleted {
                path: path.clone(),
                expected,
                // None is reserved for a successfully restored item.
                bin: Some(location(&file).unwrap_or_default()),
            })
        })
        .collect();
    if removed.is_empty() {
        result.map_err(err)?;
    }
    Ok(removed)
}

pub(super) fn paths(items: &[Deleted]) -> Vec<String> {
    items
        .iter()
        .map(|item| item.path.to_string_lossy().into_owned())
        .collect()
}

unsafe fn restore(items: &mut [Deleted]) -> Result<(), String> {
    let mut wanted = std::collections::HashMap::new();
    for (index, item) in items.iter().enumerate() {
        let Some(bin) = &item.bin else { continue };
        if item.path.try_exists().map_err(err)? {
            return Err(format!("Место уже занято: {}", item.path.display()));
        }
        verify(bin, &item.expected)
            .map_err(|_| "Файл изменён или больше не находится в корзине".to_owned())?;
        wanted.insert(bin.to_string_lossy().to_lowercase(), index);
    }
    let folder: IShellItem =
        SHGetKnownFolderItem(&FOLDERID_RecycleBinFolder, KF_FLAG_DEFAULT, None).map_err(err)?;
    let list: IEnumShellItems = folder.BindToHandler(None, &BHID_EnumItems).map_err(err)?;
    let op: IFileOperation =
        CoCreateInstance(&FileOperation, None, CLSCTX_INPROC_SERVER).map_err(err)?;
    op.SetOperationFlags(FOF_SILENT | FOF_NOERRORUI)
        .map_err(err)?;
    while !wanted.is_empty() {
        let mut slot = [None];
        list.Next(&mut slot, None).map_err(err)?;
        let Some(shell) = slot[0].take() else {
            return Err("Файл больше не находится в корзине".into());
        };
        let Ok(name) = shell.GetDisplayName(SIGDN_FILESYSPATH) else {
            continue;
        };
        let value = name.to_string();
        CoTaskMemFree(Some(name.0.cast()));
        let Some(index) = wanted.remove(&value.map_err(err)?.to_lowercase()) else {
            continue;
        };
        let path = &items[index].path;
        let parent: IShellItem =
            SHCreateItemFromParsingName(&HSTRING::from(path.parent().unwrap().as_os_str()), None)
                .map_err(err)?;
        op.MoveItem(
            &shell,
            &parent,
            &HSTRING::from(path.file_name().unwrap()),
            None,
        )
        .map_err(err)?;
    }
    let result = op.PerformOperations();
    for item in items.iter_mut() {
        if item
            .bin
            .as_ref()
            .is_some_and(|p| matches!(p.try_exists(), Ok(false)))
            && verify(&item.path, &item.expected).is_ok()
        {
            item.bin = None;
        }
    }
    if items.iter().any(|item| item.bin.is_some()) {
        result.map_err(err)?;
        return Err("Не удалось восстановить все файлы. Повтори отмену.".into());
    }
    Ok(())
}

impl Change {
    fn apply(&mut self, redo: bool) -> Result<(), String> {
        match self {
            Change::Tags {
                path,
                old,
                expected,
            } => swap_tags(path, old, expected),
            Change::Bin(items) if !redo => unsafe { restore(items) },
            Change::Bin(items) => {
                let mut files = vec![];
                for item in items.iter().filter(|item| item.bin.is_none()) {
                    verify(&item.path, &item.expected)?;
                    files.push(item.path.clone());
                }
                let removed = delete(&files)?;
                for entry in removed {
                    let index = items
                        .iter()
                        .position(|item| item.path == entry.path)
                        .unwrap();
                    items[index] = entry;
                }
                if items.iter().any(|item| item.bin.is_none()) {
                    return Err("Не все файлы перемещены в корзину".into());
                }
                Ok(())
            }
        }
    }
}

#[tauri::command]
pub async fn apply_file_change(
    window: tauri::WebviewWindow,
    id: String,
    redo: bool,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Недоступно".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let _lock = crate::SCAN_LOCK.lock().map_err(err)?;
        std::thread::spawn(move || {
            let mut history = HISTORY.lock().map_err(err)?;
            let (_, change, applied) = history
                .iter_mut()
                .find(|(key, _, _)| key == &id)
                .ok_or("История файлов устарела")?;
            if *applied == redo {
                return Ok(());
            }
            unsafe {
                CoInitializeEx(None, COINIT_APARTMENTTHREADED)
                    .ok()
                    .map_err(err)?;
            }
            let result = change.apply(redo);
            if result.is_ok() {
                *applied = redo;
            }
            unsafe {
                CoUninitialize();
            }
            result
        })
        .join()
        .map_err(|_| "Ошибка восстановления".to_owned())?
    })
    .await
    .map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "uses a synthetic audio fixture and Windows recycle bin"]
    fn history_fixture() {
        let dir = PathBuf::from(std::env::var_os("PLAYER_TAG_TEST_DIR").unwrap());
        let path = dir.join(format!("history-test-{}.mp3", std::process::id()));
        assert!(!path.exists());
        fs::copy(dir.join("test.mp3"), &path).unwrap();
        let original = fs::read(&path).unwrap();
        let mut tags = edit(
            &path,
            Changes {
                title: Some("Other title".into()),
                artist: None,
                album: None,
                cover: Some(fs::read(dir.join("cover.png")).unwrap()),
            },
        )
        .unwrap();
        let changed = fs::read(&path).unwrap();
        assert_ne!(original, changed);
        tags.apply(false).unwrap();
        assert_eq!(fs::read(&path).unwrap(), original);
        tags.apply(true).unwrap();
        assert_eq!(fs::read(&path).unwrap(), changed);
        unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok().unwrap();
        }
        let mut deletion = Change::Bin(delete(&[path.clone()]).unwrap());
        assert!(!path.exists());
        fs::write(&path, b"conflict").unwrap();
        assert!(deletion.apply(false).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"conflict");
        fs::remove_file(&path).unwrap();
        deletion.apply(false).unwrap();
        assert_eq!(fs::read(&path).unwrap(), changed);
        deletion.apply(true).unwrap();
        assert!(!path.exists());
        deletion.apply(false).unwrap();
        tags.apply(false).unwrap();
        assert_eq!(fs::read(&path).unwrap(), original);
        fs::write(&path, b"external").unwrap();
        assert!(tags.apply(true).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"external");
        fs::remove_file(path).unwrap();
        unsafe {
            CoUninitialize();
        }
    }
}
