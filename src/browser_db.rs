// SQLite persistence for Hermes Browser (history, bookmarks with folders/bar, site permissions),
// rich Omnibox suggestions, and pure-Rust Firefox/Chrome/HTML/CSV importers & exporters.

use std::collections::{BTreeSet, HashSet};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection};
use serde_json::{json, Value};

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn data_dir() -> PathBuf {
    let home = std::env::var("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("."));
    home.join(".local/share/hermes-lite")
}

pub fn db_path() -> PathBuf {
    data_dir().join("browser.db")
}

pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS history (
            url TEXT PRIMARY KEY,
            title TEXT NOT NULL DEFAULT '',
            host TEXT NOT NULL DEFAULT '',
            visit_count INTEGER NOT NULL DEFAULT 1,
            last_visit INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_history_last_visit ON history(last_visit DESC);
        CREATE INDEX IF NOT EXISTS idx_history_host ON history(host);

        CREATE TABLE IF NOT EXISTS bookmarks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            url TEXT UNIQUE NOT NULL,
            title TEXT NOT NULL DEFAULT '',
            folder TEXT NOT NULL DEFAULT '',
            on_bar INTEGER NOT NULL DEFAULT 1,
            pos INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_bookmarks_order ON bookmarks(folder, pos, created_at DESC);

        CREATE TABLE IF NOT EXISTS permissions (
            host TEXT NOT NULL,
            kind TEXT NOT NULL,
            allow INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (host, kind)
        );

        CREATE TABLE IF NOT EXISTS cert_exceptions (
            host TEXT PRIMARY KEY,
            sha256 TEXT NOT NULL,
            error_type INTEGER NOT NULL DEFAULT 0,
            error_desc TEXT NOT NULL DEFAULT '',
            subject_cn TEXT NOT NULL DEFAULT '',
            issuer_cn TEXT NOT NULL DEFAULT '',
            not_after TEXT NOT NULL DEFAULT '',
            pem TEXT NOT NULL DEFAULT '',
            created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS custom_cas (
            sha256 TEXT PRIMARY KEY,
            subject_cn TEXT NOT NULL DEFAULT '',
            subject_org TEXT NOT NULL DEFAULT '',
            issuer_cn TEXT NOT NULL DEFAULT '',
            not_before TEXT NOT NULL DEFAULT '',
            not_after TEXT NOT NULL DEFAULT '',
            pem TEXT NOT NULL,
            added_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS autofill_profiles (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            label TEXT NOT NULL DEFAULT '',
            full_name TEXT NOT NULL DEFAULT '',
            email TEXT NOT NULL DEFAULT '',
            phone TEXT NOT NULL DEFAULT '',
            organization TEXT NOT NULL DEFAULT '',
            street TEXT NOT NULL DEFAULT '',
            city TEXT NOT NULL DEFAULT '',
            state TEXT NOT NULL DEFAULT '',
            postal_code TEXT NOT NULL DEFAULT '',
            country TEXT NOT NULL DEFAULT '',
            updated_at INTEGER NOT NULL
        );",
    )
}

fn migrate_legacy_json(conn: &Connection, dir: &Path) {
    let hist_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM history", [], |r| r.get(0))
        .unwrap_or(0);
    let legacy_hist = dir.join("history.json");
    if hist_count == 0 && legacy_hist.exists() {
        if let Ok(raw) = std::fs::read_to_string(&legacy_hist) {
            if let Ok(entries) = serde_json::from_str::<Vec<Value>>(&raw) {
                let mut ok = true;
                for e in &entries {
                    let url = e["url"].as_str().unwrap_or("");
                    if url.is_empty() || url == "about:blank" {
                        continue;
                    }
                    let title = e["title"].as_str().unwrap_or("");
                    let ts = e["ts"].as_i64().unwrap_or_else(now_secs);
                    let host = crate::url_host(url);
                    if conn
                        .execute(
                            "INSERT OR IGNORE INTO history (url, title, host, visit_count, last_visit)
                             VALUES (?1, ?2, ?3, 1, ?4)",
                            params![url, title, host, ts],
                        )
                        .is_err()
                    {
                        ok = false;
                    }
                }
                if ok {
                    let _ = std::fs::rename(&legacy_hist, dir.join("history.json.migrated"));
                }
            }
        }
    }

    let bm_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM bookmarks", [], |r| r.get(0))
        .unwrap_or(0);
    let legacy_bm = dir.join("bookmarks.json");
    if bm_count == 0 && legacy_bm.exists() {
        if let Ok(raw) = std::fs::read_to_string(&legacy_bm) {
            if let Ok(entries) = serde_json::from_str::<Vec<Value>>(&raw) {
                let mut ok = true;
                for (idx, e) in entries.iter().enumerate() {
                    let url = e["url"].as_str().unwrap_or("");
                    if url.is_empty() || url == "about:blank" {
                        continue;
                    }
                    let title = e["title"].as_str().unwrap_or("");
                    let ts = e["ts"].as_i64().unwrap_or_else(now_secs);
                    if conn
                        .execute(
                            "INSERT OR IGNORE INTO bookmarks (url, title, folder, on_bar, pos, created_at)
                             VALUES (?1, ?2, '', 1, ?3, ?4)",
                            params![url, title, idx as i64, ts],
                        )
                        .is_err()
                    {
                        ok = false;
                    }
                }
                if ok {
                    let _ = std::fs::rename(&legacy_bm, dir.join("bookmarks.json.migrated"));
                }
            }
        }
    }
}

pub fn open_db_at(path: &Path) -> rusqlite::Result<Connection> {
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let conn = Connection::open(path)?;
    let _ = conn.busy_timeout(Duration::from_secs(3));
    let _ = conn.execute_batch(
        "PRAGMA journal_mode=WAL;
         PRAGMA synchronous=NORMAL;
         PRAGMA temp_store=MEMORY;
         PRAGMA cache_size=-8000;",
    );
    init_schema(&conn)?;
    Ok(conn)
}

pub fn history_sync_merge_in(
    conn: &Connection,
    url: &str,
    title: &str,
    host: &str,
    last_visit: i64,
    visit_count: i64,
) -> bool {
    let url = url.trim();
    if url.is_empty() || url == "about:blank" || last_visit <= 0 {
        return false;
    }
    let visit_count = visit_count.max(1);
    let incoming_title = title.trim();
    let existing: Option<(String, i64, i64)> = conn
        .query_row(
            "SELECT title, visit_count, last_visit FROM history WHERE url = ?1",
            params![url],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .ok();
    match existing {
        None => conn
            .execute(
                "INSERT INTO history (url, title, host, visit_count, last_visit)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![url, incoming_title, host, visit_count, last_visit],
            )
            .is_ok(),
        Some((cur_title, cur_visit_count, cur_last_visit)) => {
            let new_visit_count = cur_visit_count.max(visit_count);
            let new_last_visit = cur_last_visit.max(last_visit);
            let new_title = if (last_visit > cur_last_visit && !incoming_title.is_empty())
                || (cur_title.is_empty() && !incoming_title.is_empty())
            {
                incoming_title
            } else {
                cur_title.as_str()
            };
            if new_title == cur_title
                && new_visit_count == cur_visit_count
                && new_last_visit == cur_last_visit
            {
                return false;
            }
            conn.execute(
                "UPDATE history SET title = ?1, visit_count = ?2, last_visit = ?3,
                 host = CASE WHEN ?4 != '' THEN ?4 ELSE host END
                 WHERE url = ?5",
                params![new_title, new_visit_count, new_last_visit, host, url],
            )
            .map(|n| n > 0)
            .unwrap_or(false)
        }
    }
}

pub fn history_sync_merge_batch_at(path: &Path, items: &[(String, String, i64, i64)]) -> usize {
    if items.is_empty() {
        return 0;
    }
    let Ok(mut conn) = open_db_at(path) else {
        return 0;
    };
    let Ok(tx) = conn.transaction() else {
        return 0;
    };
    let mut changed = 0usize;
    for (url, title, last_visit, visit_count) in items {
        let host = crate::url_host(url);
        if history_sync_merge_in(&tx, url, title, &host, *last_visit, *visit_count) {
            changed += 1;
        }
    }
    let _ = tx.commit();
    changed
}

pub fn bookmarks_sync_upsert_in(
    conn: &Connection,
    url: &str,
    title: &str,
    folder: &str,
    created_at: i64,
) -> bool {
    let url = url.trim();
    if url.is_empty() || url == "about:blank" {
        return false;
    }
    let t = if title.trim().is_empty() {
        url
    } else {
        title.trim()
    };
    let f = folder.trim();
    let ts = if created_at > 0 { created_at } else { now_secs() };
    let existing: Option<(String, String)> = conn
        .query_row(
            "SELECT title, folder FROM bookmarks WHERE url = ?1",
            params![url],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .ok();
    match existing {
        None => {
            let on_bar = if f.is_empty() { 1 } else { 0 };
            conn.execute(
                "INSERT INTO bookmarks (url, title, folder, on_bar, pos, created_at)
                 VALUES (?1, ?2, ?3, ?4, 0, ?5)",
                params![url, t, f, on_bar, ts],
            )
            .is_ok()
        }
        Some((cur_title, cur_folder)) => {
            if cur_title == t && cur_folder == f {
                return false;
            }
            conn.execute(
                "UPDATE bookmarks SET title = ?1, folder = ?2 WHERE url = ?3",
                params![t, f, url],
            )
            .map(|n| n > 0)
            .unwrap_or(false)
        }
    }
}

pub fn bookmarks_sync_apply_at(
    path: &Path,
    upserts: &[(String, String, String, i64)],
    removes: &[String],
) -> usize {
    if upserts.is_empty() && removes.is_empty() {
        return 0;
    }
    let Ok(mut conn) = open_db_at(path) else {
        return 0;
    };
    let Ok(tx) = conn.transaction() else {
        return 0;
    };
    let mut changed = 0usize;
    for (url, title, folder, created_at) in upserts {
        if bookmarks_sync_upsert_in(&tx, url, title, folder, *created_at) {
            changed += 1;
        }
    }
    for url in removes {
        if let Ok(n) = tx.execute("DELETE FROM bookmarks WHERE url = ?1", params![url]) {
            changed += n;
        }
    }
    let _ = tx.commit();
    changed
}

pub fn open_db() -> rusqlite::Result<Connection> {
    static INIT: OnceLock<()> = OnceLock::new();
    let dir = data_dir();
    let _ = std::fs::create_dir_all(&dir);
    let conn = Connection::open(db_path())?;
    let _ = conn.busy_timeout(Duration::from_secs(3));
    let _ = conn.execute_batch(
        "PRAGMA journal_mode=WAL;
         PRAGMA synchronous=NORMAL;
         PRAGMA temp_store=MEMORY;
         PRAGMA cache_size=-8000;",
    );
    INIT.get_or_init(|| {
        if init_schema(&conn).is_ok() {
            migrate_legacy_json(&conn, &dir);
        }
    });
    Ok(conn)
}

static DB_CONN: OnceLock<std::sync::Mutex<Option<Connection>>> = OnceLock::new();

fn with_db<F, R>(f: F) -> rusqlite::Result<R>
where
    F: FnOnce(&Connection) -> R,
{
    let slot = DB_CONN.get_or_init(|| std::sync::Mutex::new(None));
    let mut guard = slot.lock().unwrap_or_else(|e| e.into_inner());
    if guard.is_none() {
        *guard = Some(open_db()?);
    }
    Ok(f(guard.as_ref().unwrap()))
}

pub fn close_db() {
    if let Some(slot) = DB_CONN.get() {
        if let Ok(mut guard) = slot.lock() {
            if let Some(conn) = guard.take() {
                let _ = conn.execute_batch("PRAGMA wal_checkpoint(PASSIVE);");
                drop(conn);
            }
        }
    }
}

// ---------- History ----------

pub fn history_record_in(conn: &Connection, url: &str, title: &str, host: &str, ts: i64) {
    if url.is_empty() || url == "about:blank" {
        return;
    }
    let title = title.trim();
    let _ = conn.execute(
        "INSERT INTO history (url, title, host, visit_count, last_visit)
         VALUES (?1, ?2, ?3, 1, ?4)
         ON CONFLICT(url) DO UPDATE SET
           title = CASE WHEN excluded.title != '' THEN excluded.title ELSE history.title END,
           host = CASE WHEN excluded.host != '' THEN excluded.host ELSE history.host END,
           visit_count = history.visit_count + 1,
           last_visit = MAX(history.last_visit, excluded.last_visit)",
        params![url, title, host, ts],
    );
}

pub fn history_record(url: &str, title: &str, host: &str) {
    let _ = with_db(|conn| history_record_in(conn, url, title, host, now_secs()));
}

pub fn history_page_in(conn: &Connection, query: &str, page: usize, limit: usize) -> Value {
    let limit = limit.clamp(1, 200);
    let tokens: Vec<String> = query.split_whitespace().map(|t| t.to_lowercase()).collect();
    let mut where_sql = String::new();
    let mut binds: Vec<String> = Vec::new();
    if !tokens.is_empty() {
        where_sql.push_str(" WHERE ");
        for (i, t) in tokens.iter().enumerate() {
            if i > 0 {
                where_sql.push_str(" AND ");
            }
            where_sql.push_str("(LOWER(title) LIKE ? ESCAPE '\\' OR LOWER(url) LIKE ? ESCAPE '\\')");
            let esc = t.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_");
            let pat = format!("%{esc}%");
            binds.push(pat.clone());
            binds.push(pat);
        }
    }
    let count_sql = format!("SELECT COUNT(*) FROM history{where_sql}");
    let total: i64 = conn
        .query_row(&count_sql, rusqlite::params_from_iter(binds.iter()), |r| r.get(0))
        .unwrap_or(0);
    let offset = page.saturating_mul(limit) as i64;
    let row_sql = format!(
        "SELECT url, title, last_visit, visit_count FROM history{where_sql}
         ORDER BY last_visit DESC LIMIT {limit} OFFSET {offset}"
    );
    let mut items = Vec::new();
    if let Ok(mut stmt) = conn.prepare(&row_sql) {
        if let Ok(rows) = stmt.query_map(rusqlite::params_from_iter(binds.iter()), |r| {
            Ok(json!({
                "url": r.get::<_, String>(0)?,
                "title": r.get::<_, String>(1)?,
                "ts": r.get::<_, i64>(2)?,
                "visits": r.get::<_, i64>(3)?,
            }))
        }) {
            for r in rows.flatten() {
                items.push(r);
            }
        }
    }
    json!({ "page": page, "limit": limit, "total": total.max(0), "items": items })
}

pub fn history_page(query: &str, page: usize, limit: usize) -> Value {
    with_db(|conn| history_page_in(conn, query, page, limit))
        .unwrap_or_else(|_| json!({ "page": page, "limit": limit, "total": 0, "items": [] }))
}

pub fn history_remove_in(conn: &Connection, urls: &[String]) -> usize {
    let mut removed = 0usize;
    for u in urls {
        if let Ok(n) = conn.execute("DELETE FROM history WHERE url = ?1", params![u]) {
            removed += n;
        }
    }
    removed
}

pub fn history_remove(urls: &[String]) -> usize {
    with_db(|c| history_remove_in(c, urls)).unwrap_or(0)
}

pub fn history_clear_in(conn: &Connection, since_ts: Option<i64>) {
    match since_ts {
        Some(ts) => {
            let _ = conn.execute("DELETE FROM history WHERE last_visit >= ?1", params![ts]);
        }
        None => {
            let _ = conn.execute("DELETE FROM history", []);
        }
    }
}

pub fn history_clear(since_ts: Option<i64>) {
    let _ = with_db(|conn| history_clear_in(conn, since_ts));
}

pub fn history_top_sites_in(conn: &Connection, limit: usize) -> Value {
    let limit = limit.clamp(1, 24);
    let fetch = (limit * 4) as i64;
    let mut seen: HashSet<String> = HashSet::new();
    let mut out: Vec<Value> = Vec::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT url, title, host, visit_count, last_visit FROM history
         WHERE url != '' AND url != 'about:blank'
         ORDER BY visit_count DESC, last_visit DESC
         LIMIT ?1",
    ) {
        if let Ok(rows) = stmt.query_map(params![fetch], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, i64>(3)?,
            ))
        }) {
            for row in rows.flatten() {
                let (url, title, host, visits) = row;
                let norm_host = if host.trim().is_empty() {
                    crate::url_host(&url)
                } else {
                    host.trim().to_string()
                }
                .to_lowercase()
                .trim_start_matches("www.")
                .to_string();
                let key = if norm_host.is_empty() {
                    url.to_lowercase()
                } else {
                    norm_host.clone()
                };
                if !seen.insert(key) {
                    continue;
                }
                out.push(json!({
                    "url": url,
                    "title": title,
                    "host": norm_host,
                    "visits": visits,
                }));
                if out.len() >= limit {
                    break;
                }
            }
        }
    }
    Value::Array(out)
}

