use sha2::{Digest, Sha256};
use std::{
    fs::{self, OpenOptions},
    io::{self, Write},
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::Manager;

fn read_current(path: &Path) -> io::Result<Option<Vec<u8>>> {
    match fs::symlink_metadata(path) {
        Ok(entry) if entry.is_file() => fs::read(path).map(Some),
        Ok(_) => Err(io::Error::other("工作区路径不是普通文件。")),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

#[tauri::command]
pub fn read_workspace_snapshot(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    read_current(&dir.join("workspace.json"))
        .map_err(|error| error.to_string())?
        .map(|bytes| String::from_utf8(bytes).map_err(|error| error.to_string()))
        .transpose()
}

fn atomic_write(dir: &Path, name: &str, bytes: &[u8], unique: &str) -> io::Result<()> {
    let temp = dir.join(format!("{name}-{unique}.tmp"));
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)?;
    let synced = file.write_all(bytes).and_then(|()| file.sync_all());
    drop(file);
    let result = synced.and_then(|()| fs::rename(&temp, dir.join(name)));
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

fn commit(
    dir: &Path,
    content: &str,
    expected_hash: Option<String>,
    recovery_point: bool,
) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(dir.join("workspace.lock"))?;
    lock.lock()?;
    let destination = dir.join("workspace.json");
    let old = read_current(&destination)?;
    let actual = old
        .as_ref()
        .map(|bytes| format!("{:x}", Sha256::digest(bytes)));
    if expected_hash != actual {
        return Err(io::Error::other(
            "工作区已在另一个窗口或进程中更新，请重新加载。",
        ));
    }
    let time = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(io::Error::other)?
        .as_nanos();
    let unique = format!("{}-{time}", std::process::id());
    if let Some(bytes) = old.filter(|_| recovery_point) {
        atomic_write(
            dir,
            &format!("workspace-recovery-{unique}.json"),
            &bytes,
            &unique,
        )?;
    }
    atomic_write(dir, "workspace.json", content.as_bytes(), &unique)
}

#[tauri::command]
pub async fn write_workspace_snapshot(
    app: tauri::AppHandle,
    content: String,
    expected_hash: Option<String>,
    recovery_point: bool,
) -> Result<(), String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        commit(&dir, &content, expected_hash, recovery_point).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stale_or_blocked_updates_leave_the_latest_complete_snapshot() {
        let dir = std::env::temp_dir().join(format!(
            "stcm-workspace-test-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos(),
        ));
        assert!(read_current(&dir.join("workspace.json")).unwrap().is_none());
        commit(&dir, r#"{"fixture":"first"}"#, None, false).unwrap();
        let original = fs::read(dir.join("workspace.json")).unwrap();
        assert!(commit(&dir, r#"{"fixture":"stale"}"#, None, true).is_err());
        assert_eq!(fs::read(dir.join("workspace.json")).unwrap(), original);
        let hash = Some(format!("{:x}", Sha256::digest(&original)));
        commit(&dir, r#"{"fixture":"restored"}"#, hash, true).unwrap();
        let recovery = fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .find(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with("workspace-recovery-")
            })
            .unwrap();
        assert_eq!(fs::read(recovery.path()).unwrap(), original);
        assert!(read_current(&dir).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
}
