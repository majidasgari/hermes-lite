//! Launcher search: desktop applications and a persisted file-name index over
//! the folders configured in settings (`launcherFolders`).

use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock};

use rusqlite::{params, params_from_iter, types::Value as SqlValue, Connection};
use serde_json::{json, Value};

use crate::platform::{self, fold_text, DesktopApp};

fn home() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| "/".into()))
}

fn cache_dir() -> PathBuf {
    home().join(".cache/hermes-lite")
}

fn db_path() -> PathBuf {
    if let Ok(p) = std::env::var("HERMES_LITE_FILES_DB") {
        if !p.trim().is_empty() {
            return PathBuf::from(p);
        }
    }
    cache_dir().join("files.db")
}

fn apps() -> &'static Vec<DesktopApp> {
    static APPS: OnceLock<Vec<DesktopApp>> = OnceLock::new();
    APPS.get_or_init(platform::desktop_apps)
}

// ---------- file index ----------

static INDEX_COUNT: AtomicUsize = AtomicUsize::new(0);
// (indexing, pending folders)
static INDEX_STATE: Mutex<(bool, Option<Vec<String>>)> = Mutex::new((false, None));

pub fn indexing() -> bool {
    INDEX_STATE.lock().map(|s| s.0).unwrap_or(false)
}

pub fn indexed_count() -> usize {
    INDEX_COUNT.load(Ordering::SeqCst)
}

pub fn start_reindex(folders: Vec<String>) {
    let folders: Vec<String> = folders
        .into_iter()
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty())
        .collect();
    {
        let Ok(mut st) = INDEX_STATE.lock() else { return };
        if st.0 {
            st.1 = Some(folders);
            return;
        }
        st.0 = true;
    }
    std::thread::spawn(move || {
        let mut cur = folders;
        loop {
            let n = rebuild_index(&cur).unwrap_or(0);
            INDEX_COUNT.store(n, Ordering::SeqCst);
            let Ok(mut st) = INDEX_STATE.lock() else { break };
            if let Some(next) = st.1.take() {
                cur = next;
                drop(st);
                continue;
            }
            st.0 = false;
            break;
        }
    });
}

fn rebuild_index(folders: &[String]) -> io::Result<usize> {
    let db = db_path();
    let dir = db.parent().map(|p| p.to_path_buf()).unwrap_or_else(cache_dir);
    std::fs::create_dir_all(&dir)?;
    let tmp = dir.join(format!("files.db.tmp.{}", std::process::id()));
    let _ = std::fs::remove_file(&tmp);
    let map_err = |e: rusqlite::Error| io::Error::new(io::ErrorKind::Other, e.to_string());
    let mut conn = Connection::open(&tmp).map_err(map_err)?;
    conn.execute_batch(
        "PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;
         CREATE TABLE files (
             path TEXT PRIMARY KEY,
             name TEXT NOT NULL,
             key TEXT NOT NULL,
             root TEXT NOT NULL
         );",
    )
    .map_err(map_err)?;
    let tx = conn.transaction().map_err(map_err)?;
    let mut count = 0usize;
    {
        let mut stmt = tx
            .prepare("INSERT OR REPLACE INTO files(path,name,key,root) VALUES (?1,?2,?3,?4)")
            .map_err(map_err)?;
        for root in folders {
            let root_path = Path::new(root);
            if !root_path.is_dir() {
                continue;
            }
            let mut stack = vec![root_path.to_path_buf()];
            while let Some(d) = stack.pop() {
                let Ok(rd) = std::fs::read_dir(&d) else { continue };
                for ent in rd.flatten() {
                    let name = ent.file_name();
                    let name = name.to_string_lossy();
                    if name.starts_with('.') {
                        continue;
                    }
                    let Ok(ft) = ent.file_type() else { continue };
                    if ft.is_dir() {
                        stack.push(ent.path());
                    } else if ft.is_file() {
                        let path = ent.path();
                        let p = path.to_string_lossy();
                        let key = fold_text(&name);
                        if stmt.execute(params![p.as_ref(), name.as_ref(), key, root]).is_ok() {
                            count += 1;
                        }
                    }
                }
            }
        }
    }
    tx.commit().map_err(map_err)?;
    drop(conn);
    // Atomic swap so searches never see a half-built index.
    std::fs::rename(&tmp, &db)?;
    Ok(count)
}