pub fn history_top_sites(limit: usize) -> Value {
    with_db(|conn| history_top_sites_in(conn, limit)).unwrap_or_else(|_| json!([]))
}

// ---------- General Form Autofill Profiles ----------

pub fn autofill_list_in(conn: &Connection) -> Vec<Value> {
    let mut out = Vec::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT id, label, full_name, email, phone, organization, street, city, state, postal_code, country, updated_at
         FROM autofill_profiles ORDER BY updated_at DESC, id DESC",
    ) {
        if let Ok(rows) = stmt.query_map([], |r| {
            Ok(json!({
                "id": r.get::<_, i64>(0)?,
                "label": r.get::<_, String>(1)?,
                "fullName": r.get::<_, String>(2)?,
                "email": r.get::<_, String>(3)?,
                "phone": r.get::<_, String>(4)?,
                "organization": r.get::<_, String>(5)?,
                "street": r.get::<_, String>(6)?,
                "city": r.get::<_, String>(7)?,
                "state": r.get::<_, String>(8)?,
                "postalCode": r.get::<_, String>(9)?,
                "country": r.get::<_, String>(10)?,
                "updatedAt": r.get::<_, i64>(11)?,
            }))
        }) {
            for row in rows.flatten() {
                out.push(row);
            }
        }
    }
    out
}

pub fn autofill_list() -> Vec<Value> {
    with_db(|conn| autofill_list_in(conn)).unwrap_or_default()
}

pub fn autofill_upsert_in(conn: &Connection, item: &Value) -> i64 {
    let id = item["id"].as_i64().unwrap_or(0);
    let label = item["label"].as_str().unwrap_or("").trim();
    let full_name = item["fullName"].as_str().unwrap_or("").trim();
    let email = item["email"].as_str().unwrap_or("").trim();
    let phone = item["phone"].as_str().unwrap_or("").trim();
    let organization = item["organization"].as_str().unwrap_or("").trim();
    let street = item["street"].as_str().unwrap_or("").trim();
    let city = item["city"].as_str().unwrap_or("").trim();
    let state = item["state"].as_str().unwrap_or("").trim();
    let postal_code = item["postalCode"].as_str().unwrap_or("").trim();
    let country = item["country"].as_str().unwrap_or("").trim();
    let ts = now_secs();
    if id > 0 {
        let updated = conn
            .execute(
                "UPDATE autofill_profiles SET label=?1, full_name=?2, email=?3, phone=?4, organization=?5,
                 street=?6, city=?7, state=?8, postal_code=?9, country=?10, updated_at=?11 WHERE id=?12",
                params![label, full_name, email, phone, organization, street, city, state, postal_code, country, ts, id],
            )
            .unwrap_or(0);
        if updated > 0 {
            return id;
        }
    }
    let _ = conn.execute(
        "INSERT INTO autofill_profiles (label, full_name, email, phone, organization, street, city, state, postal_code, country, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![label, full_name, email, phone, organization, street, city, state, postal_code, country, ts],
    );
    conn.last_insert_rowid()
}

pub fn autofill_upsert(item: &Value) -> i64 {
    with_db(|conn| autofill_upsert_in(conn, item)).unwrap_or(0)
}

pub fn autofill_delete_in(conn: &Connection, id: i64) -> bool {
    conn.execute("DELETE FROM autofill_profiles WHERE id = ?1", params![id])
        .map(|n| n > 0)
        .unwrap_or(false)
}

pub fn autofill_delete(id: i64) -> bool {
    with_db(|conn| autofill_delete_in(conn, id)).unwrap_or(false)
}

// ---------- Bookmarks ----------

