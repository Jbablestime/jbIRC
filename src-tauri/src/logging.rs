use chrono::{Local, NaiveDateTime, TimeZone, Utc};
use serde::Serialize;
use std::fs::{self, File, OpenOptions};
use std::io::{BufWriter, Read, Seek, SeekFrom, Write};
use std::path::PathBuf;
use std::sync::mpsc::{self, SyncSender};
use tauri::{AppHandle, Manager};

enum LogCommand {
    Append(String),
    Flush(mpsc::Sender<()>),
    Clear(mpsc::Sender<Result<(), String>>),
}

pub struct LogStore {
    log_dir: PathBuf,
    tx: SyncSender<LogCommand>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BufferHistoryEntry {
    pub nick: String,
    pub message: String,
    pub time: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub iso_time: Option<String>,
    #[serde(rename = "type")]
    pub msg_type: String,
}

impl LogStore {
    pub fn new(app: &AppHandle) -> Result<Self, String> {
        let base_dir = app
            .path()
            .app_data_dir()
            .map_err(|e| format!("Failed to resolve app data dir: {}", e))?;
        let log_dir = base_dir.join("logs");
        Self::from_dir(log_dir)
    }

    pub fn from_dir(log_dir: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(&log_dir)
            .map_err(|e| format!("Failed to create logs directory: {}", e))?;

        let log_file = log_dir.join("chat_history.txt");
        let (tx, rx) = mpsc::sync_channel::<LogCommand>(2048);

        std::thread::Builder::new()
            .name("jbirc-logger".to_string())
            .spawn(move || {
                let open_writer = |path: &PathBuf| -> Option<BufWriter<File>> {
                    OpenOptions::new()
                        .create(true)
                        .append(true)
                        .open(path)
                        .ok()
                        .map(BufWriter::new)
                };

                let mut writer = open_writer(&log_file);

                while let Ok(cmd) = rx.recv() {
                    let mut should_flush = false;
                    match cmd {
                        LogCommand::Append(line) => {
                            if writer.is_none() {
                                writer = open_writer(&log_file);
                            }
                            if let Some(w) = writer.as_mut() {
                                let _ = w.write_all(line.as_bytes());
                                should_flush = true;
                            }
                        }
                        LogCommand::Flush(ack) => {
                            if let Some(w) = writer.as_mut() {
                                let _ = w.flush();
                            }
                            let _ = ack.send(());
                        }
                        LogCommand::Clear(ack) => {
                            writer = None;
                            let res = if log_file.exists() {
                                fs::write(&log_file, "")
                                    .map_err(|e| format!("Failed to clear log file: {}", e))
                            } else {
                                Ok(())
                            };
                            let _ = ack.send(res);
                        }
                    }

                    // Drain any queued appends in one batch before flushing
                    while let Ok(next_cmd) = rx.try_recv() {
                        match next_cmd {
                            LogCommand::Append(line) => {
                                if writer.is_none() {
                                    writer = open_writer(&log_file);
                                }
                                if let Some(w) = writer.as_mut() {
                                    let _ = w.write_all(line.as_bytes());
                                    should_flush = true;
                                }
                            }
                            LogCommand::Flush(ack) => {
                                if let Some(w) = writer.as_mut() {
                                    let _ = w.flush();
                                    should_flush = false;
                                }
                                let _ = ack.send(());
                            }
                            LogCommand::Clear(ack) => {
                                writer = None;
                                should_flush = false;
                                let res = if log_file.exists() {
                                    fs::write(&log_file, "")
                                        .map_err(|e| format!("Failed to clear log file: {}", e))
                                } else {
                                    Ok(())
                                };
                                let _ = ack.send(res);
                            }
                        }
                    }

                    if should_flush {
                        if let Some(w) = writer.as_mut() {
                            let _ = w.flush();
                        }
                    }
                }
            })
            .map_err(|e| format!("Failed to spawn logger thread: {}", e))?;

        Ok(Self { log_dir, tx })
    }

    pub fn log_dir(&self) -> &PathBuf {
        &self.log_dir
    }

    pub fn log_file_path(&self) -> PathBuf {
        self.log_dir.join("chat_history.txt")
    }

    pub fn append(&self, kind: &str, nick: &str, target: &str, message: &str) {
        let timestamp = Local::now().format("%Y-%m-%d %H:%M:%S");
        let stripped = strip_irc_formatting(message);
        let line = format!("[{}] [{}] <{}> ({}): {}\n", timestamp, kind, nick, target, stripped);
        let _ = self.tx.try_send(LogCommand::Append(line));
    }

