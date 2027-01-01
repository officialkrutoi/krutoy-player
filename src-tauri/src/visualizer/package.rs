//! Imported packages become immutable snapshots. No URL is ever mapped to a disk path.
use rusqlite::Connection;
use std::{
    collections::HashMap,
    fs::{self, OpenOptions},
    io::Read,
    os::windows::{
        fs::{MetadataExt, OpenOptionsExt},
        io::AsRawHandle,
    },
    path::{Component, Path, Prefix},
};
use windows::Win32::{
    Foundation::HANDLE,
    Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_REPARSE_POINT,
        FILE_FLAG_OPEN_REPARSE_POINT,
    },
};

const MAX_FILES: usize = 384;
const MAX_SIZE: usize = 48 * 1024 * 1024;
const MAX_HTML: usize = 4 * 1024 * 1024;
const LIMIT: &str = "Лимит сцены — 384 файла, 48 МБ суммарно и 4 МБ для HTML.";
const BAD: &str = "Нужна отдельная локальная папка сцены без ссылок и скрытых путей.";
const INVALID: &str = "Не удалось прочитать сцену. Проверь файлы и импортируй её заново.";

pub struct Package {
    pub entry: String,
    pub(crate) files: HashMap<String, Vec<u8>>,
    size: usize,
}

fn mime(path: &str) -> Option<&'static str> {
    Some(
        match path.rsplit_once('.')?.1.to_ascii_lowercase().as_str() {
            "html" | "htm" => "text/html; charset=utf-8",
            "js" | "mjs" => "text/javascript; charset=utf-8",
            "css" => "text/css; charset=utf-8",
            "json" => "application/json",
            "glsl" | "vert" | "frag" | "vs" | "fs" | "wgsl" | "obj" | "mtl" => "text/plain",
            "glb" => "model/gltf-binary",
            "gltf" => "model/gltf+json",
            "bin" | "hdr" | "exr" | "ktx2" | "dds" | "basis" | "draco" => {
                "application/octet-stream"
            }
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "webp" => "image/webp",
            "gif" => "image/gif",
            "avif" => "image/avif",
            "svg" => "image/svg+xml",
            "woff" => "font/woff",
            "woff2" => "font/woff2",
            "ttf" => "font/ttf",
            _ => return None,
        },
    )
}

fn safe_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 512
        && !key.contains(['\\', ':', '?', '#', '%'])
        && !key.chars().any(char::is_control)
        && key.split('/').all(|segment| {
            !segment.is_empty() && !segment.starts_with('.') && !segment.ends_with(['.', ' '])
        })
}

fn local(path: &Path) -> bool {
    matches!(path.components().next(), Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_)))
        && path.is_absolute()
        && path.parent().is_some()
        && path.ancestors().all(|p| {
            fs::symlink_metadata(p)
                .is_ok_and(|m| m.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT.0 == 0)
        })
}

impl Package {
    fn empty() -> Self {
        Self {
            entry: String::new(),
            files: HashMap::new(),
            size: 0,
        }
    }
    fn add(&mut self, key: String, data: Vec<u8>) -> Result<(), String> {
        if !safe_key(&key) || mime(&key).is_none() || self.files.contains_key(&key) {
            return Err(BAD.into());
        }
        self.size += data.len();
        if self.size > MAX_SIZE || self.files.len() >= MAX_FILES {
            return Err(LIMIT.into());
        }
        if mime(&key).unwrap().starts_with("text/html") {
            if data.len() > MAX_HTML {
                return Err(LIMIT.into());
            }
            let doc = std::str::from_utf8(&data).map_err(|_| "Сохрани HTML в UTF-8.")?;
            if !doc.contains('<') || doc.contains('\0') {
                return Err(INVALID.into());
            }
        }
        self.files.insert(key, data);
        Ok(())
    }