pub fn bookmarks_list_in(conn: &Connection) -> Value {
    let mut items = Vec::new();
    let mut folders = BTreeSet::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT id, url, title, folder, on_bar, created_at
         FROM bookmarks ORDER BY folder ASC, pos ASC, created_at DESC",
    ) {
        if let Ok(rows) = stmt.query_map([], |r| {
            let folder: String = r.get(3)?;
            Ok((
                json!({
                    "id": r.get::<_, i64>(0)?,
                    "url": r.get::<_, String>(1)?,
                    "title": r.get::<_, String>(2)?,
                    "folder": folder,
                    "on_bar": r.get::<_, i64>(4)? != 0,
                    "ts": r.get::<_, i64>(5)?,
                }),
                folder,
            ))
        }) {
            for row in rows.flatten() {
                if !row.1.is_empty() {
                    folders.insert(row.1);
                }
                items.push(row.0);
            }
        }
    }
    let folder_list: Vec<String> = folders.into_iter().collect();
    json!({ "items": items, "folders": folder_list })
}

pub fn bookmarks_list() -> Value {
    with_db(|conn| bookmarks_list_in(conn))
        .unwrap_or_else(|_| json!({ "items": [], "folders": [] }))
}

pub fn bookmarks_contains_in(conn: &Connection, url: &str) -> bool {
    conn.query_row("SELECT 1 FROM bookmarks WHERE url = ?1 LIMIT 1", params![url], |_| Ok(()))
        .is_ok()
}

pub fn bookmarks_contains(url: &str) -> bool {
    if url.is_empty() || url == "about:blank" {
        return false;
    }
    with_db(|c| bookmarks_contains_in(c, url)).unwrap_or(false)
}

pub fn bookmarks_toggle_in(conn: &Connection, url: &str, title: &str) -> bool {
    if url.is_empty() || url == "about:blank" {
        return false;
    }
    if bookmarks_contains_in(conn, url) {
        let _ = conn.execute("DELETE FROM bookmarks WHERE url = ?1", params![url]);
        false
    } else {
        let t = if title.trim().is_empty() { url } else { title.trim() };
        let _ = conn.execute(
            "INSERT INTO bookmarks (url, title, folder, on_bar, pos, created_at)
             VALUES (?1, ?2, '', 1, 0, ?3)",
            params![url, t, now_secs()],
        );
        true
    }
}

pub fn bookmarks_toggle(url: &str, title: &str) -> bool {
    with_db(|c| bookmarks_toggle_in(c, url, title)).unwrap_or(false)
}

pub fn bookmarks_upsert_in(conn: &Connection, url: &str, title: &str, folder: &str, on_bar: bool) -> bool {
    let url = url.trim();
    if url.is_empty() || url == "about:blank" {
        return false;
    }
    let t = if title.trim().is_empty() { url } else { title.trim() };
    let folder = folder.trim();
    conn.execute(
        "INSERT INTO bookmarks (url, title, folder, on_bar, pos, created_at)
         VALUES (?1, ?2, ?3, ?4, 0, ?5)
         ON CONFLICT(url) DO UPDATE SET
           title = excluded.title,
           folder = excluded.folder,
           on_bar = excluded.on_bar",
        params![url, t, folder, if on_bar { 1 } else { 0 }, now_secs()],
    )
    .is_ok()
}

pub fn bookmarks_upsert(url: &str, title: &str, folder: &str, on_bar: bool) -> bool {
    with_db(|c| bookmarks_upsert_in(c, url, title, folder, on_bar)).unwrap_or(false)
}

pub fn bookmarks_update_in(conn: &Connection, id: i64, title: &str, url: &str, folder: &str, on_bar: bool) -> bool {
    let url = url.trim();
    if url.is_empty() || url == "about:blank" {
        return false;
    }
    let t = if title.trim().is_empty() { url } else { title.trim() };
    let folder = folder.trim();
    conn.execute(
        "UPDATE bookmarks SET title = ?1, url = ?2, folder = ?3, on_bar = ?4 WHERE id = ?5",
        params![t, url, folder, if on_bar { 1 } else { 0 }, id],
    )
    .map(|n| n > 0)
    .unwrap_or(false)
}

pub fn bookmarks_update(id: i64, title: &str, url: &str, folder: &str, on_bar: bool) -> bool {
    with_db(|c| bookmarks_update_in(c, id, title, url, folder, on_bar)).unwrap_or(false)
}

pub fn bookmarks_remove_url(url: &str) -> bool {
    with_db(|c| {
        c.execute("DELETE FROM bookmarks WHERE url = ?1", params![url])
            .map(|n| n > 0)
            .unwrap_or(false)
    })
    .unwrap_or(false)
}

pub fn bookmarks_remove_id(id: i64) -> bool {
    with_db(|c| {
        c.execute("DELETE FROM bookmarks WHERE id = ?1", params![id])
            .map(|n| n > 0)
            .unwrap_or(false)
    })
    .unwrap_or(false)
}

// ---------- Persistent Permissions ----------

pub fn perm_get_in(conn: &Connection, host: &str, kind: &str) -> Option<bool> {
    conn.query_row(
        "SELECT allow FROM permissions WHERE host = ?1 AND kind = ?2",
        params![host, kind],
        |r| Ok(r.get::<_, i64>(0)? != 0),
    )
    .ok()
}

pub fn perm_get(host: &str, kind: &str) -> Option<bool> {
    with_db(|c| perm_get_in(c, host, kind)).ok().flatten()
}

pub fn perm_set_in(conn: &Connection, host: &str, kind: &str, allow: bool) {
    if host.is_empty() || kind.is_empty() {
        return;
    }
    let _ = conn.execute(
        "INSERT INTO permissions (host, kind, allow, updated_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(host, kind) DO UPDATE SET allow = excluded.allow, updated_at = excluded.updated_at",
        params![host, kind, if allow { 1 } else { 0 }, now_secs()],
    );
}

pub fn perm_set(host: &str, kind: &str, allow: bool) {
    let _ = with_db(|conn| perm_set_in(conn, host, kind, allow));
}

pub fn perm_list_in(conn: &Connection) -> Vec<Value> {
    let mut out = Vec::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT host, kind, allow, updated_at FROM permissions ORDER BY host ASC, kind ASC",
    ) {
        if let Ok(rows) = stmt.query_map([], |r| {
            Ok(json!({
                "host": r.get::<_, String>(0)?,
                "kind": r.get::<_, String>(1)?,
                "allow": r.get::<_, i64>(2)? != 0,
                "ts": r.get::<_, i64>(3)?,
            }))
        }) {
            for r in rows.flatten() {
                out.push(r);
            }
        }
    }
    out
}

pub fn perm_list() -> Vec<Value> {
    with_db(|c| perm_list_in(c)).unwrap_or_default()
}

pub fn perm_delete_in(conn: &Connection, host: &str, kind: &str) -> bool {
    conn.execute("DELETE FROM permissions WHERE host = ?1 AND kind = ?2", params![host, kind])
        .map(|n| n > 0)
        .unwrap_or(false)
}

pub fn perm_delete(host: &str, kind: &str) -> bool {
    with_db(|c| perm_delete_in(c, host, kind)).unwrap_or(false)
}

pub fn perm_list_for_host_in(conn: &Connection, host: &str) -> Vec<Value> {
    let mut out = Vec::new();
    let h = host.trim().to_ascii_lowercase();
    if h.is_empty() {
        return out;
    }
    if let Ok(mut stmt) = conn.prepare(
        "SELECT host, kind, allow, updated_at FROM permissions WHERE host = ?1 ORDER BY kind ASC",
    ) {
        if let Ok(rows) = stmt.query_map(params![h], |r| {
            Ok(json!({
                "host": r.get::<_, String>(0)?,
                "kind": r.get::<_, String>(1)?,
                "allow": r.get::<_, i64>(2)? != 0,
                "ts": r.get::<_, i64>(3)?,
            }))
        }) {
            for r in rows.flatten() {
                out.push(r);
            }
        }
    }
    out
}

pub fn perm_list_for_host(host: &str) -> Vec<Value> {
    with_db(|c| perm_list_for_host_in(c, host)).unwrap_or_default()
}

pub fn perm_delete_host_in(conn: &Connection, host: &str) -> usize {
    let h = host.trim().to_ascii_lowercase();
    if h.is_empty() {
        return 0;
    }
    conn.execute("DELETE FROM permissions WHERE host = ?1", params![h])
        .unwrap_or(0)
}

pub fn perm_delete_host(host: &str) -> usize {
    with_db(|c| perm_delete_host_in(c, host)).unwrap_or(0)
}

// ---------- Certificate Exceptions ----------

pub fn cert_exception_get_in(conn: &Connection, host: &str) -> Option<Value> {
    let h = host.trim().to_ascii_lowercase();
    if h.is_empty() {
        return None;
    }
    conn.query_row(
        "SELECT host, sha256, error_type, error_desc, subject_cn, issuer_cn, not_after, pem, created_at
         FROM cert_exceptions WHERE host = ?1",
        params![h],
        |r| {
            Ok(json!({
                "host": r.get::<_, String>(0)?,
                "sha256": r.get::<_, String>(1)?,
                "errorType": r.get::<_, i32>(2)?,
                "errorDesc": r.get::<_, String>(3)?,
                "subjectCn": r.get::<_, String>(4)?,
                "issuerCn": r.get::<_, String>(5)?,
                "notAfter": r.get::<_, String>(6)?,
                "pem": r.get::<_, String>(7)?,
                "createdAt": r.get::<_, i64>(8)?,
            }))
        },
    )
    .ok()
}

pub fn cert_exception_get(host: &str) -> Option<Value> {
    with_db(|c| cert_exception_get_in(c, host)).ok().flatten()
}

pub fn cert_exception_matches_in(conn: &Connection, host: &str, sha256: &str) -> bool {
    let h = host.trim().to_ascii_lowercase();
    let fp = sha256.trim();
    if h.is_empty() || fp.is_empty() {
        return false;
    }
    conn.query_row(
        "SELECT sha256 FROM cert_exceptions WHERE host = ?1",
        params![h],
        |r| r.get::<_, String>(0),
    )
    .map(|saved| saved.eq_ignore_ascii_case(fp))
    .unwrap_or(false)
}

pub fn cert_exception_matches(host: &str, sha256: &str) -> bool {
    with_db(|c| cert_exception_matches_in(c, host, sha256)).unwrap_or(false)
}