    pub fn read_tail(&self, max_lines: usize) -> Result<String, String> {
        let (ack_tx, ack_rx) = mpsc::channel();
        if self.tx.send(LogCommand::Flush(ack_tx)).is_ok() {
            let _ = ack_rx.recv();
        }

        let path = self.log_file_path();
        if !path.exists() {
            return Ok(String::new());
        }

        let mut file = File::open(&path)
            .map_err(|e| format!("Failed to open log file: {}", e))?;
        let file_len = file
            .metadata()
            .map_err(|e| format!("Failed to stat log file: {}", e))?
            .len();

        const MAX_TAIL_BYTES: u64 = 128 * 1024;
        let skip_partial_first = file_len > MAX_TAIL_BYTES;
        if skip_partial_first {
            file.seek(SeekFrom::End(-(MAX_TAIL_BYTES as i64)))
                .map_err(|e| format!("Failed to seek log file: {}", e))?;
        }

        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes)
            .map_err(|e| format!("Failed to read log file: {}", e))?;
        let content = String::from_utf8_lossy(&bytes);

        let mut lines: Vec<&str> = content.lines().collect();
        if skip_partial_first && !lines.is_empty() {
            lines.remove(0);
        }
        let start = lines.len().saturating_sub(max_lines);
        Ok(lines[start..].join("\n"))
    }

    pub fn clear(&self) -> Result<(), String> {
        let (ack_tx, ack_rx) = mpsc::channel();
        self.tx
            .send(LogCommand::Clear(ack_tx))
            .map_err(|_| "Logger thread unavailable".to_string())?;
        ack_rx
            .recv()
            .map_err(|_| "Logger thread closed".to_string())?
    }

    pub fn read_buffer_history(
        &self,
        target: &str,
        my_nick: Option<&str>,
        limit: usize,
        offset: usize,
    ) -> Result<Vec<BufferHistoryEntry>, String> {
        let target_clean = target.trim();
        if target_clean.is_empty() || target_clean.eq_ignore_ascii_case("System") {
            return Ok(Vec::new());
        }

        let (ack_tx, ack_rx) = mpsc::channel();
        if self.tx.send(LogCommand::Flush(ack_tx)).is_ok() {
            let _ = ack_rx.recv();
        }

        let path = self.log_file_path();
        if !path.exists() {
            return Ok(Vec::new());
        }

        let mut file = File::open(&path)
            .map_err(|e| format!("Failed to open log file: {}", e))?;
        let file_len = file
            .metadata()
            .map_err(|e| format!("Failed to stat log file: {}", e))?
            .len();

        const MAX_HISTORY_SCAN_BYTES: u64 = 1024 * 1024;
        let skip_first = file_len > MAX_HISTORY_SCAN_BYTES;
        if skip_first {
            file.seek(SeekFrom::End(-(MAX_HISTORY_SCAN_BYTES as i64)))
                .map_err(|e| format!("Failed to seek log file: {}", e))?;
        }

        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes)
            .map_err(|e| format!("Failed to read log file: {}", e))?;
        let content = String::from_utf8_lossy(&bytes);

        let is_channel = target_clean.starts_with('#') || target_clean.starts_with('&');
        let mut matched: Vec<BufferHistoryEntry> = Vec::new();
        let mut last_key: Option<(String, String, String, Option<i64>)> = None;

        for (idx, line) in content.lines().enumerate() {
            if skip_first && idx == 0 {
                continue;
            }
            if let Some((entry, log_nick, log_target, ts_secs)) = parse_log_line(line) {
                let belongs = if is_channel {
                    log_target.eq_ignore_ascii_case(target_clean)
                } else {
                    log_target.eq_ignore_ascii_case(target_clean)
                        || (log_nick.eq_ignore_ascii_case(target_clean)
                            && my_nick.is_some_and(|me| log_target.eq_ignore_ascii_case(me)))
                };
                if belongs {
                    let key_nick = entry.nick.to_lowercase();
                    let is_dup = last_key.as_ref().is_some_and(|(pn, pt, pm, pts)| {
                        *pn == key_nick
                            && *pt == entry.msg_type
                            && *pm == entry.message
                            && match (*pts, ts_secs) {
                                (Some(a), Some(b)) => (b - a).abs() <= 2,
                                _ => matched.last().is_some_and(|prev| prev.time == entry.time),
                            }
                    });
                    if !is_dup {
                        last_key = Some((key_nick, entry.msg_type.clone(), entry.message.clone(), ts_secs));
                        matched.push(entry);
                    }
                }
            }
        }

        if matched.len() <= offset {
            return Ok(Vec::new());
        }
        let end = matched.len() - offset;
        let start = end.saturating_sub(limit.max(1));
        Ok(matched[start..end].to_vec())
    }
}

