//! Application services and storage, independent of the desktop runtime.
use rusqlite::{Connection, OptionalExtension, TransactionBehavior};
use std::{path::Path, sync::Mutex};

mod error;
pub mod git;
pub mod operations;
pub mod preferences;
pub use error::{Error, Result};
const DURABLE: &[&str] = &[include_str!("../migrations/001_durable.sql")];
const CACHE: &[&str] = &[include_str!("../migrations/001_cache.sql")];

fn migrate(db: &mut Connection, migrations: &[&str]) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let version: u32 = tx.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if version as usize > migrations.len() {
        return Err(Error::NewerDatabase);
    }
    for (index, sql) in migrations.iter().enumerate().skip(version as usize) {
        tx.execute_batch(sql)?;
        tx.pragma_update(
            None,
            "user_version",
            u32::try_from(index + 1).map_err(|_| Error::Storage)?,
        )?;
    }
    tx.commit()?;
    Ok(())
}

fn open(dir: &Path, file: &str, migrations: &[&str]) -> Result<Mutex<Connection>> {
    std::fs::create_dir_all(dir)?;
    let mut db = Connection::open(dir.join(file))?;
    db.pragma_update(None, "foreign_keys", true)?;
    migrate(&mut db, migrations)?;
    Ok(Mutex::new(db))
}

fn read_setting(db: &Connection, name: &str) -> Result<Option<String>> {
    Ok(db
        .query_row("SELECT value FROM settings WHERE name=?1", [name], |r| {
            r.get(0)
        })
        .optional()?)
}

fn write_setting(db: &Connection, name: &str, value: &str) -> Result<()> {
    db.execute(
        "INSERT INTO settings (name,value) VALUES (?1,?2)
        ON CONFLICT(name) DO UPDATE SET value=excluded.value",
        [name, value],
    )?;
    Ok(())
}

/// One connection per database. Statements serialize on its lock and never cross IPC.
pub struct Stores {
    durable: Mutex<Connection>,
    cache: Mutex<Connection>,
}
impl Stores {
    pub fn open(data: &Path, cache: &Path) -> Result<Self> {
        if rusqlite::version_number() < 3_051_003 {
            return Err(Error::Storage);
        }
        Ok(Self {
            durable: open(data, "workdonex.sqlite", DURABLE)?,
            cache: open(cache, "index.sqlite", CACHE)?,
        })
    }

    fn setting(&self, name: &str) -> Result<Option<String>> {
        read_setting(&*self.durable.lock().map_err(|_| Error::Storage)?, name)
    }

    fn set_setting(&self, name: &str, value: &str) -> Result<()> {
        write_setting(
            &*self.durable.lock().map_err(|_| Error::Storage)?,
            name,
            value,
        )
    }

    pub fn checkpoint(&self, source: &str) -> Result<Option<String>> {
        let db = self.cache.lock().map_err(|_| Error::Storage)?;
        Ok(db
            .query_row(
                "SELECT cursor FROM checkpoints WHERE source=?1",
                [source],
                |r| r.get(0),
            )
            .optional()?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn startup_distinguishes_newer_database_from_storage_failure() -> Result<()> {
        let root = tempfile::tempdir()?;
        let data = root.path().join("data");
        let cache = root.path().join("cache");
        drop(Stores::open(&data, &cache)?);
        let path = data.join("workdonex.sqlite");
        Connection::open(&path)?.pragma_update(None, "user_version", 100)?;
        assert_eq!(
            Stores::open(&data, &cache).err(),
            Some(Error::NewerDatabase)
        );
        assert_eq!(Stores::open(&path, &cache).err(), Some(Error::Storage));
        Ok(())
    }

    #[test]
    fn restart_and_cache_rebuild() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let data = dir.path().join("data");
        let cache = dir.path().join("cache");
        let stores = Stores::open(&data, &cache)?;
        stores.set_setting("lang", "en")?;
        stores.set_setting("lang", "de")?;
        stores
            .cache
            .lock()
            .unwrap()
            .execute("INSERT INTO checkpoints VALUES('demo','1')", [])?;
        drop(stores);
        let stores = Stores::open(&data, &cache)?;
        assert_eq!(stores.checkpoint("demo")?.as_deref(), Some("1"));
        drop(stores);
        std::fs::remove_dir_all(&cache)?;
        let stores = Stores::open(&data, &cache)?;
        assert_eq!(stores.setting("lang")?.as_deref(), Some("de"));
        assert_eq!(stores.checkpoint("demo")?, None);
        Ok(())
    }
    #[test]
    fn failed_upgrade_rolls_back_schema_data_and_version() -> Result<()> {
        let mut db = Connection::open_in_memory()?;
        migrate(&mut db, DURABLE)?;
        db.execute("INSERT INTO settings VALUES('lang','de')", [])?;
        assert!(
            migrate(
                &mut db,
                &[
                    DURABLE[0],
                    "DELETE FROM settings; CREATE TABLE partial(id INT);",
                    "INVALID"
                ]
            )
            .is_err()
        );
        assert_eq!(
            db.query_row("SELECT value FROM settings", [], |r| r.get::<_, String>(0))?,
            "de"
        );
        assert!(db.prepare("SELECT * FROM partial").is_err());
        assert_eq!(
            db.pragma_query_value(None, "user_version", |r| r.get::<_, u32>(0))?,
            1
        );
        assert_eq!(migrate(&mut db, &[]), Err(Error::NewerDatabase));
        Ok(())
    }
}
