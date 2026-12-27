//! Local git repositories and the addresses that mark a commit as the user's own.
//! Everything but `fetch` only reads and never contacts a remote.
use crate::{Error, Result, Stores, operations::CancellationToken, read_setting, write_setting};
use rusqlite::TransactionBehavior;
use serde::{Deserialize, Serialize};
use specta::Type;
use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc,
    },
    time::Duration,
};

const SETTING: &str = "git";
/// More processes at once no longer make a scan faster.
const WORKERS: usize = 8;
const LOG: [&str; 5] = [
    "log",
    // Settings may ask for another encoding.
    "--encoding=UTF-8",
    "--no-show-signature",
    "--branches",
    "--remotes",
];
const LAST_YEAR: &str = "--since=1.year";
/// Changes nothing but the branches of the remotes. The user's settings could say otherwise.
const FETCH: [&str; 9] = [
    "fetch",
    "--all",
    "--prune",
    "--no-tags",
    "--no-prune-tags",
    "--no-write-fetch-head",
    "--no-recurse-submodules",
    // On Windows git would wait for its cleanup, which can take longer than the limit.
    "--no-auto-maintenance",
    "--quiet",
];
/// Git waits forever for a server that stays silent.
const FETCH_LIMIT: Duration = Duration::from_secs(120);

/// What the user tracks: main checkouts by path and author addresses, both sorted.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(deny_unknown_fields)]
pub struct GitSetup {
    pub repositories: BTreeSet<String>,
    pub identities: BTreeSet<String>,
}

/// Only the differences, so that a stale view never overwrites the rest.
#[derive(Clone, Debug, Default, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GitChange {
    pub track: Vec<String>,
    pub untrack: Vec<String>,
    pub add_identities: Vec<String>,
    pub remove_identities: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct FoundRepository {
    pub path: String,
    pub readable: bool,
    /// The address git uses for new commits here.
    pub email: Option<String>,
    /// Local date (YYYY-MM-DD) of the newest own commit of the past year.
    pub last_commit: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum Problem {
    NotFound,
    Unreadable,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Type)]
pub struct RepositoryProblem {
    pub path: String,
    pub problem: Problem,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum FetchProblem {
    /// A remote is mapped to something outside `refs/remotes`. Trying again does not help.
    Refused,
    /// Git took longer than the limit. It may still be running and even succeed.
    TimedOut,
    /// Git reported a failure, maybe only for some of the remotes, or the repository is damaged.
    Failed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Type)]
pub struct Unfetched {
    pub path: String,
    pub problem: FetchProblem,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Type)]
pub struct Author {
    pub name: String,
    pub email: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Type)]
pub struct Commit {
    pub hash: String,
    /// When it was written, in local time (YYYY-MM-DDTHH:MM:SS).
    pub time: String,
    pub subject: String,
    /// All tracked repositories that have it, as clones share their commits.
    pub repositories: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Type)]
pub struct Commits {
    /// Oldest first.
    pub commits: Vec<Commit>,
    /// Tracked repositories whose commits are missing here.
    pub unreadable: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Type)]
pub struct CommitDetails {
    /// The author as recorded in the commit.
    pub author: Author,
    /// The message without its subject.
    pub body: String,
    /// Nothing for merges, and when git lacks the content of the files.
    pub changes: Option<Changes>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Type)]
pub struct Changes {
    pub files: u32,
    /// Lines. Binary files have none.
    pub added: u32,
    pub removed: u32,
}

impl Stores {
    /// A malformed setup is an error. An empty one instead would be saved over the real one.
    pub fn git_setup(&self) -> Result<GitSetup> {
        parse(self.setting(SETTING)?)
    }

    pub fn change_git_setup(&self, change: GitChange) -> Result<GitSetup> {
        let mut db = self.durable.lock().map_err(|_| Error::Storage)?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let mut setup = parse(read_setting(&tx, SETTING)?)?;
        setup.repositories.extend(change.track);
        for path in &change.untrack {
            setup.repositories.remove(path);
        }
        setup
            .identities
            .extend(change.add_identities.iter().filter_map(|e| address(e)));
        for email in change.remove_identities.iter().filter_map(|e| address(e)) {
            setup.identities.remove(&email);
        }
        let value = serde_json::to_string(&setup).map_err(|_| Error::InvalidInput)?;
        write_setting(&tx, SETTING, &value)?;
        tx.commit()?;
        Ok(setup)
    }
}

fn parse(value: Option<String>) -> Result<GitSetup> {
    value.map_or(Ok(GitSetup::default()), |raw| {
        serde_json::from_str(&raw).map_err(|_| Error::Storage)
    })
}

/// The one form in which addresses are stored and compared.
fn address(raw: &str) -> Option<String> {
    let email = raw.trim().to_lowercase();
    (!email.is_empty()).then_some(email)
}

/// Finds the repositories below a folder, most recent own commit first.
pub fn scan(
    folder: &Path,
    home: Option<&Path>,
    identities: &BTreeSet<String>,
    token: &CancellationToken,
) -> Result<Vec<FoundRepository>> {
    let mut found = each(&find(folder, home, token)?, token, |checkout| {
        inspect(checkout, identities)
    })?;
    found.sort_by(|a, b| {
        (b.readable, &b.last_commit, &a.path).cmp(&(a.readable, &a.last_commit, &b.path))
    });
    // Several worktrees lead to the same main checkout. Their rows need not be neighbours, as the
    // repository may change during the scan.
    let mut seen = HashSet::new();
    found.retain(|repository| seen.insert(repository.path.clone()));
    Ok(found)
}

/// Lists the tracked repositories that cannot be used.
pub fn problems(
    repositories: &BTreeSet<String>,
    token: &CancellationToken,
) -> Result<Vec<RepositoryProblem>> {
    let paths: Vec<_> = repositories.iter().collect();
    let checked = each(&paths, token, |path| {
        let folder = Path::new(path);
        let problem = if !folder.try_exists().unwrap_or(true) {
            Problem::NotFound
        } else if !inspect(folder, &BTreeSet::new())?.readable {
            Problem::Unreadable
        } else {
            return Ok(None);
        };
        Ok(Some(RepositoryProblem {
            path: path.to_string(),
            problem,
        }))
    })?;
    Ok(checked.into_iter().flatten().collect())
}

