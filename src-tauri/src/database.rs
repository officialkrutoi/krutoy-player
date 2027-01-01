pub mod backup;
pub mod journal;
pub mod recap;

use rusqlite::{params, Connection, Transaction};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::{collections::HashMap, fs, path::Path, sync::Mutex, time::Duration};
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::IndexedTrack;

pub(crate) type DbResult<T> = Result<T, Box<dyn std::error::Error + Send + Sync>>;
const SCHEMA_VERSION: i64 = 1;
const PREFERENCES: &str = "webview-preferences";
const LIBRARY: &str = "library-index-v4";
const TRACK_STATS: &str = "listening-stats-json";
const WINDOW_PREFERENCES: &[&str] = &[
    "player-theme",
    "player-current-track-accent",
    "player-interface-motion",
    "volume",
];

#[derive(Default)]
pub struct ProfileDatabase(Mutex<Option<Connection>>);

fn open(path: &Path) -> DbResult<Connection> {
    let mut db = Connection::open(path)?;
    db.busy_timeout(Duration::from_secs(5))?;
    let version: i64 = db.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if version > SCHEMA_VERSION {
        return Err("Для этой базы нужна более новая версия плеера.".into());
    }
    db.pragma_update(None, "journal_mode", "WAL")?;
    if version == 0 {
        let transaction = db.transaction()?;
        transaction.execute_batch(include_str!("database/schema.sql"))?;
        transaction.pragma_update(None, "user_version", SCHEMA_VERSION)?;
        transaction.commit()?;
    }
    Ok(db)
}

pub(crate) fn with_database<T>(
    app: &AppHandle,
    operation: impl FnOnce(&mut Connection) -> DbResult<T>,
) -> Result<T, String> {
    let state = app.state::<ProfileDatabase>();
    let mut connection = state.0.lock().map_err(|error| error.to_string())?;
    if connection.is_none() {
        let directory = app
            .path()
            .app_data_dir()
            .map_err(|error| error.to_string())?;
        fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
        let path=directory.join("player.sqlite3");
        let was_present=path.exists();
        let mut database = open(&path).map_err(|error| error.to_string())?;
        database.execute_batch("CREATE TABLE IF NOT EXISTS dev_scene(name TEXT PRIMARY KEY,body BLOB NOT NULL) STRICT").map_err(|e|e.to_string())?;
        migrate_legacy_scene(&mut database, &directory).map_err(|e|e.to_string())?;
        if let Err(error)=backup::initialize(&mut database,&directory,&app.config().identifier,was_present) {
            // Profile access remains usable if disk space or an old broken scene prevents a snapshot.
            database.execute("INSERT OR REPLACE INTO settings VALUES ('profile-backup-status',?1)", [format!("Не удалось создать защитный снимок: {error}")]).map_err(|e|e.to_string())?;
        }
        *connection = Some(database);
    }
    operation(connection.as_mut().expect("SQLite connection")).map_err(|error| error.to_string())
}

const LEGACY_SCENE: &str = "dev-scene-sqlite-v1";
const LEGACY_SCENE_WARNING: &str = "scene-legacy-migration-warning";

/// Upgrade the previous standalone scene database without ever changing it.
fn migrate_legacy_scene(db: &mut Connection, directory: &Path) -> DbResult<()> {
    if migrated(db, LEGACY_SCENE)? { return Ok(()); }
    let has_scene: bool = db.query_row("SELECT EXISTS(SELECT 1 FROM dev_scene)", [], |r| r.get(0))?;
    let legacy = directory.join("visual-scene.sqlite");
    let package = if !has_scene && legacy.exists() {
        match crate::visualizer::package::Package::load(&legacy) {
            Ok(package) => Some(package),
            Err(_) => {
                db.execute("INSERT OR REPLACE INTO settings VALUES (?1,?2)", (LEGACY_SCENE_WARNING, "Не удалось перенести старую 3D-сцену. Исходная копия сохранена; при необходимости импортируй её заново."))?;
                // No migration marker: retry next time if the legacy snapshot is recovered.
                return Ok(());
            }
        }
    } else { None };
    migrate(db, LEGACY_SCENE, |tx| {
        if let Some(package) = package { package.write_scene(tx)?; }
        tx.execute("DELETE FROM settings WHERE key=?1", [LEGACY_SCENE_WARNING])?;
        Ok(())
    })
}