#[allow(clippy::too_many_arguments)]
pub fn cert_exception_set_in(
    conn: &Connection,
    host: &str,
    sha256: &str,
    error_type: i32,
    error_desc: &str,
    subject_cn: &str,
    issuer_cn: &str,
    not_after: &str,
    pem: &str,
) {
    let h = host.trim().to_ascii_lowercase();
    let fp = sha256.trim().to_ascii_uppercase();
    if h.is_empty() || fp.is_empty() {
        return;
    }
    let _ = conn.execute(
        "INSERT INTO cert_exceptions (host, sha256, error_type, error_desc, subject_cn, issuer_cn, not_after, pem, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(host) DO UPDATE SET
            sha256 = excluded.sha256,
            error_type = excluded.error_type,
            error_desc = excluded.error_desc,
            subject_cn = excluded.subject_cn,
            issuer_cn = excluded.issuer_cn,
            not_after = excluded.not_after,
            pem = excluded.pem,
            created_at = excluded.created_at",
        params![h, fp, error_type, error_desc, subject_cn, issuer_cn, not_after, pem, now_secs()],
    );
}

#[allow(clippy::too_many_arguments)]
pub fn cert_exception_set(
    host: &str,
    sha256: &str,
    error_type: i32,
    error_desc: &str,
    subject_cn: &str,
    issuer_cn: &str,
    not_after: &str,
    pem: &str,
) {
    let _ = with_db(|c| {
        cert_exception_set_in(c, host, sha256, error_type, error_desc, subject_cn, issuer_cn, not_after, pem)
    });
}

pub fn cert_exception_list_in(conn: &Connection) -> Vec<Value> {
    let mut out = Vec::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT host, sha256, error_type, error_desc, subject_cn, issuer_cn, not_after, pem, created_at
         FROM cert_exceptions ORDER BY host ASC",
    ) {
        if let Ok(rows) = stmt.query_map([], |r| {
            Ok(json!({
                "host": r.get::<_, String>(0)?,
                "sha256": r.get::<_, String>(1)?,
                "errorType": r.get::<_, i32>(2)?,
                "errorDesc": r.get::<_, String>(3)?,
                "subjectCn": r.get::<_, String>(4)?,
                "issuerCn": r.get::<_, String>(5)?,
                "notAfter": r.get::<_, String>(6)?,
                "pem": r.get::<_, String>(7)?,
                "createdAt": r.get::<_, i64>(8)?,
            }))
        }) {
            for r in rows.flatten() {
                out.push(r);
            }
        }
    }
    out
}

pub fn cert_exception_list() -> Vec<Value> {
    with_db(|c| cert_exception_list_in(c)).unwrap_or_default()
}

pub fn cert_exception_delete_in(conn: &Connection, host: &str) -> bool {
    let h = host.trim().to_ascii_lowercase();
    if h.is_empty() {
        return false;
    }
    conn.execute("DELETE FROM cert_exceptions WHERE host = ?1", params![h])
        .map(|n| n > 0)
        .unwrap_or(false)
}

pub fn cert_exception_delete(host: &str) -> bool {
    with_db(|c| cert_exception_delete_in(c, host)).unwrap_or(false)
}

// ---------- Custom Trusted CA Certificates ----------

#[allow(clippy::too_many_arguments)]
pub fn custom_ca_add_in(
    conn: &Connection,
    sha256: &str,
    subject_cn: &str,
    subject_org: &str,
    issuer_cn: &str,
    not_before: &str,
    not_after: &str,
    pem: &str,
) {
    let fp = sha256.trim().to_ascii_uppercase();
    if fp.is_empty() || pem.trim().is_empty() {
        return;
    }
    let _ = conn.execute(
        "INSERT INTO custom_cas (sha256, subject_cn, subject_org, issuer_cn, not_before, not_after, pem, added_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(sha256) DO UPDATE SET
            subject_cn = excluded.subject_cn,
            subject_org = excluded.subject_org,
            issuer_cn = excluded.issuer_cn,
            not_before = excluded.not_before,
            not_after = excluded.not_after,
            pem = excluded.pem,
            added_at = excluded.added_at",
        params![fp, subject_cn, subject_org, issuer_cn, not_before, not_after, pem, now_secs()],
    );
}

#[allow(clippy::too_many_arguments)]
pub fn custom_ca_add(
    sha256: &str,
    subject_cn: &str,
    subject_org: &str,
    issuer_cn: &str,
    not_before: &str,
    not_after: &str,
    pem: &str,
) {
    let _ = with_db(|c| {
        custom_ca_add_in(c, sha256, subject_cn, subject_org, issuer_cn, not_before, not_after, pem)
    });
}

pub fn custom_ca_list_in(conn: &Connection) -> Vec<Value> {
    let mut out = Vec::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT sha256, subject_cn, subject_org, issuer_cn, not_before, not_after, pem, added_at
         FROM custom_cas ORDER BY subject_cn ASC, added_at DESC",
    ) {
        if let Ok(rows) = stmt.query_map([], |r| {
            Ok(json!({
                "sha256": r.get::<_, String>(0)?,
                "subjectCn": r.get::<_, String>(1)?,
                "subjectOrg": r.get::<_, String>(2)?,
                "issuerCn": r.get::<_, String>(3)?,
                "notBefore": r.get::<_, String>(4)?,
                "notAfter": r.get::<_, String>(5)?,
                "pem": r.get::<_, String>(6)?,
                "addedAt": r.get::<_, i64>(7)?,
            }))
        }) {
            for r in rows.flatten() {
                out.push(r);
            }
        }
    }
    out
}

pub fn custom_ca_list() -> Vec<Value> {
    with_db(|c| custom_ca_list_in(c)).unwrap_or_default()
}

pub fn custom_ca_pems_in(conn: &Connection) -> Vec<String> {
    let mut out = Vec::new();
    if let Ok(mut stmt) = conn.prepare("SELECT pem FROM custom_cas ORDER BY added_at ASC") {
        if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
            for r in rows.flatten() {
                out.push(r);
            }
        }
    }
    out
}

pub fn custom_ca_pems() -> Vec<String> {
    with_db(|c| custom_ca_pems_in(c)).unwrap_or_default()
}

pub fn custom_ca_delete_in(conn: &Connection, sha256: &str) -> bool {
    let fp = sha256.trim().to_ascii_uppercase();
    if fp.is_empty() {
        return false;
    }
    conn.execute("DELETE FROM custom_cas WHERE sha256 = ?1", params![fp])
        .map(|n| n > 0)
        .unwrap_or(false)
}

pub fn custom_ca_delete(sha256: &str) -> bool {
    with_db(|c| custom_ca_delete_in(c, sha256)).unwrap_or(false)
}

// ---------- Rich Omnibox ----------

pub fn omnibox_suggest_in(
    conn: &Connection,
    query: &str,
    open_tabs: &[(u64, String, String)],
    limit: usize,
) -> Vec<Value> {
    let limit = limit.clamp(1, 30);
    let tokens: Vec<String> = query.split_whitespace().map(|t| t.to_lowercase()).collect();
    let ql = query.trim().to_lowercase();
    let mut out = Vec::new();
    let mut seen_urls: HashSet<String> = HashSet::new();

    if !tokens.is_empty() {
        // 1. Open tabs (Switch to tab)
        for (tab_id, url, title) in open_tabs {
            if url.is_empty() || url == "about:blank" {
                continue;
            }
            let hay = format!("{} {}", title, url).to_lowercase();
            if tokens.iter().all(|t| hay.contains(t)) {
                out.push(json!({
                    "kind": "tab",
                    "tabId": tab_id,
                    "url": url,
                    "title": if title.is_empty() { url.as_str() } else { title.as_str() },
                }));
                if out.len() >= limit {
                    return out;
                }
            }
        }

        // 2. Bookmarks
        if let Ok(mut stmt) = conn.prepare(
            "SELECT url, title, folder FROM bookmarks ORDER BY on_bar DESC, created_at DESC",
        ) {
            if let Ok(rows) = stmt.query_map([], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))
            }) {
                for (url, title, folder) in rows.flatten() {
                    let hay = format!("{} {} {}", title, url, folder).to_lowercase();
                    if tokens.iter().all(|t| hay.contains(t)) && seen_urls.insert(url.clone()) {
                        out.push(json!({
                            "kind": "bookmark",
                            "url": url,
                            "title": title,
                            "folder": folder,
                        }));
                        if out.len() >= limit {
                            return out;
                        }
                    }
                }
            }
        }
    }

    // 3. History (prefix ranked first when query is non-empty, then visits & recency)
    let mut hist_candidates: Vec<(bool, i64, i64, String, String)> = Vec::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT url, title, visit_count, last_visit FROM history ORDER BY last_visit DESC LIMIT 500",
    ) {
        if let Ok(rows) = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, i64>(3)?,
            ))
        }) {
            for (url, title, visits, ts) in rows.flatten() {
                if seen_urls.contains(&url) {
                    continue;
                }
                if tokens.is_empty() {
                    hist_candidates.push((true, visits, ts, url, title));
                } else {
                    let hay = format!("{} {}", title, url).to_lowercase();
                    if !tokens.iter().all(|t| hay.contains(t)) {
                        continue;
                    }
                    let ul = url.to_lowercase();
                    let stripped = ul
                        .strip_prefix("https://")
                        .or_else(|| ul.strip_prefix("http://"))
                        .unwrap_or(&ul);
                    let bare = stripped.strip_prefix("www.").unwrap_or(stripped);
                    let is_prefix = ul.starts_with(&ql)
                        || stripped.starts_with(&ql)
                        || bare.starts_with(&ql)
                        || title.to_lowercase().starts_with(&ql);
                    hist_candidates.push((is_prefix, visits, ts, url, title));
                }
            }
        }
    }
    hist_candidates.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.cmp(&a.1)).then(b.2.cmp(&a.2)));
    for (_, _, _, url, title) in hist_candidates {
        if seen_urls.insert(url.clone()) {
            out.push(json!({ "kind": "history", "url": url, "title": title }));
            if out.len() >= limit {
                break;
            }
        }
    }
    out
}

pub fn omnibox_suggest(query: &str, open_tabs: &[(u64, String, String)], limit: usize) -> Vec<Value> {
    with_db(|conn| omnibox_suggest_in(conn, query, open_tabs, limit)).unwrap_or_default()
}

// ---------- Live Search Suggestions ----------

/// URL پیشنهادگرِ موتور جستجو؛ برای موتورهای بدون نقطهٔ پایانی پایدار → None.
pub fn suggest_url(engine: &str, query: &str, hl: &str) -> Option<String> {
    let enc = crate::launcher::percent_encode(query.trim());
    let hl_clean: String = hl
        .trim()
        .to_ascii_lowercase()
        .chars()
        .filter(|c| c.is_ascii_lowercase())
        .collect();
    let hl_clean = if hl_clean.is_empty() { "en".to_string() } else { hl_clean };
    match engine {
        "google" => Some(format!(
            "https://suggestqueries.google.com/complete/search?client=firefox&hl={hl_clean}&q={enc}"
        )),
        "duckduckgo" => Some(format!("https://duckduckgo.com/ac/?type=list&q={enc}")),
        "brave" => Some(format!("https://search.brave.com/api/suggest?source=web&q={enc}")),
        _ => None,
    }
}

