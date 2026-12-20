use base64::Engine as _;
use rand::{Rng, SeedableRng};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const MAIL_BASE: &str = "https://api.mail.tm";

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Mailbox {
    email: String,
    uuid: String,
    token: String,
    expire_time: u64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct AnonEnvelope {
    c: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct AnonPayload {
    op: String,
    #[serde(default)]
    body: Value,
}

fn err(msg: impl Into<String>) -> String {
    msg.into()
}

// Диагностика в файл: WebView-консоль не видна в release-сборке.
fn diag(line: &str) {
    use std::io::Write as _;
    let path = std::env::temp_dir().join("tahcmils-desktop.log");
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        let _ = writeln!(f, "{} {}", chrono_stamp(), line);
    }
}

fn chrono_stamp() -> String {
    let d = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    let secs = d.as_secs();
    format!("{}", secs)
}

async fn mail_json(
    method: &str,
    path: &str,
    body: Option<Value>,
    token: Option<&str>,
) -> Result<(u16, Value), String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| err(format!("HTTP client: {}", e)))?;

    let mut req = client
        .request(
            method.parse().map_err(|_| err("bad method"))?,
            format!("{}{}", MAIL_BASE, path),
        )
        .header("Accept", "application/json");

    if let Some(t) = token {
        req = req.header("Authorization", format!("Bearer {}", t));
    }
    if let Some(b) = body {
        // reqwest сам выставит Content-Type: application/json для .json().
        req = req.json(&b);
    }

    diag(&format!("mail_json -> {} {} token={}", method, path, token.is_some()));
    let resp = req
        .send()
        .await
        .map_err(|e| {
            diag(&format!("mail_json SEND ERR {} {}: {}", method, path, e));
            err(format!("mail.tm request failed: {}", e))
        })?;
    let status = resp.status().as_u16();
    let text = resp.text().await.unwrap_or_default();
    diag(&format!("mail_json <- {} {} status={} len={}", method, path, status, text.len()));
    let value = serde_json::from_str::<Value>(&text).unwrap_or(Value::Null);
    Ok((status, value))
}

fn as_list(v: &Value) -> Vec<Value> {
    if let Some(a) = v.as_array() {
        return a.clone();
    }
    if let Some(a) = v.get("hydra:member").and_then(|m| m.as_array()) {
        return a.clone();
    }
    Vec::new()
}

#[tauri::command]
async fn anon_op(envelope: AnonEnvelope) -> Result<Value, String> {
    diag(&format!("anon_op invoke c_len={}", envelope.c.len()));
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(envelope.c.as_bytes())
        .map_err(|e| {
            diag(&format!("anon_op base64 ERR: {}", e));
            err(format!("bad base64: {}", e))
        })?;
    let payload: AnonPayload =
        serde_json::from_slice(&decoded).map_err(|e| err(format!("bad payload: {}", e)))?;

    let op = payload.op.trim().to_lowercase();
    diag(&format!("anon_op op={}", op));
    match op.as_str() {
        "new" | "c" | "mk" | "create" | "mailbox" | "inbox" | "m1" => anon_new().await,
        "read" | "r" | "rd" | "code" | "otp" | "r1" => anon_read(&payload.body).await,
        _ => Err(err("unknown anon op")),
    }
}