    fn finish(mut self) -> Result<Self, String> {
        let docs: Vec<_> = self
            .files
            .keys()
            .filter(|k| !k.contains('/') && mime(k).is_some_and(|s| s.starts_with("text/html")))
            .cloned()
            .collect();
        self.entry = docs
            .iter()
            .find(|k| k.eq_ignore_ascii_case("index.html"))
            .or_else(|| if docs.len() == 1 { docs.first() } else { None })
            .ok_or("В корне нужен index.html или один файл HTML.")?
            .clone();
        Ok(self)
    }

    pub fn builtin() -> Self {
        let files = [
            (
                "index.html".into(),
                include_bytes!("../../../scenes/prism/index.html").to_vec(),
            ),
            (
                "prism.js".into(),
                include_bytes!("../../../scenes/prism/prism.js").to_vec(),
            ),
        ]
        .into_iter()
        .collect();
        Self {
            entry: "index.html".into(),
            files,
            size: 0,
        }
    }

    pub fn disc() -> Self {
        let files = [
            ("index.html".into(), include_bytes!("../../../scenes/test-disc/index.html").to_vec()),
            ("disc.js".into(), include_bytes!("../../../scenes/test-disc/disc.js").to_vec()),
        ].into_iter().collect();
        Self { entry: "index.html".into(), files, size: 0 }
    }

