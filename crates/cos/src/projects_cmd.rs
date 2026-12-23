//! `cos project …` and `cos workspace …`.

use std::path::{Path, PathBuf};
use std::process::ExitCode;

use anyhow::{Context, bail};
use clap::{Subcommand, ValueEnum};
use cos_core::{Base, Project, Workspace};

use crate::client::Client;
use crate::home::CosHome;

#[derive(Subcommand)]
pub(crate) enum ProjectCommand {
    /// Register the git repo at PATH (default: the current folder).
    Add {
        path: Option<PathBuf>,
        /// What to call it (default: the folder's name). With a new name, a repo that is
        /// already a project is added again, with its own Chief of Staff.
        #[arg(long)]
        name: Option<String>,
    },
    /// List projects and their workspaces.
    List,
    /// Unregister a project. The repo itself is not touched.
    Remove {
        /// Project id or name.
        project: String,
    },
}

#[derive(Subcommand)]
pub(crate) enum WorkspaceCommand {
    /// Create a workspace: a new worktree and `<project>/<city>` branch for a project.
    New {
        /// Project id or name.
        project: String,
        /// What to start from.
        #[arg(long, value_enum, default_value_t = From::Origin)]
        from: From,
        /// A title. Without one, the workspace goes by its city.
        #[arg(long)]
        title: Option<String>,
    },
    /// Give a workspace a new title, or clear it.
    Rename {
        /// Workspace id, name or title.
        workspace: String,
        /// Leave out to clear the title.
        title: Option<String>,
    },
    /// Delete a workspace's folder. Refuses if it has uncommitted changes; the branch is kept.
    Remove {
        /// Workspace id or name.
        workspace: String,
    },
}

#[derive(Clone, Copy, ValueEnum)]
pub(crate) enum From {
    /// Freshly fetched origin/<base branch>.
    Origin,
    /// Your main checkout's current HEAD, including unpushed commits.
    Head,
}

pub(crate) async fn project(home: &CosHome, command: ProjectCommand) -> anyhow::Result<ExitCode> {
    let client = Client::new(home.socket());
    match command {
        ProjectCommand::Add { path, name } => {
            let path = path.unwrap_or_else(|| PathBuf::from("."));
            let path = path
                .canonicalize()
                .with_context(|| format!("no such folder: {}", path.display()))?;
            let name = name
                .map(|name| name.trim().to_owned())
                .filter(|name| !name.is_empty());
            let (project, created) = client.add_project(path, name.clone()).await?;
            if name.as_ref().is_some_and(|name| *name != project.name) {
                bail!(
                    "the daemon is too old to name projects, and answered with {} (#{}); update it",
                    project.name,
                    project.id
                );
            }
            let verb = if created { "Added" } else { "Already added:" };
            println!(
                "{verb} {} (#{}) at {}, base branch {}",
                project.name,
                project.id,
                project.root.display(),
                project.base_branch
            );
            if !created && name.is_none() {
                println!(
                    "To add this folder again, with its own Chief of Staff, give it a name: --name <name>"
                );
            }
        }
        ProjectCommand::List => {
            let projects = client.projects().await?;
            if projects.is_empty() {
                println!("No projects yet. Add one with `cos project add <path>`.");
            }
            for project in &projects {
                print_project(project);
            }
        }
        ProjectCommand::Remove { project } => {
            let project = find_project(&client.projects().await?, &project)?.clone();
            client.remove_project(project.id).await?;
            println!("Removed project {} (the repo is untouched).", project.name);
        }
    }
    Ok(ExitCode::SUCCESS)
}

pub(crate) async fn workspace(home: &CosHome, command: WorkspaceCommand) -> anyhow::Result<ExitCode> {
    let client = Client::new(home.socket());
    match command {
        WorkspaceCommand::New { project, from, title } => {
            let project = find_project(&client.projects().await?, &project)?.clone();
            let base = match from {
                From::Origin => Base::Origin,
                From::Head => Base::Head,
            };
            if base == Base::Origin {
                println!("Fetching origin/{}…", project.base_branch);
            }
            let workspace = client.create_workspace(project.id, base, title).await?;
            println!(
                "Created workspace {} (#{}) on {} from {} {}",
                describe(&workspace),
                workspace.id,
                workspace.branch,
                workspace.base_ref,
                short(&workspace.base_commit)
            );
            println!("  {}", workspace.path.display());
        }
        WorkspaceCommand::Rename { workspace, title } => {
            let workspace = find_workspace(&client.projects().await?, &workspace)?.clone();
            let renamed = client.rename_workspace(workspace.id, title).await?;
            match &renamed.title {
                Some(title) => println!("Renamed {} to \"{title}\"", workspace.name),
                None => println!("Cleared the title of {}", workspace.name),
            }
        }
        WorkspaceCommand::Remove { workspace } => {
            let workspace = find_workspace(&client.projects().await?, &workspace)?.clone();
            client.remove_workspace(workspace.id).await?;
            println!(
                "Removed workspace {}. Its branch {} is kept.",
                describe(&workspace),
                workspace.branch
            );
        }
    }
    Ok(ExitCode::SUCCESS)
}

