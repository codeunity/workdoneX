//! Only compiled for the local installer rehearsal.
use tauri::{Listener, Manager};

pub fn setup(app: &tauri::App) {
    if app.config().identifier != "de.codeunity.workdonex.proof" {
        return;
    }
    let handle = app.handle().clone();
    app.once("proof-ready", move |_| {
        if let Ok(dir) = handle.path().app_cache_dir() {
            let version = &handle.package_info().version;
            let _ = std::fs::write(dir.join("proof.txt"), format!("IPC passed {version}"));
        }
    });
}