pub(crate) fn mark_scene_saved(db: &Connection) -> DbResult<()> {
    db.execute("INSERT OR IGNORE INTO migrations VALUES (?1)", [LEGACY_SCENE])?;
    db.execute("DELETE FROM settings WHERE key=?1", [LEGACY_SCENE_WARNING])?;
    Ok(())
}

async fn background<T: Send + 'static>(
    app: AppHandle,
    operation: impl FnOnce(&mut Connection) -> DbResult<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || with_database(&app, operation))
        .await
        .map_err(|error| error.to_string())?
}

fn require_main(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Хранилище доступно в главном окне.".into());
    }
    Ok(())
}

fn migrate(
    db: &mut Connection,
    source: &str,
    import: impl FnOnce(&Transaction<'_>) -> DbResult<()>,
) -> DbResult<()> {
    if migrated(db, source)? {
        return Ok(());
    }
    let transaction = db.transaction()?;
    let inserted = transaction.execute("INSERT OR IGNORE INTO migrations VALUES (?)", [source])?;
    if inserted != 0 {
        import(&transaction)?;
    }
    transaction.commit()?;
    Ok(())
}

fn migrated(db: &Connection, source: &str) -> rusqlite::Result<bool> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM migrations WHERE source = ?)",
        [source],
        |row| row.get(0),
    )
}

fn legacy_json<T: DeserializeOwned>(path: &Path) -> DbResult<Option<T>> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(serde_json::from_slice(&bytes)?)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileSnapshot {
    settings: HashMap<String, String>,
    migrations: Vec<String>,
}

fn profile_snapshot(db: &Connection, main: bool) -> DbResult<ProfileSnapshot> {
    let mut settings = HashMap::new();
    let mut statement = db.prepare_cached("SELECT key, value FROM settings")?;
    let rows = statement.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    for row in rows {
        let (key, value) = row?;
        if main || WINDOW_PREFERENCES.contains(&key.as_str()) {
            settings.insert(key, value);
        }
    }
    let migrations = if main {
        let mut statement = db.prepare_cached("SELECT source FROM migrations")?;
        let rows = statement.query_map([], |row| row.get(0))?;
        rows.collect::<rusqlite::Result<Vec<String>>>()?
    } else {
        Vec::new()
    };
    Ok(ProfileSnapshot {
        settings,
        migrations,
    })
}

#[tauri::command]
pub async fn read_player_profile(window: WebviewWindow) -> Result<ProfileSnapshot, String> {
    let main = window.label() == "main";
    background(window.app_handle().clone(), move |db| {
        profile_snapshot(db, main)
    })
    .await
}

fn import_preferences(db: &mut Connection, settings: HashMap<String, String>) -> DbResult<()> {
    migrate(db, PREFERENCES, |transaction| {
        let mut insert =
            transaction.prepare_cached("INSERT OR IGNORE INTO settings VALUES (?, ?)")?;
        for (key, value) in settings {
            if !key.starts_with("popup-") {
                insert.execute(params![key, value])?;
            }
        }
        Ok(())
    })
}

#[tauri::command]
pub async fn import_player_preferences(
    window: WebviewWindow,
    settings: HashMap<String, String>,
) -> Result<ProfileSnapshot, String> {
    require_main(&window)?;
    background(window.app_handle().clone(), move |db| {
        import_preferences(db, settings)?;
        profile_snapshot(db, true)
    })
    .await
}

