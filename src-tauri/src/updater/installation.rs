use super::{current_version, PACKAGE_FILE};
use semver::Version;
use std::{
    env,
    ffi::{OsStr, OsString},
    fs,
    io::{self, Read, Write},
    os::windows::{fs::MetadataExt, process::CommandExt},
    path::{Path, PathBuf},
    process::{self, Command, Stdio},
    time::{SystemTime, UNIX_EPOCH},
};
use windows::{
    core::w,
    Win32::{
        Foundation::{CloseHandle, ERROR_INVALID_PARAMETER, WAIT_OBJECT_0},
        Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT,
        System::Threading::{
            CreateMutexW, OpenProcess, WaitForSingleObject, CREATE_NO_WINDOW, PROCESS_SYNCHRONIZE,
        },
        UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK},
    },
};

const RUN_UPDATE: &str = "--apply-player-update";
const UPDATE_FAILED: &str = "--player-update-failed";
const STAGE_PREFIX: &str = "krutoy-update-";
const RUNNER_FILE: &str = "player-update-runner.exe";
const SETUP_FILE: &str = "update-setup.exe";
const PORTABLE_FILES: [&str; 3] = ["ffmpeg", "room-runtime", "mixer-icon.ico"];
const INSTALLER_FILES: [&str; 2] = ["local-player.exe", "uninstall.exe"];

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum InstallKind {
    Installed,
    Portable,
}

impl InstallKind {
    pub fn detect(executable: &Path) -> Result<Self, String> {
        let root = executable.parent().ok_or("Не найдена папка плеера.")?;
        if !root.join("ffmpeg/ffmpeg.exe").is_file()
            || !root.join("room-runtime/node.exe").is_file()
        {
            return Err(
                "Обновление доступно в установленной или готовой portable-версии плеера.".into(),
            );
        }
        let installed = executable.file_name() == Some(OsStr::new("local-player.exe"))
            && root.join("uninstall.exe").is_file();
        Ok(if installed {
            Self::Installed
        } else {
            Self::Portable
        })
    }

    pub fn asset_suffix(self) -> &'static str {
        match self {
            Self::Installed => "setup.exe",
            Self::Portable => "portable.zip",
        }
    }
}

pub(super) struct StagedUpdate {
    cache: PathBuf,
    executable: PathBuf,
    kind: InstallKind,
    version: Version,
    directory: PathBuf,
    retained: bool,
}

impl StagedUpdate {
    pub fn new(
        cache: PathBuf,
        executable: PathBuf,
        kind: InstallKind,
        version: Version,
    ) -> io::Result<Self> {
        fs::create_dir_all(&cache)?;
        let base = executable
            .parent()
            .ok_or_else(|| io::Error::other("missing player folder"))?;
        let time = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(io::Error::other)?
            .as_nanos();
        let directory = base.join(format!("{STAGE_PREFIX}{}-{time}", process::id()));
        fs::create_dir(&directory)?;
        Ok(Self {
            cache,
            executable,
            kind,
            version,
            directory,
            retained: false,
        })
    }

    pub fn path(&self) -> &Path {
        &self.directory
    }

    pub fn prepare(&self) -> io::Result<()> {
        let package = self.directory.join(PACKAGE_FILE);
        if self.kind == InstallKind::Installed {
            let mut magic = [0; 2];
            fs::File::open(&package)?.read_exact(&mut magic)?;
            if magic != *b"MZ" {
                return Err(io::Error::other("update is not an executable installer"));
            }
            return fs::rename(package, self.directory.join(SETUP_FILE));
        }

        let system = env::var_os("SystemRoot")
            .ok_or_else(|| io::Error::other("Windows folder unavailable"))?;
        let tar = PathBuf::from(system).join("System32/tar.exe");
        let target = self.directory.join("payload");
        fs::create_dir(&target)?;
        let status = Command::new(tar)
            .creation_flags(CREATE_NO_WINDOW.0)
            .args(["-xf"])
            .arg(&package)
            .args(["--no-same-owner", "--no-same-permissions", "-C"])
            .arg(&target)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()?;
        if !status.success() {
            return Err(io::Error::other("could not unpack portable update"));
        }
        let prepared = portable_payload(&self.directory, &self.version);
        for entry in walkdir::WalkDir::new(&target).follow_links(false) {
            let metadata = fs::symlink_metadata(entry?.path())?;
            if has_reparse_point(&metadata) {
                return Err(io::Error::other("unexpected link in portable update"));
            }
        }
        for file in [
            "ffmpeg/ffmpeg.exe",
            "room-runtime/node.exe",
            "mixer-icon.ico",
            &portable_exe_name(&self.version),
        ] {
            if !prepared.join(file).is_file() {
                return Err(io::Error::other("incomplete portable update"));
            }
        }
        fs::remove_file(package)
    }

