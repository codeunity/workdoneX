/// Stable application failures. Never expose database messages, paths or user input over IPC.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Error {
    Storage,
    NewerDatabase,
    InvalidInput,
    Busy,
    Cancelled,
    Disconnected,
    /// The git program is not installed or not on the path.
    GitMissing,
    /// The folder to scan cannot be read.
    Folder,
    /// Git cannot read this commit.
    Commit,
}

impl From<rusqlite::Error> for Error {
    fn from(error: rusqlite::Error) -> Self {
        use rusqlite::ErrorCode::{DatabaseBusy, DatabaseLocked};
        match error.sqlite_error_code() {
            Some(DatabaseBusy | DatabaseLocked) => Self::Busy,
            _ => Self::Storage,
        }
    }
}

impl From<std::io::Error> for Error {
    fn from(_: std::io::Error) -> Self {
        Self::Storage
    }
}

pub type Result<T> = std::result::Result<T, Error>;