/// بدنهٔ JSON پیشنهادگر (شکل `[query, ["a","b",...], ...]`) → رشته‌های پیشنهاد.
pub fn parse_suggestions(body: &str) -> Vec<String> {
    let Ok(v) = serde_json::from_str::<Value>(body) else {
        return Vec::new();
    };
    let Some(arr) = v.get(1).and_then(|x| x.as_array()) else {
        return Vec::new();
    };
    let mut out: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for item in arr {
        let Some(s) = item.as_str() else { continue };
        let t = s.trim();
        if t.is_empty() {
            continue;
        }
        if !seen.insert(t.to_lowercase()) {
            continue;
        }
        out.push(t.to_string());
        if out.len() >= 10 {
            break;
        }
    }
    out
}

/// واکشی زنده با ureq؛ هر خطایی (شبکه/تایم‌اوت/پارس) → vec![]؛ هرگز panic نمی‌کند و بیش از ~۳ ثانیه معطل نمی‌ماند.
fn fetch_suggest_once(url: &str, proxy: Option<&str>) -> Option<Vec<String>> {
    let mut cfg = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(3)));
    if let Some(p) = proxy {
        let proxy = ureq::Proxy::new(p).ok()?;
        cfg = cfg.proxy(Some(proxy));
    }
    let agent = cfg.build().new_agent();
    let mut resp = agent
        .get(url)
        .header("User-Agent", "Mozilla/5.0 (X11; Linux x86_64)")
        .call()
        .ok()?;
    let body = resp.body_mut().read_to_string().ok()?;
    Some(parse_suggestions(&body))
}

pub fn remote_suggest(engine: &str, query: &str, hl: &str, proxy: Option<&str>) -> Vec<String> {
    if query.trim().is_empty() {
        return Vec::new();
    }
    let Some(url) = suggest_url(engine, query, hl).or_else(|| suggest_url("google", query, hl)) else {
        return Vec::new();
    };
    if let Some(list) = fetch_suggest_once(&url, proxy) {
        return list;
    }
    if proxy.is_some() {
        if let Some(list) = fetch_suggest_once(&url, None) {
            return list;
        }
    }
    Vec::new()
}

// ---------- Importers & Exporters ----------

pub fn discover_import_sources() -> Vec<Value> {
    let home = std::env::var("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("."));
    let mut out = Vec::new();

    // Firefox profiles
    let ff_dir = home.join(".mozilla/firefox");
    if let Ok(rd) = std::fs::read_dir(&ff_dir) {
        let mut entries: Vec<_> = rd.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let p = e.path().join("places.sqlite");
            if p.is_file() {
                let name = e.file_name().to_string_lossy().into_owned();
                out.push(json!({
                    "id": format!("firefox:{}", p.display()),
                    "browser": "Firefox",
                    "label": format!("Firefox ({name})"),
                    "path": p.to_string_lossy(),
                }));
            }
        }
    }

    // Chromium-family profiles
    for (browser, base) in [
        ("Chrome", home.join(".config/google-chrome")),
        ("Chromium", home.join(".config/chromium")),
        ("Brave", home.join(".config/BraveSoftware/Brave-Browser")),
    ] {
        let Ok(rd) = std::fs::read_dir(&base) else { continue; };
        let mut entries: Vec<_> = rd.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let dir = e.path();
            let bm = dir.join("Bookmarks");
            if !bm.is_file() {
                continue;
            }
            let fallback = e.file_name().to_string_lossy().into_owned();
            let display = std::fs::read_to_string(dir.join("Preferences"))
                .ok()
                .and_then(|s| serde_json::from_str::<Value>(&s).ok())
                .and_then(|v| v["profile"]["name"].as_str().map(String::from))
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(fallback);
            out.push(json!({
                "id": format!("chromium:{}", bm.display()),
                "browser": browser,
                "label": format!("{browser} ({display})"),
                "path": bm.to_string_lossy(),
            }));
        }
    }
    out
}

fn walk_chrome_node(node: &Value, folder: &str, on_bar: bool, out: &mut Vec<(String, String, String, bool)>) {
    match node["type"].as_str() {
        Some("url") => {
            let url = node["url"].as_str().unwrap_or("").trim();
            if url.starts_with("http://") || url.starts_with("https://") {
                let title = node["name"].as_str().unwrap_or("").trim();
                out.push((url.to_string(), title.to_string(), folder.to_string(), on_bar));
            }
        }
        Some("folder") => {
            let name = node["name"].as_str().unwrap_or("").trim();
            let next_folder = if folder.is_empty() { name.to_string() } else if name.is_empty() { folder.to_string() } else { format!("{folder}/{name}") };
            if let Some(children) = node["children"].as_array() {
                for ch in children {
                    walk_chrome_node(ch, &next_folder, on_bar, out);
                }
            }
        }
        _ => {}
    }
}

pub fn parse_chrome_bookmarks_json(raw: &str) -> Vec<(String, String, String, bool)> {
    let Ok(v) = serde_json::from_str::<Value>(raw) else { return Vec::new(); };
    let mut out = Vec::new();
    for (root_key, on_bar) in [("bookmark_bar", true), ("other", false), ("synced", false)] {
        let root = &v["roots"][root_key];
        if let Some(children) = root["children"].as_array() {
            for ch in children {
                walk_chrome_node(ch, "", on_bar, &mut out);
            }
        }
    }
    out
}

pub fn import_firefox_bookmarks_file(places_path: &Path) -> Result<Vec<(String, String, String, bool)>, String> {
    if !places_path.is_file() {
        return Err("places.sqlite not found".into());
    }
    let tmp_dir = std::env::temp_dir().join(format!(
        "hl-ff-import-{}-{}",
        std::process::id(),
        SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)
    ));
    std::fs::create_dir_all(&tmp_dir).map_err(|e| e.to_string())?;
    let dst = tmp_dir.join("places.sqlite");
    std::fs::copy(places_path, &dst).map_err(|e| {
        let _ = std::fs::remove_dir_all(&tmp_dir);
        e.to_string()
    })?;
    for ext in ["places.sqlite-wal", "places.sqlite-shm"] {
        let src_side = places_path.with_file_name(ext);
        if src_side.is_file() {
            let _ = std::fs::copy(&src_side, tmp_dir.join(ext));
        }
    }
    let res = (|| -> Result<Vec<(String, String, String, bool)>, String> {
        let conn = Connection::open_with_flags(
            &dst,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        )
        .map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT p.url, COALESCE(NULLIF(b.title, ''), COALESCE(p.title, '')),
                        COALESCE(parent.title, ''), COALESCE(parent.guid, '')
                 FROM moz_bookmarks b
                 JOIN moz_places p ON p.id = b.fk
                 LEFT JOIN moz_bookmarks parent ON parent.id = b.parent
                 WHERE b.type = 1
                   AND (p.url LIKE 'http://%' OR p.url LIKE 'https://%')",
            )
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                ))
            })
            .map_err(|e| e.to_string())?;
        for row in rows.flatten() {
            let (url, title, parent_title, parent_guid) = row;
            let (folder, on_bar) = match parent_guid.as_str() {
                "toolbar_____" => (String::new(), true),
                "menu________" | "unfiled_____" | "mobile______" | "root________" => (String::new(), false),
                _ => (parent_title.trim().to_string(), false),
            };
            out.push((url, title.trim().to_string(), folder, on_bar));
        }
        Ok(out)
    })();
    let _ = std::fs::remove_dir_all(&tmp_dir);
    res
}

fn unescape_html(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
}

fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn extract_attr(tag: &str, name: &str) -> Option<String> {
    let low = tag.to_lowercase();
    let needle = format!("{name}=");
    let pos = low.find(&needle)?;
    let rest = &tag[pos + needle.len()..];
    if let Some(r) = rest.strip_prefix('"') {
        let end = r.find('"')?;
        Some(unescape_html(&r[..end]))
    } else if let Some(r) = rest.strip_prefix('\'') {
        let end = r.find('\'')?;
        Some(unescape_html(&r[..end]))
    } else {
        let end = rest.find(|c: char| c.is_whitespace() || c == '>').unwrap_or(rest.len());
        Some(unescape_html(&rest[..end]))
    }
}

pub fn parse_html_bookmarks(html: &str) -> Vec<(String, String, String, bool)> {
    let mut out = Vec::new();
    let mut folder_stack: Vec<String> = Vec::new();
    let mut pending_folder: Option<String> = None;

    for raw_line in html.lines() {
        let line = raw_line.trim();
        let low = line.to_lowercase();

        if low.starts_with("<dl") {
            if let Some(f) = pending_folder.take() {
                folder_stack.push(f);
            }
            continue;
        }
        if low.starts_with("</dl") {
            folder_stack.pop();
            continue;
        }
        if let Some(h3_start) = low.find("<h3") {
            if let Some(gt) = line[h3_start..].find('>') {
                let after = &line[h3_start + gt + 1..];
                let end = after.to_lowercase().find("</h3>").unwrap_or(after.len());
                let name = unescape_html(after[..end].trim());
                if !name.is_empty() {
                    pending_folder = Some(name);
                }
            }
            continue;
        }
        if let Some(a_start) = low.find("<a ") {
            if let Some(gt) = line[a_start..].find('>') {
                let tag = &line[a_start..a_start + gt + 1];
                let after = &line[a_start + gt + 1..];
                let end = after.to_lowercase().find("</a>").unwrap_or(after.len());
                if let Some(href) = extract_attr(tag, "href") {
                    if href.starts_with("http://") || href.starts_with("https://") {
                        let title = unescape_html(after[..end].trim());
                        let folder = folder_stack
                            .iter()
                            .filter(|f| {
                                let fl = f.to_lowercase();
                                fl != "bookmarks bar" && fl != "bookmarks toolbar" && fl != "other bookmarks"
                            })
                            .cloned()
                            .collect::<Vec<_>>()
                            .join("/");
                        let on_bar = folder_stack.iter().any(|f| {
                            let fl = f.to_lowercase();
                            fl == "bookmarks bar" || fl == "bookmarks toolbar"
                        }) || folder.is_empty();
                        out.push((href, title, folder, on_bar));
                    }
                }
            }
        }
    }
    out
}