fn print_project(project: &Project) {
    let origin = if project.has_origin { "" } else { ", no origin" };
    println!(
        "#{} {}  {}  (base {}{origin})",
        project.id,
        project.name,
        project.root.display(),
        project.base_branch
    );
    if project.workspaces.is_empty() {
        println!("    no workspaces yet: cos workspace new {}", project.name);
    }
    for workspace in &project.workspaces {
        let title = match &workspace.title {
            Some(title) if *title != workspace.name => format!(" \"{title}\""),
            _ => String::new(),
        };
        println!(
            "    #{} {}{title}  {}  from {} {}",
            workspace.id,
            workspace.name,
            workspace.branch,
            workspace.base_ref,
            short(&workspace.base_commit)
        );
        println!("        {}", workspace.path.display());
    }
}

/// A workspace as people see it: its city, and its title if it has one.
fn describe(workspace: &Workspace) -> String {
    match &workspace.title {
        Some(title) if *title != workspace.name => format!("\"{title}\" ({})", workspace.name),
        _ => workspace.name.clone(),
    }
}

/// A project by id or name.
pub(crate) fn find_project<'a>(projects: &'a [Project], key: &str) -> anyhow::Result<&'a Project> {
    let matches: Vec<&Project> = projects
        .iter()
        .filter(|project| project.id.to_string() == key || project.name == key)
        .collect();
    match matches.as_slice() {
        [project] => Ok(project),
        [] => bail!("no project called {key}; see `cos project list`"),
        _ => bail!("more than one project is called {key}; use its id from `cos project list`"),
    }
}

/// The projects `folder` is in: the one whose workspace it is in, else those
/// of the innermost repo around it, which can be several.
pub(crate) fn projects_at<'a>(projects: &'a [Project], folder: &Path) -> Vec<&'a Project> {
    let in_workspace = projects.iter().find(|project| {
        project
            .workspaces
            .iter()
            .any(|workspace| folder.starts_with(&workspace.path))
    });
    if let Some(project) = in_workspace {
        return vec![project];
    }
    let around = || {
        projects
            .iter()
            .filter(|project| folder.starts_with(&project.root))
    };
    let innermost = around().map(|project| project.root.components().count()).max();
    around()
        .filter(|project| Some(project.root.components().count()) == innermost)
        .collect()
}

/// Projects' names in a list, for messages.
pub(crate) fn names(projects: &[&Project]) -> String {
    let names: Vec<&str> = projects.iter().map(|project| project.name.as_str()).collect();
    names.join(", ")
}

/// A workspace by id, name or title.
pub(crate) fn find_workspace<'a>(projects: &'a [Project], key: &str) -> anyhow::Result<&'a Workspace> {
    let matches: Vec<&Workspace> = projects
        .iter()
        .flat_map(|project| &project.workspaces)
        .filter(|workspace| {
            workspace.id.to_string() == key
                || workspace.name == key
                || workspace.title.as_deref() == Some(key)
        })
        .collect();
    match matches.as_slice() {
        [workspace] => Ok(workspace),
        [] => bail!("no workspace called {key}; see `cos project list`"),
        _ => bail!("more than one workspace matches {key}; use its id from `cos project list`"),
    }
}

fn short(commit: &str) -> &str {
    &commit[..commit.len().min(8)]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project(id: i64, name: &str, root: &str, workspace: Option<&str>) -> Project {
        let workspaces: Vec<serde_json::Value> = workspace
            .iter()
            .map(|path| {
                serde_json::json!({
                    "id": id, "project_id": id, "name": "oslo", "title": null, "branch": "x/oslo", "path": path,
                    "base": "head", "base_ref": "main", "base_commit": "abc", "created_at": "2026-12-22T09:00:00Z",
                })
            })
            .collect();
        serde_json::from_value(serde_json::json!({
            "id": id, "name": name, "root": root, "base_branch": "main", "has_origin": false,
            "created_at": "2026-12-22T09:00:00Z", "workspaces": workspaces,
        }))
        .unwrap()
    }

    #[test]
    fn a_folder_is_in_its_workspaces_project_else_in_all_of_the_innermost_repo() {
        let projects = [
            project(1, "outer", "/code", None),
            project(2, "app", "/code/app", None),
            project(3, "docs", "/code/app", Some("/w/docs-3/oslo")),
        ];
        let at = |folder: &str| names(&projects_at(&projects, Path::new(folder)));

        assert_eq!(at("/w/docs-3/oslo/src"), "docs");
        assert_eq!(at("/code/app/src"), "app, docs");
        assert_eq!(at("/code/other"), "outer");
        assert_eq!(at("/elsewhere"), "");
    }
}