#[tauri::command]
pub async fn save_player_preferences(
    window: WebviewWindow,
    changes: HashMap<String, Option<String>>,
) -> Result<(), String> {
    require_main(&window)?;
    background(window.app_handle().clone(), move |db| {
        let transaction = db.transaction()?;
        for (key, value) in changes {
            if let Some(value) = value {
                transaction.prepare_cached("INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")?
                    .execute(params![key, value])?;
            } else {
                transaction.prepare_cached("DELETE FROM settings WHERE key = ?")?.execute([key])?;
            }
        }
        transaction.commit()?;
        Ok(())
    }).await
}

#[derive(Deserialize, Serialize)]
pub struct TrackStats {
    title: String,
    artist: String,
    plays: u64,
    seconds: f64,
}

fn write_track_stats(db: &Connection, changes: HashMap<String, TrackStats>) -> DbResult<()> {
    let mut insert = db.prepare_cached(
        "INSERT INTO track_stats VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(path) DO UPDATE SET title = excluded.title, artist = excluded.artist,
         plays = min(track_stats.plays + excluded.plays, 9223372036854775807),
         seconds = track_stats.seconds + excluded.seconds",
    )?;
    for (path, entry) in changes {
        insert.execute(params![
            path,
            entry.title,
            entry.artist,
            entry.plays.min(i64::MAX as u64) as i64,
            entry.seconds.max(0.0),
        ])?;
    }
    Ok(())
}

fn migrate_track_stats(db: &mut Connection, path: &Path) -> DbResult<()> {
    migrate(db, TRACK_STATS, |transaction| {
        if let Some(stats) = legacy_json(path)? {
            write_track_stats(transaction, stats)?;
        }
        Ok(())
    })
}

fn track_stats_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app
        .path()
        .home_dir()
        .map_err(|error| error.to_string())?
        .join("Documents")
        .join("LocalPlayer")
        .join("listening-stats.json"))
}

#[tauri::command]
pub async fn read_track_stats(
    window: WebviewWindow,
) -> Result<HashMap<String, TrackStats>, String> {
    require_main(&window)?;
    let app = window.app_handle().clone();
    let legacy = track_stats_path(&app)?;
    background(app, move |db| {
        migrate_track_stats(db, &legacy)?;
        let mut statement =
            db.prepare_cached("SELECT path, title, artist, plays, seconds FROM track_stats")?;
        let rows = statement.query_map([], |row| {
            Ok((
                row.get(0)?,
                TrackStats {
                    title: row.get(1)?,
                    artist: row.get(2)?,
                    plays: row.get::<_, i64>(3)? as u64,
                    seconds: row.get(4)?,
                },
            ))
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    })
    .await
}

#[tauri::command]
pub async fn save_track_stats(
    window: WebviewWindow,
    changes: HashMap<String, TrackStats>,
) -> Result<(), String> {
    require_main(&window)?;
    let app = window.app_handle().clone();
    let legacy = track_stats_path(&app)?;
    background(app, move |db| {
        migrate_track_stats(db, &legacy)?;
        let transaction = db.transaction()?;
        write_track_stats(&transaction, changes)?;
        transaction.commit()?;
        Ok(())
    })
    .await
}

fn insert_library_files(
    transaction: &Transaction<'_>,
    entries: impl IntoIterator<Item = (String, IndexedTrack)>,
) -> DbResult<()> {
    let mut insert = transaction.prepare_cached(
        "INSERT INTO library_files VALUES (?1, ?2, ?3)
         ON CONFLICT(path) DO UPDATE SET duration = excluded.duration, entry = excluded.entry",
    )?;
    for (path, entry) in entries {
        insert.execute(params![
            path,
            entry.track.duration,
            serde_json::to_string(&entry)?
        ])?;
    }
    Ok(())
}

fn migrate_library(db: &mut Connection, legacy: &Path) -> DbResult<()> {
    migrate(db, LIBRARY, |transaction| {
        // A corrupt scan cache can be built again from the music folders.
        if let Ok(Some(entries)) = legacy_json::<HashMap<String, IndexedTrack>>(legacy) {
            insert_library_files(transaction, entries)?;
        }
        Ok(())
    })
}

fn library_index_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?
        .join("library-index-v4.json"))
}