    pub fn read(root: &Path, single: bool) -> Result<Self, String> {
        if !local(root) || (single && !root.is_file()) || (!single && !root.is_dir()) {
            return Err(BAD.into());
        }
        let base = if single {
            root.parent().ok_or(BAD)?
        } else {
            root
        };
        let mut package = Self::empty();
        for (i, item) in walkdir::WalkDir::new(root)
            .follow_root_links(false)
            .into_iter()
            .enumerate()
        {
            if i > MAX_FILES * 3 {
                return Err(LIMIT.into());
            }
            let item = item.map_err(|_| BAD)?;
            let p = item.path();
            let attr = fs::symlink_metadata(p).map_err(|_| BAD)?.file_attributes();
            if attr & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0 {
                return Err(BAD.into());
            }
            if item.file_type().is_dir() {
                continue;
            }
            let key = p
                .strip_prefix(base)
                .map_err(|_| BAD)?
                .to_str()
                .ok_or(BAD)?
                .replace('\\', "/");
            if mime(&key).is_none() {
                continue;
            }
            if !safe_key(&key) || !item.file_type().is_file() {
                return Err(BAD.into());
            }
            let file = OpenOptions::new()
                .read(true)
                .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0)
                .open(p)
                .map_err(|_| INVALID)?;
            let mut info = BY_HANDLE_FILE_INFORMATION::default();
            // The file is live for this call and its handle is borrowed, never closed here.
            unsafe { GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut info) }
                .map_err(|_| BAD)?;
            if info.nNumberOfLinks != 1
                || info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0
            {
                return Err(BAD.into());
            }
            let mut bytes = Vec::new();
            file.take((MAX_SIZE - package.size + 1) as u64)
                .read_to_end(&mut bytes)
                .map_err(|_| INVALID)?;
            package.add(key, bytes)?;
        }
        package.finish()
    }

    pub fn save(&self, path: &Path) -> Result<(), String> {
        let mut db = Connection::open(path).map_err(|_| INVALID)?;
        let tx = db.transaction().map_err(|_| INVALID)?;
        tx.execute_batch("CREATE TABLE IF NOT EXISTS files(name TEXT PRIMARY KEY, body BLOB NOT NULL) STRICT; DELETE FROM files;")
            .map_err(|_| INVALID)?;
        for (key, data) in &self.files {
            tx.execute("INSERT INTO files VALUES (?1,?2)", (key, data))
                .map_err(|_| INVALID)?;
        }
        tx.commit().map_err(|_| INVALID.into())
    }

    pub fn load(path: &Path) -> Result<Self, String> {
        let db = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|_| INVALID)?;
        Self::read_rows(&db,"SELECT name,length(body),body FROM files")
    }

    pub(crate) fn write_scene(&self, db: &Connection) -> Result<(), String> {
        db.execute_batch("DELETE FROM dev_scene").map_err(|e|e.to_string())?;
        for (name, body) in &self.files {
            db.execute("INSERT INTO dev_scene VALUES (?1,?2)", (name,body)).map_err(|e|e.to_string())?;
        }
        Ok(())
    }

    pub(crate) fn read_scene(db: &Connection) -> Result<Self,String> {
        Self::read_rows(db, "SELECT name,length(body),body FROM dev_scene")
    }

    fn read_rows(db: &Connection, sql: &str) -> Result<Self,String> {
        let mut query = db.prepare(sql)
            .map_err(|_| INVALID)?;
        let mut rows = query.query([]).map_err(|_| INVALID)?;
        let mut package = Self::empty();
        while let Some(row) = rows.next().map_err(|_| INVALID)? {
            let len =
                usize::try_from(row.get::<_, i64>(1).map_err(|_| INVALID)?).map_err(|_| LIMIT)?;
            if len > MAX_SIZE - package.size {
                return Err(LIMIT.into());
            }
            package.add(
                row.get(0).map_err(|_| INVALID)?,
                row.get(2).map_err(|_| INVALID)?,
            )?;
        }
        package.finish()
    }

    // Identical content gets the same private origin even when moved to a new folder.
    // Distinct snapshots cannot read one another’s IndexedDB or localStorage.
    pub fn origin(&self) -> String {
        use sha2::{Digest, Sha256};
        let mut keys: Vec<_> = self.files.keys().collect();
        keys.sort_unstable();
        let mut hash = Sha256::new();
        for key in keys {
            let body = &self.files[key];
            hash.update((key.len() as u64).to_le_bytes());
            hash.update(key.as_bytes());
            hash.update((body.len() as u64).to_le_bytes());
            hash.update(body);
        }
        let hex = format!("{:x}", hash.finalize());
        format!("https://kp-{}.{}.invalid/", &hex[..32], &hex[32..])
    }

    pub fn resource(&self, path: &str) -> Option<(&'static str, &[u8])> {
        let key = percent_encoding::percent_decode_str(path)
            .decode_utf8()
            .ok()?;
        if !safe_key(&key) {
            return None;
        }
        Some((mime(&key)?, self.files.get(key.as_ref())?))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restrict_namespace() {
        let p = Package::builtin();
        assert!(p.resource("index.html").is_some());
        for path in [
            "../prism.js",
            "%2e%2e%2fprism.js",
            "C:%5CWindows",
            "/index.html",
            "x%00.js",
            "prism.js:stream",
            "prism.js%3fstream",
            "file:///prism.js",
            "%252e",
        ] {
            assert!(p.resource(path).is_none(), "{path}");
        }
        assert!(!local(Path::new(r"\\server\share")));
        assert!(!local(Path::new("C:\\")));
        assert!(mime("secrets.env").is_none());
    }
    #[test]
    fn reject_empty_oversize_malformed() {
        assert!(Package::empty().finish().is_err());
        let mut p = Package::empty();
        assert!(p.add("index.html".into(), vec![0xff]).is_err());
        assert!(p.add("index.html".into(), vec![0; MAX_HTML + 1]).is_err());
    }
    #[test]
    fn snapshot_roundtrip() {
        let mut p = Package::read(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .parent()
                .unwrap()
                .join("tests/fixtures/mesh")
                .as_path(),
            false,
        )
        .unwrap();
        p.add("тест.png".into(), vec![42]).unwrap();
        let db = std::env::temp_dir().join(format!("kp-visual-test-{}.sqlite", std::process::id()));
        assert!(!db.exists());
        p.save(&db).unwrap();
        let loaded = Package::load(&db).unwrap();
        assert_eq!(p.files, loaded.files);
        assert_eq!(p.origin(), loaded.origin());
        p.add("other.js".into(), vec![]).unwrap();
        assert_ne!(p.origin(), loaded.origin());
        assert_eq!(
            loaded.resource("%D1%82%D0%B5%D1%81%D1%82.png").unwrap().1,
            [42]
        );
        std::fs::remove_file(db).unwrap();
    }
}
