use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{Manager, WebviewWindow};

use super::{background, migrate, require_main, DbResult};

const LEGACY: &str = "indexeddb-yearly-recaps";

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct RecapEntry {
    category: String,
    parent: String,
    key: String,
    details: Value,
    seconds: f64,
    plays: i64,
    first_at: Option<f64>,
    days: Vec<i32>,
}

#[derive(Deserialize, Serialize)]
pub struct RecapYear {
    year: i32,
    days: Vec<i32>,
    entries: Vec<RecapEntry>,
}

fn write_years(db: &Connection, years: Vec<RecapYear>) -> DbResult<()> {
    let mut day = db.prepare_cached("INSERT OR IGNORE INTO recap_days VALUES (?1, ?2)")?;
    let mut entry = db.prepare_cached(
        "INSERT INTO recap_entries VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(year, category, parent, key) DO UPDATE SET
           details = json_patch(recap_entries.details, excluded.details),
           seconds = recap_entries.seconds + excluded.seconds,
           plays = min(recap_entries.plays + excluded.plays, 9223372036854775807),
           first_at = coalesce(min(recap_entries.first_at, excluded.first_at), recap_entries.first_at, excluded.first_at),
           days = CASE WHEN excluded.days = '[]' THEN recap_entries.days ELSE (
             SELECT json_group_array(value) FROM (
               SELECT value FROM json_each(recap_entries.days)
               UNION
               SELECT value FROM json_each(excluded.days)
             )
           ) END",
    )?;
    for data in years {
        for value in data.days {
            day.execute(params![data.year, value])?;
        }
        for row in data.entries {
            entry.execute(params![
                data.year,
                row.category,
                row.parent,
                row.key,
                serde_json::to_string(&row.details)?,
                row.seconds.max(0.0),
                row.plays.max(0),
                row.first_at,
                serde_json::to_string(&row.days)?,
            ])?;
        }
    }
    Ok(())
}

fn archive(db: &Connection) -> DbResult<Option<Value>> {
    let value = db
        .query_row(
            "SELECT snapshot FROM recap_archive WHERE id = 1",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()?;
    value
        .map(|item| Ok(serde_json::from_str(&item)?))
        .transpose()
}

fn seed_archive(db: &Connection, snapshot: Value) -> DbResult<()> {
    db.execute(
        "INSERT OR IGNORE INTO recap_archive VALUES (1, ?)",
        [serde_json::to_string(&snapshot)?],
    )?;
    Ok(())
}

#[tauri::command]
pub async fn import_yearly_recaps(
    window: WebviewWindow,
    years: Vec<RecapYear>,
    snapshot: Option<Value>,
) -> Result<(), String> {
    require_main(&window)?;
    background(window.app_handle().clone(), move |db| {
        migrate(db, LEGACY, |transaction| {
            write_years(transaction, years)?;
            if let Some(value) = snapshot {
                seed_archive(transaction, value)?;
            }
            Ok(())
        })
    })
    .await
}

#[tauri::command]
pub async fn save_recap_years(window: WebviewWindow, years: Vec<RecapYear>) -> Result<(), String> {
    require_main(&window)?;
    background(window.app_handle().clone(), move |db| {
        let transaction = db.transaction()?;
        write_years(&transaction, years)?;
        transaction.commit()?;
        Ok(())
    })
    .await
}

fn read_year(db: &Connection, year: i32) -> DbResult<RecapYear> {
    let mut day = db.prepare_cached("SELECT day FROM recap_days WHERE year = ? ORDER BY day")?;
    let days = day
        .query_map([year], |row| row.get::<_, i32>(0))?
        .collect::<rusqlite::Result<_>>()?;
    let mut statement = db.prepare_cached(
        "SELECT category, parent, key, details, seconds, plays, first_at, days
         FROM recap_entries WHERE year = ? ORDER BY category, parent, key",
    )?;
    let rows = statement.query_map([year], |row| {
        Ok((
            RecapEntry {
                category: row.get(0)?,
                parent: row.get(1)?,
                key: row.get(2)?,
                details: Value::Null,
                seconds: row.get(4)?,
                plays: row.get(5)?,
                first_at: row.get(6)?,
                days: Vec::new(),
            },
            row.get::<_, String>(3)?,
            row.get::<_, String>(7)?,
        ))
    })?;
    let entries = rows
        .map(|row| {
            let (mut entry, details, days) = row?;
            entry.details = serde_json::from_str(&details)?;
            entry.days = serde_json::from_str(&days)?;
            Ok(entry)
        })
        .collect::<DbResult<Vec<_>>>()?;
    Ok(RecapYear {
        year,
        days,
        entries,
    })
}

#[tauri::command]
pub async fn read_recap_year(window: WebviewWindow, year: i32) -> Result<RecapYear, String> {
    require_main(&window)?;
    background(window.app_handle().clone(), move |db| read_year(db, year)).await
}

#[tauri::command]
pub async fn read_recap_archive(window: WebviewWindow) -> Result<Option<Value>, String> {
    require_main(&window)?;
    background(window.app_handle().clone(), |db| archive(db)).await
}

#[tauri::command]
pub async fn seed_recap_archive(
    window: WebviewWindow,
    snapshot: Value,
) -> Result<Option<Value>, String> {
    require_main(&window)?;
    background(window.app_handle().clone(), move |db| {
        seed_archive(db, snapshot)?;
        archive(db)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn recap_migration_and_increments_preserve_rankings() {
        let mut db = super::super::open(std::path::Path::new(":memory:")).unwrap();
        let year = |first, seconds, plays, days: Vec<i32>| RecapYear {
            year: 2026,
            days: days.clone(),
            entries: vec![RecapEntry {
                category: "tracks".into(),
                parent: "".into(),
                key: "сон".into(),
                details: json!({"title":"Сон"}),
                seconds,
                plays,
                first_at: Some(first),
                days,
            }],
        };
        let import = |db: &mut Connection| {
            migrate(db, LEGACY, |db| {
                seed_archive(db, json!({"tracks":["Архив"]}))?;
                write_years(db, vec![year(100., 60., 1, vec![1, 2])])
            })
        };
        import(&mut db).unwrap();
        import(&mut db).unwrap();
        write_years(&db, vec![year(150., 30., 1, vec![2, 3])]).unwrap();
        let record = read_year(&db, 2026).unwrap();
        assert_eq!(record.days, vec![1, 2, 3]);
        assert_eq!(record.entries[0].days, vec![1, 2, 3]);
        assert_eq!(record.entries[0].first_at, Some(100.));
        assert_eq!(record.entries[0].seconds, 90.);
        assert_eq!(record.entries[0].plays, 2);
        assert_eq!(archive(&db).unwrap(), Some(json!({"tracks":["Архив"]})));
    }
}
