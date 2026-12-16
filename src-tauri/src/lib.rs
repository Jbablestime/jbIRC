mod irc;
mod logging;
mod socks;

use irc::{ConnectRequest, IrcManager, SendMessageRequest};
use logging::LogStore;
use serde::Serialize;
use std::sync::Arc;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

struct AppState {
    irc: IrcManager,
    logs: Arc<LogStore>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenLogsResult {
    opened: bool,
    path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<String>,
}

#[tauri::command]
async fn connect_irc(
    app: AppHandle,
    state: State<'_, AppState>,
    request: ConnectRequest,
) -> Result<(), String> {
    state
        .irc
        .connect(app, Arc::clone(&state.logs), request)
        .await
}

#[tauri::command]
async fn disconnect_irc(
    state: State<'_, AppState>,
    server_id: Option<String>,
) -> Result<(), String> {
    state.irc.disconnect(server_id.as_deref()).await;
    Ok(())
}

#[tauri::command]
fn request_attention(app: AppHandle) -> Result<(), String> {
    #[cfg(desktop)]
    {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.request_user_attention(Some(tauri::UserAttentionType::Informational));
        }
    }
    #[cfg(mobile)]
    {
        let _ = app;
    }
    Ok(())
}

#[tauri::command]
async fn send_message(
    app: AppHandle,
    state: State<'_, AppState>,
    request: SendMessageRequest,
) -> Result<(), String> {
    state
        .irc
        .send_message(&app, &state.logs, request)
        .await
}

#[tauri::command]
fn open_logs(app: AppHandle, state: State<'_, AppState>) -> Result<OpenLogsResult, String> {
    let dir = state.logs.log_dir().to_string_lossy().to_string();
    #[cfg(desktop)]
    {
        if let Err(err) = app.opener().open_path(&dir, None::<&str>) {
            return Ok(OpenLogsResult {
                opened: false,
                path: dir,
                reason: Some(err.to_string()),
            });
        }
        return Ok(OpenLogsResult {
            opened: true,
            path: dir,
            reason: None,
        });
    }
    #[cfg(mobile)]
    {
        let _ = app;
        Ok(OpenLogsResult {
            opened: false,
            path: dir,
            reason: Some("mobile_viewer".to_string()),
        })
    }
}

#[tauri::command]
fn read_logs(state: State<'_, AppState>, max_lines: Option<usize>) -> Result<String, String> {
    state.logs.read_tail(max_lines.unwrap_or(500))
}

#[tauri::command]
fn clear_logs(state: State<'_, AppState>) -> Result<(), String> {
    state.logs.clear()
}

#[tauri::command]
fn read_buffer_history(
    state: State<'_, AppState>,
    target: String,
    my_nick: Option<String>,
    limit: Option<usize>,
    offset: Option<usize>,
) -> Result<Vec<logging::BufferHistoryEntry>, String> {
    state.logs.read_buffer_history(
        &target,
        my_nick.as_deref(),
        limit.unwrap_or(50),
        offset.unwrap_or(0),
    )
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let logs = Arc::new(
                LogStore::new(app.handle())
                    .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?,
            );
            app.manage(AppState {
                irc: IrcManager::new(),
                logs,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            connect_irc,
            disconnect_irc,
            send_message,
            open_logs,
            read_logs,
            clear_logs,
            read_buffer_history,
            request_attention
        ])
        .run(tauri::generate_context!())
        .expect("error while running jbIRC");
}
