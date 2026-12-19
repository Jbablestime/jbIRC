use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use chrono::{Local, SecondsFormat, Utc};
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{
    CertificateDer, PrivateKeyDer, PrivatePkcs1KeyDer, PrivatePkcs8KeyDer, PrivateSec1KeyDer,
    ServerName, UnixTime,
};
use rustls::{ClientConfig, DigitallySignedStruct, RootCertStore, SignatureScheme};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;
use tokio::sync::{mpsc, watch, Mutex};
use tokio::time::{sleep, timeout};
use tokio_rustls::TlsConnector;

use crate::logging::LogStore;
use crate::socks::{connect_via_proxy, BoxedStream, ProxyType};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const READ_PING_INTERVAL: Duration = Duration::from_secs(90);

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProxyConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_proxy_type")]
    pub r#type: String,
    #[serde(default = "default_proxy_host")]
    pub host: String,
    #[serde(default = "default_proxy_port")]
    pub port: serde_json::Value,
}

fn default_proxy_type() -> String {
    "SOCKS5".to_string()
}

fn default_proxy_host() -> String {
    "127.0.0.1".to_string()
}

fn default_proxy_port() -> serde_json::Value {
    serde_json::json!(9050)
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ConnectRequest {
    #[serde(default)]
    pub server_id: Option<String>,
    pub nick: String,
    #[serde(default)]
    pub alt_nick: String,
    pub server: String,
    pub port: serde_json::Value,
    #[serde(default)]
    pub channels: Vec<String>,
    #[serde(default = "default_true")]
    pub tls: bool,
    #[serde(default = "default_true")]
    pub allow_invalid_certs: bool,
    pub proxy: Option<ProxyConfig>,
    #[serde(default = "default_client_name")]
    pub client: String,
    #[serde(default)]
    pub server_password: String,
    #[serde(default)]
    pub sasl_enabled: bool,
    #[serde(default = "default_sasl_mechanism")]
    pub sasl_mechanism: String,
    #[serde(default)]
    pub sasl_account: String,
    #[serde(default)]
    pub sasl_password: String,
    #[serde(default)]
    pub client_cert_pem: String,
    #[serde(default)]
    pub client_key_pem: String,
    #[serde(default = "default_true")]
    pub auto_reconnect: bool,
    #[serde(default)]
    pub perform_commands: Vec<String>,
    #[serde(default = "default_client_name")]
    pub quit_message: String,
}

fn default_true() -> bool {
    true
}

fn default_client_name() -> String {
    "jbIRC".to_string()
}

fn default_sasl_mechanism() -> String {
    "PLAIN".to_string()
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendMessageRequest {
    #[serde(default)]
    pub server_id: Option<String>,
    pub target: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ServerCaps {
    pub echo_message: bool,
    pub chathistory: bool,
    pub message_tags: bool,
    pub typing: bool,
    pub read_marker: bool,
    pub batch: bool,
    pub away_notify: bool,
    pub account_notify: bool,
    pub extended_join: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IrcStatusEvent {
    pub server_id: String,
    pub state: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub nick: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub caps: Option<ServerCaps>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelUser {
    pub nick: String,
    pub mode: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hostname: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub away: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModeChange {
    pub nick: String,
    pub adding: bool,
    pub prefix: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IrcMessageEvent {
    pub server_id: String,
    pub nick: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
    pub message: String,
    #[serde(rename = "type")]
    pub msg_type: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hostname: Option<String>,
    pub time: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub iso_time: Option<String>,
    pub client: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub users: Option<Vec<ChannelUser>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mode_changes: Option<Vec<ModeChange>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub msgid: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub batch_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub batch_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub away: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channel_count: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub extra: Option<String>,
}

#[derive(Debug)]
pub enum OutgoingCommand {
    Say { target: String, text: String },
    Notice { target: String, text: String },
    Action { target: String, text: String },
    Join { channel: String, key: Option<String> },
    Part { channel: String, reason: Option<String> },
    Nick { new_nick: String },
    Topic { channel: String, topic: Option<String> },
    Kick { channel: String, nick: String, reason: Option<String> },
    Mode { target: String, modes: String },
    Away { reason: Option<String> },
    Ctcp { target: String, command: String },
    Whois { nick: String },
    List { pattern: Option<String> },
    Typing { target: String, state: String },
    Chathistory { target: String, selector: String, limit: u16 },
    Markread { target: String, timestamp: String },
    Raw { line: String },
    Quit { reason: String },
}

pub struct ConnectionHandle {
    pub active_conn_id: Arc<AtomicU64>,
    pub cmd_tx: mpsc::Sender<OutgoingCommand>,
    pub shutdown_tx: watch::Sender<bool>,
    pub active_nick: Arc<Mutex<String>>,
    pub caps: Arc<Mutex<ServerCaps>>,
    pub quit_message: String,
}

pub struct IrcManager {
    next_id: AtomicU64,
    connections: Mutex<HashMap<String, ConnectionHandle>>,
}

impl IrcManager {
    pub fn new() -> Self {
        Self {
            next_id: AtomicU64::new(1),
            connections: Mutex::new(HashMap::new()),
        }
    }

    pub async fn disconnect(&self, server_id: Option<&str>) {
        let handles: Vec<ConnectionHandle> = {
            let mut guard = self.connections.lock().await;
            match server_id {
                Some(id) => guard.remove(id).into_iter().collect(),
                None => guard.drain().map(|(_, v)| v).collect(),
            }
        };

        for conn in handles {
            conn.active_conn_id.store(0, Ordering::SeqCst);
            let reason = if conn.quit_message.trim().is_empty() {
                "jbIRC".to_string()
            } else {
                conn.quit_message.clone()
            };
            let _ = conn.cmd_tx.send(OutgoingCommand::Quit { reason }).await;
            sleep(Duration::from_millis(80)).await;
            let _ = conn.shutdown_tx.send(true);
        }
    }

    pub async fn connect(
        &self,
        app: AppHandle,
        logs: Arc<LogStore>,
        req: ConnectRequest,
    ) -> Result<(), String> {
        let nick = sanitize_irc_token(&req.nick);
        let server = sanitize_irc_token(&req.server);
        if nick.is_empty() || server.is_empty() {
            return Err("Nickname and server host are required".to_string());
        }
        let port = parse_port(&req.port).ok_or_else(|| "Invalid server port".to_string())?;
        let server_id = req
            .server_id
            .as_deref()
            .map(sanitize_irc_token)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| server.clone());

        // Validate client cert/key up front if either is supplied
        if !req.client_cert_pem.trim().is_empty() || !req.client_key_pem.trim().is_empty() {
            parse_client_identity_pem(&req.client_cert_pem, &req.client_key_pem)?;
        }

        // Replace any existing connection with the same server_id cleanly
        self.disconnect(Some(&server_id)).await;

        let conn_id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let active_conn_id = Arc::new(AtomicU64::new(conn_id));
        let (cmd_tx, cmd_rx) = mpsc::channel::<OutgoingCommand>(256);
        let (shutdown_tx, shutdown_rx) = watch::channel(false);
        let active_nick = Arc::new(Mutex::new(nick.clone()));
        let caps_state = Arc::new(Mutex::new(ServerCaps::default()));
        let quit_message = if req.quit_message.trim().is_empty() {
            "jbIRC".to_string()
        } else {
            req.quit_message.trim().to_string()
        };

        {
            let mut guard = self.connections.lock().await;
            guard.insert(
                server_id.clone(),
                ConnectionHandle {
                    active_conn_id: Arc::clone(&active_conn_id),
                    cmd_tx,
                    shutdown_tx: shutdown_tx.clone(),
                    active_nick: Arc::clone(&active_nick),
                    caps: Arc::clone(&caps_state),
                    quit_message,
                },
            );
        }

        let req_cloned = ConnectRequest {
            server_id: Some(server_id.clone()),
            nick,
            server,
            port: serde_json::json!(port),
            ..req
        };

        tauri::async_runtime::spawn(async move {
            run_with_reconnect(
                server_id,
                conn_id,
                active_conn_id,
                app,
                logs,
                req_cloned,
                port,
                cmd_rx,
                shutdown_rx,
                active_nick,
                caps_state,
            )
            .await;
        });

        Ok(())
    }

    pub async fn send_message(
        &self,
        app: &AppHandle,
        logs: &LogStore,
        req: SendMessageRequest,
    ) -> Result<(), String> {
        let (server_id, cmd_tx, current_nick, server_caps) = {
            let guard = self.connections.lock().await;
            let entry = match req.server_id.as_deref().filter(|s| !s.is_empty()) {
                Some(id) => guard.get(id).map(|h| (id.to_string(), h)),
                None => guard.iter().next().map(|(id, h)| (id.clone(), h)),
            };
            let (id, conn) = entry.ok_or_else(|| "Not connected to an IRC server".to_string())?;
            let nick = conn.active_nick.lock().await.clone();
            let caps = conn.caps.lock().await.clone();
            (id, conn.cmd_tx.clone(), nick, caps)
        };

        let raw_msg = req.message.replace(['\r', '\n'], " ");
        let target = sanitize_irc_token(&req.target);

        if raw_msg.starts_with('/') {
            let mut parts = raw_msg.splitn(2, ' ');
            let cmd = parts.next().unwrap_or("").to_lowercase();
            let rest = parts.next().unwrap_or("").trim();

            match cmd.as_str() {
                "/msg" | "/query" | "/q" => {
                    let mut args = rest.splitn(2, ' ');
                    let dest = sanitize_irc_token(args.next().unwrap_or(""));
                    let text = args.next().unwrap_or("").trim();
                    if !dest.is_empty() && !text.is_empty() {
                        send_chunked_privmsg(&cmd_tx, &dest, text).await?;
                        if !server_caps.echo_message {
                            logs.append("SENT", &current_nick, &dest, text);
                        }
                    }
                }
                "/notice" => {
                    let mut args = rest.splitn(2, ' ');
                    let dest = sanitize_irc_token(args.next().unwrap_or(""));
                    let text = args.next().unwrap_or("").trim();
                    if !dest.is_empty() && !text.is_empty() {
                        cmd_tx
                            .send(OutgoingCommand::Notice {
                                target: dest.clone(),
                                text: text.to_string(),
                            })
                            .await
                            .map_err(|_| "IRC connection closed".to_string())?;
                        if !server_caps.echo_message {
                            logs.append("NOTICE", &current_nick, &dest, text);
                        }
                    }
                }
                "/me" => {
                    if !target.is_empty() && target != "System" && !rest.is_empty() {
                        cmd_tx
                            .send(OutgoingCommand::Action {
                                target: target.clone(),
                                text: rest.to_string(),
                            })
                            .await
                            .map_err(|_| "IRC connection closed".to_string())?;
                        if !server_caps.echo_message {
                            logs.append("ACTION", &current_nick, &target, rest);
                        }
                    }
                }
                "/join" | "/j" => {
                    let mut args = rest.split_whitespace();
                    let channel = sanitize_irc_token(args.next().unwrap_or(""));
                    let key = args.next().map(sanitize_irc_token).filter(|k| !k.is_empty());
                    if !channel.is_empty() {
                        cmd_tx
                            .send(OutgoingCommand::Join { channel, key })
                            .await
                            .map_err(|_| "IRC connection closed".to_string())?;
                    }
                }
                "/part" => {
                    let mut args = rest.splitn(2, ' ');
                    let first = sanitize_irc_token(args.next().unwrap_or(""));
                    let (channel, reason) = if first.is_empty() {
                        (target.clone(), None)
                    } else if first.starts_with('#') || first.starts_with('&') {
                        let reason = args.next().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
                        (first, reason)
                    } else {
                        (target.clone(), Some(rest.to_string()))
                    };
                    if !channel.is_empty() && channel != "System" {
                        cmd_tx
                            .send(OutgoingCommand::Part { channel, reason })
                            .await
                            .map_err(|_| "IRC connection closed".to_string())?;
                    }
                }
                "/nick" => {
                    let new_nick = sanitize_irc_token(rest);
                    if !new_nick.is_empty() {
                        cmd_tx
                            .send(OutgoingCommand::Nick { new_nick })
                            .await
                            .map_err(|_| "IRC connection closed".to_string())?;
                    }
                }
                "/topic" => {
                    if !target.is_empty() && target != "System" {
                        let topic = if rest.is_empty() {
                            None
                        } else {
                            Some(rest.to_string())
                        };
                        cmd_tx
                            .send(OutgoingCommand::Topic {
                                channel: target,
                                topic,
                            })
                            .await
                            .map_err(|_| "IRC connection closed".to_string())?;
                    }
                }
                "/kick" => {
                    if !target.is_empty() && target != "System" {
                        let mut args = rest.splitn(2, ' ');
                        let kick_nick = sanitize_irc_token(args.next().unwrap_or(""));
                        let reason = args.next().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
                        if !kick_nick.is_empty() {
                            cmd_tx
                                .send(OutgoingCommand::Kick {
                                    channel: target,
                                    nick: kick_nick,
                                    reason,
                                })
                                .await
                                .map_err(|_| "IRC connection closed".to_string())?;
                        }
                    }
                }
                "/ban" | "/unban" | "/op" | "/deop" | "/voice" | "/devoice" => {
                    if !target.is_empty() && target != "System" && !rest.is_empty() {
                        let who = sanitize_irc_token(rest);
                        let flag = match cmd.as_str() {
                            "/ban" => "+b",
                            "/unban" => "-b",
                            "/op" => "+o",
                            "/deop" => "-o",
                            "/voice" => "+v",
                            "/devoice" => "-v",
                            _ => "+o",
                        };
                        let mask = if (cmd == "/ban" || cmd == "/unban") && !who.contains('!') {
                            format!("*!*@*") // if bare nick, try nick!*@*
                                .replacen('*', &who, 1)
                        } else {
                            who
                        };
                        cmd_tx
                            .send(OutgoingCommand::Mode {
                                target,
                                modes: format!("{} {}", flag, mask),
                            })
                            .await
                            .map_err(|_| "IRC connection closed".to_string())?;
                    }
                }
                "/mode" => {
                    if !rest.is_empty() {
                        let mut args = rest.splitn(2, ' ');
                        let first = sanitize_irc_token(args.next().unwrap_or(""));
                        let (mode_target, modes) = if first.starts_with('#') || first.starts_with('&') || first == current_nick {
                            (first, args.next().unwrap_or("").trim().to_string())
                        } else if !target.is_empty() && target != "System" {
                            (target, rest.to_string())
                        } else {
                            (current_nick.clone(), rest.to_string())
                        };
                        if !mode_target.is_empty() && !modes.is_empty() {
                            cmd_tx
                                .send(OutgoingCommand::Mode {
                                    target: mode_target,
                                    modes,
                                })
                                .await
                                .map_err(|_| "IRC connection closed".to_string())?;
                        }
                    }
                }
                "/away" => {
                    let reason = if rest.is_empty() { None } else { Some(rest.to_string()) };
                    cmd_tx
                        .send(OutgoingCommand::Away { reason })
                        .await
                        .map_err(|_| "IRC connection closed".to_string())?;
                }
                "/ctcp" => {
                    let mut args = rest.splitn(2, ' ');
                    let dest = sanitize_irc_token(args.next().unwrap_or(""));
                    let ctcp_cmd = args.next().unwrap_or("").trim();
                    if !dest.is_empty() && !ctcp_cmd.is_empty() {
                        cmd_tx
                            .send(OutgoingCommand::Ctcp {
                                target: dest,
                                command: ctcp_cmd.to_string(),
                            })
                            .await
                            .map_err(|_| "IRC connection closed".to_string())?;
                    }
                }
                "/whois" | "/w" => {
                    let who_nick = sanitize_irc_token(rest);
                    if !who_nick.is_empty() {
                        cmd_tx
                            .send(OutgoingCommand::Whois { nick: who_nick })
                            .await
                            .map_err(|_| "IRC connection closed".to_string())?;
                    }
                }
                "/list" => {
                    let pattern = if rest.is_empty() { None } else { Some(rest.to_string()) };
                    cmd_tx
                        .send(OutgoingCommand::List { pattern })
                        .await
                        .map_err(|_| "IRC connection closed".to_string())?;
                }
                "/typing" => {
                    if server_caps.message_tags && !target.is_empty() && target != "System" {
                        let state = match rest.to_lowercase().as_str() {
                            "active" | "paused" | "done" => rest.to_lowercase(),
                            _ => "active".to_string(),
                        };
                        let _ = cmd_tx.send(OutgoingCommand::Typing { target, state }).await;
                    }
                }
                "/chathistory" => {
                    if server_caps.chathistory {
                        let mut args = rest.split_whitespace();
                        let hist_target = sanitize_irc_token(args.next().unwrap_or(&target));
                        let before_ts = args.next().unwrap_or("*").to_string();
                        let limit = args
                            .next()
                            .and_then(|s| s.parse::<u16>().ok())
                            .unwrap_or(50)
                            .min(100);
                        let selector = if before_ts == "*" {
                            "*".to_string()
                        } else if before_ts.starts_with("timestamp=") {
                            before_ts
                        } else {
                            format!("timestamp={}", before_ts)
                        };
                        if !hist_target.is_empty() && hist_target != "System" {
                            cmd_tx
                                .send(OutgoingCommand::Chathistory {
                                    target: hist_target,
                                    selector,
                                    limit,
                                })
                                .await
                                .map_err(|_| "IRC connection closed".to_string())?;
                        }
                    }
                }
                "/markread" => {
                    if server_caps.read_marker {
                        let mut args = rest.split_whitespace();
                        let dest = sanitize_irc_token(args.next().unwrap_or(&target));
                        let ts = args
                            .next()
                            .map(|s| s.to_string())
                            .unwrap_or_else(now_iso);
                        if !dest.is_empty() && dest != "System" {
                            let _ = cmd_tx
                                .send(OutgoingCommand::Markread {
                                    target: dest,
                                    timestamp: ts,
                                })
                                .await;
                        }
                    }
                }
                "/quit" => {
                    let reason = if rest.is_empty() {
                        "jbIRC".to_string()
                    } else {
                        rest.to_string()
                    };
                    cmd_tx
                        .send(OutgoingCommand::Quit { reason })
                        .await
                        .map_err(|_| "IRC connection closed".to_string())?;
                }
                "/raw" | "/quote" => {
                    if !rest.is_empty() {
                        cmd_tx
                            .send(OutgoingCommand::Raw {
                                line: rest.to_string(),
                            })
                            .await
                            .map_err(|_| "IRC connection closed".to_string())?;
                    }
                }
                _ => {
                    emit_message(
                        app,
                        IrcMessageEvent {
                            server_id,
                            nick: "System".to_string(),
                            target: Some(if target.is_empty() {
                                "System".to_string()
                            } else {
                                target
                            }),
                            message: format!("Unknown command: {}", cmd),
                            msg_type: "system".to_string(),
                            hostname: None,
                            time: now_hhmm(),
                            iso_time: Some(now_iso()),
                            client: "jbIRC".to_string(),
                            users: None,
                            mode_changes: None,
                            msgid: None,
                            batch_id: None,
                            batch_type: None,
                            account: None,
                            away: None,
                            channel_count: None,
                            extra: None,
                        },
                    );
                }
            }
        } else if !target.is_empty() && target != "System" {
            send_chunked_privmsg(&cmd_tx, &target, &raw_msg).await?;
            if !server_caps.echo_message {
                logs.append("SENT", &current_nick, &target, &raw_msg);
            }
        }

        Ok(())
    }
}

async fn send_chunked_privmsg(
    cmd_tx: &mpsc::Sender<OutgoingCommand>,
    target: &str,
    text: &str,
) -> Result<(), String> {
    const MAX_CHUNK_BYTES: usize = 380;
    let mut current = String::new();
    for ch in text.chars() {
        if current.len() + ch.len_utf8() > MAX_CHUNK_BYTES && !current.is_empty() {
            cmd_tx
                .send(OutgoingCommand::Say {
                    target: target.to_string(),
                    text: std::mem::take(&mut current),
                })
                .await
                .map_err(|_| "IRC connection closed".to_string())?;
        }
        current.push(ch);
    }
    if !current.is_empty() {
        cmd_tx
            .send(OutgoingCommand::Say {
                target: target.to_string(),
                text: current,
            })
            .await
            .map_err(|_| "IRC connection closed".to_string())?;
    }
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SessionEnd {
    Fatal,
    UserQuit,
    Retryable,
}

#[allow(clippy::too_many_arguments)]
async fn run_with_reconnect(
    server_id: String,
    conn_id: u64,
    active_conn_id: Arc<AtomicU64>,
    app: AppHandle,
    logs: Arc<LogStore>,
    mut req: ConnectRequest,
    port: u16,
    mut cmd_rx: mpsc::Receiver<OutgoingCommand>,
    mut shutdown_rx: watch::Receiver<bool>,
    active_nick: Arc<Mutex<String>>,
    caps_state: Arc<Mutex<ServerCaps>>,
) {
    let is_current = || active_conn_id.load(Ordering::SeqCst) == conn_id;
    let mut backoff_secs = 3u64;
    let mut ever_connected = false;
    let mut tracked_channels: Vec<String> = req
        .channels
        .iter()
        .map(|c| sanitize_irc_token(c))
        .filter(|c| !c.is_empty())
        .collect();

    loop {
        if *shutdown_rx.borrow() || !is_current() {
            break;
        }

        req.channels = tracked_channels.clone();
        let outcome = run_irc_session(
            &server_id,
            conn_id,
            &active_conn_id,
            &app,
            &logs,
            &req,
            port,
            &mut cmd_rx,
            &mut shutdown_rx,
            &active_nick,
            &caps_state,
            &mut tracked_channels,
            &mut ever_connected,
        )
        .await;

        if outcome != SessionEnd::Retryable || !req.auto_reconnect || !ever_connected {
            break;
        }
        if *shutdown_rx.borrow() || !is_current() {
            break;
        }

        if is_current() {
            emit_status(
                &app,
                &server_id,
                "reconnecting",
                &format!("Connection lost. Reconnecting in {}s...", backoff_secs),
                None,
                None,
            );
            emit_message(
                &app,
                IrcMessageEvent {
                    server_id: server_id.clone(),
                    nick: "System".to_string(),
                    target: Some("System".to_string()),
                    message: format!("Connection lost. Reconnecting in {}s...", backoff_secs),
                    msg_type: "system".to_string(),
                    hostname: None,
                    time: now_hhmm(),
                    iso_time: Some(now_iso()),
                    client: "jbIRC".to_string(),
                    users: None,
                    mode_changes: None,
                    msgid: None,
                    batch_id: None,
                    batch_type: None,
                    account: None,
                    away: None,
                    channel_count: None,
                    extra: None,
                },
            );
        }

        tokio::select! {
            _ = sleep(Duration::from_secs(backoff_secs)) => {}
            _ = shutdown_rx.changed() => {
                if *shutdown_rx.borrow() {
                    break;
                }
            }
        }

        backoff_secs = (backoff_secs * 2).min(30);
    }
}

#[allow(clippy::too_many_arguments)]
async fn run_irc_session(
    server_id: &str,
    conn_id: u64,
    active_conn_id: &Arc<AtomicU64>,
    app: &AppHandle,
    logs: &Arc<LogStore>,
    req: &ConnectRequest,
    port: u16,
    cmd_rx: &mut mpsc::Receiver<OutgoingCommand>,
    shutdown_rx: &mut watch::Receiver<bool>,
    active_nick: &Arc<Mutex<String>>,
    caps_state: &Arc<Mutex<ServerCaps>>,
    tracked_channels: &mut Vec<String>,
    ever_connected: &mut bool,
) -> SessionEnd {
    let is_current = || active_conn_id.load(Ordering::SeqCst) == conn_id;

    let transport_stream: BoxedStream = if let Some(proxy) = req.proxy.as_ref().filter(|p| p.enabled) {
        let proxy_port = match parse_port(&proxy.port) {
            Some(p) => p,
            None => {
                if is_current() {
                    emit_status(app, server_id, "error", "ERROR: Invalid proxy port", None, None);
                }
                return SessionEnd::Fatal;
            }
        };
        let proxy_type = ProxyType::from_str(&proxy.r#type);
        let proxy_tls_config = if proxy_type == ProxyType::Https {
            match build_tls_config(req.allow_invalid_certs, None) {
                Ok(cfg) => Some(cfg),
                Err(e) => {
                    if is_current() {
                        emit_status(app, server_id, "error", &format!("ERROR: {}", e), None, None);
                    }
                    return SessionEnd::Fatal;
                }
            }
        } else {
            None
        };
        if is_current() {
            emit_status(
                app,
                server_id,
                "connecting",
                &format!("Establishing {} tunnel via {}:{}...", proxy.r#type, proxy.host, proxy_port),
                None,
                None,
            );
        }
        match connect_via_proxy(
            proxy_type,
            &proxy.host,
            proxy_port,
            &req.server,
            port,
            CONNECT_TIMEOUT,
            proxy_tls_config,
        )
        .await
        {
            Ok(s) => s,
            Err(err) => {
                logs.append("ERR", "System", "Local", &err);
                if is_current() {
                    emit_status(app, server_id, "error", &format!("ERROR: {}", err), None, None);
                }
                return if *ever_connected {
                    SessionEnd::Retryable
                } else {
                    SessionEnd::Fatal
                };
            }
        }
    } else {
        if is_current() {
            emit_status(
                app,
                server_id,
                "connecting",
                &format!("Connecting to {}:{}...", req.server, port),
                None,
                None,
            );
        }
        let addr = format!("{}:{}", req.server, port);
        match timeout(CONNECT_TIMEOUT, TcpStream::connect(&addr)).await {
            Ok(Ok(s)) => Box::pin(s),
            Ok(Err(e)) => {
                let msg = format!("Connection failed: {}", e);
                logs.append("ERR", "System", "Local", &msg);
                if is_current() {
                    emit_status(app, server_id, "error", &format!("ERROR: {}", msg), None, None);
                }
                return if *ever_connected {
                    SessionEnd::Retryable
                } else {
                    SessionEnd::Fatal
                };
            }
            Err(_) => {
                let msg = format!("Connection to {} timed out", addr);
                logs.append("ERR", "System", "Local", &msg);
                if is_current() {
                    emit_status(app, server_id, "error", &format!("ERROR: {}", msg), None, None);
                }
                return if *ever_connected {
                    SessionEnd::Retryable
                } else {
                    SessionEnd::Fatal
                };
            }
        }
    };

    if *shutdown_rx.borrow() || !is_current() {
        return SessionEnd::UserQuit;
    }

    if req.tls {
        if is_current() {
            emit_status(app, server_id, "connecting", "Performing TLS handshake...", None, None);
        }
        let client_identity = if !req.client_cert_pem.trim().is_empty() && !req.client_key_pem.trim().is_empty() {
            match parse_client_identity_pem(&req.client_cert_pem, &req.client_key_pem) {
                Ok(id) => Some(id),
                Err(e) => {
                    if is_current() {
                        emit_status(app, server_id, "error", &format!("ERROR: {}", e), None, None);
                    }
                    return SessionEnd::Fatal;
                }
            }
        } else {
            None
        };
        let tls_config = match build_tls_config(req.allow_invalid_certs, client_identity) {
            Ok(cfg) => cfg,
            Err(e) => {
                if is_current() {
                    emit_status(app, server_id, "error", &format!("ERROR: {}", e), None, None);
                }
                return SessionEnd::Fatal;
            }
        };
        let server_name = match ServerName::try_from(req.server.clone()) {
            Ok(name) => name,
            Err(_) => {
                if is_current() {
                    emit_status(app, server_id, "error", "ERROR: Invalid server hostname for TLS", None, None);
                }
                return SessionEnd::Fatal;
            }
        };
        let connector = TlsConnector::from(tls_config);
        match timeout(CONNECT_TIMEOUT, connector.connect(server_name, transport_stream)).await {
            Ok(Ok(tls_stream)) => {
                run_protocol_loop(
                    server_id,
                    conn_id,
                    active_conn_id,
                    app,
                    logs,
                    req,
                    tls_stream,
                    cmd_rx,
                    shutdown_rx,
                    active_nick,
                    caps_state,
                    tracked_channels,
                    ever_connected,
                )
                .await
            }
            Ok(Err(e)) => {
                let hint = if !req.allow_invalid_certs {
                    " (if the server uses a self-signed certificate, enable 'Allow Self-Signed Certs')"
                } else {
                    ""
                };
                let msg = format!("TLS handshake failed: {}{}", e, hint);
                logs.append("ERR", "System", "TLS", &msg);
                if is_current() {
                    emit_status(app, server_id, "error", &format!("ERROR: {}", msg), None, None);
                }
                if *ever_connected {
                    SessionEnd::Retryable
                } else {
                    SessionEnd::Fatal
                }
            }
            Err(_) => {
                let msg = "TLS handshake timed out";
                logs.append("ERR", "System", "TLS", msg);
                if is_current() {
                    emit_status(app, server_id, "error", &format!("ERROR: {}", msg), None, None);
                }
                if *ever_connected {
                    SessionEnd::Retryable
                } else {
                    SessionEnd::Fatal
                }
            }
        }
    } else {
        run_protocol_loop(
            server_id,
            conn_id,
            active_conn_id,
            app,
            logs,
            req,
            transport_stream,
            cmd_rx,
            shutdown_rx,
            active_nick,
            caps_state,
            tracked_channels,
            ever_connected,
        )
        .await
    }
}

#[allow(clippy::too_many_arguments)]
async fn run_protocol_loop<S>(
    server_id: &str,
    conn_id: u64,
    active_conn_id: &Arc<AtomicU64>,
    app: &AppHandle,
    logs: &Arc<LogStore>,
    req: &ConnectRequest,
    stream: S,
    cmd_rx: &mut mpsc::Receiver<OutgoingCommand>,
    shutdown_rx: &mut watch::Receiver<bool>,
    active_nick: &Arc<Mutex<String>>,
    caps_state: &Arc<Mutex<ServerCaps>>,
    tracked_channels: &mut Vec<String>,
    ever_connected: &mut bool,
) -> SessionEnd
where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    let is_current = || active_conn_id.load(Ordering::SeqCst) == conn_id;

    let (read_half, mut write_half) = tokio::io::split(stream);
    let mut reader = BufReader::new(read_half);

    let mut init_lines = Vec::new();
    let srv_pass = req.server_password.replace(['\r', '\n'], "");
    if !srv_pass.is_empty() {
        init_lines.push(format!("PASS {}", srv_pass));
    }
    init_lines.push("CAP LS 302".to_string());
    let username = if req.sasl_enabled && !req.sasl_account.trim().is_empty() {
        sanitize_irc_token(&req.sasl_account)
    } else {
        req.nick.clone()
    };
    init_lines.push(format!("NICK {}", req.nick));
    init_lines.push(format!("USER {} 0 * :{}", username, sanitize_irc_token(&req.client)));

    for line in init_lines {
        if let Err(e) = write_irc_line(&mut write_half, &line).await {
            if is_current() {
                emit_status(app, server_id, "error", &format!("ERROR: Failed to send registration: {}", e), None, None);
            }
            return if *ever_connected {
                SessionEnd::Retryable
            } else {
                SessionEnd::Fatal
            };
        }
    }

    let mut current_nick = req.nick.clone();
    let mut tried_alt_nick = false;
    let mut registered = false;
    let mut nick_retries = 0u8;
    let mut cap_multiline = String::new();
    let mut negotiated_caps = ServerCaps::default();
    let mut active_batches: HashMap<String, String> = HashMap::new();
    let mut names_accum: HashMap<String, Vec<ChannelUser>> = HashMap::new();
    let mut line_buf: Vec<u8> = Vec::with_capacity(2048);
    let mut awaiting_pong = false;

    loop {
        line_buf.clear();
        tokio::select! {
            _ = shutdown_rx.changed() => {
                if *shutdown_rx.borrow() {
                    return SessionEnd::UserQuit;
                }
            }
            cmd_opt = cmd_rx.recv() => {
                match cmd_opt {
                    Some(OutgoingCommand::Say { target, text }) => {
                        let line = format!("PRIVMSG {} :{}", target, text);
                        if write_irc_line(&mut write_half, &line).await.is_err() {
                            return SessionEnd::Retryable;
                        }
                    }
                    Some(OutgoingCommand::Notice { target, text }) => {
                        let line = format!("NOTICE {} :{}", target, text);
                        if write_irc_line(&mut write_half, &line).await.is_err() {
                            return SessionEnd::Retryable;
                        }
                    }
                    Some(OutgoingCommand::Action { target, text }) => {
                        let line = format!("PRIVMSG {} :\x01ACTION {}\x01", target, text);
                        if write_irc_line(&mut write_half, &line).await.is_err() {
                            return SessionEnd::Retryable;
                        }
                    }
                    Some(OutgoingCommand::Join { channel, key }) => {
                        let line = match key {
                            Some(k) => format!("JOIN {} {}", channel, k),
                            None => format!("JOIN {}", channel),
                        };
                        if write_irc_line(&mut write_half, &line).await.is_err() {
                            return SessionEnd::Retryable;
                        }
                    }
                    Some(OutgoingCommand::Part { channel, reason }) => {
                        let line = match reason {
                            Some(r) => format!("PART {} :{}", channel, r),
                            None => format!("PART {}", channel),
                        };
                        if write_irc_line(&mut write_half, &line).await.is_err() {
                            return SessionEnd::Retryable;
                        }
                    }
                    Some(OutgoingCommand::Nick { new_nick }) => {
                        let line = format!("NICK {}", new_nick);
                        if write_irc_line(&mut write_half, &line).await.is_err() {
                            return SessionEnd::Retryable;
                        }
                    }
                    Some(OutgoingCommand::Topic { channel, topic }) => {
                        let line = match topic {
                            Some(t) => format!("TOPIC {} :{}", channel, t),
                            None => format!("TOPIC {}", channel),
                        };
                        if write_irc_line(&mut write_half, &line).await.is_err() {
                            return SessionEnd::Retryable;
                        }
                    }
                    Some(OutgoingCommand::Kick { channel, nick, reason }) => {
                        let line = match reason {
                            Some(r) => format!("KICK {} {} :{}", channel, nick, r),
                            None => format!("KICK {} {}", channel, nick),
                        };
                        if write_irc_line(&mut write_half, &line).await.is_err() {
                            return SessionEnd::Retryable;
                        }
                    }
                    Some(OutgoingCommand::Mode { target, modes }) => {
                        let line = format!("MODE {} {}", target, modes);
                        if write_irc_line(&mut write_half, &line).await.is_err() {
                            return SessionEnd::Retryable;
                        }
                    }
                    Some(OutgoingCommand::Away { reason }) => {
                        let line = match reason {
                            Some(r) => format!("AWAY :{}", r),
                            None => "AWAY".to_string(),
                        };
                        if write_irc_line(&mut write_half, &line).await.is_err() {
                            return SessionEnd::Retryable;
                        }
                    }
                    Some(OutgoingCommand::Ctcp { target, command }) => {
                        let line = format!("PRIVMSG {} :\x01{}\x01", target, command);
                        if write_irc_line(&mut write_half, &line).await.is_err() {
                            return SessionEnd::Retryable;
                        }
                    }
                    Some(OutgoingCommand::Whois { nick }) => {
                        let line = format!("WHOIS {}", nick);
                        if write_irc_line(&mut write_half, &line).await.is_err() {
                            return SessionEnd::Retryable;
                        }
                    }
                    Some(OutgoingCommand::List { pattern }) => {
                        let line = match pattern {
                            Some(p) => format!("LIST {}", p),
                            None => "LIST".to_string(),
                        };
                        if write_irc_line(&mut write_half, &line).await.is_err() {
                            return SessionEnd::Retryable;
                        }
                    }
                    Some(OutgoingCommand::Typing { target, state }) => {
                        let line = format!("@+typing={} TAGMSG {}", state, target);
                        if write_irc_line(&mut write_half, &line).await.is_err() {
                            return SessionEnd::Retryable;
                        }
                    }
                    Some(OutgoingCommand::Chathistory { target, selector, limit }) => {
                        let line = if selector == "*" {
                            format!("CHATHISTORY LATEST {} * {}", target, limit)
                        } else {
                            format!("CHATHISTORY BEFORE {} {} {}", target, selector, limit)
                        };
                        if write_irc_line(&mut write_half, &line).await.is_err() {
                            return SessionEnd::Retryable;
                        }
                    }
                    Some(OutgoingCommand::Markread { target, timestamp }) => {
                        let line = format!("MARKREAD {} timestamp={}", target, timestamp);
                        if write_irc_line(&mut write_half, &line).await.is_err() {
                            return SessionEnd::Retryable;
                        }
                    }
                    Some(OutgoingCommand::Raw { line }) => {
                        if write_irc_line(&mut write_half, &line).await.is_err() {
                            return SessionEnd::Retryable;
                        }
                    }
                    Some(OutgoingCommand::Quit { reason }) => {
                        let _ = write_irc_line(&mut write_half, &format!("QUIT :{}", reason)).await;
                        if is_current() {
                            emit_status(app, server_id, "disconnected", "Disconnected by user", None, None);
                        }
                        return SessionEnd::UserQuit;
                    }
                    None => return SessionEnd::UserQuit,
                }
            }
            read_res = timeout(READ_PING_INTERVAL, reader.read_until(b'\n', &mut line_buf)) => {
                match read_res {
                    Ok(Ok(0)) => {
                        if is_current() && !*shutdown_rx.borrow() {
                            let msg = if registered {
                                "Disconnected by server".to_string()
                            } else {
                                "ERROR: Server closed the connection before registration".to_string()
                            };
                            emit_status(app, server_id, if registered { "disconnected" } else { "error" }, &msg, None, None);
                        }
                        return if registered { SessionEnd::Retryable } else { SessionEnd::Fatal };
                    }
                    Ok(Ok(_)) => {
                        awaiting_pong = false;
                        let raw_line = String::from_utf8_lossy(&line_buf);
                        let trimmed = raw_line.trim_end_matches(['\r', '\n']);
                        if trimmed.is_empty() {
                            continue;
                        }
                        let Some(parsed) = parse_irc_message(trimmed) else {
                            continue;
                        };
                        let iso_time = parsed.server_time.clone().or_else(|| Some(now_iso()));
                        let msg_time = parsed
                            .server_time
                            .as_deref()
                            .and_then(format_server_time)
                            .unwrap_or_else(now_hhmm);
                        let msgid = parsed.tags.get("msgid").cloned();
                        let batch_id = parsed.tags.get("batch").cloned();
                        let batch_type = batch_id
                            .as_ref()
                            .and_then(|bid| active_batches.get(bid).cloned());
                        let is_history_batch = matches!(
                            batch_type.as_deref().map(|s| s.to_ascii_lowercase()).as_deref(),
                            Some("chathistory" | "draft/chathistory" | "znc.in/playback")
                        );
                        let tag_account = parsed.tags.get("account").cloned();

                        let base_event = |nick: String, target: Option<String>, message: String, msg_type: &str| IrcMessageEvent {
                            server_id: server_id.to_string(),
                            nick,
                            target,
                            message,
                            msg_type: msg_type.to_string(),
                            hostname: parsed.prefix_host.clone(),
                            time: msg_time.clone(),
                            iso_time: iso_time.clone(),
                            client: "jbIRC".to_string(),
                            users: None,
                            mode_changes: None,
                            msgid: msgid.clone(),
                            batch_id: batch_id.clone(),
                            batch_type: batch_type.clone(),
                            account: tag_account.clone(),
                            away: None,
                            channel_count: None,
                            extra: None,
                        };

                        match parsed.command.as_str() {
                            "PING" => {
                                let token = parsed.params.first().map(|s| s.as_str()).unwrap_or("");
                                let _ = write_irc_line(&mut write_half, &format!("PONG :{}", token)).await;
                            }
                            "PONG" => {
                                awaiting_pong = false;
                            }
                            "CAP" => {
                                let sub = parsed.params.get(1).map(|s| s.to_uppercase()).unwrap_or_default();
                                if sub == "LS" {
                                    let is_mult = parsed.params.get(2).map(|s| s == "*").unwrap_or(false);
                                    let caps_str = if is_mult {
                                        parsed.params.get(3).map(|s| s.as_str()).unwrap_or("")
                                    } else {
                                        parsed.params.get(2).map(|s| s.as_str()).unwrap_or("")
                                    };
                                    if !cap_multiline.is_empty() {
                                        cap_multiline.push(' ');
                                    }
                                    cap_multiline.push_str(caps_str);

                                    if !is_mult {
                                        let available: Vec<&str> = cap_multiline
                                            .split_whitespace()
                                            .map(|c| c.split('=').next().unwrap_or(""))
                                            .collect();
                                        let wanted_caps = [
                                            "multi-prefix",
                                            "userhost-in-names",
                                            "away-notify",
                                            "account-notify",
                                            "extended-join",
                                            "server-time",
                                            "batch",
                                            "echo-message",
                                            "labeled-response",
                                            "message-tags",
                                            "chathistory",
                                            "draft/chathistory",
                                            "read-marker",
                                            "draft/read-marker",
                                        ];
                                        let mut to_req = Vec::new();
                                        for wanted in wanted_caps {
                                            if available.iter().any(|c| c.eq_ignore_ascii_case(wanted)) {
                                                to_req.push(wanted);
                                            }
                                        }
                                        let has_sasl = available.iter().any(|c| c.eq_ignore_ascii_case("sasl"));
                                        if req.sasl_enabled && has_sasl {
                                            to_req.push("sasl");
                                        } else if req.sasl_enabled && !has_sasl && is_current() {
                                            emit_status(app, server_id, "status", "SASL Error: Server does not advertise SASL capability", None, None);
                                        }
                                        cap_multiline.clear();

                                        if to_req.is_empty() {
                                            let _ = write_irc_line(&mut write_half, "CAP END").await;
                                        } else {
                                            let _ = write_irc_line(&mut write_half, &format!("CAP REQ :{}", to_req.join(" "))).await;
                                        }
                                    }
                                } else if sub == "ACK" {
                                    let acked = parsed.params.get(2).map(|s| s.as_str()).unwrap_or("");
                                    let ack_set: HashSet<String> = acked
                                        .split_whitespace()
                                        .map(|s| s.to_lowercase())
                                        .collect();
                                    negotiated_caps.echo_message |= ack_set.contains("echo-message");
                                    negotiated_caps.chathistory |= ack_set.contains("chathistory") || ack_set.contains("draft/chathistory");
                                    negotiated_caps.message_tags |= ack_set.contains("message-tags");
                                    negotiated_caps.typing |= ack_set.contains("message-tags");
                                    negotiated_caps.read_marker |= ack_set.contains("read-marker") || ack_set.contains("draft/read-marker");
                                    negotiated_caps.batch |= ack_set.contains("batch");
                                    negotiated_caps.away_notify |= ack_set.contains("away-notify");
                                    negotiated_caps.account_notify |= ack_set.contains("account-notify");
                                    negotiated_caps.extended_join |= ack_set.contains("extended-join");
                                    *caps_state.lock().await = negotiated_caps.clone();

                                    if req.sasl_enabled && ack_set.contains("sasl") {
                                        let mech = if req.sasl_mechanism.eq_ignore_ascii_case("EXTERNAL") {
                                            "EXTERNAL"
                                        } else {
                                            "PLAIN"
                                        };
                                        let _ = write_irc_line(&mut write_half, &format!("AUTHENTICATE {}", mech)).await;
                                    } else {
                                        let _ = write_irc_line(&mut write_half, "CAP END").await;
                                    }
                                } else if sub == "NAK" {
                                    if req.sasl_enabled && is_current() {
                                        emit_status(app, server_id, "status", "SASL Error: Server rejected SASL request", None, None);
                                    }
                                    let _ = write_irc_line(&mut write_half, "CAP END").await;
                                }
                            }
                            "AUTHENTICATE" => {
                                if parsed.params.first().map(|s| s.as_str()) == Some("+") {
                                    if req.sasl_mechanism.eq_ignore_ascii_case("EXTERNAL") {
                                        let acct = req.sasl_account.trim();
                                        let auth_arg = if acct.is_empty() {
                                            "+".to_string()
                                        } else {
                                            BASE64.encode(acct.as_bytes())
                                        };
                                        let _ = write_irc_line(&mut write_half, &format!("AUTHENTICATE {}", auth_arg)).await;
                                    } else {
                                        let acct = if req.sasl_account.trim().is_empty() {
                                            current_nick.as_str()
                                        } else {
                                            req.sasl_account.trim()
                                        };
                                        let payload = format!("\0{}\0{}", acct, req.sasl_password);
                                        let encoded = BASE64.encode(payload.as_bytes());
                                        let _ = write_irc_line(&mut write_half, &format!("AUTHENTICATE {}", encoded)).await;
                                    }
                                }
                            }
                            "900" | "903" => {
                                let info = parsed.params.last().cloned().unwrap_or_else(|| "Authenticated".to_string());
                                logs.append("SYS", &current_nick, "SASL", &info);
                                if is_current() {
                                    emit_status(app, server_id, "status", &info, None, None);
                                }
                                if parsed.command == "903" {
                                    let _ = write_irc_line(&mut write_half, "CAP END").await;
                                }
                            }
                            "904" | "905" | "906" | "907" => {
                                let err_msg = parsed.params.last().cloned().unwrap_or_else(|| "SASL authentication failed".to_string());
                                logs.append("ERR", "System", "SASL", &err_msg);
                                if is_current() {
                                    emit_status(app, server_id, "status", &format!("SASL Error: {}", err_msg), None, None);
                                }
                                let _ = write_irc_line(&mut write_half, "CAP END").await;
                            }
                            "001" => {
                                registered = true;
                                *ever_connected = true;
                                if let Some(server_nick) = parsed.params.first() {
                                    if !server_nick.is_empty() {
                                        current_nick = server_nick.clone();
                                        *active_nick.lock().await = current_nick.clone();
                                    }
                                }
                                logs.append("SYS", "System", "Server", &format!("Connected to {} as {}", req.server, current_nick));
                                if is_current() {
                                    emit_status(
                                        app,
                                        server_id,
                                        "connected",
                                        "Connected",
                                        Some(current_nick.clone()),
                                        Some(negotiated_caps.clone()),
                                    );
                                    emit_message(
                                        app,
                                        base_event(
                                            "System".to_string(),
                                            Some("System".to_string()),
                                            format!("Connected to {} as {}", req.server, current_nick),
                                            "system",
                                        ),
                                    );
                                }
                                for channel in tracked_channels.iter() {
                                    let ch = sanitize_irc_token(channel);
                                    if !ch.is_empty() {
                                        let _ = write_irc_line(&mut write_half, &format!("JOIN {}", ch)).await;
                                    }
                                }
                                // Execute configured on-connect perform commands
                                for raw_cmd in &req.perform_commands {
                                    let cmd_trimmed = raw_cmd.trim();
                                    if cmd_trimmed.is_empty() {
                                        continue;
                                    }
                                    let irc_line = translate_perform_command(cmd_trimmed);
                                    if !irc_line.is_empty() {
                                        let _ = write_irc_line(&mut write_half, &irc_line).await;
                                    }
                                }
                            }
                            "433" => {
                                if !registered && !tried_alt_nick && !req.alt_nick.trim().is_empty() && req.alt_nick.trim() != current_nick {
                                    tried_alt_nick = true;
                                    current_nick = sanitize_irc_token(&req.alt_nick);
                                    *active_nick.lock().await = current_nick.clone();
                                    let _ = write_irc_line(&mut write_half, &format!("NICK {}", current_nick)).await;
                                } else if !registered && nick_retries < 3 {
                                    nick_retries += 1;
                                    current_nick.push('_');
                                    *active_nick.lock().await = current_nick.clone();
                                    let _ = write_irc_line(&mut write_half, &format!("NICK {}", current_nick)).await;
                                } else if !registered {
                                    if is_current() {
                                        emit_status(app, server_id, "error", "ERROR: Nickname is already in use", None, None);
                                    }
                                    return SessionEnd::Fatal;
                                } else if is_current() {
                                    let text = parsed.params.last().cloned().unwrap_or_else(|| "Nickname already in use".to_string());
                                    emit_message(app, base_event("System".to_string(), Some("System".to_string()), text, "system"));
                                }
                            }
                            "BATCH" => {
                                if let Some(ref_param) = parsed.params.first() {
                                    if let Some(batch_id_new) = ref_param.strip_prefix('+') {
                                        let b_type = parsed.params.get(1).cloned().unwrap_or_else(|| "unknown".to_string());
                                        let b_target = parsed.params.get(2).cloned();
                                        active_batches.insert(batch_id_new.to_string(), b_type.clone());
                                        if is_current() {
                                            let mut ev = base_event("System".to_string(), b_target, b_type.clone(), "batch_start");
                                            ev.batch_id = Some(batch_id_new.to_string());
                                            ev.batch_type = Some(b_type);
                                            emit_message(app, ev);
                                        }
                                    } else if let Some(batch_id_end) = ref_param.strip_prefix('-') {
                                        let b_type = active_batches.remove(batch_id_end);
                                        if is_current() {
                                            let mut ev = base_event("System".to_string(), None, b_type.clone().unwrap_or_default(), "batch_end");
                                            ev.batch_id = Some(batch_id_end.to_string());
                                            ev.batch_type = b_type;
                                            emit_message(app, ev);
                                        }
                                    }
                                }
                            }
                            "TAGMSG" => {
                                if let Some(target) = parsed.params.first() {
                                    if let Some(typing_state) = parsed.tags.get("+typing") {
                                        let nick = parsed.prefix_nick.clone().unwrap_or_default();
                                        if !nick.is_empty() && nick != current_nick && is_current() {
                                            emit_message(
                                                app,
                                                base_event(nick, Some(target.clone()), typing_state.clone(), "typing"),
                                            );
                                        }
                                    }
                                }
                            }
                            "AWAY" => {
                                let nick = parsed.prefix_nick.clone().unwrap_or_default();
                                let reason = parsed.params.first().cloned().filter(|s| !s.is_empty());
                                let is_away = reason.is_some();
                                if !nick.is_empty() && is_current() {
                                    let mut ev = base_event(nick, Some("System".to_string()), reason.unwrap_or_default(), "away");
                                    ev.away = Some(is_away);
                                    emit_message(app, ev);
                                }
                            }
                            "ACCOUNT" => {
                                let nick = parsed.prefix_nick.clone().unwrap_or_default();
                                let acct = parsed.params.first().cloned().filter(|s| s != "*" && !s.is_empty());
                                if !nick.is_empty() && is_current() {
                                    let mut ev = base_event(nick, Some("System".to_string()), acct.clone().unwrap_or_default(), "account");
                                    ev.account = acct;
                                    emit_message(app, ev);
                                }
                            }
                            "321" => {
                                // RPL_LISTSTART
                            }
                            "322" => {
                                // RPL_LIST: <client> <channel> <visible> :<topic>
                                if parsed.params.len() >= 4 && is_current() {
                                    let channel = parsed.params[1].clone();
                                    let count = parsed.params[2].parse::<u32>().unwrap_or(0);
                                    let topic = parsed.params[3].clone();
                                    let mut ev = base_event("LIST".to_string(), Some(channel.clone()), topic, "list_item");
                                    ev.channel_count = Some(count);
                                    ev.extra = Some(channel);
                                    emit_message(app, ev);
                                }
                            }
                            "323" => {
                                // RPL_LISTEND
                                if is_current() {
                                    emit_message(app, base_event("LIST".to_string(), Some("System".to_string()), String::new(), "list_end"));
                                }
                            }
                            "352" => {
                                // RPL_WHOREPLY: <me> <channel> <user> <host> <server> <nick> <flags> :<hops> <realname>
                                if parsed.params.len() >= 7 && is_current() {
                                    let channel = parsed.params[1].clone();
                                    let host = parsed.params[3].clone();
                                    let nick = parsed.params[5].clone();
                                    let flags = &parsed.params[6];
                                    let is_away = flags.starts_with('G');
                                    let modes: String = flags
                                        .chars()
                                        .filter(|c| ['~', '&', '@', '%', '+'].contains(c))
                                        .collect();
                                    let mut ev = base_event(
                                        nick,
                                        if channel.starts_with('#') || channel.starts_with('&') {
                                            Some(channel)
                                        } else {
                                            None
                                        },
                                        String::new(),
                                        "who_user",
                                    );
                                    ev.hostname = Some(host);
                                    ev.away = Some(is_away);
                                    if !modes.is_empty() {
                                        ev.extra = Some(modes);
                                    }
                                    emit_message(app, ev);
                                }
                            }
                            "315" => {
                                // RPL_ENDOFWHO
                            }
                            "324" => {
                                // RPL_CHANNELMODEIS: <me> <channel> <modes> [...]
                                if parsed.params.len() >= 3 && is_current() {
                                    let channel = parsed.params[1].clone();
                                    let modes = parsed.params[2].clone();
                                    let mut ev = base_event("Server".to_string(), Some(channel), modes.clone(), "channel_mode");
                                    ev.extra = Some(modes);
                                    emit_message(app, ev);
                                }
                            }
                            "353" => {
                                if parsed.params.len() >= 4 {
                                    let channel = parsed.params[2].clone();
                                    let raw_names = &parsed.params[3];
                                    let entry = names_accum.entry(channel).or_default();
                                    for token in raw_names.split_whitespace() {
                                        let (mode, nick_or_mask) = split_nick_prefix(token);
                                        let (nick, hostname) = if let Some((n, user_host)) = nick_or_mask.split_once('!') {
                                            let host = user_host.split_once('@').map(|(_, h)| h.to_string());
                                            (n, host)
                                        } else {
                                            (nick_or_mask, None)
                                        };
                                        if !nick.is_empty() {
                                            entry.push(ChannelUser {
                                                nick: nick.to_string(),
                                                mode: mode.to_string(),
                                                hostname,
                                                away: None,
                                                account: None,
                                            });
                                        }
                                    }
                                }
                            }
                            "366" => {
                                if let Some(channel) = parsed.params.get(1) {
                                    if let Some(users) = names_accum.remove(channel) {
                                        if is_current() {
                                            let mut ev = base_event("System".to_string(), Some(channel.clone()), String::new(), "names");
                                            ev.users = Some(users);
                                            emit_message(app, ev);
                                        }
                                    }
                                    if channel.starts_with('#') || channel.starts_with('&') {
                                        let _ = write_irc_line(&mut write_half, &format!("WHO {}", channel)).await;
                                        let _ = write_irc_line(&mut write_half, &format!("MODE {}", channel)).await;
                                    }
                                }
                            }
                            "332" => {
                                if parsed.params.len() >= 3 && is_current() {
                                    let channel = parsed.params[1].clone();
                                    let topic = parsed.params[2].clone();
                                    emit_message(app, base_event("Topic".to_string(), Some(channel.clone()), topic.clone(), "topic"));
                                    emit_message(app, base_event("Topic".to_string(), Some(channel), format!("is: {}", topic), "system"));
                                }
                            }
                            "TOPIC" => {
                                if let (Some(channel), Some(topic)) = (parsed.params.first(), parsed.params.get(1)) {
                                    let nick = parsed.prefix_nick.clone().unwrap_or_else(|| "Server".to_string());
                                    if is_current() {
                                        emit_message(app, base_event(nick.clone(), Some(channel.clone()), topic.clone(), "topic"));
                                        emit_message(app, base_event(nick, Some(channel.clone()), format!("changed topic to: {}", topic), "system"));
                                    }
                                }
                            }
                            "MODE" => {
                                if let (Some(target), Some(mode_str)) = (parsed.params.first(), parsed.params.get(1)) {
                                    let setter = parsed
                                        .prefix_nick
                                        .clone()
                                        .or_else(|| parsed.prefix_server.clone())
                                        .unwrap_or_else(|| "Server".to_string());
                                    let mode_args = &parsed.params[2..];
                                    let changes = parse_channel_mode_changes(mode_str, mode_args);
                                    let summary = if mode_args.is_empty() {
                                        format!("sets mode {}", mode_str)
                                    } else {
                                        format!("sets mode {} {}", mode_str, mode_args.join(" "))
                                    };
                                    let dest = if target.starts_with('#') || target.starts_with('&') {
                                        target.clone()
                                    } else {
                                        "System".to_string()
                                    };
                                    if is_current() {
                                        let mut ev = base_event(setter, Some(dest), summary, "mode");
                                        ev.mode_changes = if changes.is_empty() { None } else { Some(changes) };
                                        emit_message(app, ev);
                                    }
                                }
                            }
                            "INVITE" => {
                                if let (Some(invited_nick), Some(channel)) = (parsed.params.first(), parsed.params.get(1)) {
                                    let by = parsed.prefix_nick.clone().unwrap_or_else(|| "Someone".to_string());
                                    if is_current() {
                                        let mut ev = base_event(by, Some("System".to_string()), format!("invited {} to {}", invited_nick, channel), "invite");
                                        ev.extra = Some(channel.clone());
                                        emit_message(app, ev);
                                    }
                                }
                            }
                            "372" | "375" => {
                                if is_current() {
                                    if let Some(motd_line) = parsed.params.last() {
                                        emit_message(app, base_event("MOTD".to_string(), Some("System".to_string()), motd_line.clone(), "system"));
                                    }
                                }
                            }
                            "301" => {
                                // RPL_AWAY: <me> <nick> :<reason>
                                if parsed.params.len() >= 3 && is_current() {
                                    let away_nick = parsed.params[1].clone();
                                    let reason = parsed.params[2].clone();
                                    let mut away_ev = base_event(away_nick.clone(), Some("System".to_string()), reason.clone(), "away");
                                    away_ev.away = Some(true);
                                    emit_message(app, away_ev);
                                    emit_message(app, base_event("Away".to_string(), Some("System".to_string()), format!("{} is away: {}", away_nick, reason), "system"));
                                }
                            }
                            "305" | "306" => {
                                if is_current() {
                                    let text = parsed.params.iter().skip(1).cloned().collect::<Vec<_>>().join(" ");
                                    let mut self_away = base_event(current_nick.clone(), Some("System".to_string()), text.clone(), "away");
                                    self_away.away = Some(parsed.command == "306");
                                    emit_message(app, self_away);
                                    emit_message(app, base_event("Away".to_string(), Some("System".to_string()), text, "system"));
                                }
                            }
                            "311" | "312" | "314" | "317" | "319" | "318" | "330" | "671" => {
                                if is_current() {
                                    if parsed.command == "311" && parsed.params.len() >= 4 {
                                        let who_nick = parsed.params[1].clone();
                                        let who_host = parsed.params[3].clone();
                                        let mut meta_ev = base_event(who_nick, None, String::new(), "who_user");
                                        meta_ev.hostname = Some(who_host);
                                        emit_message(app, meta_ev);
                                    } else if parsed.command == "330" && parsed.params.len() >= 3 {
                                        let who_nick = parsed.params[1].clone();
                                        let acct = parsed.params[2].clone();
                                        let mut acct_ev = base_event(who_nick, Some("System".to_string()), acct.clone(), "account");
                                        acct_ev.account = Some(acct);
                                        emit_message(app, acct_ev);
                                    }
                                    let summary = parsed.params.iter().skip(1).cloned().collect::<Vec<_>>().join(" ");
                                    emit_message(app, base_event("WHOIS".to_string(), Some("System".to_string()), summary, "system"));
                                }
                            }
                            "JOIN" => {
                                let nick = parsed.prefix_nick.clone().unwrap_or_default();
                                if let Some(channel) = parsed.params.first() {
                                    // Extended join: JOIN #channel account :realname
                                    let ext_account = parsed
                                        .params
                                        .get(1)
                                        .filter(|_| parsed.params.len() >= 3)
                                        .filter(|s| *s != "*" && !s.is_empty())
                                        .cloned()
                                        .or(tag_account.clone());
                                    if nick == current_nick && !tracked_channels.iter().any(|c| c.eq_ignore_ascii_case(channel)) {
                                        tracked_channels.push(channel.clone());
                                    }
                                    if !is_history_batch {
                                        logs.append("SYS", &nick, channel, "Joined channel");
                                    }
                                    if is_current() {
                                        let mut ev = base_event(nick, Some(channel.clone()), "joined".to_string(), "join");
                                        ev.account = ext_account;
                                        emit_message(app, ev);
                                    }
                                }
                            }
                            "PART" => {
                                let nick = parsed.prefix_nick.clone().unwrap_or_default();
                                if let Some(channel) = parsed.params.first() {
                                    if nick == current_nick {
                                        tracked_channels.retain(|c| !c.eq_ignore_ascii_case(channel));
                                    }
                                    let reason = parsed.params.get(1).cloned().unwrap_or_default();
                                    logs.append("PART", &nick, channel, if reason.is_empty() { "left" } else { &reason });
                                    if is_current() {
                                        let msg = if reason.is_empty() {
                                            "left the channel".to_string()
                                        } else {
                                            format!("left the channel ({})", reason)
                                        };
                                        emit_message(app, base_event(nick, Some(channel.clone()), msg, "part"));
                                    }
                                }
                            }
                            "QUIT" => {
                                let nick = parsed.prefix_nick.clone().unwrap_or_default();
                                let reason = parsed.params.first().cloned().unwrap_or_default();
                                logs.append("QUIT", &nick, "ALL", if reason.is_empty() { "quit" } else { &reason });
                                if is_current() {
                                    emit_message(app, base_event(nick, None, format!("quit ({})", reason), "quit"));
                                }
                            }
                            "KICK" => {
                                let by = parsed.prefix_nick.clone().unwrap_or_else(|| "Server".to_string());
                                if let (Some(channel), Some(kicked)) = (parsed.params.first(), parsed.params.get(1)) {
                                    if kicked == &current_nick {
                                        tracked_channels.retain(|c| !c.eq_ignore_ascii_case(channel));
                                    }
                                    let reason = parsed.params.get(2).cloned().unwrap_or_default();
                                    logs.append("KICK", kicked, channel, &format!("kicked by {}", by));
                                    if is_current() {
                                        emit_message(app, base_event(kicked.clone(), Some(channel.clone()), format!("was kicked by {} ({})", by, reason), "kick"));
                                    }
                                }
                            }
                            "NICK" => {
                                let old_nick = parsed.prefix_nick.clone().unwrap_or_default();
                                if let Some(new_nick) = parsed.params.first() {
                                    if old_nick == current_nick {
                                        current_nick = new_nick.clone();
                                        *active_nick.lock().await = current_nick.clone();
                                    }
                                    if is_current() {
                                        emit_message(app, base_event(old_nick, Some(new_nick.clone()), format!("is now known as {}", new_nick), "nick"));
                                    }
                                }
                            }
                            "PRIVMSG" => {
                                if let (Some(target), Some(text)) = (parsed.params.first(), parsed.params.get(1)) {
                                    let nick = parsed.prefix_nick.clone().unwrap_or_else(|| "Server".to_string());
                                    if let Some(action) = parse_ctcp_action(text) {
                                        if !is_history_batch {
                                            logs.append("ACTION", &nick, target, action);
                                        }
                                        if is_current() {
                                            emit_message(app, base_event(nick, Some(target.clone()), action.to_string(), "action"));
                                        }
                                    } else if text.starts_with('\x01') && text.ends_with('\x01') {
                                        let inner = text.trim_matches('\x01').trim();
                                        let (ctcp_cmd, ctcp_arg) = inner.split_once(' ').unwrap_or((inner, ""));
                                        match ctcp_cmd.to_uppercase().as_str() {
                                            "VERSION" => {
                                                let _ = write_irc_line(&mut write_half, &format!("NOTICE {} :\x01VERSION jbIRC\x01", nick)).await;
                                            }
                                            "PING" => {
                                                let _ = write_irc_line(&mut write_half, &format!("NOTICE {} :\x01PING {}\x01", nick, ctcp_arg)).await;
                                            }
                                            "TIME" => {
                                                let now_str = Local::now().to_rfc2822();
                                                let _ = write_irc_line(&mut write_half, &format!("NOTICE {} :\x01TIME {}\x01", nick, now_str)).await;
                                            }
                                            _ => {}
                                        }
                                    } else {
                                        if !is_history_batch {
                                            logs.append("MSG", &nick, target, text);
                                        }
                                        if is_current() {
                                            emit_message(app, base_event(nick, Some(target.clone()), text.clone(), "message"));
                                        }
                                    }
                                }
                            }
                            "NOTICE" => {
                                if let (Some(target), Some(text)) = (parsed.params.first(), parsed.params.get(1)) {
                                    let nick = parsed
                                        .prefix_nick
                                        .clone()
                                        .or_else(|| parsed.prefix_server.clone())
                                        .unwrap_or_else(|| "Server".to_string());
                                    let dest = if target == "*" || (target == &current_nick && parsed.prefix_nick.is_none()) {
                                        "System".to_string()
                                    } else {
                                        target.clone()
                                    };
                                    if !is_history_batch {
                                        logs.append("NOTICE", &nick, &dest, text);
                                    }
                                    if is_current() {
                                        emit_message(app, base_event(nick, Some(dest), text.clone(), "notice"));
                                    }
                                }
                            }
                            "FAIL" | "WARN" | "NOTE" => {
                                // IRCv3 standard replies: FAIL/WARN/NOTE <command> <code> [context...] :<description>
                                if is_current() {
                                    let cmd_name = parsed.params.first().map(|s| s.as_str()).unwrap_or("");
                                    let desc = parsed.params.last().cloned().unwrap_or_default();
                                    let mut ev = base_event(
                                        parsed.command.clone(),
                                        Some("System".to_string()),
                                        format!("{}: {}", cmd_name, desc),
                                        "system",
                                    );
                                    if cmd_name.eq_ignore_ascii_case("CHATHISTORY") {
                                        ev.extra = Some("chathistory_fail".to_string());
                                    }
                                    emit_message(app, ev);
                                }
                            }
                            "ERROR" => {
                                let err_text = parsed.params.last().cloned().unwrap_or_else(|| "Server error".to_string());
                                logs.append("ERR", "Server", "System", &err_text);
                                if is_current() {
                                    emit_status(app, server_id, "error", &format!("ERROR: {}", err_text), None, None);
                                }
                                return if registered { SessionEnd::Retryable } else { SessionEnd::Fatal };
                            }
                            cmd if is_error_numeric(cmd) => {
                                if cmd == "421" && parsed.params.get(1).is_some_and(|c| c.eq_ignore_ascii_case("CAP")) {
                                    continue;
                                }
                                let dest_buf = if cmd == "482" {
                                    parsed.params.get(1).filter(|c| c.starts_with('#') || c.starts_with('&')).cloned().unwrap_or_else(|| "System".to_string())
                                } else {
                                    "System".to_string()
                                };
                                let text = parsed.params.iter().skip(1).cloned().collect::<Vec<_>>().join(" ");
                                logs.append("ERR", "Server", &dest_buf, &text);
                                if is_current() {
                                    emit_message(app, base_event("Server".to_string(), Some(dest_buf), text, "system"));
                                }
                            }
                            _ => {}
                        }
                    }
                    Ok(Err(e)) => {
                        let msg = format!("Read error: {}", e);
                        logs.append("ERR", "System", "Local", &msg);
                        if is_current() && !*shutdown_rx.borrow() {
                            emit_status(app, server_id, "error", &format!("ERROR: {}", msg), None, None);
                        }
                        return if registered { SessionEnd::Retryable } else { SessionEnd::Fatal };
                    }
                    Err(_) => {
                        if awaiting_pong {
                            let msg = "Connection timed out (server stopped responding to PING)";
                            logs.append("ERR", "System", "Local", msg);
                            if is_current() && !*shutdown_rx.borrow() {
                                emit_status(app, server_id, "error", &format!("ERROR: {}", msg), None, None);
                            }
                            return if registered { SessionEnd::Retryable } else { SessionEnd::Fatal };
                        }
                        awaiting_pong = true;
                        if write_irc_line(&mut write_half, "PING :jbirc-keepalive").await.is_err() {
                            return SessionEnd::Retryable;
                        }
                    }
                }
            }
        }
    }
}

fn translate_perform_command(raw: &str) -> String {
    if !raw.starts_with('/') {
        return raw.to_string();
    }
    let mut parts = raw.splitn(2, ' ');
    let cmd = parts.next().unwrap_or("").to_lowercase();
    let rest = parts.next().unwrap_or("").trim();
    match cmd.as_str() {
        "/msg" | "/query" => {
            let mut args = rest.splitn(2, ' ');
            let dest = sanitize_irc_token(args.next().unwrap_or(""));
            let text = args.next().unwrap_or("").trim();
            if !dest.is_empty() && !text.is_empty() {
                format!("PRIVMSG {} :{}", dest, text)
            } else {
                String::new()
            }
        }
        "/join" | "/j" => {
            if rest.is_empty() {
                String::new()
            } else {
                format!("JOIN {}", rest)
            }
        }
        "/mode" => format!("MODE {}", rest),
        "/away" => {
            if rest.is_empty() {
                "AWAY".to_string()
            } else {
                format!("AWAY :{}", rest)
            }
        }
        "/raw" | "/quote" => rest.to_string(),
        _ => String::new(),
    }
}

async fn write_irc_line<W: AsyncWrite + Unpin>(writer: &mut W, line: &str) -> Result<(), std::io::Error> {
    if line.contains(['\r', '\n']) {
        let clean = line.replace(['\r', '\n'], " ");
        writer.write_all(clean.as_bytes()).await?;
    } else {
        writer.write_all(line.as_bytes()).await?;
    }
    writer.write_all(b"\r\n").await?;
    writer.flush().await
}

struct ClientIdentity {
    certs: Vec<CertificateDer<'static>>,
    key: PrivateKeyDer<'static>,
}

fn extract_pem_blocks(pem: &str) -> Vec<(String, Vec<u8>)> {
    let mut blocks = Vec::new();
    let mut current_label: Option<String> = None;
    let mut b64 = String::new();

    for line in pem.lines() {
        let t = line.trim();
        if let Some(rest) = t.strip_prefix("-----BEGIN ") {
            if let Some(label) = rest.strip_suffix("-----") {
                current_label = Some(label.trim().to_string());
                b64.clear();
                continue;
            }
        }
        if let Some(label) = current_label.as_ref() {
            if t == format!("-----END {}-----", label) {
                if let Ok(der) = BASE64.decode(b64.as_bytes()) {
                    blocks.push((label.clone(), der));
                }
                current_label = None;
                b64.clear();
                continue;
            }
            b64.push_str(t);
        }
    }
    blocks
}

fn parse_client_identity_pem(cert_pem: &str, key_pem: &str) -> Result<ClientIdentity, String> {
    let certs: Vec<CertificateDer<'static>> = extract_pem_blocks(cert_pem)
        .into_iter()
        .filter(|(label, _)| label == "CERTIFICATE")
        .map(|(_, der)| CertificateDer::from(der))
        .collect();
    if certs.is_empty() {
        return Err("Client certificate PEM contains no CERTIFICATE block".to_string());
    }

    let key = extract_pem_blocks(key_pem)
        .into_iter()
        .find_map(|(label, der)| match label.as_str() {
            "PRIVATE KEY" => Some(PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(der))),
            "RSA PRIVATE KEY" => Some(PrivateKeyDer::Pkcs1(PrivatePkcs1KeyDer::from(der))),
            "EC PRIVATE KEY" => Some(PrivateKeyDer::Sec1(PrivateSec1KeyDer::from(der))),
            _ => None,
        })
        .ok_or_else(|| "Client key PEM contains no valid private key block".to_string())?;

    Ok(ClientIdentity { certs, key })
}

#[allow(deprecated)]
fn build_tls_config(allow_invalid_certs: bool, client_identity: Option<ClientIdentity>) -> Result<Arc<ClientConfig>, String> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let builder = if allow_invalid_certs {
        ClientConfig::builder_with_provider(Arc::clone(&provider))
            .with_safe_default_protocol_versions()
            .map_err(|e| format!("TLS protocol config error: {}", e))?
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(InsecureServerCertVerifier(provider)))
    } else {
        let root_store = RootCertStore::from_iter(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .map_err(|e| format!("TLS protocol config error: {}", e))?
            .with_root_certificates(root_store)
    };

    let cfg = match client_identity {
        Some(id) => builder
            .with_client_auth_cert(id.certs, id.key)
            .map_err(|e| format!("Client certificate configuration failed: {}", e))?,
        None => builder.with_no_client_auth(),
    };
    Ok(Arc::new(cfg))
}

#[derive(Debug)]
struct InsecureServerCertVerifier(Arc<rustls::crypto::CryptoProvider>);

impl ServerCertVerifier for InsecureServerCertVerifier {
    fn verify_server_cert(
        &self,
        _end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        _now: UnixTime,
    ) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(
            message,
            cert,
            dss,
            &self.0.signature_verification_algorithms,
        )
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(
            message,
            cert,
            dss,
            &self.0.signature_verification_algorithms,
        )
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.0
            .signature_verification_algorithms
            .supported_schemes()
    }
}

fn emit_status(
    app: &AppHandle,
    server_id: &str,
    state: &str,
    message: &str,
    nick: Option<String>,
    caps: Option<ServerCaps>,
) {
    let _ = app.emit(
        "irc-status",
        IrcStatusEvent {
            server_id: server_id.to_string(),
            state: state.to_string(),
            message: message.to_string(),
            nick,
            caps,
        },
    );
}

fn emit_message(app: &AppHandle, event: IrcMessageEvent) {
    let _ = app.emit("irc-message", event);
}

fn now_hhmm() -> String {
    Local::now().format("%H:%M").to_string()
}

fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn format_server_time(tag_val: &str) -> Option<String> {
    chrono::DateTime::parse_from_rfc3339(tag_val)
        .ok()
        .map(|dt| dt.with_timezone(&Local).format("%H:%M").to_string())
}

fn unescape_ircv3_tag_value(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars();
    while let Some(ch) = chars.next() {
        if ch == '\\' {
            match chars.next() {
                Some(':') => out.push(';'),
                Some('s') => out.push(' '),
                Some('\\') => out.push('\\'),
                Some('r') => out.push('\r'),
                Some('n') => out.push('\n'),
                Some(other) => out.push(other),
                None => {}
            }
        } else {
            out.push(ch);
        }
    }
    out
}

fn parse_channel_mode_changes(mode_str: &str, args: &[String]) -> Vec<ModeChange> {
    let mut changes = Vec::new();
    let mut adding = true;
    let mut arg_idx = 0usize;

    for ch in mode_str.chars() {
        match ch {
            '+' => adding = true,
            '-' => adding = false,
            'q' | 'a' | 'o' | 'h' | 'v' => {
                if let Some(nick) = args.get(arg_idx) {
                    arg_idx += 1;
                    let prefix = match ch {
                        'q' => "~",
                        'a' => "&",
                        'o' => "@",
                        'h' => "%",
                        'v' => "+",
                        _ => "",
                    };
                    changes.push(ModeChange {
                        nick: nick.clone(),
                        adding,
                        prefix: prefix.to_string(),
                    });
                }
            }
            'b' | 'e' | 'I' | 'k' => {
                arg_idx += 1;
            }
            'l' | 'f' | 'j' if adding => {
                arg_idx += 1;
            }
            _ => {}
        }
    }

    changes
}

fn parse_port(val: &serde_json::Value) -> Option<u16> {
    if let Some(n) = val.as_u64() {
        return u16::try_from(n).ok().filter(|&p| p > 0);
    }
    if let Some(s) = val.as_str() {
        return s.trim().parse::<u16>().ok().filter(|&p| p > 0);
    }
    None
}

fn sanitize_irc_token(s: &str) -> String {
    let trimmed = s.trim();
    if !trimmed.contains(['\r', '\n', '\0']) {
        return trimmed.to_string();
    }
    trimmed.replace(['\r', '\n', '\0'], "")
}

fn is_error_numeric(cmd: &str) -> bool {
    cmd.len() == 3
        && cmd.chars().all(|c| c.is_ascii_digit())
        && (cmd.starts_with('4') || cmd.starts_with('5'))
}

fn split_nick_prefix(token: &str) -> (&str, &str) {
    const PREFIXES: &[char] = &['~', '&', '@', '%', '+'];
    let idx = token
        .char_indices()
        .find(|(_, c)| !PREFIXES.contains(c))
        .map(|(i, _)| i)
        .unwrap_or(token.len());
    (&token[..idx], &token[idx..])
}

fn parse_ctcp_action(text: &str) -> Option<&str> {
    if text.starts_with('\x01') && text.ends_with('\x01') && text.len() >= 2 {
        let inner = &text[1..text.len() - 1];
        if let Some(rest) = inner.strip_prefix("ACTION ") {
            return Some(rest);
        }
        if inner == "ACTION" {
            return Some("");
        }
    }
    None
}

#[derive(Debug, PartialEq, Eq)]
pub struct ParsedIrcMessage {
    pub tags: HashMap<String, String>,
    pub server_time: Option<String>,
    pub prefix_nick: Option<String>,
    pub prefix_host: Option<String>,
    pub prefix_server: Option<String>,
    pub command: String,
    pub params: Vec<String>,
}

pub fn parse_irc_message(line: &str) -> Option<ParsedIrcMessage> {
    let mut rest = line.trim_start();
    let mut tags = HashMap::new();
    let mut server_time = None;

    if let Some(after_at) = rest.strip_prefix('@') {
        let (tags_str, after_tags) = after_at.split_once(' ')?;
        for tag in tags_str.split(';') {
            if let Some((k, v)) = tag.split_once('=') {
                let val = unescape_ircv3_tag_value(v);
                if k == "time" && !val.is_empty() {
                    server_time = Some(val.clone());
                }
                tags.insert(k.to_string(), val);
            } else if !tag.is_empty() {
                tags.insert(tag.to_string(), String::new());
            }
        }
        rest = after_tags.trim_start();
    }

    let mut prefix_nick = None;
    let mut prefix_host = None;
    let mut prefix_server = None;

    if let Some(after_colon) = rest.strip_prefix(':') {
        let (prefix, after_prefix) = after_colon.split_once(' ')?;
        if let Some((nick, user_host)) = prefix.split_once('!') {
            prefix_nick = Some(nick.to_string());
            if let Some((_, host)) = user_host.split_once('@') {
                prefix_host = Some(host.to_string());
            } else {
                prefix_host = Some(user_host.to_string());
            }
        } else if let Some((nick, host)) = prefix.split_once('@') {
            prefix_nick = Some(nick.to_string());
            prefix_host = Some(host.to_string());
        } else {
            prefix_server = Some(prefix.to_string());
        }
        rest = after_prefix.trim_start();
    }

    if rest.is_empty() {
        return None;
    }

    let mut params = Vec::new();
    let command: String;

    if let Some((cmd, mut tail)) = rest.split_once(' ') {
        command = cmd.to_uppercase();
        tail = tail.trim_start();
        while !tail.is_empty() {
            if let Some(trailing) = tail.strip_prefix(':') {
                params.push(trailing.to_string());
                break;
            }
            if let Some((param, next)) = tail.split_once(' ') {
                params.push(param.to_string());
                tail = next.trim_start();
            } else {
                params.push(tail.to_string());
                break;
            }
        }
    } else {
        command = rest.to_uppercase();
    }

    Some(ParsedIrcMessage {
        tags,
        server_time,
        prefix_nick,
        prefix_host,
        prefix_server,
        command,
        params,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_privmsg_with_tags_and_hostmask() {
        let line = "@time=2026-01-01T00:00:00Z;+typing=active;msgid=abc123;batch=b1 :alice!~alice@example.org PRIVMSG #TPP :hello world :test";
        let msg = parse_irc_message(line).unwrap();
        assert_eq!(msg.server_time.as_deref(), Some("2026-01-01T00:00:00Z"));
        assert_eq!(msg.tags.get("+typing").map(String::as_str), Some("active"));
        assert_eq!(msg.tags.get("msgid").map(String::as_str), Some("abc123"));
        assert_eq!(msg.tags.get("batch").map(String::as_str), Some("b1"));
        assert_eq!(msg.prefix_nick.as_deref(), Some("alice"));
        assert_eq!(msg.prefix_host.as_deref(), Some("example.org"));
        assert_eq!(msg.command, "PRIVMSG");
        assert_eq!(msg.params, vec!["#TPP", "hello world :test"]);
    }

    #[test]
    fn unescapes_ircv3_tag_values() {
        let raw = r"hello\sworld\:test\\end\r\n";
        assert_eq!(unescape_ircv3_tag_value(raw), "hello world;test\\end\r\n");
    }

    #[test]
    fn parses_channel_mode_changes_with_mixed_flags() {
        let args = vec![
            "key123".to_string(),
            "alice".to_string(),
            "bob".to_string(),
        ];
        let changes = parse_channel_mode_changes("+ko-v", &args);
        assert_eq!(changes.len(), 2);
        assert_eq!(changes[0].nick, "alice");
        assert!(changes[0].adding);
        assert_eq!(changes[0].prefix, "@");
        assert_eq!(changes[1].nick, "bob");
        assert!(!changes[1].adding);
        assert_eq!(changes[1].prefix, "+");
    }

    #[test]
    fn validates_pem_error_handling() {
        assert!(parse_client_identity_pem("not pem", "not key").is_err());
        let fake_cert = format!("-----BEGIN CERTIFICATE-----\n{}\n-----END CERTIFICATE-----", BASE64.encode(b"cert"));
        let fake_key = format!("-----BEGIN PRIVATE KEY-----\n{}\n-----END PRIVATE KEY-----", BASE64.encode(b"key"));
        let parsed = parse_client_identity_pem(&fake_cert, &fake_key).unwrap();
        assert_eq!(parsed.certs.len(), 1);
    }

    #[test]
    fn translates_perform_commands() {
        assert_eq!(translate_perform_command("/msg NickServ IDENTIFY secret"), "PRIVMSG NickServ :IDENTIFY secret");
        assert_eq!(translate_perform_command("/mode +x"), "MODE +x");
        assert_eq!(translate_perform_command("MODE me +i"), "MODE me +i");
    }

    #[test]
    fn parses_ping_and_numeric() {
        let ping = parse_irc_message("PING :server.example.org").unwrap();
        assert_eq!(ping.command, "PING");
        assert_eq!(ping.params, vec!["server.example.org"]);

        let names = parse_irc_message(":irc.server 353 mynick = #chan :@op +voice regular").unwrap();
        assert_eq!(names.command, "353");
        assert_eq!(names.params, vec!["mynick", "=", "#chan", "@op +voice regular"]);
    }

    #[test]
    fn splits_nick_prefixes_and_ctcp_actions() {
        assert_eq!(split_nick_prefix("@alice"), ("@", "alice"));
        assert_eq!(split_nick_prefix("~@owner"), ("~@", "owner"));
        assert_eq!(split_nick_prefix("bob"), ("", "bob"));
        assert_eq!(parse_ctcp_action("\x01ACTION waves\x01"), Some("waves"));
        assert_eq!(parse_ctcp_action("normal text"), None);
    }
}