pub fn read_library_cache(app: &AppHandle) -> Result<HashMap<String, IndexedTrack>, String> {
    let legacy = library_index_path(app)?;
    with_database(app, |db| {
        migrate_library(db, &legacy)?;
        let mut statement = db.prepare_cached("SELECT path, entry FROM library_files")?;
        let rows = statement.query_map([], |row| Ok((row.get(0)?, row.get::<_, String>(1)?)))?;
        let mut entries = HashMap::new();
        for row in rows {
            let (path, record) = row?;
            if let Ok(indexed) = serde_json::from_str(&record) {
                entries.insert(path, indexed);
            }
        }
        Ok(entries)
    })
}

pub fn read_library_durations(app: &AppHandle) -> Result<HashMap<String, f64>, String> {
    let legacy = library_index_path(app)?;
    with_database(app, |db| {
        migrate_library(db, &legacy)?;
        let mut statement = db.prepare_cached("SELECT path, duration FROM library_files")?;
        let rows = statement.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    })
}

pub fn write_library_cache(
    app: &AppHandle,
    entries: Vec<(String, IndexedTrack)>,
    removed: Vec<String>,
) -> Result<(), String> {
    if entries.is_empty() && removed.is_empty() {
        return Ok(());
    }
    with_database(app, |db| {
        let transaction = db.transaction()?;
        insert_library_files(&transaction, entries)?;
        {
            let mut delete =
                transaction.prepare_cached("DELETE FROM library_files WHERE path = ?")?;
            for path in removed {
                delete.execute([path])?;
            }
        }
        transaction.commit()?;
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failed_import_rolls_back_rows_and_marker() {
        let mut db = open(Path::new(":memory:")).unwrap();
        let result = migrate(&mut db, PREFERENCES, |transaction| {
            transaction.execute("INSERT INTO settings VALUES ('volume', '0.5')", [])?;
            Err("invalid legacy profile".into())
        });
        assert!(result.is_err());
        assert!(!migrated(&db, PREFERENCES).unwrap());
        assert!(profile_snapshot(&db, true).unwrap().settings.is_empty());
        import_preferences(
            &mut db,
            HashMap::from([
                ("volume".into(), "0.35".into()),
                ("folders".into(), "[]".into()),
                ("popup-playing".into(), "true".into()),
            ]),
        )
        .unwrap();
        import_preferences(&mut db, HashMap::from([("volume".into(), "1".into())])).unwrap();
        assert_eq!(
            profile_snapshot(&db, false).unwrap().settings,
            HashMap::from([("volume".into(), "0.35".into())])
        );
        assert_eq!(profile_snapshot(&db, true).unwrap().settings.len(), 2);
    }

    #[test]
    fn saved_stats_add_to_import_once() {
        let mut db = open(Path::new(":memory:")).unwrap();
        let stats = |seconds, plays| {
            HashMap::from([(
                "track".into(),
                TrackStats {
                    title: "Трек".into(),
                    artist: "Группа".into(),
                    seconds,
                    plays,
                },
            )])
        };
        for _ in 0..2 {
            migrate(&mut db, TRACK_STATS, |transaction| {
                write_track_stats(transaction, stats(120., 2))
            })
            .unwrap();
        }
        write_track_stats(&db, stats(7.5, 1)).unwrap();
        let actual: (f64, i64) = db
            .query_row("SELECT seconds, plays FROM track_stats", [], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .unwrap();
        assert_eq!(actual, (127.5, 3));
    }
}