async fn anon_new() -> Result<Value, String> {
    let (status, domains) = mail_json("GET", "/domains", None, None).await?;
    if !(200..300).contains(&status) {
        return Err(err(format!("mail.tm domains: {}", status)));
    }
    let list: Vec<String> = as_list(&domains)
        .iter()
        .filter_map(|d| d.get("domain").and_then(|v| v.as_str()).map(String::from))
        .collect();
    if list.is_empty() {
        return Err(err("mail.tm вернул пустой список доменов"));
    }

    let mut rng = rand::rngs::StdRng::from_entropy();
    let domain = &list[rng.gen_range(0..list.len())];
    let hex: String = (0..10)
        .map(|_| format!("{:x}", rng.gen_range(0..16)))
        .collect();
    let email = format!("mils{}@{}", hex, domain);

    let pass: String = (0..32)
        .map(|_| format!("{:x}", rng.gen_range(0..16)))
        .collect();
    let (status, created) = mail_json(
        "POST",
        "/accounts",
        Some(json!({ "address": email, "password": pass })),
        None,
    )
    .await?;
    if !(200..300).contains(&status) {
        let msg = created
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        return Err(err(format!("mail.tm account: {} {}", status, msg)));
    }

    let (status, auth) = mail_json(
        "POST",
        "/token",
        Some(json!({ "address": email, "password": pass })),
        None,
    )
    .await?;
    if !(200..300).contains(&status) {
        return Err(err(format!("mail.tm token: {}", status)));
    }
    let token = auth
        .get("token")
        .and_then(|v| v.as_str())
        .ok_or_else(|| err("mail.tm не вернул токен"))?;

    let uuid = created
        .get("id")
        .or_else(|| auth.get("id"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    diag(&format!("anon_new OK {}", email));
    Ok(serde_json::to_value(Mailbox {
        email,
        uuid,
        token: token.to_string(),
        expire_time: 0,
    })
    .map_err(|e| err(e.to_string()))?)
}

#[tauri::command]
async fn anon_new_mailbox() -> Result<Value, String> {
    anon_new().await
}

fn strip_html(s: &str) -> String {
    let mut out = String::new();
    let mut inside = false;
    for ch in s.chars() {
        if ch == '<' {
            inside = true;
            continue;
        }
        if ch == '>' {
            inside = false;
            out.push(' ');
            continue;
        }
        if !inside {
            out.push(ch);
        }
    }
    out.replace("&nbsp;", " ").replace("&amp;", "&")
}

// Regex-free standalone 6-digit finder: avoids pulling in a regex crate.
fn find_six_digits(s: &str) -> Option<String> {
    let chars: Vec<char> = s.chars().collect();
    let mut i = 0;
    let mut last = None;
    while i + 5 < chars.len() {
        if chars[i].is_ascii_digit()
            && chars[i + 1].is_ascii_digit()
            && chars[i + 2].is_ascii_digit()
            && chars[i + 3].is_ascii_digit()
            && chars[i + 4].is_ascii_digit()
            && chars[i + 5].is_ascii_digit()
        {
            let prev_digit = i > 0 && chars[i - 1].is_ascii_digit();
            let next_digit = i + 6 < chars.len() && chars[i + 6].is_ascii_digit();
            if !prev_digit && !next_digit {
                last = Some(chars[i..i + 6].iter().collect());
            }
            i += 6;
        } else {
            i += 1;
        }
    }
    last
}

async fn anon_read(body: &Value) -> Result<Value, String> {
    diag("anon_read start");
    let token = body
        .get("token")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    if token.is_empty() {
        return Err(err("Нет данных ящика"));
    }
    let lastime = body
        .get("lastime")
        .and_then(|v| v.as_u64())
        .or_else(|| {
            body.get("lastime")
                .and_then(|v| v.as_i64())
                .map(|n| n as u64)
        })
        .unwrap_or(0);

    let (status, data) = mail_json("GET", "/messages?page=1", None, Some(token)).await?;
    if status == 401 {
        return Err(err("Сессия ящика истекла, создайте ящик заново"));
    }
    if !(200..300).contains(&status) {
        return Err(err(format!("mail.tm messages: {}", status)));
    }

    let items = as_list(&data);
    let mut fresh = 0u64;
    for msg in &items {
        let created = msg.get("createdAt").and_then(|v| v.as_str()).unwrap_or("");
        // RFC3339 millis -> epoch ms (enough to compare with JS Date.now()).
        let time = parse_rfc3339_ms(created);
        if lastime > 0 && time > 0 && time <= lastime {
            continue;
        }
        let id = msg.get("id").and_then(|v| v.as_str()).unwrap_or("");
        if id.is_empty() {
            continue;
        }
        fresh += 1;
        let subject = msg.get("subject").and_then(|v| v.as_str()).unwrap_or("");
        let intro = msg.get("intro").and_then(|v| v.as_str()).unwrap_or("");

        if let Some(code) = find_six_digits(subject).or_else(|| find_six_digits(intro)) {
            return Ok(json!({
                "code": code,
                "messageId": id,
                "subject": subject,
                "time": time
            }));
        }

        let (ds, detail) = mail_json(
            "GET",
            &format!("/messages/{}", urlencode(id)),
            None,
            Some(token),
        )
        .await?;
        if (200..300).contains(&ds) {
            let text = detail.get("text").and_then(|v| v.as_str()).unwrap_or("");
            let html = detail.get("html").and_then(|v| v.as_str()).unwrap_or("");
            let combined = format!("{} {} {}", text, strip_html(html), intro);
            if let Some(code) = find_six_digits(&combined) {
                return Ok(json!({
                    "code": code,
                    "messageId": id,
                    "subject": subject,
                    "time": time
                }));
            }
        }
    }

    Ok(json!({
        "code": "",
        "time": lastime,
        "count": items.len(),
        "fresh": fresh
    }))
}

#[tauri::command]
async fn anon_read_code(body: Value) -> Result<Value, String> {
    anon_read(&body).await
}

fn urlencode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

fn parse_rfc3339_ms(s: &str) -> u64 {
    // Extract YYYY-MM-DDTHH:MM:SS(.mmm) and treat as UTC.
    let b = s.as_bytes();
    if b.len() < 19 {
        return 0;
    }
    let num = |a: usize, n: usize| -> u64 {
        s.get(a..a + n)
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(0)
    };
    let y = num(0, 4) as i64;
    let mo = num(5, 2) as i64;
    let d = num(8, 2) as i64;
    let h = num(11, 2) as i64;
    let mi = num(14, 2) as i64;
    let se = num(17, 2) as i64;
    let ms = if b.len() > 20 && b[19] == b'.' {
        num(20, 3)
    } else {
        0
    };

    // Days from civil date (Howard Hinnant algorithm).
    let y2 = y - if mo <= 2 { 1 } else { 0 };
    let era = if y2 >= 0 { y2 } else { y2 - 399 } / 400;
    let yoe = y2 - era * 400;
    let mp = mo + if mo > 2 { -3 } else { 9 };
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    let secs = days * 86400 + h * 3600 + mi * 60 + se;
    if secs < 0 {
        return 0;
    }
    (secs as u64) * 1000 + ms
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .invoke_handler(tauri::generate_handler![
            anon_op,
            anon_new_mailbox,
            anon_read_code
        ])
        .run(tauri::generate_context!())
        .expect("error while running TahcMils desktop");
}