fn escape_like(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if matches!(c, '\\' | '%' | '_') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

pub struct FileHit {
    pub path: String,
    pub name: String,
}

pub fn search_files(query: &str, limit: usize) -> Vec<FileHit> {
    let q = fold_text(query);
    if q.is_empty() {
        return Vec::new();
    }
    let Ok(conn) = Connection::open(db_path()) else { return Vec::new() };
    let _ = conn.busy_timeout(std::time::Duration::from_millis(200));
    let raw_tokens: Vec<&str> = q.split_whitespace().collect();
    if raw_tokens.is_empty() {
        return Vec::new();
    }
    // shortcut: plain LIKE scan over the name index; switch to FTS5 trigram
    // if a configured folder tree grows past ~200k files.
    let mut sql = String::from("SELECT path, name FROM files WHERE ");
    let mut vals: Vec<SqlValue> = Vec::new();
    for (i, tok) in raw_tokens.iter().enumerate() {
        if i > 0 {
            sql.push_str(" AND ");
        }
        sql.push_str(&format!("key LIKE ?{} ESCAPE '\\'", i + 1));
        vals.push(SqlValue::Text(format!("%{}%", escape_like(tok))));
    }
    let prefix_idx = vals.len() + 1;
    sql.push_str(&format!(
        " ORDER BY (key LIKE ?{} ESCAPE '\\') DESC, length(name) ASC, name ASC LIMIT ?{}",
        prefix_idx,
        prefix_idx + 1
    ));
    vals.push(SqlValue::Text(format!("{}%", escape_like(raw_tokens[0]))));
    vals.push(SqlValue::Integer(limit as i64));
    let Ok(mut stmt) = conn.prepare(&sql) else { return Vec::new() };
    let rows = stmt.query_map(params_from_iter(vals), |r| {
        Ok(FileHit { path: r.get(0)?, name: r.get(1)? })
    });
    match rows {
        Ok(iter) => iter.flatten().collect(),
        Err(_) => Vec::new(),
    }
}

// ---------- app search ----------

fn app_score(app: &DesktopApp, folded_query: &str) -> Option<i32> {
    if folded_query.is_empty() {
        return Some(0);
    }
    let tokens: Vec<&str> = folded_query.split_whitespace().collect();
    if tokens.is_empty() {
        return Some(0);
    }
    if !tokens.iter().all(|t| app.hay.contains(t)) {
        return None;
    }
    let mut score = 20;
    if app.name_fold == folded_query {
        score = 100;
    } else if app.name_fold.starts_with(folded_query) {
        score = 80;
    } else if app.name_fold.contains(folded_query) {
        score = 60;
    } else if tokens.iter().all(|t| app.name_fold.contains(t)) {
        score = 40;
    }
    Some(score)
}

pub fn search_payload(query: &str) -> Value {
    let trimmed = query.trim();
    let q = fold_text(trimmed);
    let mut items: Vec<Value> = Vec::new();

    if let Some((value, expr)) = math_query(trimmed) {
        items.push(json!({ "kind": "calc", "value": value, "expr": expr }));
    }
    if let Some(url) = url_query(trimmed) {
        items.push(json!({ "kind": "url", "url": url }));
    }
    if let Some(url) = web_query(trimmed) {
        items.push(json!({ "kind": "web", "url": url, "query": trimmed.trim_start_matches('?').trim() }));
    }
    if let Some(cmd) = command_query(trimmed) {
        items.push(json!({ "kind": "cmd", "cmd": cmd }));
    }
    let mut scored: Vec<(i32, &DesktopApp)> = apps()
        .iter()
        .filter_map(|a| app_score(a, &q).map(|s| (s, a)))
        .collect();
    scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.name_fold.cmp(&b.1.name_fold)));
    let app_limit = if q.is_empty() { 40 } else { 12 };
    for (_, a) in scored.into_iter().take(app_limit) {
        let subtitle = if !a.comment.is_empty() {
            a.comment.clone()
        } else if !a.generic.is_empty() {
            a.generic.clone()
        } else {
            String::new()
        };
        items.push(json!({
            "kind": "app",
            "id": a.id,
            "name": a.name,
            "subtitle": subtitle,
            "icon": a.icon,
        }));
    }

    if !q.is_empty() && trimmed.chars().count() >= 2 {
        if let Value::Array(rows) = crate::search_messages(trimmed, 12) {
            for row in rows {
                let mut obj = row;
                if let Some(map) = obj.as_object_mut() {
                    map.insert("kind".into(), Value::String("message".into()));
                }
                items.push(obj);
            }
        }
        for hit in search_files(trimmed, 20) {
            let dir = Path::new(&hit.path)
                .parent()
                .map(|p| p.to_string_lossy().into_owned())
                .unwrap_or_default();
            items.push(json!({
                "kind": "file",
                "path": hit.path,
                "name": hit.name,
                "dir": dir,
            }));
        }
    }
    for action in power_matches(trimmed) {
        items.push(json!({ "kind": "power", "action": action }));
    }
    json!({
        "items": items,
        "indexing": indexing(),
        "count": indexed_count(),
    })
}

