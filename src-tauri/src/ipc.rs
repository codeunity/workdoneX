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
        }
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
