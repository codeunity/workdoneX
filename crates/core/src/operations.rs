use crate::{Error, Result};
use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

#[derive(Default, Clone)]
pub struct CancellationToken(Arc<AtomicBool>);

impl CancellationToken {
    /// Check between units of work, including long stretches with no progress events.
    pub fn check(&self) -> Result<()> {
        if self.0.load(Ordering::Relaxed) {
            Err(Error::Cancelled)
        } else {
            Ok(())
        }
    }
}

#[derive(Default)]
pub struct Operations(Mutex<HashMap<String, CancellationToken>>);

/// Keep the ID reserved until the worker returns, even if cancellation was requested.
struct Registration<'a> {
    registry: &'a Operations,
    id: &'a str,
}

impl Drop for Registration<'_> {
    fn drop(&mut self) {
        self.registry.0.lock().unwrap().remove(self.id);
    }
}

impl Operations {
    pub fn cancel(&self, id: &str) {
        if let Some(token) = self.0.lock().unwrap().get(id) {
            token.0.store(true, Ordering::Relaxed);
        }
    }

    /// The caller chooses the execution thread. No lock is held during work or callbacks.
    pub fn run<T>(&self, id: &str, work: impl FnOnce(CancellationToken) -> Result<T>) -> Result<T> {
        if id.trim().is_empty() {
            return Err(Error::InvalidInput);
        }
        let token = CancellationToken::default();
        {
            let mut active = self.0.lock().unwrap();
            if active.contains_key(id) {
                return Err(Error::Busy);
            }
            active.insert(id.to_owned(), token.clone());
        }
        let _registration = Registration { registry: self, id };
        work(token)
    }

    /// Bounded M0 progress exercise. No indexing or access to user stores.
    pub fn probe(&self, id: &str, mut progress: impl FnMut(u8) -> Result<()>) -> Result<()> {
        self.run(id, |token| {
            for percent in (0..=100).step_by(5) {
                token.check()?;
                progress(percent)?;
                if percent < 100 {
                    std::thread::sleep(Duration::from_millis(150));
                }
            }
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cancellation_is_scoped_and_reserves_id_until_exit() {
        let ops = Operations::default();
        let result = ops.probe("demo", |percent| {
            assert_eq!(percent, 0);
            std::thread::scope(|s| {
                s.spawn(|| ops.cancel("demo"));
            });
            assert_eq!(ops.run("demo", |_| Ok(())), Err(Error::Busy));
            ops.run("other", |token| token.check())
        });
        assert_eq!(result, Err(Error::Cancelled));
        assert_eq!(ops.run("demo", |token| token.check()), Ok(()));
    }

    #[test]
    fn failures_release_ids_and_empty_ids_are_rejected() {
        let ops = Operations::default();
        assert_eq!(ops.run(" ", |_| Ok(())), Err(Error::InvalidInput));
        assert_eq!(
            ops.probe("demo", |_| Err(Error::Disconnected)),
            Err(Error::Disconnected)
        );
        assert_eq!(ops.run("demo", |_| Ok(42)), Ok(42));
        ops.cancel("demo");
        assert_eq!(ops.run("demo", |token| token.check()), Ok(()));
    }
}
