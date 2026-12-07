//! The git commands cos needs, run as child processes.

use std::path::{Path, PathBuf};
use std::time::Duration;

use tokio::process::Command;

/// Long enough for a slow fetch; a hung git (a credential prompt, a dead
/// network) must not block the daemon forever.
const TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Debug, thiserror::Error)]
#[error("{0}")]
pub struct GitError(String);

/// Runs `git -C <dir> <args>` and returns its trimmed stdout.
async fn git(dir: &Path, args: &[&str]) -> Result<String, GitError> {
    Ok(git_raw(dir, args, &[0]).await?.trim().to_owned())
}

/// Runs `git -C <dir> <args>` and returns its stdout as it came. An exit
/// code in `ok` counts as success: `git diff --no-index` exits 1 when the
/// files differ.
async fn git_raw(dir: &Path, args: &[&str], ok: &[i32]) -> Result<String, GitError> {
    let output = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        // Fail instead of waiting for a password nobody can type.
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LC_ALL", "C")
        .kill_on_drop(true)
        .output();
    let output = tokio::time::timeout(TIMEOUT, output)
        .await
        .map_err(|_| GitError(format!("git {} took longer than {TIMEOUT:?}", args.join(" "))))?
        .map_err(|error| GitError(format!("could not run git: {error}")))?;
    if !output.status.code().is_some_and(|code| ok.contains(&code)) {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(GitError(format!(
            "git {} failed: {}",
            args.join(" "),
            stderr.trim()
        )));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// The main checkout of the repository containing `path`. A subfolder or a
/// linked worktree resolves to the same place.
pub(crate) async fn main_checkout(path: &Path) -> Result<PathBuf, GitError> {
    let list = git(path, &["worktree", "list", "--porcelain"])
        .await
        .map_err(|_| GitError(format!("{} is not inside a git repository", path.display())))?;
    let first = list
        .lines()
        .find_map(|line| line.strip_prefix("worktree "))
        .ok_or_else(|| GitError(format!("{} has no working checkout", path.display())))?;
    std::fs::canonicalize(first).map_err(|error| GitError(format!("could not resolve {first}: {error}")))
}

pub(crate) async fn has_origin(root: &Path) -> bool {
    git(root, &["remote"])
        .await
        .is_ok_and(|remotes| remotes.lines().any(|remote| remote == "origin"))
}

/// The branch new work is based on: what `origin/HEAD` points to, else the
/// checked-out branch, else `main`.
pub(crate) async fn base_branch(root: &Path) -> String {
    if let Ok(head) = git(root, &["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]).await
        && let Some(branch) = head.strip_prefix("origin/")
    {
        return branch.to_owned();
    }
    match git(root, &["rev-parse", "--abbrev-ref", "HEAD"]).await {
        Ok(branch) if branch != "HEAD" => branch,
        _ => "main".to_owned(),
    }
}

pub(crate) async fn fetch(root: &Path, branch: &str) -> Result<(), GitError> {
    git(root, &["fetch", "--quiet", "origin", branch]).await.map(drop)
}

/// The full commit id `rev` points to.
pub(crate) async fn commit_of(root: &Path, rev: &str) -> Result<String, GitError> {
    git(root, &["rev-parse", "--verify", &format!("{rev}^{{commit}}")]).await
}

/// The checked-out branch's name, or `HEAD` when detached.
pub(crate) async fn current_branch(root: &Path) -> Result<String, GitError> {
    git(root, &["rev-parse", "--abbrev-ref", "HEAD"]).await
}

pub(crate) async fn branch_exists(root: &Path, branch: &str) -> bool {
    git(
        root,
        &["show-ref", "--verify", "--quiet", &format!("refs/heads/{branch}")],
    )
    .await
    .is_ok()
}

/// Creates a new branch at `commit` checked out in a new worktree at `path`.
pub(crate) async fn add_worktree(
    root: &Path,
    path: &Path,
    branch: &str,
    commit: &str,
) -> Result<(), GitError> {
    let path = path.to_string_lossy();
    git(root, &["worktree", "add", "--quiet", "-b", branch, &path, commit])
        .await
        .map(drop)
}

/// Checks out an existing branch in a new worktree at `path`.
pub(crate) async fn add_worktree_on(root: &Path, path: &Path, branch: &str) -> Result<(), GitError> {
    let path = path.to_string_lossy();
    git(root, &["worktree", "add", "--quiet", &path, branch])
        .await
        .map(drop)
}

/// True if the checkout has changes `git worktree remove` would lose,
/// including untracked files.
pub(crate) async fn has_uncommitted_changes(path: &Path) -> Result<bool, GitError> {
    Ok(!git(path, &["status", "--porcelain"]).await?.is_empty())
}

/// Removes a worktree's folder. The branch stays. With `force`, a folder
/// with uncommitted changes or untracked files goes too; without, git
/// refuses it.
pub(crate) async fn remove_worktree(root: &Path, path: &Path, force: bool) -> Result<(), GitError> {
    let path = path.to_string_lossy();
    let mut args = vec!["worktree", "remove"];
    if force {
        args.push("--force");
    }
    args.push(&path);
    git(root, &args).await.map(drop)
}

/// Forgets worktrees whose folders were deleted by hand.
pub(crate) async fn prune_worktrees(root: &Path) -> Result<(), GitError> {
    git(root, &["worktree", "prune"]).await.map(drop)
}

/// How a file differs from the base.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ChangeStatus {
    Added,
    Modified,
    Deleted,
    Renamed,
    /// New and not yet added to git.
    Untracked,
}

/// One file that differs between a commit and the working tree.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct ChangedFile {
    pub path: String,
    /// Where it was, for a rename.
    pub old_path: Option<String>,
    pub status: ChangeStatus,
    /// Lines added and removed; `None` for a binary file.
    pub added: Option<u64>,
    pub removed: Option<u64>,
}

/// The newest commit `a` and `b` share.
pub(crate) async fn merge_base(path: &Path, a: &str, b: &str) -> Result<String, GitError> {
    git(path, &["merge-base", a, b]).await
}

/// An untracked file larger than this isn't read to count its lines.
const COUNT_LIMIT: u64 = 1024 * 1024;

/// Every file that differs between `base` and the working tree: commits
/// since, staged and unstaged edits, and untracked files that aren't ignored.
/// Sorted by path.
pub(crate) async fn changed_files(path: &Path, base: &str) -> Result<Vec<ChangedFile>, GitError> {
    let names = git_raw(path, &["diff", "--name-status", "-z", "-M", base], &[0]).await?;
    let stats = git_raw(path, &["diff", "--numstat", "-z", "-M", base], &[0]).await?;
    let untracked = git_raw(path, &["ls-files", "--others", "--exclude-standard", "-z"], &[0]).await?;

    // `added<TAB>removed<TAB>path<NUL>`, or for a rename
    // `added<TAB>removed<TAB><NUL>old<NUL>new<NUL>`; `-` for a binary file.
    let mut counts = std::collections::HashMap::new();
    let mut fields = stats.split('\0');
    while let Some(record) = fields.next() {
        let mut parts = record.splitn(3, '\t');
        let (Some(added), Some(removed), Some(name)) = (parts.next(), parts.next(), parts.next()) else {
            continue;
        };
        let name = if name.is_empty() {
            fields.next();
            fields.next().unwrap_or_default()
        } else {
            name
        };
        counts.insert(
            name.to_owned(),
            (added.parse::<u64>().ok(), removed.parse::<u64>().ok()),
        );
    }

    // `M<NUL>path<NUL>`, or for a rename `R100<NUL>old<NUL>new<NUL>`.
    let mut files = Vec::new();
    let mut fields = names.split('\0');
    while let Some(code) = fields.next() {
        if code.is_empty() {
            continue;
        }
        let renamed = code.starts_with('R') || code.starts_with('C');
        let old_path = if renamed {
            fields.next().map(str::to_owned)
        } else {
            None
        };
        let Some(name) = fields.next() else { break };
        let status = match code.as_bytes()[0] {
            b'A' | b'C' => ChangeStatus::Added,
            b'D' => ChangeStatus::Deleted,
            b'R' => ChangeStatus::Renamed,
            _ => ChangeStatus::Modified,
        };
        let (added, removed) = counts.get(name).copied().unwrap_or((None, None));
        files.push(ChangedFile {
            path: name.to_owned(),
            // A copy keeps its source: it reads as a new file.
            old_path: old_path.filter(|_| status == ChangeStatus::Renamed),
            status,
            added,
            removed,
        });
    }

    for name in untracked.split('\0').filter(|name| !name.is_empty()) {
        let lines = untracked_lines(&path.join(name));
        files.push(ChangedFile {
            path: name.to_owned(),
            old_path: None,
            status: ChangeStatus::Untracked,
            added: lines,
            removed: lines.map(|_| 0),
        });
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(files)
}

/// How many lines an untracked file has; `None` when it is binary, too big to
/// read, or not a plain file.
fn untracked_lines(file: &Path) -> Option<u64> {
    let meta = std::fs::symlink_metadata(file).ok()?;
    if !meta.is_file() || meta.len() > COUNT_LIMIT {
        return None;
    }
    let bytes = std::fs::read(file).ok()?;
    if bytes.contains(&0) {
        return None;
    }
    let newlines = bytes.iter().filter(|byte| **byte == b'\n').count() as u64;
    let unfinished = u64::from(bytes.last().is_some_and(|byte| *byte != b'\n'));
    Some(newlines + unfinished)
}

/// One file's unified diff between `base` and the working tree. `file` comes
/// from [`changed_files`], so its paths are ones git itself named.
pub(crate) async fn file_diff(path: &Path, base: &str, file: &ChangedFile) -> Result<String, GitError> {
    const PLAIN: [&str; 4] = ["diff", "--no-color", "--no-ext-diff", "--no-textconv"];
    let mut args = PLAIN.to_vec();
    if file.status == ChangeStatus::Untracked {
        // Against nothing: every line is new. git exits 1 when they differ.
        args.extend(["--no-index", "--", "/dev/null", &file.path]);
        return git_raw(path, &args, &[0, 1]).await;
    }
    args.extend(["-M", base, "--"]);
    if let Some(old) = &file.old_path {
        args.push(old);
    }
    args.push(&file.path);
    git_raw(path, &args, &[0]).await
}
