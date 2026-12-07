use std::{
    fs::{self, OpenOptions},
    io::{self, Write},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::Manager;

#[tauri::command]
fn write_workspace_snapshot(app: tauri::AppHandle, content: String) -> Result<(), String> {
    let dir = app.path().app_data_dir().map_err(|error| error.to_string())?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let unique = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| error.to_string())?
        .as_nanos();
    let temp = dir.join(format!("workspace-{}-{unique}.tmp", std::process::id()));
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)
        .map_err(|error| error.to_string())?;

    let result: io::Result<()> = (|| {
        file.write_all(content.as_bytes())?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temp, dir.join("workspace.json"))
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result.map_err(|error| error.to_string())
}

/// 应用/清除 Windows 原生窗口材质（Mica → Acrylic 逐级降级）。
/// 返回实际生效的效果名；失败时前端 CSS 半透明作为降级方案。
#[tauri::command]
fn set_window_effect(window: tauri::WebviewWindow, effect: String) -> Result<String, String> {
    if effect == "mica" {
        // Win11 Mica；不支持时降级 Acrylic（Win10 1803+）
        match window_vibrancy::apply_mica(&window, Some(false)) {
            Ok(()) => return Ok("mica".into()),
            Err(_) => {
                window_vibrancy::apply_acrylic(&window, Some((244, 242, 234, 210)))
                    .map_err(|e| e.to_string())?;
                return Ok("acrylic".into());
            }
        }
    }
    window_vibrancy::clear_mica(&window).map_err(|e| e.to_string())?;
    Ok("none".into())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .invoke_handler(tauri::generate_handler![set_window_effect, write_workspace_snapshot])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
