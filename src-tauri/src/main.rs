#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ipc;
#[cfg(feature = "release-proof")]
mod proof;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            use tauri::Manager;
            // Keep the window available to explain startup failures in the user's language.
            let stores = app
                .path()
                .app_local_data_dir()
                .and_then(|data| app.path().app_cache_dir().map(|cache| (data, cache)))
                .map_err(|_| workdonex_core::Error::Storage)
                .and_then(|(data, cache)| {
                    workdonex_core::Stores::open(&data.join("data"), &cache.join("cache"))
                });
            app.manage(ipc::Storage(stores));
            #[cfg(feature = "release-proof")]
            proof::setup(app);
            Ok(())
        })
        .manage(workdonex_core::operations::Operations::default())
        .invoke_handler(ipc::commands().invoke_handler())
        .run(tauri::generate_context!())
        .expect("desktop runtime failed");
}