    pub fn launch(&self) -> io::Result<()> {
        let runner = self.cache.join(RUNNER_FILE);
        let temporary = self
            .cache
            .join(self.directory.file_name().expect("stage name"))
            .with_extension("tmp");
        let copied = (|| -> io::Result<()> {
            let mut source = fs::File::open(&self.executable)?;
            let mut copy = fs::File::create_new(&temporary)?;
            io::copy(&mut source, &mut copy)?;
            copy.flush()?;
            drop(copy);
            fs::rename(&temporary, &runner)
        })();
        if copied.is_err() {
            let _ = fs::remove_file(&temporary);
        }
        copied?;

        Command::new(runner)
            .creation_flags(CREATE_NO_WINDOW.0)
            .current_dir(&self.cache)
            .arg(RUN_UPDATE)
            .arg(process::id().to_string())
            .arg(&self.executable)
            .arg(&self.directory)
            .arg(self.version.to_string())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()?;
        Ok(())
    }

    pub fn keep(mut self) {
        self.retained = true;
    }
}

impl Drop for StagedUpdate {
    fn drop(&mut self) {
        if !self.retained {
            let _ = fs::remove_dir_all(&self.directory);
        }
    }
}

fn portable_exe_name(version: &Version) -> String {
    format!("Крутой Player-{version}.exe")
}

fn portable_payload(stage: &Path, version: &Version) -> PathBuf {
    stage
        .join("payload")
        .join(format!("Крутой Player-{version}"))
}

fn has_reparse_point(metadata: &fs::Metadata) -> bool {
    metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0
}

fn wait_for_exit(pid: u32) -> io::Result<()> {
    let process = match unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, pid) } {
        Ok(process) => process,
        Err(error) if error.code() == ERROR_INVALID_PARAMETER.to_hresult() => return Ok(()),
        Err(error) => return Err(io::Error::other(error)),
    };
    let stopped = unsafe { WaitForSingleObject(process, 30_000) } == WAIT_OBJECT_0;
    let _ = unsafe { CloseHandle(process) };
    if stopped {
        Ok(())
    } else {
        Err(io::Error::other("player did not exit for update"))
    }
}

fn run_installer(stage: &Path, root: &Path) -> io::Result<()> {
    // NSIS requires /D to be the last argument and to remain unquoted, including spaces.
    let mut directory_arg = OsString::from("/D=");
    directory_arg.push(root);
    let status = Command::new(stage.join(SETUP_FILE))
        .args(["/P", "/UPDATE"])
        .raw_arg(directory_arg)
        .current_dir(stage)
        .status()?;
    if status.success() {
        Ok(())
    } else {
        Err(io::Error::other("installer did not finish"))
    }
}

type Moves = Vec<(PathBuf, PathBuf)>;

fn back_up(target: &Path, saved: PathBuf, moves: &mut Moves) -> io::Result<()> {
    match fs::symlink_metadata(target) {
        Ok(metadata) => {
            if has_reparse_point(&metadata) {
                return Err(io::Error::other("player resource is a link"));
            }
            fs::rename(target, &saved)?;
            moves.push((target.to_owned(), saved));
            Ok(())
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error),
    }
}

fn undo(moves: &[(PathBuf, PathBuf)]) {
    for (from, to) in moves.iter().rev() {
        if let Err(error) = fs::rename(to, from) {
            eprintln!("Не удалось вернуть предыдущий файл: {error}");
        }
    }
}

fn restore_installed(stage: &Path, root: &Path, moves: &[(PathBuf, PathBuf)]) {
    let incomplete = stage.join("incomplete-installation");
    if fs::create_dir(&incomplete).is_ok() {
        for item in PORTABLE_FILES.into_iter().chain(INSTALLER_FILES) {
            let _ = fs::rename(root.join(item), incomplete.join(item));
        }
    }
    undo(moves);
}