/// Suggests further identities: authors of the past year, names of saved identities first.
pub fn authors(setup: &GitSetup, token: &CancellationToken) -> Result<Vec<Author>> {
    let paths: Vec<_> = setup.repositories.iter().collect();
    let logs = each(&paths, token, |path| {
        git(
            Path::new(path),
            &with(&LOG, &[LAST_YEAR, "--format=%an%x00%ae"]),
        )
    })?;
    let mut own = HashSet::new();
    let mut others = BTreeMap::new();
    for line in logs.iter().flatten().flat_map(|log| log.lines()) {
        let Some((name, email)) = line.split_once('\0') else {
            continue;
        };
        let Some(email) = address(email) else {
            continue;
        };
        if setup.identities.contains(&email) {
            own.insert(name);
        } else {
            others.entry(email).or_insert(name);
        }
    }
    let mut authors: Vec<_> = others.into_iter().collect();
    authors.sort_by_key(|(_, name)| (!own.contains(name), name.to_lowercase()));
    Ok(authors
        .into_iter()
        .map(|(email, name)| Author {
            name: name.to_owned(),
            email,
        })
        .collect())
}

/// The user's own commits of these local days (YYYY-MM-DD), the last one included.
pub fn commits(
    setup: &GitSetup,
    first_day: &str,
    last_day: &str,
    token: &CancellationToken,
) -> Result<Commits> {
    if !is_day(first_day) || !is_day(last_day) {
        return Err(Error::InvalidInput);
    }
    // Git compares the commit date, which a rebase renews. So a later commit may be work of these
    // days, and only the start can be left to git. Without a time it would take the current one.
    let since = format!("--since={first_day}T00:00:00");
    let args = with(
        &LOG,
        &[
            &since,
            "--date=format-local:%Y-%m-%dT%H:%M:%S",
            "--format=%H%x00%ad%x00%ae%x00%s",
        ],
    );
    let paths: Vec<_> = setup.repositories.iter().collect();
    let logs = each(&paths, token, |path| git(Path::new(path), &args))?;
    let mut unreadable = Vec::new();
    let mut found: HashMap<&str, Commit> = HashMap::new();
    for (path, log) in paths.into_iter().zip(&logs) {
        let Some(log) = log else {
            unreadable.push(path.clone());
            continue;
        };
        for line in log.lines() {
            let mut fields = line.splitn(4, '\0');
            let (Some(hash), Some(time), Some(email), Some(subject)) =
                (fields.next(), fields.next(), fields.next(), fields.next())
            else {
                continue;
            };
            let day = time.split('T').next().unwrap_or_default();
            if !(first_day..=last_day).contains(&day)
                || !address(email).is_some_and(|email| setup.identities.contains(&email))
            {
                continue;
            }
            found
                .entry(hash)
                .or_insert_with(|| Commit {
                    hash: hash.to_owned(),
                    time: time.to_owned(),
                    subject: subject.to_owned(),
                    repositories: Vec::new(),
                })
                .repositories
                .push(path.clone());
        }
    }
    let mut commits: Vec<_> = found.into_values().collect();
    commits.sort_by(|a, b| (&a.time, &a.hash).cmp(&(&b.time, &b.hash)));
    Ok(Commits {
        commits,
        unreadable,
    })
}

/// What the list of commits leaves out, as counting lines takes too long for all of them.
pub fn commit_details(
    setup: &GitSetup,
    repository: &str,
    hash: &str,
    token: &CancellationToken,
) -> Result<CommitDetails> {
    if !setup.repositories.contains(repository) || !is_hash(hash) {
        return Err(Error::InvalidInput);
    }
    token.check()?;
    let repository = Path::new(repository);
    // An ID may also stand for a file, whose content git would show.
    let commit = format!("{hash}^{{commit}}");
    let shown = git(
        repository,
        &[
            "show",
            "--no-patch",
            "--encoding=UTF-8",
            "--no-show-signature",
            "--format=%an%x00%ae%x00%P%x00%b",
            &commit,
        ],
    )?
    .ok_or(Error::Commit)?;
    let mut fields = shown.splitn(4, '\0');
    let (Some(name), Some(email), Some(parents), Some(body)) =
        (fields.next(), fields.next(), fields.next(), fields.next())
    else {
        return Err(Error::Commit);
    };
    token.check()?;
    // The lines of a merge are mostly the work of others.
    let changes = if parents.contains(' ') {
        None
    } else {
        // Settings can make `git show` leave out files without a word.
        git(
            repository,
            &[
                "diff-tree",
                "--root",
                "-r",
                "--numstat",
                "-M",
                "--no-commit-id",
                &commit,
            ],
        )?
        .map(|numstat| count(&numstat))
    };
    Ok(CommitDetails {
        author: Author {
            name: name.to_owned(),
            email: email.to_owned(),
        },
        // The first line may be indented.
        body: body.trim_end().to_owned(),
        changes,
    })
}

/// Adds up lines such as `12\t3\tsrc/main.rs`. Binary files have dashes for numbers.
fn count(numstat: &str) -> Changes {
    let mut changes = Changes::default();
    for line in numstat.lines() {
        let mut numbers = line.split('\t').map(|field| field.parse().unwrap_or(0));
        changes.files += 1;
        changes.added += numbers.next().unwrap_or(0);
        changes.removed += numbers.next().unwrap_or(0);
    }
    changes
}

/// Gets new commits from all remotes. Returns the repositories where that failed, at least in part.
pub fn fetch(repositories: &BTreeSet<String>, token: &CancellationToken) -> Result<Vec<Unfetched>> {
    let paths: Vec<_> = repositories.iter().collect();
    let fetched = each(&paths, token, |path| {
        let problem = fetch_remotes(Path::new(path), FETCH_LIMIT)?;
        Ok(problem.map(|problem| Unfetched {
            path: path.to_string(),
            problem,
        }))
    })?;
    Ok(fetched.into_iter().flatten().collect())
}