pub fn run_app(id: &str) {
    let apps = apps();
    if let Some(app) = apps.iter().find(|a| a.id == id) {
        platform::launch_desktop_app(app);
    }
}

// ---------- calculator ----------

struct MathParser {
    chars: Vec<char>,
    pos: usize,
}

impl MathParser {
    fn new(src: &str) -> Self {
        let mut out = String::new();
        for ch in src.chars() {
            match ch {
                '۰'..='۹' => out.push(char::from_u32('0' as u32 + (ch as u32 - '۰' as u32)).unwrap()),
                '٠'..='٩' => out.push(char::from_u32('0' as u32 + (ch as u32 - '٠' as u32)).unwrap()),
                '×' => out.push('*'),
                '÷' => out.push('/'),
                '−' => out.push('-'),
                _ => out.push(ch),
            }
        }
        Self { chars: out.chars().collect(), pos: 0 }
    }
    fn peek(&self) -> Option<char> {
        self.chars.get(self.pos).copied()
    }
    fn bump(&mut self) -> Option<char> {
        let c = self.peek();
        if c.is_some() {
            self.pos += 1;
        }
        c
    }
    fn skip_ws(&mut self) {
        while matches!(self.peek(), Some(c) if c.is_whitespace()) {
            self.pos += 1;
        }
    }
    fn expr(&mut self) -> Option<f64> {
        let mut v = self.term()?;
        loop {
            self.skip_ws();
            match self.peek() {
                Some('+') => {
                    self.bump();
                    v += self.term()?;
                }
                Some('-') => {
                    self.bump();
                    v -= self.term()?;
                }
                _ => return Some(v),
            }
        }
    }
    fn term(&mut self) -> Option<f64> {
        let mut v = self.power()?;
        loop {
            self.skip_ws();
            match self.peek() {
                Some('*') => {
                    self.bump();
                    v *= self.power()?;
                }
                Some('/') => {
                    self.bump();
                    let d = self.power()?;
                    if d == 0.0 {
                        return None;
                    }
                    v /= d;
                }
                Some('%') => {
                    self.bump();
                    let d = self.power()?;
                    if d == 0.0 {
                        return None;
                    }
                    v %= d;
                }
                _ => return Some(v),
            }
        }
    }
    fn power(&mut self) -> Option<f64> {
        let base = self.unary()?;
        self.skip_ws();
        if self.peek() == Some('^') {
            self.bump();
            let exp = self.power()?;
            return Some(base.powf(exp));
        }
        Some(base)
    }
    fn unary(&mut self) -> Option<f64> {
        self.skip_ws();
        match self.peek() {
            Some('-') => {
                self.bump();
                Some(-self.unary()?)
            }
            Some('+') => {
                self.bump();
                self.unary()
            }
            _ => self.primary(),
        }
    }
    fn primary(&mut self) -> Option<f64> {
        self.skip_ws();
        let c = self.bump()?;
        if c == '(' {
            let v = self.expr()?;
            self.skip_ws();
            if self.bump() != Some(')') {
                return None;
            }
            return Some(v);
        }
        if c.is_ascii_digit() || c == '.' {
            let mut s = c.to_string();
            while let Some(n) = self.peek() {
                if n.is_ascii_digit() || n == '.' {
                    s.push(n);
                    self.pos += 1;
                } else {
                    break;
                }
            }
            return s.parse::<f64>().ok();
        }
        if c.is_ascii_alphabetic() {
            let mut name = c.to_string();
            while let Some(n) = self.peek() {
                if n.is_ascii_alphabetic() {
                    name.push(n);
                    self.pos += 1;
                } else {
                    break;
                }
            }
            match name.to_ascii_lowercase().as_str() {
                "pi" => return Some(std::f64::consts::PI),
                "e" => return Some(std::f64::consts::E),
                _ => {}
            }
            self.skip_ws();
            if self.bump() != Some('(') {
                return None;
            }
            let arg = self.expr()?;
            self.skip_ws();
            if self.bump() != Some(')') {
                return None;
            }
            return match name.to_ascii_lowercase().as_str() {
                "sqrt" => Some(arg.sqrt()),
                "abs" => Some(arg.abs()),
                "sin" => Some(arg.sin()),
                "cos" => Some(arg.cos()),
                "tan" => Some(arg.tan()),
                "ln" | "log" => Some(arg.ln()),
                "round" => Some(arg.round()),
                "floor" => Some(arg.floor()),
                "ceil" => Some(arg.ceil()),
                _ => None,
            };
        }
        None
    }
}