pub fn export_bookmarks_html(items: &[Value]) -> String {
    let mut s = String::from(
        "<!DOCTYPE NETSCAPE-Bookmark-file-1>\n\
         <!-- This is an automatically generated file. -->\n\
         <META HTTP-EQUIV=\"Content-Type\" CONTENT=\"text/html; charset=UTF-8\">\n\
         <TITLE>Bookmarks</TITLE>\n\
         <H1>Bookmarks</H1>\n\
         <DL><p>\n",
    );
    let mut root_items = Vec::new();
    let mut by_folder: std::collections::BTreeMap<String, Vec<&Value>> =
        std::collections::BTreeMap::new();
    for it in items {
        let folder = it["folder"].as_str().unwrap_or("").trim();
        if folder.is_empty() {
            root_items.push(it);
        } else {
            by_folder.entry(folder.to_string()).or_default().push(it);
        }
    }
    for it in root_items {
        let url = escape_html(it["url"].as_str().unwrap_or(""));
        let title = escape_html(it["title"].as_str().unwrap_or(""));
        let ts = it["ts"].as_i64().unwrap_or(0);
        s.push_str(&format!("    <DT><A HREF=\"{url}\" ADD_DATE=\"{ts}\">{title}</A>\n"));
    }
    for (folder, list) in by_folder {
        s.push_str(&format!("    <DT><H3>{}</H3>\n    <DL><p>\n", escape_html(&folder)));
        for it in list {
            let url = escape_html(it["url"].as_str().unwrap_or(""));
            let title = escape_html(it["title"].as_str().unwrap_or(""));
            let ts = it["ts"].as_i64().unwrap_or(0);
            s.push_str(&format!("        <DT><A HREF=\"{url}\" ADD_DATE=\"{ts}\">{title}</A>\n"));
        }
        s.push_str("    </DL><p>\n");
    }
    s.push_str("</DL><p>\n");
    s
}

fn parse_csv_rows(input: &str) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut field = String::new();
    let mut in_quotes = false;
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if in_quotes {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    field.push('"');
                    chars.next();
                } else {
                    in_quotes = false;
                }
            } else {
                field.push(c);
            }
        } else {
            match c {
                '"' if field.is_empty() => in_quotes = true,
                ',' => {
                    row.push(std::mem::take(&mut field));
                }
                '\r' => {
                    if chars.peek() == Some(&'\n') {
                        chars.next();
                    }
                    row.push(std::mem::take(&mut field));
                    if row.iter().any(|x| !x.is_empty()) {
                        rows.push(std::mem::take(&mut row));
                    } else {
                        row.clear();
                    }
                }
                '\n' => {
                    row.push(std::mem::take(&mut field));
                    if row.iter().any(|x| !x.is_empty()) {
                        rows.push(std::mem::take(&mut row));
                    } else {
                        row.clear();
                    }
                }
                _ => field.push(c),
            }
        }
    }
    if !field.is_empty() || !row.is_empty() {
        row.push(field);
        if row.iter().any(|x| !x.is_empty()) {
            rows.push(row);
        }
    }
    rows
}

pub fn parse_passwords_csv(csv: &str) -> Vec<(String, String, String)> {
    let csv = csv.strip_prefix('\u{feff}').unwrap_or(csv);
    let rows = parse_csv_rows(csv);
    if rows.len() < 2 {
        return Vec::new();
    }
    let header: Vec<String> = rows[0].iter().map(|h| h.trim().to_lowercase()).collect();
    let find_col = |names: &[&str]| -> Option<usize> {
        header.iter().position(|h| names.iter().any(|n| h == n))
    };
    let Some(url_i) = find_col(&["url", "origin", "website", "uri", "host", "site"]) else {
        return Vec::new();
    };
    let Some(user_i) = find_col(&["username", "login", "user", "email", "login_username"]) else {
        return Vec::new();
    };
    let Some(pass_i) = find_col(&["password", "pass", "login_password"]) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for r in rows.iter().skip(1) {
        let raw_url = r.get(url_i).map(String::as_str).unwrap_or("").trim();
        let user = r.get(user_i).map(String::as_str).unwrap_or("").trim();
        let pass = r.get(pass_i).map(String::as_str).unwrap_or("");
        if raw_url.is_empty() || pass.is_empty() {
            continue;
        }
        let host = crate::normalize_cred_host(raw_url);
        if !host.is_empty() {
            out.push((host, user.to_string(), pass.to_string()));
        }
    }
    out
}

pub fn import_bookmarks_from_source(source_id: &str) -> Result<usize, String> {
    let items = if let Some(p) = source_id.strip_prefix("firefox:") {
        import_firefox_bookmarks_file(Path::new(p))?
    } else if let Some(p) = source_id.strip_prefix("chromium:") {
        let raw = std::fs::read_to_string(p).map_err(|e| e.to_string())?;
        parse_chrome_bookmarks_json(&raw)
    } else {
        return Err("unknown import source".into());
    };
    with_db(|conn| {
        let mut count = 0usize;
        for (url, title, folder, on_bar) in items {
            if bookmarks_upsert_in(conn, &url, &title, &folder, on_bar) {
                count += 1;
            }
        }
        count
    })
    .map_err(|e| e.to_string())
}

pub fn import_firefox_history_file(places_path: &Path) -> Result<usize, String> {
    if !places_path.is_file() {
        return Err("places.sqlite not found".into());
    }
    let tmp_dir = std::env::temp_dir().join(format!(
        "hl-ff-hist-{}-{}",
        std::process::id(),
        SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)
    ));
    std::fs::create_dir_all(&tmp_dir).map_err(|e| e.to_string())?;
    let dst = tmp_dir.join("places.sqlite");
    std::fs::copy(places_path, &dst).map_err(|e| {
        let _ = std::fs::remove_dir_all(&tmp_dir);
        e.to_string()
    })?;
    for ext in ["places.sqlite-wal", "places.sqlite-shm"] {
        let src_side = places_path.with_file_name(ext);
        if src_side.is_file() {
            let _ = std::fs::copy(&src_side, tmp_dir.join(ext));
        }
    }
    let res = (|| -> Result<Vec<(String, String, i64, i64)>, String> {
        let conn = Connection::open_with_flags(&dst, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT url, COALESCE(title, ''), COALESCE(visit_count, 1), COALESCE(last_visit_date, 0) FROM moz_places WHERE url LIKE 'http%' AND hidden = 0 LIMIT 10000")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                let u: String = r.get(0)?;
                let t: String = r.get(1)?;
                let vc: i64 = r.get(2)?;
                let us: i64 = r.get(3)?;
                let secs = if us > 0 { us / 1_000_000 } else { now_secs() };
                Ok((u, t, vc.max(1), secs))
            })
            .map_err(|e| e.to_string())?;
        Ok(rows.flatten().collect())
    })();
    let _ = std::fs::remove_dir_all(&tmp_dir);
    let items = res?;
    with_db(|conn| import_history_rows_in(conn, &items)).map_err(|e| e.to_string())
}

pub fn import_chrome_history_file(history_path: &Path) -> Result<usize, String> {
    if !history_path.is_file() {
        return Err("History not found".into());
    }
    let tmp_dir = std::env::temp_dir().join(format!(
        "hl-cr-hist-{}-{}",
        std::process::id(),
        SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)
    ));
    std::fs::create_dir_all(&tmp_dir).map_err(|e| e.to_string())?;
    let dst = tmp_dir.join("History");
    std::fs::copy(history_path, &dst).map_err(|e| {
        let _ = std::fs::remove_dir_all(&tmp_dir);
        e.to_string()
    })?;
    for ext in ["History-wal", "History-shm", "History-journal"] {
        let src_side = history_path.with_file_name(ext);
        if src_side.is_file() {
            let _ = std::fs::copy(&src_side, tmp_dir.join(ext));
        }
    }
    let res = (|| -> Result<Vec<(String, String, i64, i64)>, String> {
        let conn = Connection::open_with_flags(&dst, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT url, COALESCE(title, ''), COALESCE(visit_count, 1), COALESCE(last_visit_time, 0) FROM urls WHERE url LIKE 'http%' LIMIT 10000")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                let u: String = r.get(0)?;
                let t: String = r.get(1)?;
                let vc: i64 = r.get(2)?;
                let webkit_us: i64 = r.get(3)?;
                let secs = if webkit_us > 11_644_473_600_000_000 {
                    (webkit_us / 1_000_000) - 11_644_473_600
                } else {
                    now_secs()
                };
                Ok((u, t, vc.max(1), secs))
            })
            .map_err(|e| e.to_string())?;
        Ok(rows.flatten().collect())
    })();
    let _ = std::fs::remove_dir_all(&tmp_dir);
    let items = res?;
    with_db(|conn| import_history_rows_in(conn, &items)).map_err(|e| e.to_string())
}

fn import_history_rows_in(conn: &Connection, items: &[(String, String, i64, i64)]) -> usize {
    let mut count = 0usize;
    for (url, title, vc, ts) in items {
        let host = crate::url_host(url);
        if conn
            .execute(
                "INSERT INTO history (url, title, host, visit_count, last_visit)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(url) DO UPDATE SET
                   title = CASE WHEN excluded.title != '' THEN excluded.title ELSE history.title END,
                   visit_count = MAX(history.visit_count, excluded.visit_count),
                   last_visit = MAX(history.last_visit, excluded.last_visit)",
                params![url, title.trim(), host, vc, ts],
            )
            .is_ok()
        {
            count += 1;
        }
    }
    count
}

pub fn import_history_from_source(source_id: &str) -> Result<usize, String> {
    if let Some(p) = source_id.strip_prefix("firefox:") {
        import_firefox_history_file(Path::new(p))
    } else if let Some(p) = source_id.strip_prefix("chromium:") {
        let hist = Path::new(p).with_file_name("History");
        import_chrome_history_file(&hist)
    } else {
        Err("unknown import source".into())
    }
}

pub fn import_bookmarks_from_items(items: Vec<(String, String, String, bool)>) -> usize {
    with_db(|conn| {
        let mut count = 0usize;
        for (url, title, folder, on_bar) in items {
            if bookmarks_upsert_in(conn, &url, &title, &folder, on_bar) {
                count += 1;
            }
        }
        count
    })
    .unwrap_or(0)
}