fn parse_log_line(line: &str) -> Option<(BufferHistoryEntry, String, String, Option<i64>)> {
    // Expected format: [YYYY-MM-DD HH:MM:SS] [KIND] <nick> (target): message
    let rest = line.strip_prefix('[')?;
    let (ts_full, rest) = rest.split_once("] [")?;
    let (kind, rest) = rest.split_once("] <")?;
    let (nick, rest) = rest.split_once("> (")?;
    let (target, msg) = rest.split_once("): ")?;

    let msg_type = match kind {
        "MSG" | "SENT" => "message",
        "ACTION" => "action",
        "NOTICE" => "notice",
        _ => return None,
    };

    let hhmm = ts_full.get(11..16).unwrap_or("00:00").to_string();
    let parsed_dt = NaiveDateTime::parse_from_str(ts_full, "%Y-%m-%d %H:%M:%S")
        .ok()
        .and_then(|ndt| Local.from_local_datetime(&ndt).single());
    let ts_secs = parsed_dt.map(|dt| dt.timestamp());
    let iso_time = parsed_dt.map(|dt| dt.with_timezone(&Utc).to_rfc3339());

    Some((
        BufferHistoryEntry {
            nick: nick.to_string(),
            message: msg.to_string(),
            time: hhmm,
            iso_time,
            msg_type: msg_type.to_string(),
        },
        nick.to_string(),
        target.to_string(),
        ts_secs,
    ))
}

fn strip_irc_formatting(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\r' | '\n' => out.push(' '),
            '\x02' | '\x0F' | '\x11' | '\x16' | '\x1D' | '\x1E' | '\x1F' | '\x01' => {}
            '\x03' => {
                let mut fg_count = 0;
                while fg_count < 2 && chars.peek().is_some_and(|ch| ch.is_ascii_digit()) {
                    chars.next();
                    fg_count += 1;
                }
                if fg_count > 0 && chars.peek() == Some(&',') {
                    let mut clone = chars.clone();
                    clone.next();
                    if clone.peek().is_some_and(|ch| ch.is_ascii_digit()) {
                        chars.next();
                        let mut bg_count = 0;
                        while bg_count < 2 && chars.peek().is_some_and(|ch| ch.is_ascii_digit()) {
                            chars.next();
                            bg_count += 1;
                        }
                    }
                }
            }
            _ => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_mirc_formatting_codes() {
        assert_eq!(strip_irc_formatting("\x02bold\x02 \x0304,12red\x03 normal\x0F"), "bold red normal");
        assert_eq!(strip_irc_formatting("\x0312text, more"), "text, more");
    }

    #[test]
    fn appends_reads_tail_and_clears_logs() {
        let dir = std::env::temp_dir().join(format!("jbirc-log-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let store = LogStore::from_dir(dir.clone()).unwrap();

        store.append("MSG", "alice", "#TPP", "hello");
        store.append("MSG", "bob", "#TPP", "world");
        let tail = store.read_tail(1).unwrap();
        assert!(tail.contains("<bob> (#TPP): world"));
        assert!(!tail.contains("alice"));

        store.clear().unwrap();
        assert_eq!(store.read_tail(10).unwrap(), "");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn reads_paginated_buffer_history() {
        let dir = std::env::temp_dir().join(format!("jbirc-buf-hist-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let store = LogStore::from_dir(dir.clone()).unwrap();

        store.append("MSG", "alice", "#chan", "first");
        store.append("MSG", "bob", "#other", "skip me");
        store.append("SENT", "me", "#chan", "second");
        store.append("ACTION", "alice", "#chan", "waves");

        let page1 = store.read_buffer_history("#CHAN", Some("me"), 2, 0).unwrap();
        assert_eq!(page1.len(), 2);
        assert_eq!(page1[0].message, "second");
        assert_eq!(page1[1].msg_type, "action");

        let page2 = store.read_buffer_history("#CHAN", Some("me"), 2, 2).unwrap();
        assert_eq!(page2.len(), 1);
        assert_eq!(page2[0].message, "first");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn deduplicates_duplicate_history_entries() {
        let dir = std::env::temp_dir().join(format!("jbirc-buf-dedup-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let store = LogStore::from_dir(dir.clone()).unwrap();

        store.append("SENT", "me", "#chan", "hello world");
        store.append("MSG", "me", "#chan", "hello world");
        store.append("MSG", "alice", "#chan", "hi there");
        store.append("MSG", "alice", "#chan", "hi there");

        let page = store.read_buffer_history("#chan", Some("me"), 10, 0).unwrap();
        assert_eq!(page.len(), 2);
        assert_eq!(page[0].message, "hello world");
        assert_eq!(page[1].message, "hi there");

        let _ = fs::remove_dir_all(&dir);
    }
}
