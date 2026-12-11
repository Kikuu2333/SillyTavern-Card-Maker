mod image_preview;
mod workspace_storage;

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
        .invoke_handler(tauri::generate_handler![
            set_window_effect,
            workspace_storage::read_workspace_snapshot,
            workspace_storage::write_workspace_snapshot,
            image_preview::load_remote_asset_image
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