fn db_stats_in(conn: &Connection) -> Value {
    let bookmarks: i64 = conn
        .query_row("SELECT COUNT(*) FROM bookmarks", [], |r| r.get(0))
        .unwrap_or(0);
    let history: i64 = conn
        .query_row("SELECT COUNT(*) FROM history", [], |r| r.get(0))
        .unwrap_or(0);
    let permissions: i64 = conn
        .query_row("SELECT COUNT(*) FROM permissions", [], |r| r.get(0))
        .unwrap_or(0);
    json!({ "bookmarks": bookmarks, "history": history, "permissions": permissions })
}

pub fn db_stats() -> Value {
    with_db(|c| db_stats_in(c))
        .unwrap_or_else(|_| json!({ "bookmarks": 0, "history": 0, "permissions": 0 }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem_db() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        init_schema(&c).unwrap();
        c
    }

    #[test]
    fn history_db_upsert_search_remove_clear_and_migration() {
        let c = mem_db();
        history_record_in(&c, "https://rust-lang.org/", "Rust", "rust-lang.org", 100);
        history_record_in(&c, "https://rust-lang.org/", "", "rust-lang.org", 200);
        history_record_in(&c, "https://docs.rs/", "Docs.rs", "docs.rs", 300);

        let all = history_page_in(&c, "", 0, 10);
        assert_eq!(all["total"], json!(2));
        assert_eq!(all["items"][0]["url"], json!("https://docs.rs/"));
        assert_eq!(all["items"][1]["title"], json!("Rust")); // empty title did not overwrite
        assert_eq!(all["items"][1]["visits"], json!(2));

        let found = history_page_in(&c, "rust lang", 0, 10);
        assert_eq!(found["total"], json!(1));
        assert_eq!(found["items"][0]["url"], json!("https://rust-lang.org/"));

        assert_eq!(history_remove_in(&c, &["https://docs.rs/".into()]), 1);
        assert_eq!(history_page_in(&c, "", 0, 10)["total"], json!(1));

        history_record_in(&c, "https://old.example/", "Old", "old.example", 50);
        history_clear_in(&c, Some(150));
        let left = history_page_in(&c, "", 0, 10);
        assert_eq!(left["total"], json!(1));
        assert_eq!(left["items"][0]["url"], json!("https://old.example/"));

        // Migration test
        let dir = std::env::temp_dir().join(format!("hl-mig-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("history.json"), r#"[{"url":"https://a.example/","title":"A","ts":10}]"#).unwrap();
        std::fs::write(dir.join("bookmarks.json"), r#"[{"url":"https://b.example/","title":"B","ts":20}]"#).unwrap();
        let m = mem_db();
        migrate_legacy_json(&m, &dir);
        assert_eq!(history_page_in(&m, "", 0, 10)["total"], json!(1));
        assert!(bookmarks_contains_in(&m, "https://b.example/"));
        assert!(dir.join("history.json.migrated").exists());
        assert!(dir.join("bookmarks.json.migrated").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn bookmarks_db_folders_edit_toggle_and_bar() {
        let c = mem_db();
        assert!(bookmarks_toggle_in(&c, "https://a.example/", "A"));
        assert!(bookmarks_contains_in(&c, "https://a.example/"));
        assert!(!bookmarks_toggle_in(&c, "https://a.example/", "A"));
        assert!(!bookmarks_contains_in(&c, "https://a.example/"));

        assert!(bookmarks_upsert_in(&c, "https://x.example/", "X", "Dev", true));
        let list = bookmarks_list_in(&c);
        assert_eq!(list["items"].as_array().unwrap().len(), 1);
        assert_eq!(list["folders"], json!(["Dev"]));
        let id = list["items"][0]["id"].as_i64().unwrap();
        assert!(bookmarks_update_in(&c, id, "X2", "https://x2.example/", "Work", false));
        let list2 = bookmarks_list_in(&c);
        assert_eq!(list2["items"][0]["title"], json!("X2"));
        assert_eq!(list2["items"][0]["folder"], json!("Work"));
        assert_eq!(list2["items"][0]["on_bar"], json!(false));
        assert_eq!(list2["folders"], json!(["Work"]));
    }

    #[test]
    fn permissions_db_persist_toggle_and_delete() {
        let c = mem_db();
        assert_eq!(perm_get_in(&c, "meet.example", "mic"), None);
        perm_set_in(&c, "meet.example", "mic", true);
        assert_eq!(perm_get_in(&c, "meet.example", "mic"), Some(true));
        perm_set_in(&c, "meet.example", "mic", false);
        assert_eq!(perm_get_in(&c, "meet.example", "mic"), Some(false));
        assert_eq!(perm_list_in(&c).len(), 1);
        assert!(perm_delete_in(&c, "meet.example", "mic"));
        assert_eq!(perm_get_in(&c, "meet.example", "mic"), None);
    }

    #[test]
    fn omnibox_ranks_tabs_bookmarks_and_history() {
        let c = mem_db();
        bookmarks_upsert_in(&c, "https://bm.rust-lang.org/", "Rust Book", "Dev", true);
        history_record_in(&c, "https://other.example/rust-guide", "Guide to Rust", "other.example", 200);
        history_record_in(&c, "https://rust-lang.org/", "Rust Home", "rust-lang.org", 100);
        history_record_in(&c, "https://bm.rust-lang.org/", "Rust Book", "bm.rust-lang.org", 300);
        let tabs = vec![(42u64, "https://tab.rust.example/".to_string(), "Rust Tab".to_string())];
        let hits = omnibox_suggest_in(&c, "rust", &tabs, 10);
        assert_eq!(hits[0]["kind"], json!("tab"));
        assert_eq!(hits[0]["tabId"], json!(42));
        assert_eq!(hits[1]["kind"], json!("bookmark"));
        assert_eq!(hits[1]["url"], json!("https://bm.rust-lang.org/"));
        // History deduplicated against bookmark and prefix ranked before substring
        assert_eq!(hits[2]["kind"], json!("history"));
        assert_eq!(hits[2]["url"], json!("https://rust-lang.org/"));
        assert_eq!(hits[3]["url"], json!("https://other.example/rust-guide"));
    }

    #[test]
    fn suggest_url_engines_and_encoding() {
        assert_eq!(
            suggest_url("google", "chat deep", "en"),
            Some("https://suggestqueries.google.com/complete/search?client=firefox&hl=en&q=chat+deep".into())
        );
        assert_eq!(
            suggest_url("google", "سلام دنیا", "fa"),
            Some(format!(
                "https://suggestqueries.google.com/complete/search?client=firefox&hl=fa&q={}",
                crate::launcher::percent_encode("سلام دنیا")
            ))
        );
        assert_eq!(
            suggest_url("duckduckgo", "chat.deep", "en"),
            Some("https://duckduckgo.com/ac/?type=list&q=chat.deep".into())
        );
        assert_eq!(
            suggest_url("brave", "rust lang", "en"),
            Some("https://search.brave.com/api/suggest?source=web&q=rust+lang".into())
        );
        assert_eq!(suggest_url("bing", "chat.deep", "en"), None);
        assert_eq!(suggest_url("yandex", "chat.deep", "en"), None);
        assert_eq!(suggest_url("unknown", "chat.deep", "en"), None);
    }

    #[test]
    fn parse_suggestions_google_ddg_brave_and_edge_cases() {
        let google = r#"["chat.deep",["chat.deepseek","chat.deepseek.com","chat.deepseek.com api"],{"google:suggestsubtypes":[[512],[512],[512]]}]"#;
        assert_eq!(
            parse_suggestions(google),
            vec!["chat.deepseek", "chat.deepseek.com", "chat.deepseek.com api"]
        );
        let ddg = r#"["chat.deep",["chat.deepseek","chat deepseek","deepseek chat"]]"#;
        assert_eq!(
            parse_suggestions(ddg),
            vec!["chat.deepseek", "chat deepseek", "deepseek chat"]
        );
        let brave = r#"["chat.deep",["chat.deepseek","chat.deepseek.com","DeepSeek"]]"#;
        assert_eq!(
            parse_suggestions(brave),
            vec!["chat.deepseek", "chat.deepseek.com", "DeepSeek"]
        );
        assert!(parse_suggestions("not json").is_empty());
        assert!(parse_suggestions(r#"{"foo":1}"#).is_empty());
        assert!(parse_suggestions(r#"["q","not-an-array"]"#).is_empty());
        // Trimmed, empty removed, case-insensitive duplicates keep first spelling.
        let messy = r#"["q",[" Beta ","alpha","","beta","ALPHA","gamma"]]"#;
        assert_eq!(parse_suggestions(messy), vec!["Beta", "alpha", "gamma"]);
        // At most 10 suggestions.
        let many = r#"["q",["1","2","3","4","5","6","7","8","9","10","11","12"]]"#;
        assert_eq!(parse_suggestions(many).len(), 10);
        assert_eq!(parse_suggestions(many)[9], "10");
    }

    #[test]
    #[ignore]
    fn remote_suggest_live_google_probe() {
        let list = remote_suggest("google", "chat.deep", "en", None);
        eprintln!("google remote_suggest returned {} items: {:?}", list.len(), list);
    }

    #[test]
    fn parse_chrome_bookmarks_json_preserves_folders_and_bar() {
        let raw = r#"{
          "roots": {
            "bookmark_bar": {
              "children": [
                { "type": "url", "name": "Top", "url": "https://top.example/" },
                { "type": "folder", "name": "News", "children": [
                  { "type": "url", "name": "Daily", "url": "https://daily.example/" }
                ]}
              ]
            },
            "other": {
              "children": [
                { "type": "url", "name": "Misc", "url": "https://misc.example/" },
                { "type": "url", "name": "Bad", "url": "javascript:alert(1)" }
              ]
            }
          }
        }"#;
        let items = parse_chrome_bookmarks_json(raw);
        assert_eq!(items.len(), 3);
        assert_eq!(items[0], ("https://top.example/".into(), "Top".into(), "".into(), true));
        assert_eq!(items[1], ("https://daily.example/".into(), "Daily".into(), "News".into(), true));
        assert_eq!(items[2], ("https://misc.example/".into(), "Misc".into(), "".into(), false));
    }

    #[test]
    fn parse_and_export_html_bookmarks_roundtrip() {
        let items = vec![
            json!({ "url": "https://a.example/?x=1&y=2", "title": "A & B", "folder": "", "ts": 100 }),
            json!({ "url": "https://b.example/", "title": "B", "folder": "Work", "ts": 200 }),
        ];
        let html = export_bookmarks_html(&items);
        let parsed = parse_html_bookmarks(&html);
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].0, "https://a.example/?x=1&y=2");
        assert_eq!(parsed[0].1, "A & B");
        assert_eq!(parsed[0].2, "");
        assert_eq!(parsed[1].0, "https://b.example/");
        assert_eq!(parsed[1].2, "Work");
    }

    #[test]
    fn parse_passwords_csv_handles_chrome_and_quoted_fields() {
        let csv = "\u{feff}name,url,username,password,note\r\n\
                   Example,https://example.com/login,\"user,1\",\"p\"\"ass\",hi\r\n\
                   Empty,https://empty.com,u,\r\n";
        let out = parse_passwords_csv(csv);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0], ("example.com".into(), "user,1".into(), "p\"ass".into()));
    }

    #[test]
    fn db_stats_counts_rows() {
        let c = mem_db();
        history_record_in(&c, "https://example.com/", "Example", "example.com", 100);
        bookmarks_upsert_in(&c, "https://rust-lang.org/", "Rust", "Dev", true);
        bookmarks_upsert_in(&c, "https://docs.rs/", "Docs", "Dev", false);
        perm_set_in(&c, "example.com", "notifications", true);
        let st = db_stats_in(&c);
        assert_eq!(st["history"], 1);
        assert_eq!(st["bookmarks"], 2);
        assert_eq!(st["permissions"], 1);
    }

    #[test]
    fn history_top_sites_dedups_host_and_orders_by_visits() {
        let c = mem_db();
        history_record_in(&c, "https://github.com/a", "GH A", "github.com", 10);
        history_record_in(&c, "https://github.com/a", "GH A", "github.com", 20);
        history_record_in(&c, "https://github.com/a", "GH A", "github.com", 30);
        history_record_in(&c, "https://www.github.com/b", "GH B", "www.github.com", 40);
        history_record_in(&c, "https://www.github.com/b", "GH B", "www.github.com", 50);
        history_record_in(&c, "https://docs.rs/tokio", "Tokio", "docs.rs", 15);
        history_record_in(&c, "https://docs.rs/tokio", "Tokio", "docs.rs", 25);
        history_record_in(&c, "https://example.com/", "Example", "example.com", 100);
        history_record_in(&c, "about:blank", "Blank", "", 200);

        let top = history_top_sites_in(&c, 8);
        let arr = top.as_array().unwrap();
        assert_eq!(arr.len(), 3);
        assert_eq!(arr[0]["host"], json!("github.com"));
        assert_eq!(arr[0]["url"], json!("https://github.com/a"));
        assert_eq!(arr[0]["visits"], json!(3));
        assert_eq!(arr[1]["host"], json!("docs.rs"));
        assert_eq!(arr[1]["visits"], json!(2));
        assert_eq!(arr[2]["host"], json!("example.com"));
        assert_eq!(arr[2]["visits"], json!(1));
    }

    #[test]
    fn perm_host_helpers_list_and_reset() {
        let c = mem_db();
        perm_set_in(&c, "a.example", "camera", true);
        perm_set_in(&c, "a.example", "mic", false);
        perm_set_in(&c, "b.example", "notifications", true);
        let a = perm_list_for_host_in(&c, "A.EXAMPLE");
        assert_eq!(a.len(), 2);
        assert_eq!(a[0]["kind"], json!("camera"));
        assert_eq!(a[1]["kind"], json!("mic"));
        assert_eq!(perm_delete_host_in(&c, "A.EXAMPLE"), 2);
        assert!(perm_list_for_host_in(&c, "a.example").is_empty());
        assert_eq!(perm_list_for_host_in(&c, "b.example").len(), 1);
    }

    #[test]
    fn cert_exceptions_upsert_match_list_and_delete() {
        let c = mem_db();
        assert!(!cert_exception_matches_in(&c, "self.local", "AA:BB"));
        cert_exception_set_in(
            &c,
            "SELF.LOCAL",
            "aa:bb:cc",
            -202,
            "ERR_CERT_AUTHORITY_INVALID",
            "self.local",
            "self.local",
            "2030-01-01T00:00:00Z",
            "-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----",
        );
        assert!(cert_exception_matches_in(&c, "self.local", "AA:BB:CC"));
        assert!(cert_exception_matches_in(&c, "self.local", "aa:bb:cc"));
        assert!(!cert_exception_matches_in(&c, "self.local", "DD:EE"));
        let list = cert_exception_list_in(&c);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0]["host"], json!("self.local"));
        assert_eq!(list[0]["sha256"], json!("AA:BB:CC"));
        let got = cert_exception_get_in(&c, "self.local").unwrap();
        assert_eq!(got["subjectCn"], json!("self.local"));
        assert!(cert_exception_delete_in(&c, "SELF.LOCAL"));
        assert!(cert_exception_get_in(&c, "self.local").is_none());
    }

    #[test]
    fn custom_cas_add_list_pems_and_delete() {
        let c = mem_db();
        let pem1 = "-----BEGIN CERTIFICATE-----\nONE\n-----END CERTIFICATE-----";
        let pem2 = "-----BEGIN CERTIFICATE-----\nTWO\n-----END CERTIFICATE-----";
        custom_ca_add_in(&c, "11:22", "My Corp Root CA", "My Corp", "My Corp Root CA", "2024-01-01", "2034-01-01", pem1);
        custom_ca_add_in(&c, "33:44", "Dev CA", "Dev", "Dev CA", "2024-01-01", "2034-01-01", pem2);
        let list = custom_ca_list_in(&c);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0]["subjectCn"], json!("Dev CA"));
        assert_eq!(list[1]["subjectCn"], json!("My Corp Root CA"));
        let pems = custom_ca_pems_in(&c);
        assert_eq!(pems.len(), 2);
        assert!(custom_ca_delete_in(&c, "11:22"));
        assert_eq!(custom_ca_list_in(&c).len(), 1);
        assert!(!custom_ca_delete_in(&c, "99:99"));
    }

    #[test]
    fn autofill_profiles_crud() {
        let c = mem_db();
        let id1 = autofill_upsert_in(&c, &json!({
            "label": "Home",
            "fullName": "Max Example",
            "email": "max@example.com",
            "phone": "+989120000000",
            "city": "Tehran",
            "country": "Iran"
        }));
        assert!(id1 > 0);
        let list = autofill_list_in(&c);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0]["fullName"], json!("Max Example"));
        autofill_upsert_in(&c, &json!({
            "id": id1,
            "label": "Work",
            "fullName": "Max Example",
            "email": "work@example.com",
            "organization": "Najm"
        }));
        let list2 = autofill_list_in(&c);
        assert_eq!(list2.len(), 1);
        assert_eq!(list2[0]["label"], json!("Work"));
        assert_eq!(list2[0]["email"], json!("work@example.com"));
        assert!(autofill_delete_in(&c, id1));
        assert!(autofill_list_in(&c).is_empty());
    }

    #[test]
    fn import_history_rows_converts_and_dedups() {
        let c = mem_db();
        let rows = vec![
            ("https://example.com".to_string(), "Example".to_string(), 3, 1_700_000_000),
            ("https://rust-lang.org".to_string(), "Rust".to_string(), 5, 1_700_000_100),
        ];
        assert_eq!(import_history_rows_in(&c, &rows), 2);
        let page = history_page_in(&c, "", 0, 10);
        assert_eq!(page["total"], json!(2));
        // Updating with higher visit_count keeps MAX
        let rows2 = vec![
            ("https://example.com".to_string(), "Example Updated".to_string(), 7, 1_700_000_200),
        ];
        assert_eq!(import_history_rows_in(&c, &rows2), 1);
        let page2 = history_page_in(&c, "example", 0, 10);
        assert_eq!(page2["items"][0]["visits"], json!(7));
        assert_eq!(page2["items"][0]["title"], json!("Example Updated"));
    }

    #[test]
    fn history_sync_merge_inserts_maxes_and_skips_older() {
        let c = mem_db();
        assert!(history_sync_merge_in(&c, "https://a.example/", "A1", "a.example", 100, 2));
        // Identical or older entry is a no-op
        assert!(!history_sync_merge_in(&c, "https://a.example/", "Old", "a.example", 90, 1));
        assert!(!history_sync_merge_in(&c, "https://a.example/", "A1", "a.example", 100, 2));
        // Higher visit_count alone updates
        assert!(history_sync_merge_in(&c, "https://a.example/", "Old", "a.example", 95, 5));
        let p = history_page_in(&c, "a.example", 0, 5);
        assert_eq!(p["items"][0]["title"], json!("A1"));
        assert_eq!(p["items"][0]["visits"], json!(5));
        assert_eq!(p["items"][0]["ts"], json!(100));
        // Newer timestamp updates title and last_visit
        assert!(history_sync_merge_in(&c, "https://a.example/", "A2", "a.example", 200, 3));
        let p2 = history_page_in(&c, "a.example", 0, 5);
        assert_eq!(p2["items"][0]["title"], json!("A2"));
        assert_eq!(p2["items"][0]["visits"], json!(5));
        assert_eq!(p2["items"][0]["ts"], json!(200));
        // Blank / invalid rejected
        assert!(!history_sync_merge_in(&c, "about:blank", "X", "", 100, 1));
        assert!(!history_sync_merge_in(&c, "https://b.example/", "B", "b.example", 0, 1));
    }

    #[test]
    fn bookmarks_sync_upsert_sets_on_bar_and_preserves_on_update() {
        let c = mem_db();
        assert!(bookmarks_sync_upsert_in(&c, "https://root.example/", "Root", "", 100));
        assert!(bookmarks_sync_upsert_in(&c, "https://sub.example/", "Sub", "Work", 101));
        let list = bookmarks_list_in(&c);
        let items = list["items"].as_array().unwrap();
        let root = items.iter().find(|i| i["url"] == "https://root.example/").unwrap();
        let sub = items.iter().find(|i| i["url"] == "https://sub.example/").unwrap();
        assert_eq!(root["on_bar"], json!(true));
        assert_eq!(sub["on_bar"], json!(false));
        // Identical upsert is a no-op
        assert!(!bookmarks_sync_upsert_in(&c, "https://root.example/", "Root", "", 200));
        // Update changes title/folder while preserving on_bar
        assert!(bookmarks_sync_upsert_in(&c, "https://root.example/", "Root New", "Moved", 200));
        let list2 = bookmarks_list_in(&c);
        let root2 = list2["items"].as_array().unwrap().iter().find(|i| i["url"] == "https://root.example/").unwrap();
        assert_eq!(root2["title"], json!("Root New"));
        assert_eq!(root2["folder"], json!("Moved"));
        assert_eq!(root2["on_bar"], json!(true));
    }
}