fn format_math(n: f64) -> String {
    if !n.is_finite() {
        return String::new();
    }
    let rounded = (n * 1e10).round() / 1e10;
    if rounded.fract() == 0.0 && rounded.abs() < 9e15 {
        return format!("{}", rounded as i64);
    }
    let s = format!("{:.10}", rounded);
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

/// (display result, original expression) when the query looks like arithmetic.
pub fn math_query(raw: &str) -> Option<(String, String)> {
    let q = raw.trim();
    if q.is_empty() {
        return None;
    }
    let explicit = q.starts_with('=');
    let body = if explicit { q[1..].trim() } else { q };
    if !explicit {
        let has_op = body.chars().any(|c| matches!(c, '+' | '-' | '*' | '/' | '^' | '%' | '(' | ')'));
        if !has_op {
            return None;
        }
    }
    let mut p = MathParser::new(body);
    let v = p.expr()?;
    p.skip_ws();
    if p.pos != p.chars.len() || !v.is_finite() {
        return None;
    }
    let out = format_math(v);
    if out.is_empty() {
        return None;
    }
    Some((out, body.to_string()))
}

// ---------- utility rows (URL / web / command / power) ----------

pub(crate) fn percent_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(*b as char);
        } else if *b == b' ' {
            out.push('+');
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

const ICANN_TLDS: &[&str] = &[
    "aaa", "aarp", "abb", "abbott", "abbvie", "abc", "able", "abogado", "abudhabi", "ac", "academy", "accenture",
    "accountant", "accountants", "aco", "actor", "ad", "ads", "adult", "ae", "aeg", "aero", "aetna", "af",
    "afl", "africa", "ag", "agakhan", "agency", "ai", "aig", "airbus", "airforce", "airtel", "akdn", "al",
    "alibaba", "alipay", "allfinanz", "allstate", "ally", "alsace", "alstom", "am", "amazon", "americanexpress", "americanfamily", "amex",
    "amfam", "amica", "amsterdam", "analytics", "android", "anquan", "anz", "ao", "aol", "apartments", "app", "apple",
    "aq", "aquarelle", "ar", "arab", "aramco", "archi", "army", "arpa", "art", "arte", "as", "asda",
    "asia", "associates", "at", "athleta", "attorney", "au", "auction", "audi", "audible", "audio", "auspost", "author",
    "auto", "autos", "aw", "aws", "ax", "axa", "az", "azure", "ba", "baby", "baidu", "banamex",
    "band", "bank", "bar", "barcelona", "barclaycard", "barclays", "barefoot", "bargains", "baseball", "basketball", "bauhaus", "bayern",
    "bb", "bbc", "bbt", "bbva", "bcg", "bcn", "bd", "be", "beats", "beauty", "beer", "berlin",
    "best", "bestbuy", "bet", "bf", "bg", "bh", "bharti", "bi", "bible", "bid", "bike", "bing",
    "bingo", "bio", "biz", "bj", "black", "blackfriday", "blockbuster", "blog", "bloomberg", "blue", "bm", "bms",
    "bmw", "bn", "bnpparibas", "bo", "boats", "boehringer", "bofa", "bom", "bond", "boo", "book", "booking",
    "bosch", "bostik", "boston", "bot", "boutique", "box", "br", "bradesco", "bridgestone", "broadway", "broker", "brother",
    "brussels", "bs", "bt", "build", "builders", "business", "buy", "buzz", "bv", "bw", "by", "bz",
    "bzh", "ca", "cab", "cafe", "cal", "call", "calvinklein", "cam", "camera", "camp", "canon", "capetown",
    "capital", "capitalone", "car", "caravan", "cards", "care", "career", "careers", "cars", "casa", "case", "cash",
    "casino", "cat", "catering", "catholic", "cba", "cbn", "cbre", "cc", "cd", "center", "ceo", "cern",
    "cf", "cfa", "cfd", "cg", "ch", "chanel", "channel", "charity", "chase", "chat", "cheap", "chintai",
    "christmas", "chrome", "church", "ci", "cipriani", "circle", "cisco", "citadel", "citi", "citic", "city", "ck",
    "cl", "claims", "cleaning", "click", "clinic", "clinique", "clothing", "cloud", "club", "clubmed", "cm", "cn",
    "co", "coach", "codes", "coffee", "college", "cologne", "com", "commbank", "community", "company", "compare", "computer",
    "comsec", "condos", "construction", "consulting", "contact", "contractors", "cooking", "cool", "coop", "corsica", "country", "coupon",
    "coupons", "courses", "cpa", "cr", "credit", "creditcard", "creditunion", "cricket", "crown", "crs", "cruise", "cruises",
    "cu", "cuisinella", "cv", "cw", "cx", "cy", "cymru", "cyou", "cz", "dad", "dance", "data",
    "date", "dating", "datsun", "day", "dclk", "dds", "de", "deal", "dealer", "deals", "degree", "delivery",
    "dell", "deloitte", "delta", "democrat", "dental", "dentist", "desi", "design", "dev", "dhl", "diamonds", "diet",
    "digital", "direct", "directory", "discount", "discover", "dish", "diy", "dj", "dk", "dm", "dnp", "do",
    "docs", "doctor", "dog", "domains", "dot", "download", "drive", "dtv", "dubai", "dupont", "durban", "dvag",
    "dvr", "dz", "earth", "eat", "ec", "eco", "edeka", "edu", "education", "ee", "eg", "email",
    "emerck", "energy", "engineer", "engineering", "enterprises", "epson", "equipment", "er", "ericsson", "erni", "es", "esq",
    "estate", "et", "eu", "eurovision", "eus", "events", "exchange", "expert", "exposed", "express", "extraspace", "fage",
    "fail", "fairwinds", "faith", "family", "fan", "fans", "farm", "farmers", "fashion", "fast", "fedex", "feedback",
    "ferrari", "ferrero", "fi", "fidelity", "fido", "film", "final", "finance", "financial", "fire", "firestone", "firmdale",
    "fish", "fishing", "fit", "fitness", "fj", "fk", "flickr", "flights", "flir", "florist", "flowers", "fly",
    "fm", "fo", "foo", "food", "football", "ford", "forex", "forsale", "forum", "foundation", "fox", "fr",
    "free", "fresenius", "frl", "frogans", "frontier", "ftr", "fujitsu", "fun", "fund", "furniture", "futbol", "fyi",
    "ga", "gal", "gallery", "gallo", "gallup", "game", "games", "gap", "garden", "gay", "gb", "gbiz",
    "gd", "gdn", "ge", "gea", "gent", "genting", "george", "gf", "gg", "ggee", "gh", "gi",
    "gift", "gifts", "gives", "giving", "gl", "glass", "gle", "global", "globo", "gm", "gmail", "gmbh",
    "gmo", "gmx", "gn", "godaddy", "gold", "goldpoint", "golf", "goo", "goodyear", "goog", "google", "gop",
    "got", "gov", "gp", "gq", "gr", "grainger", "graphics", "gratis", "green", "gripe", "grocery", "group",
    "gs", "gt", "gu", "gucci", "guge", "guide", "guitars", "guru", "gw", "gy", "hair", "hamburg",
    "hangout", "haus", "hbo", "hdfc", "hdfcbank", "health", "healthcare", "help", "helsinki", "here", "hermes", "hiphop",
    "hisamitsu", "hitachi", "hiv", "hk", "hkt", "hm", "hn", "hockey", "holdings", "holiday", "homedepot", "homegoods",
    "homes", "homesense", "honda", "horse", "hospital", "host", "hosting", "hot", "hotel", "hotels", "hotmail", "house",
    "how", "hr", "hsbc", "ht", "hu", "hughes", "hyatt", "hyundai", "ibm", "icbc", "ice", "icu",
    "id", "ie", "ieee", "ifm", "ikano", "il", "im", "imamat", "imdb", "immo", "immobilien", "in",
    "inc", "industries", "infiniti", "info", "ing", "ink", "institute", "insurance", "insure", "int", "internal", "international",
    "intuit", "investments", "io", "ipiranga", "iq", "ir", "irish", "is", "ismaili", "ist", "istanbul", "it",
    "itau", "itv", "jaguar", "java", "jcb", "je", "jeep", "jetzt", "jewelry", "jio", "jll", "jm",
    "jmp", "jnj", "jo", "jobs", "joburg", "jot", "joy", "jp", "jpmorgan", "jprs", "juegos", "juniper",
    "kaufen", "kddi", "ke", "kerryhotels", "kerryproperties", "kfh", "kg", "kh", "ki", "kia", "kids", "kim",
    "kindle", "kitchen", "kiwi", "km", "kn", "koeln", "komatsu", "kosher", "kp", "kpmg", "kpn", "kr",
    "krd", "kred", "kuokgroup", "kw", "ky", "kyoto", "kz", "la", "lacaixa", "lamborghini", "lamer", "lan",
    "land", "landrover", "lanxess", "lasalle", "lat", "latino", "latrobe", "law", "lawyer", "lb", "lc", "lds",
    "lease", "leclerc", "lefrak", "legal", "lego", "lexus", "lgbt", "li", "lidl", "life", "lifeinsurance", "lifestyle",
    "lighting", "like", "lilly", "limited", "limo", "lincoln", "link", "live", "living", "lk", "llc", "llp",
    "loan", "loans", "local", "locker", "locus", "lol", "london", "lotte", "lotto", "love", "lpl", "lplfinancial",
    "lr", "ls", "lt", "ltd", "ltda", "lu", "lundbeck", "luxe", "luxury", "lv", "ly", "ma",
    "madrid", "maif", "maison", "makeup", "man", "management", "mango", "map", "market", "marketing", "markets", "marriott",
    "marshalls", "mattel", "mba", "mc", "mckinsey", "md", "me", "med", "media", "meet", "melbourne", "meme",
    "memorial", "men", "menu", "merck", "merckmsd", "mg", "mh", "miami", "microsoft", "mil", "mini", "mint",
    "mit", "mitsubishi", "mk", "ml", "mlb", "mls", "mm", "mma", "mn", "mo", "mobi", "mobile",
    "moda", "moe", "moi", "mom", "monash", "money", "monster", "mormon", "mortgage", "moscow", "moto", "motorcycles",
    "mov", "movie", "mp", "mq", "mr", "ms", "msd", "mt", "mtn", "mtr", "mu", "museum",
    "music", "mv", "mw", "mx", "my", "mz", "na", "nab", "nagoya", "name", "navy", "nba",
    "nc", "ne", "nec", "net", "netbank", "netflix", "network", "neustar", "new", "news", "next", "nextdirect",
    "nexus", "nf", "nfl", "ng", "ngo", "nhk", "ni", "nico", "nike", "nikon", "ninja", "nissan",
    "nissay", "nl", "no", "nokia", "norton", "now", "nowruz", "nowtv", "np", "nr", "nra", "nrw",
    "ntt", "nu", "nyc", "nz", "obi", "observer", "office", "okinawa", "olayan", "olayangroup", "ollo", "om",
    "omega", "one", "ong", "onion", "onl", "online", "ooo", "open", "oracle", "orange", "org", "organic",
    "origins", "osaka", "otsuka", "ott", "ovh", "pa", "page", "panasonic", "paris", "pars", "partners", "parts",
    "party", "pay", "pccw", "pe", "pet", "pf", "pfizer", "pg", "ph", "pharmacy", "phd", "philips",
    "phone", "photo", "photography", "photos", "physio", "pics", "pictet", "pictures", "pid", "pin", "ping", "pink",
    "pioneer", "pizza", "pk", "pl", "place", "play", "playstation", "plumbing", "plus", "pm", "pn", "pnc",
    "pohl", "poker", "politie", "porn", "post", "pr", "praxi", "press", "prime", "pro", "prod", "productions",
    "prof", "progressive", "promo", "properties", "property", "protection", "pru", "prudential", "ps", "pt", "pub", "pw",
    "pwc", "py", "qa", "qpon", "quebec", "quest", "racing", "radio", "re", "read", "realestate", "realtor",
    "realty", "recipes", "red", "redumbrella", "rehab", "reise", "reisen", "reit", "reliance", "ren", "rent", "rentals",
    "repair", "report", "republican", "rest", "restaurant", "review", "reviews", "rexroth", "rich", "richardli", "ricoh", "ril",
    "rio", "rip", "ro", "rocks", "rodeo", "rogers", "room", "rs", "rsvp", "ru", "rugby", "ruhr",
    "run", "rw", "rwe", "ryukyu", "sa", "saarland", "safe", "safety", "sakura", "sale", "salon", "samsclub",
    "samsung", "sandvik", "sandvikcoromant", "sanofi", "sap", "sarl", "sas", "save", "saxo", "sb", "sbi", "sbs",
    "sc", "scb", "schaeffler", "schmidt", "scholarships", "school", "schule", "schwarz", "science", "scot", "sd", "se",
    "search", "seat", "secure", "security", "seek", "select", "sener", "services", "seven", "sew", "sex", "sexy",
    "sfr", "sg", "sh", "shangrila", "sharp", "shell", "shia", "shiksha", "shoes", "shop", "shopping", "shouji",
    "show", "si", "silk", "sina", "singles", "site", "sj", "sk", "ski", "skin", "sky", "skype",
    "sl", "sling", "sm", "smart", "smile", "sn", "sncf", "so", "soccer", "social", "softbank", "software",
    "sohu", "solar", "solutions", "song", "sony", "soy", "spa", "space", "sport", "spot", "sr", "srl",
    "ss", "st", "stada", "staples", "star", "statebank", "statefarm", "stc", "stcgroup", "stockholm", "storage", "store",
    "stream", "studio", "study", "style", "su", "sucks", "supplies", "supply", "support", "surf", "surgery", "suzuki",
    "sv", "swatch", "swiss", "sx", "sy", "sydney", "systems", "sz", "tab", "taipei", "talk", "taobao",
    "target", "tatamotors", "tatar", "tattoo", "tax", "taxi", "tc", "tci", "td", "tdk", "team", "tech",
    "technology", "tel", "temasek", "tennis", "teva", "tf", "tg", "th", "thd", "theater", "theatre", "tiaa",
    "tickets", "tienda", "tips", "tires", "tirol", "tj", "tjmaxx", "tjx", "tk", "tkmaxx", "tl", "tm",
    "tmall", "tn", "to", "today", "tokyo", "tools", "top", "toray", "toshiba", "total", "tours", "town",
    "toyota", "toys", "tr", "trade", "trading", "training", "travel", "travelers", "travelersinsurance", "trust", "trv", "tt",
    "tube", "tui", "tunes", "tushu", "tv", "tvs", "tw", "tz", "ua", "ubank", "ubs", "ug",
    "uk", "unicom", "university", "uno", "uol", "ups", "us", "uy", "uz", "va", "vacations", "vana",
    "vanguard", "vc", "ve", "vegas", "ventures", "verisign", "versicherung", "vet", "vg", "vi", "viajes", "video",
    "vig", "viking", "villas", "vin", "vip", "virgin", "visa", "vision", "viva", "vivo", "vlaanderen", "vn",
    "vodka", "volvo", "vote", "voting", "voto", "voyage", "vu", "wales", "walmart", "walter", "wang", "wanggou",
    "watch", "watches", "weather", "weatherchannel", "webcam", "weber", "website", "wed", "wedding", "weibo", "weir", "wf",
    "whoswho", "wien", "wiki", "williamhill", "win", "windows", "wine", "winners", "wme", "wolterskluwer", "woodside", "work",
    "works", "world", "wow", "ws", "wtc", "wtf", "xbox", "xerox", "xihuan", "xin", "xxx", "xyz",
    "yachts", "yahoo", "yamaxun", "yandex", "ye", "yodobashi", "yoga", "yokohama", "you", "youtube", "yt", "yun",
    "za", "zappos", "zara", "zero", "zip", "zm", "zone", "zuerich", "zw",
];

fn parse_ipv4(h: &str) -> Option<[u8; 4]> {
    let mut parts = h.split('.');
    let a = parts.next()?.parse::<u8>().ok()?;
    let b = parts.next()?.parse::<u8>().ok()?;
    let c = parts.next()?.parse::<u8>().ok()?;
    let d = parts.next()?.parse::<u8>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some([a, b, c, d])
}

fn is_local_or_private_ipv4([a, b, _, _]: [u8; 4]) -> bool {
    a == 127 || a == 0 || a == 10 || (a == 192 && b == 168) || (a == 172 && (16..=31).contains(&b))
}

pub fn url_query(raw: &str) -> Option<String> {
    let q = raw.trim();
    if q.is_empty() || q.chars().any(|c| c.is_whitespace()) {
        return None;
    }
    let low = q.to_ascii_lowercase();
    if low.starts_with("http://") || low.starts_with("https://") {
        return Some(q.to_string());
    }
    let authority = q.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() {
        return None;
    }
    let (host, has_port) = match authority.split_once(':') {
        Some((h, port_str)) => {
            if port_str.is_empty() || port_str.len() > 5 || !port_str.chars().all(|c| c.is_ascii_digit()) {
                return None;
            }
            let port: u32 = port_str.parse().ok()?;
            if !(1..=65535).contains(&port) {
                return None;
            }
            (h, true)
        }
        None => (authority, false),
    };
    let host_low = host.to_ascii_lowercase();
    if host_low == "localhost" {
        return Some(format!("http://{q}"));
    }
    if let Some(ip) = parse_ipv4(&host_low) {
        let scheme = if is_local_or_private_ipv4(ip) { "http" } else { "https" };
        return Some(format!("{scheme}://{q}"));
    }
    if host_low.is_empty() || host_low.starts_with('.') || host_low.ends_with('.') {
        return None;
    }
    let labels: Vec<&str> = host_low.split('.').collect();
    if labels.iter().any(|l| {
        l.is_empty()
            || l.starts_with('-')
            || l.ends_with('-')
            || !l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
    }) {
        return None;
    }
    if has_port {
        return if host_low.chars().any(|c| c.is_ascii_alphabetic()) {
            Some(format!("https://{q}"))
        } else {
            None
        };
    }
    if labels.len() >= 2 {
        let tld = *labels.last().unwrap_or(&"");
        if tld.starts_with("xn--") || ICANN_TLDS.binary_search(&tld).is_ok() {
            return Some(format!("https://{q}"));
        }
    }
    None
}

pub fn web_query(raw: &str) -> Option<String> {
    let q = raw.trim();
    let rest = q.strip_prefix('?')?.trim();
    if rest.is_empty() {
        return None;
    }
    Some(format!("https://duckduckgo.com/?q={}", percent_encode(rest)))
}

pub fn command_query(raw: &str) -> Option<String> {
    let q = raw.trim();
    let rest = q.strip_prefix('>')?.trim();
    if rest.is_empty() {
        return None;
    }
    Some(rest.to_string())
}

pub fn power_matches(raw: &str) -> Vec<&'static str> {
    let q = fold_text(raw.trim());
    if q.is_empty() || q.chars().count() < 3 {
        return Vec::new();
    }
    let table: &[(&str, &[&str])] = &[
        ("lock", &["lock", "lock screen", "قفل", "قفل صفحه"]),
        ("suspend", &["suspend", "sleep", "خواب", "اسلیپ"]),
        ("logout", &["logout", "log out", "خروج", "خروج از حساب"]),
        ("reboot", &["reboot", "restart", "ریستارت", "راه اندازی مجدد"]),
        ("shutdown", &["shutdown", "shut down", "power off", "poweroff", "خاموش", "خاموش کردن"]),
    ];
    let mut out = Vec::new();
    for (action, keys) in table {
        let hit = keys.iter().any(|k| {
            let k = fold_text(k);
            k == q || k.starts_with(&q) || q.starts_with(&k)
        });
        if hit {
            out.push(*action);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escape_like_escapes_wildcards() {
        assert_eq!(escape_like("a%b_c\\d"), "a\\%b\\_c\\\\d");
    }

    #[test]
    fn math_query_evaluates_and_rejects_plain_words() {
        assert_eq!(math_query("2+2*3").unwrap().0, "8");
        assert_eq!(math_query("(1+2)^2").unwrap().0, "9");
        assert_eq!(math_query("sqrt(16)").unwrap().0, "4");
        assert_eq!(math_query("=۲*۵").unwrap().0, "10");
        assert_eq!(math_query("10/4").unwrap().0, "2.5");
        assert_eq!(math_query("1/0"), None);
        assert_eq!(math_query("report"), None);
        assert_eq!(math_query("chrome"), None);
    }

    #[test]
    fn utility_queries_detect_url_web_cmd_and_power() {
        assert_eq!(url_query("example.com/a b"), None);
        assert_eq!(url_query("example.com/a").unwrap(), "https://example.com/a");
        assert_eq!(url_query("git.najm.ac").unwrap(), "https://git.najm.ac");
        assert_eq!(url_query("git.najm.ac/maxv/repo").unwrap(), "https://git.najm.ac/maxv/repo");
        assert_eq!(url_query("git.najm.ac:8443").unwrap(), "https://git.najm.ac:8443");
        assert_eq!(url_query("localhost:3000").unwrap(), "http://localhost:3000");
        assert_eq!(url_query("192.168.1.1:8080").unwrap(), "http://192.168.1.1:8080");
        assert_eq!(url_query("chat.deep"), None);
        assert_eq!(url_query("site:github.com"), None);
        assert_eq!(url_query("12:30"), None);
        assert_eq!(url_query("report.pdf"), None);
        assert_eq!(web_query("? weather tehran").unwrap(), "https://duckduckgo.com/?q=weather+tehran");
        assert_eq!(command_query("> echo hi").unwrap(), "echo hi");
        assert_eq!(power_matches("shutdown"), vec!["shutdown"]);
        assert!(power_matches("sh").is_empty());
    }

    #[test]
    fn reindex_and_search_files_round_trip() {
        let base = std::env::temp_dir().join(format!("hl-launcher-test-{}", std::process::id()));
        let dir = base.join("root");
        let dir2 = base.join("root2");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        std::fs::create_dir_all(&dir2).unwrap();
        std::fs::write(dir.join("Report_1405.pdf"), b"x").unwrap();
        std::fs::write(dir.join("sub/كتاب.txt"), b"y").unwrap();
        std::fs::write(&dir2.join("SecondRoot.txt"), b"w").unwrap();
        std::fs::write(dir.join(".hidden.txt"), b"z").unwrap();
        let db = base.join("files.db");
        std::env::set_var("HERMES_LITE_FILES_DB", &db);
        let n = rebuild_index(&[
            dir.to_string_lossy().into_owned(),
            dir2.to_string_lossy().into_owned(),
        ])
        .unwrap();
        assert_eq!(n, 3);
        let hit = search_files("report", 10);
        assert_eq!(hit.len(), 1);
        assert_eq!(hit[0].name, "Report_1405.pdf");
        let fa = search_files("کتاب", 10);
        assert_eq!(fa.len(), 1);
        assert_eq!(search_files("secondroot", 10).len(), 1);
        assert!(search_files("hidden", 10).is_empty());
        std::env::remove_var("HERMES_LITE_FILES_DB");
        let _ = std::fs::remove_dir_all(&base);
    }
}
