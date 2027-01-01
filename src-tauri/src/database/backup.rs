//! Local, transactional snapshots of personal profile data. Media files are never copied.
use super::{background, require_main, DbResult};
use crate::{personal_art, visualizer::package::Package};
use rusqlite::{params_from_iter, types::Value, Connection, OpenFlags, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{Manager, WebviewWindow};

const FORMAT: &str = "krutoy-player-profile-v1";
const EXT: &str = ".kpbackup.sqlite3";
const LAST_BUILD: &str = "profile-backup-last-build";
const APPLIED: &str = "profile-backup-applied";
const STATUS: &str = "profile-backup-status";
const REQUEST: &str = "restore-request.json";
const MAX_BYTES: u64 = 512 * 1024 * 1024;
const MAX_ART: u64 = 12 * 1024 * 1024;
const TABLES: &[(&str, usize)] = &[
    ("library_files", 3), ("track_stats", 5), ("listening_spans", 3),
    ("mood_estimates", 2), ("recap_days", 2), ("recap_entries", 9),
    ("recap_archive", 2), ("dev_scene", 2),
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    id: String,
    created_ms: u64,
    kind: String,
    bytes: u64,
    tracks: i64,
    settings: i64,
    artwork: i64,
    scene_files: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Inventory {
    backups: Vec<BackupInfo>,
    unreadable: usize,
    pending: Option<String>,
    status: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct RestoreRequest {
    id: String,
    digest: String,
    token: String,
}

fn stamp() -> u128 { SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos() }
fn keys() -> BTreeSet<&'static str> { include_str!("profile_keys.txt").split_whitespace().collect() }
fn meta(db: &Connection, key: &str) -> DbResult<String> {
    Ok(db.query_row("SELECT value FROM snapshot_meta WHERE key=?1", [key], |r|r.get(0))?)
}
fn setting(db: &Connection, key: &str) -> rusqlite::Result<Option<String>> {
    db.query_row("SELECT value FROM settings WHERE key=?1", [key], |r|r.get(0)).optional()
}
fn set(db: &Connection, key: &str, value: &str) -> DbResult<()> {
    db.execute("INSERT OR REPLACE INTO settings VALUES (?1,?2)", (key,value))?;
    Ok(())
}
fn local_file(path: &Path) -> bool {
    use std::os::windows::fs::MetadataExt;
    fs::symlink_metadata(path).is_ok_and(|m| m.is_file() && m.file_attributes() & 0x400 == 0)
}
fn local_dir(path: &Path) -> bool {
    use std::os::windows::fs::MetadataExt;
    fs::symlink_metadata(path).is_ok_and(|m| m.is_dir() && m.file_attributes() & 0x400 == 0)
}
fn directory(profile: &Path) -> DbResult<PathBuf> {
    let path=profile.join("profile-backups");
    fs::create_dir_all(&path)?;
    if !local_dir(&path) { return Err("Недопустимый каталог резервных копий.".into()); }
    Ok(path)
}
fn safe_id(id: &str) -> bool {
    id.strip_suffix(EXT).is_some_and(|s| {
        let mut p=s.split('-');
        p.next()==Some("profile") && p.next().is_some_and(|n| !n.is_empty() && n.len()<=24 && n.bytes().all(|c|c.is_ascii_digit()))
            && p.next().is_some_and(|n| !n.is_empty() && n.len()<=12 && n.bytes().all(|c|c.is_ascii_digit()))
            && p.next().is_none()
    })
}
fn snapshot_path(dir: &Path, id: &str) -> DbResult<PathBuf> {
    if !safe_id(id) { return Err("Недопустимое имя снимка.".into()); }
    let path=dir.join(id);
    if !local_file(&path) || path.metadata()?.len()>MAX_BYTES { return Err("Снимок недоступен или слишком большой.".into()); }
    Ok(path)
}
fn digest(path: &Path) -> DbResult<String> {
    let mut f=File::open(path)?;
    let mut hash=Sha256::new();
    let mut buffer=vec![0u8;256*1024];
    loop { let n=f.read(&mut buffer)?; if n==0 {break} hash.update(&buffer[..n]); }
    Ok(format!("{:x}",hash.finalize()))
}
fn count(db: &Connection, name: &str) -> DbResult<i64> {
    Ok(db.query_row(&format!("SELECT count(*) FROM {name}"), [], |r|r.get(0))?)
}
fn checked(db: &Connection) -> DbResult<()> {
    let first:String=db.query_row("PRAGMA quick_check(1)",[],|r|r.get(0))?;
    if first!="ok" { return Err("Повреждённая резервная копия.".into()); }
    Ok(())
}
fn copy_rows(from: &Connection, to: &Connection, table: &str, cols: usize) -> DbResult<()> {
    // All identifiers/counts originate from TABLES, never from an archive or input.
    let mut q=from.prepare(&format!("SELECT * FROM {table}"))?;
    if q.column_count()!=cols { return Err("Несовместимая структура снимка.".into()); }
    let marks=vec!["?";cols].join(",");
    let mut put=to.prepare(&format!("INSERT INTO {table} VALUES ({marks})"))?;
    let mut rows=q.query([])?;
    while let Some(row)=rows.next()? {
        let data=(0..cols).map(|i|row.get::<usize,Value>(i)).collect::<rusqlite::Result<Vec<_>>>()?;
        put.execute(params_from_iter(data))?;
    }
    Ok(())
}

fn referenced_images(raw: Option<String>) -> DbResult<BTreeSet<String>> {
    let mut ids=BTreeSet::new();
    let Some(raw)=raw else { return Ok(ids) };
    let rows: Vec<(String, serde_json::Value)>=serde_json::from_str(&raw)?;
    for (_,v) in rows {
        if let Some(value)=v.get("image") {
            let id=value.as_str().ok_or("Недопустимая обложка в профиле.")?;
            let Some((hash,ext))=id.rsplit_once('.') else {return Err("Недопустимое имя обложки.".into())};
            if hash.len()!=64 || !hash.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f')) || !matches!(ext,"jpg"|"png") {
                return Err("Недопустимое имя обложки.".into());
            }
            ids.insert(id.to_string());
        }
    }
    Ok(ids)
}
fn scene_check(db: &Connection) -> DbResult<()> {
    let n=count(db,"dev_scene")?;
    if n>0 { Package::read_scene(db)?; }
    else if setting(db,"scene-source")?.as_deref()==Some("imported") {
        return Err("Импортированная 3D-сцена недоступна; снимок не создан.".into());
    }
    Ok(())
}
fn copy_user_settings(from: &Connection, to: &Connection) -> DbResult<()> {
    let mut put=to.prepare("INSERT INTO settings VALUES (?1,?2)")?;
    for key in keys() { if let Some(value)=setting(from,key)? { put.execute((key,value))?; } }
    Ok(())
}

fn backup_info(db: &Connection, path: &Path) -> DbResult<BackupInfo> {
    Ok(BackupInfo {
        id:path.file_name().and_then(|s|s.to_str()).ok_or("Недопустимое имя снимка.")?.to_owned(),
        created_ms:meta(db,"created_ms")?.parse()?, kind:meta(db,"kind")?,
        bytes:path.metadata()?.len(), tracks:count(db,"library_files")?,
        settings:count(db,"settings")?, artwork:count(db,"personal_art")?, scene_files:count(db,"dev_scene")?,
    })
}
fn open_snapshot(path: &Path, profile_id: &str) -> DbResult<(Connection,BackupInfo)> {
    let db=Connection::open_with_flags(path,OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;")?;
    checked(&db)?;
    if meta(&db,"format")?!=FORMAT || meta(&db,"profile")?!=profile_id {
        return Err("Снимок другой версии или другого профиля.".into());
    }
    let allowed=keys();
    let mut q=db.prepare("SELECT key FROM settings")?;
    for k in q.query_map([],|r|r.get::<_,String>(0))? {
        if !allowed.contains(k?.as_str()) { return Err("Снимок содержит недопустимые настройки.".into()); }
    }
    drop(q);
    scene_check(&db)?;
    let images=referenced_images(setting(&db,"personal-edits-v1")?)?;
    let mut found=BTreeSet::new();
    {
        let mut stmt=db.prepare("SELECT name,length(body),body FROM personal_art")?;
        let mut rows=stmt.query([])?;
        while let Some(row)=rows.next()? {
            let name:String=row.get(0)?;
            let len:i64=row.get(1)?;
            if len<0 || len as u64>MAX_ART || !images.contains(&name) {return Err("Недопустимое изображение в снимке.".into())}
            let body:Vec<u8>=row.get(2)?;
            if personal_art::file_id(&body)?!=name {return Err("Контрольная сумма обложки не совпадает.".into())}
            found.insert(name);
        }
    }
    if found!=images {return Err("В снимке отсутствует личная обложка.".into())}
    let info=backup_info(&db,path)?;
    Ok((db,info))
}

fn create_snapshot(db: &Connection, profile: &Path, profile_id: &str, build: &str, kind: &str) -> DbResult<BackupInfo> {
    scene_check(db)?;
    let dir=directory(profile)?;
    let id=format!("profile-{}-{}{}",stamp(),std::process::id(),EXT);
    let path=dir.join(&id);
    let temp=dir.join(format!("{id}.partial"));
    // Reserve without overwriting existing files even on clock collision.
    OpenOptions::new().write(true).create_new(true).open(&temp)?;
    let result=(||->DbResult<BackupInfo>{
        let mut out=Connection::open(&temp)?;
        out.execute_batch("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA page_size=4096; PRAGMA max_page_count=131072;")?;
        out.execute_batch(include_str!("schema.sql"))?;
        out.execute_batch("CREATE TABLE dev_scene(name TEXT PRIMARY KEY, body BLOB NOT NULL) STRICT;
          CREATE TABLE personal_art(name TEXT PRIMARY KEY, body BLOB NOT NULL) STRICT;
          CREATE TABLE snapshot_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;")?;
        let tx=out.transaction()?;
        copy_user_settings(db,&tx)?;
        for (table,cols) in TABLES { copy_rows(db,&tx,table,*cols)?; }
        let images=referenced_images(setting(db,"personal-edits-v1")?)?;
        let mut total=0u64;
        for id in images {
            let parent=profile.join("personal-art");
            let file=parent.join(&id);
            if !local_dir(&parent)||!local_file(&file)||file.metadata()?.len()>MAX_ART {
                return Err("Не найдена личная обложка; снимок не создан.".into())
            }
            let mut f=File::open(file)?;
            let mut body=Vec::new();
            Read::by_ref(&mut f).take(MAX_ART+1).read_to_end(&mut body)?;
            total=total.saturating_add(body.len() as u64);
            if total>MAX_BYTES || personal_art::file_id(&body)?!=id { return Err("Ошибка контрольной суммы личной обложки.".into()) }
            tx.execute("INSERT INTO personal_art VALUES (?1,?2)", (&id,body))?;
        }
        let now=(stamp()/1_000_000).to_string();
        for (key,value) in [("format",FORMAT),("profile",profile_id),("build",build),("kind",kind),("created_ms",&now)] {
            tx.execute("INSERT INTO snapshot_meta VALUES (?1,?2)", (key,value))?;
        }
        tx.commit()?;
        checked(&out)?;
        drop(out);
        OpenOptions::new().write(true).open(&temp)?.sync_all()?;
        // Never overwrite another valid snapshot.
        fs::rename(&temp,&path)?;
        let (_,info)=open_snapshot(&path,profile_id)?;
        Ok(info)
    })();
    if result.is_err() { let _=fs::remove_file(&temp); }
    result
}

fn publish_images(from:&Connection,profile:&Path)->DbResult<()> {
    let dir=profile.join("personal-art");
    if dir.exists()&&!local_dir(&dir) {return Err("Недопустимый каталог личных обложек.".into())}
    let mut q=from.prepare("SELECT name,body FROM personal_art")?;
    let mut rows=q.query([])?;
    while let Some(row)=rows.next()? {
        let id:String=row.get(0)?;let body:Vec<u8>=row.get(1)?;
        if personal_art::publish(&dir,&body)?!=id {return Err("Неверная обложка в снимке.".into())}
    }
    Ok(())
}
fn restore_rows(db:&mut Connection,archive:&Connection,profile:&Path,token:&str)->DbResult<()> {
    // Immutable artwork is published first. A crash here leaves, at most, an unreferenced
    // image. The complete profile and scene become visible only after one SQLite commit.
    publish_images(archive,profile)?;
    let tx=db.transaction()?;
    for key in keys() {tx.execute("DELETE FROM settings WHERE key=?1",[key])?;}
    copy_user_settings(archive,&tx)?;
    for (table,cols) in TABLES {
        tx.execute(&format!("DELETE FROM {table}"),[])?;
        copy_rows(archive,&tx,table,*cols)?;
    }
    super::mark_scene_saved(&tx)?;
    set(&tx,APPLIED,token)?;
    set(&tx,STATUS,"Профиль восстановлен. Перед восстановлением сохранён отдельный аварийный снимок.")?;
    tx.commit()?;
    Ok(())
}

fn read_request(dir:&Path)->DbResult<Option<RestoreRequest>> {
    let path=dir.join(REQUEST);
    if !path.exists() {return Ok(None)}
    if !local_file(&path)||path.metadata()?.len()>2048 {return Err("Повреждён запрос восстановления.".into())}
    let request:RestoreRequest=serde_json::from_slice(&fs::read(path)?)?;
    if !safe_id(&request.id)||request.token.len()>48||!request.token.bytes().all(|b|b.is_ascii_digit()||b==b'-') {
        return Err("Недопустимый запрос восстановления.".into())
    }
    Ok(Some(request))
}
fn apply_pending(db:&mut Connection,profile:&Path,profile_id:&str,build:&str)->DbResult<()> {
    let dir=directory(profile)?;
    let Some(request)=read_request(&dir)? else{return Ok(())};
    let request_path=dir.join(REQUEST);
    if setting(db,APPLIED)?.as_deref()==Some(&request.token) {
        // The previous process committed before dying: do not roll back a second time.
        let _=fs::remove_file(request_path);
        return Ok(())
    }
    let path=snapshot_path(&dir,&request.id)?;
    if digest(&path)?!=request.digest {return Err("Снимок изменён после подтверждения.".into())}
    let (archive,_)=open_snapshot(&path,profile_id)?;
    let _rescue=create_snapshot(db,profile,profile_id,build,"before-restore")?;
    restore_rows(db,&archive,profile,&request.token)?;
    // Removal after commit is retryable via APPLIED if power was lost.
    let _=fs::remove_file(request_path);
    Ok(())
}
fn build_digest()->DbResult<String> { digest(&std::env::current_exe()?) }

pub(super) fn initialize(db:&mut Connection,profile:&Path,profile_id:&str,was_present:bool)->DbResult<()> {
    let build=build_digest()?;
    let previous=setting(db,LAST_BUILD)?;
    if was_present && previous.as_deref()!=Some(&build) {
        let populated=count(db,"settings")?>0 || count(db,"library_files")?>0;
        if populated { create_snapshot(db,profile,profile_id,previous.as_deref().unwrap_or("legacy"),"before-upgrade")?; }
        set(db,LAST_BUILD,&build)?;
    } else if !was_present {set(db,LAST_BUILD,&build)?;}
    if let Err(error)=apply_pending(db,profile,profile_id,&build) {
        // Never keep replaying a damaged/incompatible request automatically.
        // Preserve the request for diagnosing failure; the chosen archive remains untouched.
        let dir=directory(profile)?;
        let path=dir.join(REQUEST);
        if path.exists() {
            let failed=dir.join(format!("restore-failed-{}.json",stamp()));
            fs::rename(path,failed)?;
        }
        set(db,STATUS,&format!("Не удалось восстановить профиль. Данные не заменены: {error}"))?;
    }
    Ok(())
}

fn inventory(db:&Connection,profile:&Path,profile_id:&str)->DbResult<Inventory> {
    let dir=directory(profile)?;
    let mut backups=Vec::new();let mut unreadable=0usize;
    for file in fs::read_dir(&dir)? {
        let file=file?;
        let id=file.file_name().to_string_lossy().to_string();
        if !safe_id(&id) {continue}
        match snapshot_path(&dir,&id).and_then(|p|open_snapshot(&p,profile_id)) {
            Ok((_,info))=>backups.push(info),Err(_)=>unreadable+=1,
        }
    }
    backups.sort_by(|a,b| b.created_ms.cmp(&a.created_ms).then(b.id.cmp(&a.id)));
    let applied=setting(db,APPLIED)?;
    let pending=read_request(&dir)?.filter(|r|applied.as_deref()!=Some(r.token.as_str())).map(|r|r.id);
    Ok(Inventory {backups,unreadable,pending,status:setting(db,STATUS)?})
}
fn location(window:&WebviewWindow)->Result<(PathBuf,String),String> {
    require_main(window)?;
    let profile=window.path().app_data_dir().map_err(|e|e.to_string())?;
    let id=window.app_handle().config().identifier.clone();
    Ok((profile,id))
}

#[tauri::command]
pub async fn list_profile_backups(window:WebviewWindow)->Result<Inventory,String> {
    let (dir,id)=location(&window)?;
    background(window.app_handle().clone(), move |db| inventory(db,&dir,&id)).await
}
#[tauri::command]
pub async fn create_profile_backup(window:WebviewWindow)->Result<BackupInfo,String> {
    let (dir,id)=location(&window)?;
    background(window.app_handle().clone(), move |db|create_snapshot(db,&dir,&id,&build_digest()?,"manual")).await
}
#[tauri::command]
pub async fn schedule_profile_restore(window:WebviewWindow,id:String)->Result<(),String> {
    let (profile,profile_id)=location(&window)?;
    background(window.app_handle().clone(), move |_db| {
        let dir=directory(&profile)?;
        let path=snapshot_path(&dir,&id)?;
        let _=open_snapshot(&path,&profile_id)?;
        let request=RestoreRequest{id,digest:digest(&path)?,token:format!("{}-{}",stamp(),std::process::id())};
        let pending=dir.join(REQUEST);
        if pending.exists() {return Err("Восстановление уже запланировано. Сначала отмените его.".into())}
        let temp=dir.join(format!("restore-{}.partial",stamp()));
        let mut f=OpenOptions::new().write(true).create_new(true).open(&temp)?;
        let outcome=(||->DbResult<()>{
            f.write_all(&serde_json::to_vec(&request)?)?;f.sync_all()?;drop(f);
            fs::rename(&temp,&pending)?;Ok(())
        })();
        if outcome.is_err(){let _=fs::remove_file(&temp);}
        outcome
    }).await
}
#[tauri::command]
pub async fn cancel_profile_restore(window:WebviewWindow)->Result<(),String> {
    let (profile,_)=location(&window)?;
    background(window.app_handle().clone(), move |_db| {
        let dir=directory(&profile)?;
        let path=dir.join(REQUEST);
        if let Some(_) = read_request(&dir)? {fs::remove_file(path)?;}
        Ok(())
    }).await
}