fn replace_installed(stage: &Path, root: &Path) -> io::Result<Moves> {
    let backup = stage.join("previous");
    fs::create_dir(&backup)?;
    let mut moves = Vec::new();
    for item in PORTABLE_FILES.into_iter().chain(INSTALLER_FILES) {
        if let Err(error) = back_up(&root.join(item), backup.join(item), &mut moves) {
            undo(&moves);
            return Err(error);
        }
    }
    let install = run_installer(stage, root).and_then(|()| {
        let kind = InstallKind::detect(&root.join("local-player.exe")).map_err(io::Error::other)?;
        if kind == InstallKind::Installed && root.join("local-player.exe").is_file() {
            Ok(())
        } else {
            Err(io::Error::other("incomplete installation"))
        }
    });
    if let Err(error) = install {
        restore_installed(stage, root, &moves);
        return Err(error);
    }
    Ok(moves)
}

fn replace_portable(stage: &Path, executable: &Path, version: &Version) -> io::Result<Moves> {
    let root = executable
        .parent()
        .ok_or_else(|| io::Error::other("missing player folder"))?;
    let installed_name = executable
        .file_name()
        .ok_or_else(|| io::Error::other("missing player name"))?;
    let packed_name = portable_exe_name(version);
    let prepared = portable_payload(stage, version);
    let backup = stage.join("previous");
    fs::create_dir(&backup)?;
    let mut moves = Vec::new();
    let result = (|| -> io::Result<()> {
        let mut replace = |source: &OsStr, destination: &OsStr| -> io::Result<()> {
            let target = root.join(destination);
            back_up(&target, backup.join(destination), &mut moves)?;
            let source = prepared.join(source);
            fs::rename(&source, &target)?;
            moves.push((source, target));
            Ok(())
        };

        // Preserve the launcher name so existing shortcuts and Discord links still work.
        for item in PORTABLE_FILES {
            replace(OsStr::new(item), OsStr::new(item))?;
        }
        replace(OsStr::new(&packed_name), installed_name)
    })();

    if let Err(error) = result {
        undo(&moves);
        return Err(error);
    }
    Ok(moves)
}

fn restart(executable: &Path, failed: bool) -> io::Result<()> {
    let root = executable
        .parent()
        .ok_or_else(|| io::Error::other("missing player folder"))?;
    let mut command = Command::new(executable);
    command.current_dir(root);
    if failed {
        command.arg(UPDATE_FAILED);
    }
    command.spawn()?;
    Ok(())
}

pub(super) fn restarted_after_failure() -> bool {
    env::args_os().skip(1).any(|arg| arg == UPDATE_FAILED)
}

fn complete(pid: u32, executable: &Path, stage: &Path, version: &Version) -> io::Result<()> {
    let runner = env::current_exe()?;
    let root = executable
        .parent()
        .ok_or_else(|| io::Error::other("missing player folder"))?;
    let kind = InstallKind::detect(executable).map_err(io::Error::other)?;
    if !executable.is_absolute()
        || !stage.is_absolute()
        || runner.file_name() != Some(OsStr::new(RUNNER_FILE))
        || stage.parent() != Some(root)
        || !stage
            .file_name()
            .and_then(OsStr::to_str)
            .is_some_and(|name| name.starts_with(STAGE_PREFIX))
        || has_reparse_point(&fs::symlink_metadata(stage)?)
        || version <= &current_version()
        || !version.pre.is_empty()
        || !version.build.is_empty()
    {
        return Err(io::Error::other("invalid staged update"));
    }

    // Keep the single-instance mutex alive while the player is closed.
    let player_lock = unsafe { CreateMutexW(None, false, crate::PLAYER_INSTANCE_NAME) }
        .map(crate::PlayerInstance)
        .map_err(io::Error::other)?;
    wait_for_exit(pid)?;
    let installed = match kind {
        InstallKind::Installed => replace_installed(stage, root),
        InstallKind::Portable => replace_portable(stage, executable, version),
    };
    drop(player_lock);
    let updated = match installed {
        Ok(moves) => match restart(executable, false) {
            Ok(()) => true,
            Err(error) => {
                eprintln!("Не удалось открыть обновлённый плеер: {error}");
                match kind {
                    InstallKind::Installed => restore_installed(stage, root, &moves),
                    InstallKind::Portable => undo(&moves),
                }
                false
            }
        },
        Err(error) => {
            eprintln!("Обновление не установилось: {error}");
            false
        }
    };
    if updated
        || !stage
            .join("previous")
            .read_dir()
            .is_ok_and(|mut entries| entries.next().is_some())
    {
        let _ = fs::remove_dir_all(stage);
    }
    if !updated {
        restart(executable, true)?;
    }
    Ok(())
}

