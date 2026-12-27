use serde::Serialize;
use tauri::{State, ipc::Channel};
use workdonex_core::{
    git::{
        self, Author, CommitDetails, Commits, FoundRepository, GitChange, GitSetup,
        RepositoryProblem, Unfetched,
    },
    operations::{CancellationToken, Operations},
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
    Commit,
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
            Error::Commit => Self::Commit,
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

/// Keeps work that waits for processes or for the user off the main thread.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, CommandError> + Send + 'static,
) -> Result<T, CommandError> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| CommandError::Disconnected)?
}

#[tauri::command]
fn git_setup(stores: State<'_, Storage>) -> Result<GitSetup, CommandError> {
    stores.get()?.git_setup().map_err(Into::into)
}

/// Returns the setup as stored.
#[tauri::command]
fn change_git_setup(
    stores: State<'_, Storage>,
    change: GitChange,
) -> Result<GitSetup, CommandError> {
    stores.get()?.change_git_setup(change).map_err(Into::into)
}

/// Returns nothing when the user cancels.
#[tauri::command]
async fn pick_folder(window: tauri::WebviewWindow) -> Result<Option<String>, CommandError> {
    use tauri_plugin_dialog::DialogExt;
    blocking(move || {
        let picker = window.dialog().file().set_parent(&window);
        let Some(folder) = picker.blocking_pick_folder() else {
            return Ok(None);
        };
        let folder = folder.into_path().map_err(|_| CommandError::Folder)?;
        let text = folder.to_str().ok_or(CommandError::Folder)?;
        Ok(Some(text.to_owned()))
    })
    .await
}

/// Runs git work on the stored setup until it is done or cancelled.
async fn git_work<T: Send + 'static>(
    app: tauri::AppHandle,
    id: String,
    work: impl FnOnce(GitSetup, &CancellationToken) -> workdonex_core::Result<T> + Send + 'static,
) -> Result<T, CommandError> {
    use tauri::Manager;
    blocking(move || {
        let storage = app.state::<Storage>();
        let stores = storage.get()?;
        // Reading the setup may wait for the database. Register first, so that cancelling works.
        app.state::<Operations>()
            .run(&id, |token| work(stores.git_setup()?, &token))
            .map_err(Into::into)
    })
    .await
}

#[tauri::command]
async fn scan_folder(
    app: tauri::AppHandle,
    id: String,
    folder: String,
) -> Result<Vec<FoundRepository>, CommandError> {
    use tauri::Manager;
    let home = app.path().home_dir().ok();
    git_work(app, id, move |setup, token| {
        git::scan(folder.as_ref(), home.as_deref(), &setup.identities, token)
    })
    .await
}

#[tauri::command]
async fn repository_problems(
    app: tauri::AppHandle,
    id: String,
) -> Result<Vec<RepositoryProblem>, CommandError> {
    git_work(app, id, |setup, token| {
        git::problems(&setup.repositories, token)
    })
    .await
}

/// Returns the repositories that could not be fetched and why.
#[tauri::command]
async fn fetch_repositories(app: tauri::AppHandle) -> Result<Vec<Unfetched>, CommandError> {
    // The fixed ID refuses a second fetch while one is running, also after the page reloaded.
    git_work(app, "fetch".to_owned(), |setup, token| {
        git::fetch(&setup.repositories, token)
    })
    .await
}

#[tauri::command]
async fn commit_authors(app: tauri::AppHandle, id: String) -> Result<Vec<Author>, CommandError> {
    git_work(app, id, |setup, token| git::authors(&setup, token)).await
}

/// The user's commits of these local days (YYYY-MM-DD), the last one included.
#[tauri::command]
async fn commits(
    app: tauri::AppHandle,
    id: String,
    first_day: String,
    last_day: String,
) -> Result<Commits, CommandError> {
    git_work(app, id, move |setup, token| {
        git::commits(&setup, &first_day, &last_day, token)
    })
    .await
}

/// What the list of commits leaves out. The repository must be a tracked one.
#[tauri::command]
async fn commit_details(
    app: tauri::AppHandle,
    id: String,
    repository: String,
    hash: String,
) -> Result<CommitDetails, CommandError> {
    git_work(app, id, move |setup, token| {
        git::commit_details(&setup, &repository, &hash, token)
    })
    .await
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
            save_preferences,
            git_setup,
            change_git_setup,
            pick_folder,
            scan_folder,
            repository_problems,
            fetch_repositories,
            commit_authors,
            commits,
            commit_details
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