fn fetch_remotes(repository: &Path, limit: Duration) -> Result<Option<FetchProblem>> {
    // If the repository is damaged, git may use one in a folder above. This looks only at the given one.
    let bare = !repository.join(".git").exists();
    let own = [
        "rev-parse",
        "--resolve-git-dir",
        if bare { "." } else { ".git" },
    ];
    if git(repository, &own)?.is_none() {
        return Ok(Some(FetchProblem::Failed));
    }
    let Some(config) = git(repository, &["config", "--list"])? else {
        return Ok(Some(FetchProblem::Failed));
    };
    // Some settings map a remote to local branches or tags. A fetch would replace or delete these.
    if !only_remote_branches(&config) {
        return Ok(Some(FetchProblem::Refused));
    }
    let child = command("git", repository)
        .args(FETCH)
        .env_remove("GIT_ALLOW_PROTOCOL")
        // Nobody could answer a question.
        .envs([
            ("GIT_TERMINAL_PROMPT", "0"),
            ("GIT_ASKPASS", ""),
            ("GCM_INTERACTIVE", "never"),
            ("SSH_ASKPASS_REQUIRE", "never"),
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
    let Ok(mut child) = child else {
        return Ok(Some(FetchProblem::Failed));
    };
    // At the limit git is left alone, not killed. It could leave a lock behind in the repository.
    let (sender, ended) = mpsc::channel();
    std::thread::spawn(move || sender.send(child.wait()));
    Ok(match ended.recv_timeout(limit) {
        Ok(Ok(status)) if status.success() => None,
        Err(mpsc::RecvTimeoutError::Timeout) => Some(FetchProblem::TimedOut),
        _ => Some(FetchProblem::Failed),
    })
}

/// Whether fetching writes only below `refs/remotes`.
fn only_remote_branches(config: &str) -> bool {
    config
        .lines()
        .filter(|line| line.starts_with("remote."))
        .filter_map(|line| line.split_once(".fetch=")?.1.split_once(':'))
        .all(|(_, destination)| destination.starts_with("refs/remotes/"))
}

/// Days in this form sort by date.
fn is_day(text: &str) -> bool {
    text.len() == 10
        && text.bytes().enumerate().all(|(index, byte)| match index {
            4 | 7 => byte == b'-',
            _ => byte.is_ascii_digit(),
        })
}

/// A full object ID, SHA-1 or SHA-256.
fn is_hash(text: &str) -> bool {
    matches!(text.len(), 40 | 64) && text.bytes().all(|byte| byte.is_ascii_hexdigit())
}

/// Folders with a `.git` entry. Does not look inside them.
fn find(folder: &Path, home: Option<&Path>, token: &CancellationToken) -> Result<Vec<PathBuf>> {
    let mut found = Vec::new();
    let mut pending = vec![folder.to_owned()];
    while let Some(dir) = pending.pop() {
        token.check()?;
        let entries: Vec<_> = match std::fs::read_dir(&dir) {
            // On Windows a lost network drive repeats its error forever, so stop at the first one.
            Ok(entries) => entries.map_while(std::result::Result::ok).collect(),
            Err(_) if dir == folder => return Err(Error::Folder),
            Err(_) => continue,
        };
        if entries.iter().any(|entry| entry.file_name() == ".git") {
            found.push(dir);
            continue;
        }
        // Links do not count as folders here, so the walk cannot run in circles.
        pending.extend(
            entries
                .iter()
                .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
                .filter(|entry| !skipped(&entry.file_name().to_string_lossy(), &dir, home))
                .map(|entry| entry.path()),
        );
    }
    Ok(found)
}

/// Application data in the home folder holds too many folders to search.
fn skipped(name: &str, parent: &Path, home: Option<&Path>) -> bool {
    name.starts_with('.')
        || matches!(name, "node_modules" | "dist" | "build")
        || name.eq_ignore_ascii_case("$Recycle.Bin")
        || (matches!(name, "AppData" | "Library") && home == Some(parent))
}

fn inspect(checkout: &Path, identities: &BTreeSet<String>) -> Result<FoundRepository> {
    let unreadable = |path: &Path| FoundRepository {
        path: path.to_string_lossy().into_owned(),
        readable: false,
        email: None,
        last_commit: None,
    };
    let Some(worktrees) = git(checkout, &["worktree", "list", "--porcelain"])? else {
        return Ok(unreadable(checkout));
    };
    // The main checkout always comes first. Git separates folders with slashes on Windows too.
    let path: PathBuf = match worktrees
        .lines()
        .next()
        .and_then(|line| line.strip_prefix("worktree "))
    {
        Some(main) => main.replace('/', std::path::MAIN_SEPARATOR_STR).into(),
        None => return Ok(unreadable(checkout)),
    };
    let Some(log) = git(
        &path,
        &with(
            &LOG,
            &[LAST_YEAR, "--date=short-local", "--format=%ae%x00%ad"],
        ),
    )?
    else {
        return Ok(unreadable(&path));
    };
    let configured = git(
        &path,
        &["config", "--get-regexp", r"^(author|user)\.email$"],
    )?
    .unwrap_or_default();
    // The last value counts.
    let last = |key| {
        let mut lines = configured.lines().rev();
        lines
            .find_map(|line| line.strip_prefix(key))
            .and_then(address)
    };
    // Git prefers the address that is only for authors.
    let email = last("author.email ").or_else(|| last("user.email "));
    let last_commit = log
        .lines()
        .filter_map(|line| line.split_once('\0'))
        .filter(|(author, _)| {
            address(author).is_some_and(|a| identities.contains(&a) || email.as_ref() == Some(&a))
        })
        // Git sorts by commit date, which a rebase renews.
        .map(|(_, date)| date.to_owned())
        .max();
    Ok(FoundRepository {
        path: path.to_string_lossy().into_owned(),
        readable: true,
        email,
        last_commit,
    })
}

fn with<'a>(args: &[&'a str], more: &[&'a str]) -> Vec<&'a str> {
    [args, more].concat()
}

/// The output, or nothing when git reports a failure.
fn git(repository: &Path, args: &[&str]) -> Result<Option<String>> {
    // Git would search the folders above. The ceiling below cannot stop it at names that contain a
    // path separator. Bare repositories have no `.git` entry.
    if ![".git", "HEAD"]
        .iter()
        .any(|name| repository.join(name).exists())
    {
        return Ok(None);
    }
    let output = run(command("git", repository).args(args))?;
    // Without the developer tools, git on macOS is a stand-in that always fails.
    if output.is_none() && run(command("git", Path::new(".")).arg("--version"))?.is_none() {
        return Err(Error::GitMissing);
    }
    Ok(output)
}

fn run(command: &mut Command) -> Result<Option<String>> {
    match command.output() {
        Ok(output) => Ok(output
            .status
            .success()
            .then(|| String::from_utf8_lossy(&output.stdout).into_owned())),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Err(Error::GitMissing),
        Err(_) => Ok(None),
    }
}

fn command(program: &str, repository: &Path) -> Command {
    let mut command = Command::new(program);
    // Hooks run with variables that point git at their own repository.
    for (name, _) in std::env::vars_os() {
        // Windows ignores the case of these names.
        let text = name.to_string_lossy().to_ascii_uppercase();
        // Certificates, ssh and configuration are the user's own.
        let kept = text.starts_with("GIT_SSL_")
            || matches!(
                text.as_str(),
                "GIT_CONFIG_GLOBAL" | "GIT_CONFIG_SYSTEM" | "GIT_SSH" | "GIT_SSH_COMMAND"
            );
        if text.starts_with("GIT_") && !kept {
            command.env_remove(&name);
        }
    }
    // Do not take the repository around a broken one for the broken one.
    if let Some(parent) = repository.parent() {
        command.env("GIT_CEILING_DIRECTORIES", parent);
    }
    // Partial clones would otherwise download what they miss.
    command.env("GIT_ALLOW_PROTOCOL", "none");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command.arg("-C").arg(repository);
    command
}

/// Runs the work for several items at once and keeps their order. Starts no further item once
/// cancelled.
fn each<T: Sync, R: Send>(
    items: &[T],
    token: &CancellationToken,
    work: impl Fn(&T) -> Result<R> + Sync,
) -> Result<Vec<R>> {
    let next = AtomicUsize::new(0);
    let worker = || {
        let mut done = Vec::new();
        loop {
            let index = next.fetch_add(1, Ordering::Relaxed);
            let Some(item) = items.get(index) else {
                return Ok(done);
            };
            token.check()?;
            done.push((index, work(item)?));
        }
    };
    let batches = std::thread::scope(|scope| {
        let workers: Vec<_> = (0..items.len().min(WORKERS))
            .map(|_| scope.spawn(worker))
            .collect();
        workers
            .into_iter()
            .map(|worker| worker.join().expect("a git worker panicked"))
            .collect::<Result<Vec<_>>>()
    })?;
    let mut done: Vec<_> = batches.into_iter().flatten().collect();
    done.sort_by_key(|(index, _)| *index);
    Ok(done.into_iter().map(|(_, result)| result).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::operations::Operations;
    use std::time::{Instant, SystemTime, UNIX_EPOCH};

    const ANNA: &str = "anna@example.com";
    const BEN: &str = "ben@example.com";

    /// Made-up repositories in a temporary folder, independent of the developer's git settings.
    struct Fixture {
        _dir: tempfile::TempDir,
        root: PathBuf,
    }
    impl Fixture {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            // Git reports real paths. Temporary folders may be links or short names.
            let real = dir.path().canonicalize().unwrap();
            let real = real.to_str().unwrap();
            let root = PathBuf::from(real.strip_prefix(r"\\?\").unwrap_or(real));
            std::fs::write(root.join("gitconfig"), "").unwrap();
            std::fs::create_dir(root.join("code")).unwrap();
            Self { _dir: dir, root }
        }
        fn path(&self, name: &str) -> PathBuf {
            self.root.join("code").join(name).components().collect()
        }
        fn text(&self, name: &str) -> String {
            self.path(name).to_str().unwrap().to_owned()
        }
        fn git_at(&self, name: &str, author_days: u64, commit_days: u64, args: &[&str]) -> String {
            let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap();
            let ago = |days: u64| format!("@{} +0000", now.as_secs() - days * 86_400);
            let output = command("git", &self.path(name))
                .env("GIT_CONFIG_GLOBAL", self.root.join("gitconfig"))
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .env("GIT_AUTHOR_DATE", ago(author_days))
                .env("GIT_COMMITTER_DATE", ago(commit_days))
                .args(args)
                .output()
                .unwrap();
            assert!(output.status.success(), "git {args:?} failed");
            String::from_utf8(output.stdout).unwrap().trim().to_owned()
        }
        fn git(&self, name: &str, args: &[&str]) -> String {
            self.git_at(name, 0, 0, args)
        }
        fn repository(&self, name: &str, email: &str) {
            std::fs::create_dir_all(self.path(name)).unwrap();
            self.git(name, &["init", "--quiet", "--template="]);
            self.git(name, &["config", "user.name", "Test"]);
            self.git(name, &["config", "user.email", email]);
        }
        /// Returns the author date as the app shows it.
        fn commit(&self, name: &str, author: &str, author_days: u64, commit_days: u64) -> String {
            let author = format!("--author={author}");
            let args = ["commit", "--quiet", "--allow-empty", "-m", "work", &author];
            self.git_at(name, author_days, commit_days, &args);
            self.git(name, &["log", "-1", "--date=short-local", "--format=%ad"])
        }
        fn clone(&self, from: &str, name: &str) {
            let cloned = command("git", &self.path(""))
                .env("GIT_ALLOW_PROTOCOL", "file")
                .args(["clone", "--quiet", from, name])
                .status()
                .unwrap();
            assert!(cloned.success());
        }
        /// Windows does not remove a folder while git runs in it.
        fn remove_once_git_ends(&self, name: &str) {
            for _ in 0..100 {
                if std::fs::remove_dir_all(self.path(name)).is_ok() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
        }
        /// The own commits that the app shows of this repository, oldest first.
        fn shown(&self, name: &str) -> Vec<String> {
            let setup = GitSetup {
                repositories: [self.text(name)].into(),
                identities: set(&[ANNA]),
            };
            let token = CancellationToken::default();
            let found = commits(&setup, "2000-01-01", "9999-12-31", &token).unwrap();
            found.commits.into_iter().map(|c| c.hash).collect()
        }
        fn details(&self, name: &str, revision: &str) -> Result<CommitDetails> {
            let setup = GitSetup {
                repositories: [self.text(name)].into(),
                ..GitSetup::default()
            };
            let hash = self.git(name, &["rev-parse", revision]);
            commit_details(
                &setup,
                &self.text(name),
                &hash,
                &CancellationToken::default(),
            )
        }
        fn fetch(&self, names: &[&str]) -> Vec<(String, FetchProblem)> {
            let repositories = names.iter().map(|name| self.text(name)).collect();
            let unfetched = fetch(&repositories, &CancellationToken::default()).unwrap();
            unfetched.into_iter().map(|u| (u.path, u.problem)).collect()
        }
        fn scan(&self, identities: &[&str]) -> Vec<FoundRepository> {
            let folder = self.path("");
            scan_with(&folder, None, identities).unwrap()
        }
        fn names(&self) -> Vec<String> {
            let mut names: Vec<_> = self.scan(&[]).into_iter().map(|r| r.path).collect();
            names.sort();
            names
        }
    }
    fn set(values: &[&str]) -> BTreeSet<String> {
        values.iter().map(|value| value.to_string()).collect()
    }
    fn scan_with(
        folder: &Path,
        home: Option<&Path>,
        identities: &[&str],
    ) -> Result<Vec<FoundRepository>> {
        scan(
            folder,
            home,
            &set(identities),
            &CancellationToken::default(),
        )
    }

    #[test]
    fn lists_each_repository_once_and_stops_at_it() {
        let f = Fixture::new();
        for name in [
            "app",
            "app/nested",
            "group/api",
            "node_modules/package",
            "dist/output",
            "build/output",
            ".hidden/tool",
            "$RECYCLE.BIN/deleted",
        ] {
            f.repository(name, ANNA);
        }
        f.commit("app", "Anna <anna@example.com>", 0, 0);
        f.git("app", &["worktree", "add", "--quiet", "../app-fix"]);
        assert_eq!(f.names(), [f.text("app"), f.text("group/api")]);
        assert_eq!(scan_with(&f.path(".hidden"), None, &[]).unwrap().len(), 1);
    }

    #[test]
    fn a_worktree_stands_for_its_main_checkout() {
        let f = Fixture::new();
        f.repository("app", ANNA);
        f.commit("app", "Anna <anna@example.com>", 0, 0);
        f.git("app", &["worktree", "add", "--quiet", "../trees/fix"]);
        let found = scan_with(&f.path("trees"), None, &[]).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].path, f.text("app"));
        assert!(found[0].readable);
    }

    #[test]
    fn a_worktree_of_a_bare_repository_is_readable() {
        let f = Fixture::new();
        f.repository("app", ANNA);
        f.commit("app", "Anna <anna@example.com>", 0, 0);
        std::fs::rename(f.path("app/.git"), f.path("app/bare")).unwrap();
        f.git("app/bare", &["config", "core.bare", "true"]);
        f.git("app/bare", &["worktree", "add", "--quiet", "../fix"]);
        let found = f.scan(&[]);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].path, f.text("app/bare"));
        assert!(found[0].readable);
    }

    #[test]
    fn skips_application_data_only_in_the_home_folder() {
        let f = Fixture::new();
        f.repository("Library/app", ANNA);
        f.repository("AppData/app", ANNA);
        let folder = f.path("");
        assert_eq!(scan_with(&folder, None, &[]).unwrap().len(), 2);
        assert_eq!(scan_with(&folder, Some(&folder), &[]).unwrap(), []);
    }

    #[test]
    fn shows_the_newest_own_commit_and_sorts_by_it() {
        let f = Fixture::new();
        for name in ["a-none", "b-old", "c-new"] {
            f.repository(name, "Anna@Example.com");
        }
        f.commit("a-none", "Eve <eve@example.com>", 1, 1);
        let old = f.commit("b-old", "Anna <ANNA@example.com>", 20, 20);
        // A rebase renews the commit date, so git lists the older work first.
        let new = f.commit("c-new", "Ben <Ben@example.com>", 5, 5);
        f.commit("c-new", "Anna <anna@example.com>", 40, 0);
        f.commit("c-new", "Eve <eve@example.com>", 1, 0);

        let found = f.scan(&[BEN]);
        let shown: Vec<_> = found
            .iter()
            .map(|r| (r.path.clone(), r.last_commit.clone(), r.email.as_deref()))
            .collect();
        assert_eq!(
            shown,
            [
                (f.text("c-new"), Some(new), Some(ANNA)),
                (f.text("b-old"), Some(old), Some(ANNA)),
                (f.text("a-none"), None, Some(ANNA)),
            ]
        );
    }

    #[test]
    fn offers_the_address_that_git_uses_for_authors() {
        let f = Fixture::new();
        f.repository("app", ANNA);
        f.git("app", &["config", "author.email", "Old@example.com"]);
        f.git(
            "app",
            &["config", "--add", "author.email", "Ben@example.com"],
        );
        f.git("app", &["commit", "--quiet", "--allow-empty", "-m", "work"]);
        let found = f.scan(&[]);
        assert_eq!(found[0].email.as_deref(), Some(BEN));
        assert!(found[0].last_commit.is_some());
    }

    #[test]
    fn tells_empty_broken_and_missing_repositories_apart() {
        let f = Fixture::new();
        // Git splits the folders it must not look above at this character.
        let outer = if cfg!(windows) { "ou;ter" } else { "ou:ter" };
        for name in ["empty", "broken", "outer", outer] {
            f.repository(name, ANNA);
        }
        let head = f.path("broken/.git/refs/heads/lost");
        std::fs::write(head, "1234567890123456789012345678901234567890\n").unwrap();
        // Not repositories any more, but inside one.
        let former = format!("{outer}/former");
        std::fs::create_dir(f.path(&former)).unwrap();
        std::fs::create_dir_all(f.path("outer/damaged/.git")).unwrap();

        let found = f.scan(&[]);
        assert_eq!(
            found
                .iter()
                .map(|r| (r.path.clone(), r.readable))
                .collect::<Vec<_>>(),
            [
                (f.text("empty"), true),
                (f.text(outer), true),
                (f.text("outer"), true),
                (f.text("broken"), false),
            ]
        );
        let tracked: BTreeSet<_> = ["empty", "broken", &former, "outer/damaged", "deleted"]
            .map(|name| f.text(name))
            .into();
        let mut listed: Vec<_> = problems(&tracked, &CancellationToken::default())
            .unwrap()
            .into_iter()
            .map(|p| (p.path, p.problem))
            .collect();
        listed.sort_by(|a, b| a.0.cmp(&b.0));
        assert_eq!(
            listed,
            [
                (f.text("broken"), Problem::Unreadable),
                (f.text("deleted"), Problem::NotFound),
                (f.text(&former), Problem::Unreadable),
                (f.text("outer/damaged"), Problem::Unreadable),
            ]
        );
    }

    #[test]
    fn suggests_authors_with_the_own_name_first() {
        let f = Fixture::new();
        f.repository("app", ANNA);
        f.repository("broken", ANNA);
        std::fs::remove_file(f.path("broken/.git/HEAD")).unwrap();
        f.git("app", &["config", "i18n.logOutputEncoding", "ISO-8859-1"]);
        for author in [
            "Ben <Ben@example.com>",
            "Zoë <zoe@example.com>",
            "Zoë <zoe@example.net>",
            "Ben <ben@example.com>",
        ] {
            f.commit("app", author, 0, 0);
        }
        let setup = GitSetup {
            repositories: [f.text("app"), f.text("broken")].into(),
            identities: set(&["zoe@example.net"]),
        };
        let suggested = authors(&setup, &CancellationToken::default()).unwrap();
        let emails: Vec<_> = suggested.iter().map(|a| a.email.as_str()).collect();
        assert_eq!(emails, ["zoe@example.com", BEN]);
        assert_eq!(suggested[0].name, "Zoë");
    }

    #[test]
    fn lists_own_commits_by_the_day_they_were_written() {
        let f = Fixture::new();
        f.repository("app", ANNA);
        let own = |author_days, commit_days| {
            f.commit("app", "Anna <Anna@Example.com>", author_days, commit_days)
        };
        own(9, 9);
        let first = own(6, 6);
        // Written before these days and rebased on one of them.
        own(8, 4);
        f.commit("app", "Eve <eve@example.com>", 4, 4);
        let last = own(4, 4);
        own(3, 3);
        // Written on one of these days and rebased after them.
        let rebased = own(5, 0);

        let setup = GitSetup {
            repositories: [f.text("app")].into(),
            identities: set(&[ANNA]),
        };
        let found = commits(&setup, &first, &last, &CancellationToken::default()).unwrap();
        let days: Vec<_> = found.commits.iter().map(|c| &c.time[..10]).collect();
        assert_eq!(days, [first, rebased, last]);
    }

    #[test]
    fn lists_a_commit_of_two_clones_once_and_names_unreadable_repositories() {
        let f = Fixture::new();
        for name in ["app", "broken"] {
            f.repository(name, ANNA);
        }
        std::fs::remove_file(f.path("broken/.git/HEAD")).unwrap();
        let day = f.commit("app", "Anna <anna@example.com>", 0, 0);
        f.clone("app", "clone");

        let setup = GitSetup {
            repositories: ["app", "broken", "clone"].map(|name| f.text(name)).into(),
            identities: set(&[ANNA]),
        };
        let expected = Commits {
            commits: vec![Commit {
                hash: f.git("app", &["rev-parse", "HEAD"]),
                time: f.git(
                    "app",
                    &["log", "--date=iso-strict-local", "--format=%ad", "-1"],
                )[..19]
                    .to_owned(),
                subject: "work".to_owned(),
                repositories: vec![f.text("app"), f.text("clone")],
            }],
            unreadable: vec![f.text("broken")],
        };
        assert_eq!(
            commits(&setup, &day, &day, &CancellationToken::default()),
            Ok(expected)
        );
    }

    #[test]
    fn details_show_the_author_and_the_message_without_its_subject() {
        let f = Fixture::new();
        f.repository("app", ANNA);
        f.git("app", &["config", "log.showSignature", "true"]);
        f.git("app", &["config", "log.mailmap", "true"]);
        let mailmap = "Other <other@example.com> <Anna@Example.com>";
        std::fs::write(f.path("app/.mailmap"), mailmap).unwrap();
        let author = "--author=Zoë <Anna@Example.com>";
        for (message, body) in [
            ("Cap retries", ""),
            (
                "Cap retries\n\n  - three\n    are enough\n\nRefs: 7\n",
                "  - three\n    are enough\n\nRefs: 7",
            ),
        ] {
            let args = ["commit", "--quiet", "--allow-empty", author, "-m", message];
            f.git("app", &args);
            let expected = CommitDetails {
                author: Author {
                    name: "Zoë".to_owned(),
                    email: "Anna@Example.com".to_owned(),
                },
                body: body.to_owned(),
                changes: Some(Changes::default()),
            };
            assert_eq!(f.details("app", "HEAD"), Ok(expected));
        }
    }

    #[test]
    fn details_count_files_and_lines_whatever_the_settings() {
        let f = Fixture::new();
        f.repository("app", ANNA);
        f.git("app", &["config", "log.showRoot", "false"]);
        f.git("app", &["config", "diff.renames", "false"]);
        let commit = || {
            f.git("app", &["add", "."]);
            f.git("app", &["commit", "--quiet", "-m", "work"]);
            f.details("app", "HEAD").unwrap().changes
        };
        let changes = |files, added, removed| {
            Some(Changes {
                files,
                added,
                removed,
            })
        };
        std::fs::write(f.path("app/list"), "1\n2\n3\n4\n5\n6\n7\n8\n").unwrap();
        std::fs::write(f.path("app/image"), "\0").unwrap();
        assert_eq!(commit(), changes(2, 8, 0));
        f.git("app", &["mv", "list", "Liste für später"]);
        let moved = f.path("app/Liste für später");
        std::fs::write(moved, "1\n2\n3\n4\n5\n6\n7\nacht\nneun\n").unwrap();
        assert_eq!(commit(), changes(1, 2, 1));

        // The merge brings in work that was counted where it was written.
        f.git("app", &["checkout", "--quiet", "-b", "feature", "HEAD~1"]);
        std::fs::write(f.path("app/feature"), "1\n").unwrap();
        assert_eq!(commit(), changes(1, 1, 0));
        f.git("app", &["merge", "--quiet", "--no-edit", "@{-1}"]);
        assert_eq!(f.details("app", "HEAD").unwrap().changes, None);
    }

    #[test]
    fn details_of_a_partial_clone_do_without_the_lines() {
        let f = Fixture::new();
        f.repository("server", ANNA);
        f.git("server", &["config", "uploadpack.allowFilter", "true"]);
        for text in ["old\n", "new\n"] {
            std::fs::write(f.path("server/file"), text).unwrap();
            f.git("server", &["add", "."]);
            f.git("server", &["commit", "--quiet", "-m", "work\n\nWhy"]);
        }
        let cloned = command("git", &f.path(""))
            .env("GIT_ALLOW_PROTOCOL", "file")
            .args(["clone", "--quiet", "--no-local", "--no-checkout"])
            .args(["--filter=blob:none", "server", "app"])
            .status()
            .unwrap();
        assert!(cloned.success());
        let details = f.details("app", "HEAD").unwrap();
        assert_eq!((details.body.as_str(), details.changes), ("Why", None));
    }

    #[test]
    fn details_need_a_tracked_repository_and_a_known_commit() {
        let f = Fixture::new();
        f.repository("app", ANNA);
        f.repository("other", ANNA);
        f.commit("other", "Anna <anna@example.com>", 0, 0);
        let known = f.git("other", &["rev-parse", "HEAD"]);
        let setup = GitSetup {
            repositories: [f.text("app")].into(),
            ..GitSetup::default()
        };
        let read = |name: &str, hash: &str| {
            commit_details(&setup, &f.text(name), hash, &CancellationToken::default())
        };
        assert_eq!(read("other", &known), Err(Error::InvalidInput));
        for hash in ["", "HEAD", &known[..10], &"-".repeat(40)] {
            assert_eq!(read("app", hash), Err(Error::InvalidInput), "{hash}");
        }
        assert_eq!(read("app", &known), Err(Error::Commit));
        // Looks like the details of a commit.
        std::fs::write(f.path("app/file"), "name\0email\0\0secret").unwrap();
        let file = f.git("app", &["hash-object", "-w", "file"]);
        assert_eq!(read("app", &file), Err(Error::Commit));
    }

    #[test]
    fn fetching_changes_only_the_branches_of_the_remotes() {
        let f = Fixture::new();
        // The server is also the other computer, where the user goes on working.
        f.repository("server", ANNA);
        let work = |days| {
            f.commit("server", "Anna <anna@example.com>", days, days);
            f.git("server", &["rev-parse", "HEAD"])
        };
        let first = work(3);
        f.git("server", &["checkout", "--quiet", "-b", "feature"]);
        let deleted = work(2);
        f.git("server", &["checkout", "--quiet", "-"]);
        f.clone("server", "app");
        f.git("app", &["tag", "mine"]);
        f.git("app", &["config", "fetch.pruneTags", "true"]);
        let fetch_head = f.path("app/.git/FETCH_HEAD");
        std::fs::write(&fetch_head, "of the user").unwrap();
        f.git("server", &["branch", "--quiet", "-D", "feature"]);
        let new = work(1);
        f.git("server", &["tag", "theirs"]);

        assert_eq!(f.shown("app"), [first.clone(), deleted]);
        assert_eq!(f.fetch(&["app"]), []);
        assert_eq!(f.shown("app"), [first, new]);
        assert_eq!(f.git("app", &["tag"]), "mine");
        assert_eq!(std::fs::read_to_string(fetch_head).unwrap(), "of the user");
    }

    #[test]
    fn does_not_fetch_into_local_branches() {
        let f = Fixture::new();
        for (name, days) in [("server", 1), ("app", 0)] {
            f.repository(name, ANNA);
            f.commit(name, "Anna <anna@example.com>", days, days);
            f.git(name, &["branch", "team/demo"]);
        }
        f.git("app", &["remote", "add", "origin", "../server"]);
        let mapping = "+refs/heads/team/*:refs/heads/team/*";
        f.git("app", &["config", "--add", "remote.origin.fetch", mapping]);
        let unpushed = f.git("app", &["rev-parse", "team/demo"]);

        let unfetched = f.fetch(&["app"]);
        assert_eq!(f.git("app", &["rev-parse", "team/demo"]), unpushed);
        assert_eq!(unfetched, [(f.text("app"), FetchProblem::Refused)]);
    }

    #[test]
    fn names_the_repositories_that_cannot_be_fetched() {
        let f = Fixture::new();
        // Git splits the folders it must not look above at this character.
        let outer = if cfg!(windows) { "ou;ter" } else { "ou:ter" };
        for name in ["server", "local", "partly"] {
            f.repository(name, ANNA);
        }
        f.commit("server", "Anna <anna@example.com>", 0, 0);
        f.git("partly", &["remote", "add", "broken", "../nowhere"]);
        f.git("partly", &["remote", "add", "working", "../server"]);
        let former = format!("{outer}/former");
        std::fs::create_dir_all(f.path(&former).join(".git")).unwrap();
        f.git(outer, &["init", "--quiet", "--bare", "--template="]);
        f.git(outer, &["remote", "add", "origin", &f.text("server")]);
        std::fs::write(f.path(&former).join(".git/HEAD"), "ref: refs/heads/main").unwrap();

        let unfetched = f.fetch(&["local", "partly", &former]);
        let failed = [&former, "partly"].map(|name| (f.text(name), FetchProblem::Failed));
        assert_eq!(unfetched, failed);
        assert_eq!(f.shown("partly"), f.shown("server"));
        assert_eq!(f.shown(outer), [""; 0]);
    }

    #[test]
    fn gives_up_on_a_silent_server() {
        let f = Fixture::new();
        f.repository("app", ANNA);
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("git://{}/app", server.local_addr().unwrap());
        f.git("app", &["remote", "add", "origin", &url]);
        let (started, limit) = (Instant::now(), Duration::from_secs(1));
        assert_eq!(
            fetch_remotes(&f.path("app"), limit),
            Ok(Some(FetchProblem::TimedOut))
        );
        assert!(
            started.elapsed() >= limit,
            "git did not wait for the server"
        );
        // Git ends without the server.
        drop(server);
        f.remove_once_git_ends("app");
    }

    #[test]
    fn a_fetch_past_the_limit_can_still_succeed() {
        let f = Fixture::new();
        f.repository("server", ANNA);
        f.commit("server", "Anna <anna@example.com>", 1, 1);
        f.clone("server", "app");
        f.commit("server", "Anna <anna@example.com>", 0, 0);
        let (old, new) = (f.shown("app"), f.shown("server"));
        assert_ne!(old, new);
        // Git runs this in a shell in the repository. The server answers once the file exists, or
        // after a while, so that a failing test leaves nothing behind that runs forever.
        let wait = "n=0; until [ -e answer ] || [ $n = 300 ]; do sleep 0.1; n=$((n+1)); done; \
                    git upload-pack";
        f.git("app", &["config", "remote.origin.uploadpack", wait]);

        let outcome = fetch_remotes(&f.path("app"), Duration::from_millis(100));
        std::fs::write(f.path("app/answer"), "").unwrap();
        assert_eq!(outcome, Ok(Some(FetchProblem::TimedOut)));
        let started = Instant::now();
        while f.shown("app") != new {
            assert!(
                started.elapsed() < Duration::from_secs(30),
                "git was stopped"
            );
            std::thread::sleep(Duration::from_millis(50));
        }
        f.remove_once_git_ends("app");
    }

    #[test]
    fn accepts_only_calendar_days() {
        for day in ["", "2026-1-1", "2026-01-01T00", "yesterday!", "2026/01/01"] {
            let found = commits(
                &GitSetup::default(),
                day,
                "2026-01-01",
                &CancellationToken::default(),
            );
            assert_eq!(found, Err(Error::InvalidInput), "{day}");
        }
    }

    #[test]
    fn reports_missing_git_unreadable_folders_and_cancellation() {
        let f = Fixture::new();
        f.repository("app", ANNA);
        assert_eq!(
            run(&mut command("workdonex-no-such-program", &f.path("app"))),
            Err(Error::GitMissing)
        );
        assert_eq!(scan_with(&f.path("deleted"), None, &[]), Err(Error::Folder));
        let operations = Operations::default();
        let setup = GitSetup {
            repositories: [f.text("app")].into(),
            ..GitSetup::default()
        };
        operations
            .run("git", |token| {
                operations.cancel("git");
                let scanned = scan(&f.path(""), None, &set(&[]), &token);
                assert_eq!(scanned, Err(Error::Cancelled));
                let checked = problems(&setup.repositories, &token);
                assert_eq!(checked, Err(Error::Cancelled));
                assert_eq!(authors(&setup, &token), Err(Error::Cancelled));
                let fetched = fetch(&setup.repositories, &token);
                assert_eq!(fetched, Err(Error::Cancelled));
                let read = commits(&setup, "2026-01-01", "2026-01-01", &token);
                assert_eq!(read, Err(Error::Cancelled));
                let hash = "0".repeat(40);
                let details = commit_details(&setup, &f.text("app"), &hash, &token);
                assert_eq!(details, Err(Error::Cancelled));
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn starts_nothing_new_once_cancelled() {
        let operations = Operations::default();
        let started = AtomicUsize::new(0);
        let result = operations.run("git", |token| {
            each(&[(); WORKERS * 4], &token, |()| {
                started.fetch_add(1, Ordering::Relaxed);
                operations.cancel("git");
                Ok(())
            })
        });
        assert_eq!(result, Err(Error::Cancelled));
        // Each worker may already have begun its first item.
        assert!(started.into_inner() <= WORKERS);
    }

    #[test]
    fn changes_keep_what_they_do_not_name() -> Result<()> {
        let root = tempfile::tempdir()?;
        let first = Stores::open(root.path(), root.path())?;
        let second = Stores::open(root.path(), root.path())?;
        let strings = |values: &[&str]| values.iter().map(|v| v.to_string()).collect::<Vec<_>>();
        first.change_git_setup(GitChange {
            track: strings(&["/b", "/a", "/a"]),
            add_identities: strings(&[" Anna@Example.com ", ANNA, " "]),
            ..GitChange::default()
        })?;
        second.change_git_setup(GitChange {
            track: strings(&["/c"]),
            add_identities: strings(&[BEN]),
            ..GitChange::default()
        })?;
        let changed = first.change_git_setup(GitChange {
            untrack: strings(&["/a"]),
            remove_identities: strings(&["ANNA@example.com"]),
            ..GitChange::default()
        })?;
        let expected = GitSetup {
            repositories: set(&["/b", "/c"]),
            identities: set(&[BEN]),
        };
        assert_eq!(changed, expected);
        drop((first, second));
        let reopened = Stores::open(root.path(), root.path())?;
        assert_eq!(reopened.git_setup()?, expected);
        Ok(())
    }

    #[test]
    fn a_malformed_setup_is_reported_and_kept() -> Result<()> {
        let root = tempfile::tempdir()?;
        let stores = Stores::open(root.path(), root.path())?;
        assert_eq!(stores.git_setup()?, GitSetup::default());
        let raw = r#"{"repositories":["/a"],"identities":[],"future":1}"#;
        stores.set_setting(SETTING, raw)?;
        assert_eq!(stores.git_setup(), Err(Error::Storage));
        let change = GitChange {
            track: vec!["/b".to_owned()],
            ..GitChange::default()
        };
        assert_eq!(stores.change_git_setup(change), Err(Error::Storage));
        assert_eq!(stores.setting(SETTING)?.as_deref(), Some(raw));
        Ok(())
    }
}