pub(super) fn finish_from_command_line() -> bool {
    let mut args = env::args_os().skip(1);
    if args.next().is_none_or(|arg| arg != RUN_UPDATE) {
        return false;
    }
    let rest: Vec<_> = args.collect();
    if let [pid, exe, stage, version] = &rest[..] {
        let pid = pid
            .to_str()
            .and_then(|value| value.parse::<u32>().ok())
            .filter(|&value| value > 0);
        let version = version
            .to_str()
            .and_then(|value| Version::parse(value).ok());
        if let (Some(pid), Some(version)) = (pid, version) {
            if let Err(error) = complete(pid, Path::new(exe), Path::new(stage), &version) {
                eprintln!("Не удалось завершить обновление: {error}");
                let _ = unsafe {
                    MessageBoxW(
                        None,
                        w!("Обновление не завершилось. Запусти плеер снова."),
                        w!("Крутой Player"),
                        MB_OK | MB_ICONERROR,
                    )
                };
            }
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> (StagedUpdate, PathBuf) {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = env::temp_dir().join(format!(
            "krutoy-player-update-test-{}-{stamp}",
            process::id()
        ));
        let executable = root.join("old-shortcut.exe");
        let stage = StagedUpdate::new(
            root.join("cache"),
            executable.clone(),
            InstallKind::Portable,
            Version::new(0, 10, 9),
        )
        .unwrap();
        let payload = portable_payload(stage.path(), &stage.version);
        for folder in ["ffmpeg", "room-runtime"] {
            fs::create_dir(root.join(folder)).unwrap();
            fs::write(root.join(folder).join("old"), "old").unwrap();
            fs::create_dir_all(payload.join(folder)).unwrap();
            fs::write(payload.join(folder).join("new"), "new").unwrap();
        }
        fs::write(&executable, "old player").unwrap();
        fs::write(root.join("user-track.mp3"), "user file").unwrap();
        fs::write(root.join("mixer-icon.ico"), "old icon").unwrap();
        fs::write(payload.join("mixer-icon.ico"), "new icon").unwrap();
        fs::write(
            payload.join(portable_exe_name(&stage.version)),
            "new player",
        )
        .unwrap();
        (stage, root)
    }

    #[test]
    fn portable_swap_keeps_entry_point_and_user_files() {
        let (stage, root) = fixture();
        replace_portable(stage.path(), &stage.executable, &stage.version).unwrap();
        assert_eq!(fs::read_to_string(&stage.executable).unwrap(), "new player");
        assert_eq!(
            fs::read_to_string(root.join("user-track.mp3")).unwrap(),
            "user file"
        );
        assert!(root.join("ffmpeg/new").is_file());
        assert!(root.join("room-runtime/new").is_file());
        drop(stage);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn portable_swap_restores_previous_version_on_failure() {
        let (stage, root) = fixture();
        let payload = portable_payload(stage.path(), &stage.version);
        fs::remove_file(payload.join(portable_exe_name(&stage.version))).unwrap();
        assert!(replace_portable(stage.path(), &stage.executable, &stage.version).is_err());
        assert_eq!(fs::read_to_string(&stage.executable).unwrap(), "old player");
        assert_eq!(
            fs::read_to_string(root.join("mixer-icon.ico")).unwrap(),
            "old icon"
        );
        assert!(root.join("ffmpeg/old").is_file());
        assert!(root.join("room-runtime/old").is_file());
        assert_eq!(
            fs::read_to_string(root.join("user-track.mp3")).unwrap(),
            "user file"
        );
        drop(stage);
        fs::remove_dir_all(root).unwrap();
    }
}
