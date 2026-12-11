use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::{Manager, WebviewWindow};

use super::{background, migrate, require_main, DbResult};

const LEGACY: &str = "indexeddb-listening-journal";

#[derive(Deserialize, Serialize)]
pub struct ListeningSpan {
    id: String,
    day: String,
    #[serde(flatten)]
    details: Map<String, Value>,
}

#[derive(Deserialize, Serialize)]
pub struct MoodEstimate {
    path: String,
    #[serde(flatten)]
    details: Map<String, Value>,
}

fn write(db: &Connection, spans: Vec<ListeningSpan>, moods: Vec<MoodEstimate>) -> DbResult<()> {
    let mut span = db.prepare_cached(
        "INSERT INTO listening_spans VALUES (?1, ?2, ?3)
         ON CONFLICT(id) DO UPDATE SET day = excluded.day, entry = excluded.entry",
    )?;
    for row in spans {
        span.execute(params![row.id, row.day, serde_json::to_string(&row)?])?;
    }
    let mut mood = db.prepare_cached(
        "INSERT INTO mood_estimates VALUES (?1, ?2)
         ON CONFLICT(path) DO UPDATE SET entry = excluded.entry",
    )?;
    for row in moods {
        mood.execute(params![row.path, serde_json::to_string(&row)?])?;
    }
    Ok(())
}

#[tauri::command]
pub async fn import_listening_journal(
    window: WebviewWindow,
    spans: Vec<ListeningSpan>,
    moods: Vec<MoodEstimate>,
) -> Result<(), String> {
    require_main(&window)?;
    background(window.app_handle().clone(), move |db| {
        migrate(db, LEGACY, |transaction| write(transaction, spans, moods))
    })
    .await
}

#[tauri::command]
pub async fn save_listening_journal(
    window: WebviewWindow,
    spans: Vec<ListeningSpan>,
    moods: Vec<MoodEstimate>,
) -> Result<(), String> {
    require_main(&window)?;
    background(window.app_handle().clone(), move |db| {
        let transaction = db.transaction()?;
        write(&transaction, spans, moods)?;
        transaction.commit()?;
        Ok(())
    })
    .await
}

fn read_spans(db: &Connection, first: &str, last: &str) -> DbResult<Vec<ListeningSpan>> {
    let mut statement = db.prepare_cached(
        "SELECT entry FROM listening_spans WHERE day BETWEEN ?1 AND ?2 ORDER BY day, id",
    )?;
    let rows = statement.query_map(params![first, last], |row| row.get::<_, String>(0))?;
    rows.map(|row| Ok(serde_json::from_str(&row?)?)).collect()
}

#[tauri::command]
pub async fn read_listening_spans(
    window: WebviewWindow,
    first: Option<String>,
    last: Option<String>,
) -> Result<Vec<ListeningSpan>, String> {
    require_main(&window)?;
    background(window.app_handle().clone(), move |db| {
        read_spans(
            db,
            first.as_deref().unwrap_or("0000-01-01"),
            last.as_deref().unwrap_or("9999-12-31"),
        )
    })
    .await
}

#[tauri::command]
pub async fn read_listening_moods(window: WebviewWindow) -> Result<Vec<MoodEstimate>, String> {
    require_main(&window)?;
    background(window.app_handle().clone(), |db| {
        let mut statement = db.prepare_cached("SELECT entry FROM mood_estimates")?;
        let rows = statement.query_map([], |row| row.get::<_, String>(0))?;
        rows.map(|row| Ok(serde_json::from_str(&row?)?)).collect()
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migration_and_updates_preserve_one_span_per_id() {
        let directory = std::env::temp_dir();
        let path = directory.join(format!(
            "player-journal-test-{}.sqlite3",
            std::process::id()
        ));
        let mut db = super::super::open(&path).unwrap();
        let row = |day: &str, millis| {
            serde_json::from_value(serde_json::json!({
                "id": "sample", "day": day, "millis": millis, "title": "Сон"
            }))
            .unwrap()
        };
        migrate(&mut db, LEGACY, |db| {
            write(db, vec![row("2026-12-07", 100)], Vec::new())
        })
        .unwrap();
        write(&db, vec![row("2026-12-07", 500)], Vec::new()).unwrap();
        migrate(&mut db, LEGACY, |db| {
            write(db, vec![row("2026-12-07", 100)], Vec::new())
        })
        .unwrap();
        drop(db);
        let reopened = super::super::open(&path).unwrap();
        let rows = read_spans(&reopened, "2026-12-07", "2026-12-07").unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].details["millis"], 500);
        assert!(read_spans(&reopened, "2026-12-08", "2026-12-08")
            .unwrap()
            .is_empty());
        drop(reopened);
        std::fs::remove_file(path).unwrap();
    }
}
