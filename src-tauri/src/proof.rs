//! Only compiled for the local installer rehearsal. No updater in normal builds.
use tauri::{AppHandle, Listener, Manager};
use tauri_plugin_updater::UpdaterExt;

pub fn setup(app: &tauri::App) -> tauri::Result<()> {
    if app.config().identifier != "de.codeunity.workdonex.proof" {
        return Ok(());
    }
    app.handle()
        .plugin(tauri_plugin_updater::Builder::new().build())?;
    let handle = app.handle().clone();
    app.once("proof-ready", move |_| {
        tauri::async_runtime::spawn(async move {
            let version = handle.package_info().version.to_string();
            let Ok(dir) = handle.path().app_cache_dir() else {
                return;
            };
            let path = dir.join("proof.txt");
            let _ = std::fs::write(&path, format!("IPC passed {version}"));
            if version == "0.1.1" && update(&handle).await.is_err() {
                let _ = std::fs::write(path, "Update failed");
            }
        });
    });
    Ok(())
}

async fn update(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let update = app.updater()?.check().await?.ok_or("no update")?;
    update.download_and_install(|_, _| {}, || {}).await?;
    app.restart()
}
