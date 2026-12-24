use serde::Serialize;
use tauri::{State, ipc::Channel};
use workdonex_core::{
    operations::Operations,
    preferences::{Language, Preferences},
};

#[derive(specta::Type, Serialize, Debug, PartialEq)]
#[serde(tag = "code", rename_all = "camelCase")]
enum CommandError {
    Storage,
    NewerDatabase,
    InvalidInput,
    Busy,
    Cancelled,
    Disconnected,
    GitMissing,
    Folder,
    Update,
}

impl From<workdonex_core::Error> for CommandError {
    fn from(error: workdonex_core::Error) -> Self {
        use workdonex_core::Error;
        match error {
            Error::Storage => Self::Storage,
            Error::NewerDatabase => Self::NewerDatabase,
            Error::InvalidInput => Self::InvalidInput,
            Error::Busy => Self::Busy,
            Error::Cancelled => Self::Cancelled,
            Error::Disconnected => Self::Disconnected,
            Error::GitMissing => Self::GitMissing,
            Error::Folder => Self::Folder,
        }
    }
}

impl From<tauri_plugin_updater::Error> for CommandError {
    fn from(_: tauri_plugin_updater::Error) -> Self {
        Self::Update
    }
}

pub struct Storage(pub workdonex_core::Result<workdonex_core::Stores>);

impl Storage {
    fn get(&self) -> Result<&workdonex_core::Stores, CommandError> {
        self.0.as_ref().map_err(|e| (*e).into())
    }
}

#[derive(specta::Type, Serialize)]
struct Progress {
    id: String,
    percent: u8,
}

#[tauri::command]
fn app_version(app: tauri::AppHandle) -> String {
    app.package_info().version.to_string()
}

/// On macOS the updater replaces the folder of an executable that is not in an app bundle.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn in_app_bundle(executable: &std::path::Path) -> bool {
    executable
        .parent()
        .is_some_and(|dir| dir.ends_with("Contents/MacOS"))
        && executable
            .ancestors()
            .nth(3)
            .and_then(|app| app.extension())
            .is_some_and(|extension| extension == "app")
}

/// Finds nothing in development and unbundled builds, so they never replace themselves.
async fn find_update(
    app: &tauri::AppHandle,
) -> tauri_plugin_updater::Result<Option<tauri_plugin_updater::Update>> {
    use tauri_plugin_updater::UpdaterExt;
    let executable = std::env::current_exe()?;
    if cfg!(debug_assertions) || (cfg!(target_os = "macos") && !in_app_bundle(&executable)) {
        return Ok(None);
    }
    let timeout = std::time::Duration::from_secs(30);
    app.updater_builder()
        .executable_path(executable)
        // Limits the check only. The download fails when no data arrives for this long.
        .timeout(timeout)
        .configure_client(move |client| client.read_timeout(timeout))
        // By default Windows hides the window before it starts the installer. If the installer
        // is blocked, the app would keep running without a window.
        .on_before_exit(|| {})
        .build()?
        .check()
        .await
}

/// Returns the version of the available update.
#[tauri::command]
async fn check_update(app: tauri::AppHandle) -> Result<Option<String>, CommandError> {
    Ok(find_update(&app).await?.map(|update| update.version))
}

/// Restarts the app when it succeeds.
#[tauri::command]
async fn install_update(app: tauri::AppHandle) -> Result<(), CommandError> {
    let update = find_update(&app).await?.ok_or(CommandError::Update)?;
    update.download_and_install(|_, _| {}, || {}).await?;
    app.restart()
}

#[tauri::command]
async fn run_probe(
    app: tauri::AppHandle,
    id: String,
    progress: Channel<Progress>,
) -> Result<(), CommandError> {
    use tauri::Manager;
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Operations>().probe(&id, |percent| {
            progress
                .send(Progress {
                    id: id.clone(),
                    percent,
                })
                .map_err(|_| workdonex_core::Error::Disconnected)
        })
    })
    .await
    .map_err(|_| CommandError::Disconnected)?
    .map_err(Into::into)
}

#[tauri::command]
fn cancel(operations: State<'_, Operations>, id: String) {
    operations.cancel(&id);
}

#[tauri::command]
fn preferences(
    stores: State<'_, Storage>,
    system_language: Language,
) -> Result<Preferences, CommandError> {
    stores
        .get()?
        .preferences(system_language)
        .map_err(Into::into)
}
#[tauri::command]
fn save_preferences(stores: State<'_, Storage>, value: Preferences) -> Result<(), CommandError> {
    stores.get()?.save_preferences(value).map_err(Into::into)
}

pub fn commands() -> tauri_specta::Builder<tauri::Wry> {
    tauri_specta::Builder::new()
        .error_handling(tauri_specta::ErrorHandlingMode::Result)
        .commands(tauri_specta::collect_commands![
            app_version,
            check_update,
            install_update,
            run_probe,
            cancel,
            preferences,
            save_preferences
        ])
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preserves_startup_failure() {
        let storage = Storage(Err(workdonex_core::Error::NewerDatabase));
        assert_eq!(storage.get().err(), Some(CommandError::NewerDatabase));
    }
    #[test]
    fn updates_only_app_bundles() {
        let bundled = |path| in_app_bundle(std::path::Path::new(path));
        assert!(bundled(
            "/Applications/workdoneX.app/Contents/MacOS/workdonex"
        ));
        assert!(!bundled("/code/target/debug/workdonex"));
        assert!(!bundled("/code/Contents/MacOS/workdonex"));
        assert!(!bundled("/code/x.app/Contents/MacOS/debug/workdonex"));
        assert!(!bundled("workdonex"));
    }
    #[test]
    fn bindings_are_current() {
        let output = "../target/bindings.ts";
        std::fs::create_dir_all("../target").unwrap();
        commands()
            .export(specta_typescript::Typescript::default(), output)
            .unwrap();
        let generated = std::fs::read_to_string(output).unwrap();
        let path = "../src/bindings.ts";
        if std::env::var_os("WRITE_BINDINGS").is_some() {
            std::fs::write(path, &generated).unwrap();
        }
        assert_eq!(
            std::fs::read_to_string(path).unwrap(),
            generated,
            "Run npm run bindings"
        );
    }
}
