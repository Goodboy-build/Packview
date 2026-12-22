use crate::models::{
    DiscussionMarker, Issue, IssueComment, IssueLinkPatch, IssueRelationships, LinkedPullRequest,
    PageValidator, ParticipantCandidate, ParticipantPatch, PreferenceChange, PullDiscussion,
    PullRequest, PullRequestDevelopment, PullReviewEntry, Repository, RepositoryDelta,
    RepositorySnapshot, Workspace, WorkspacePreferences,
};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tempfile::NamedTempFile;

#[derive(Clone)]
pub(crate) struct SettingsStore {
    directory: PathBuf,
    config_lock: Arc<Mutex<()>>,
    login_refresh_lock: Arc<Mutex<()>>,
    repository_locks: Arc<Mutex<HashMap<String, Arc<Mutex<()>>>>>,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
struct SettingsFile {
    repositories: Vec<Repository>,
    cli_version: Option<String>,
    github_login: Option<String>,
    preferences: WorkspacePreferences,
}

#[derive(Default, Deserialize, Serialize)]
pub(crate) struct RepositoryCache {
    #[serde(flatten)]
    pub snapshot: RepositorySnapshot,
    #[serde(default)]
    pub sync: SyncCheckpoints,
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct SyncCheckpoints {
    pub issues: DeltaCheckpoint,
    pub pull_requests: DeltaCheckpoint,
    pub comments: DeltaCheckpoint,
    pub release_pages: Vec<PageValidator>,
    pub alert_pages: Vec<PageValidator>,
    pub alert_schema_version: u32,
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct DeltaCheckpoint {
    pub last_started_at: Option<String>,
    pub last_full_at: Option<String>,
    pub validators: Vec<PageValidator>,
}

#[derive(Default)]
pub(crate) struct SyncReplacements {
    pub releases: bool,
    pub alerts: bool,
}

pub(crate) struct DiscussionUpdate {
    pub started_at: String,
    pub comments: Option<Vec<IssueComment>>,
    pub known_comments: Vec<IssueComment>,
    pub reviews: Option<Vec<PullReviewEntry>>,
    pub line_comments: Option<Vec<PullReviewEntry>>,
}

impl SettingsStore {
    pub fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            config_lock: Arc::default(),
            login_refresh_lock: Arc::default(),
            repository_locks: Arc::default(),
        }
    }

    pub fn repository_lock(&self, full_name: &str) -> Result<Arc<Mutex<()>>, String> {
        crate::github::validate_repository(full_name)?;
        let mut locks = self
            .repository_locks
            .lock()
            .map_err(|error| error.to_string())?;
        Ok(locks
            .entry(full_name.to_ascii_lowercase())
            .or_default()
            .clone())
    }

    pub fn load_workspace(&self) -> Result<Workspace, String> {
        let config = self.config()?;
        Ok(Workspace {
            repositories: config
                .repositories
                .into_iter()
                .map(|repo| self.workspace_snapshot(repo))
                .collect(),
            cli_version: config.cli_version,
            github_login: config.github_login,
            preferences: config.preferences,
        })
    }

    pub fn update_preferences(
        &self,
        change: PreferenceChange,
    ) -> Result<WorkspacePreferences, String> {
        let _lock = self.config_lock.lock().map_err(|error| error.to_string())?;
        let mut config = self.config()?;
        match change {
            PreferenceChange::DetailWidth { width } => {
                config.preferences.detail_width = Some(width.clamp(300, 720));
            }
            PreferenceChange::ExcludedRepository {
                full_name,
                excluded,
            } => {
                let repository = config
                    .repositories
                    .iter()
                    .find(|repo| repo.full_name.eq_ignore_ascii_case(&full_name))
                    .ok_or_else(|| format!("{full_name} is not in this workspace."))?;
                update_membership(
                    &mut config.preferences.excluded_repositories,
                    &repository.full_name,
                    excluded,
                );
            }
        }
        self.save_config(&config)?;
        Ok(config.preferences)
    }

    pub fn cache_for_sync(&self, full_name: &str) -> Result<RepositoryCache, String> {
        let repository = self.repository(full_name)?;
        self.with_database(|connection| {
            Ok(cache::metadata(connection, &repository)?
                .unwrap_or_else(|| cache::empty_cache(&repository)))
        })
    }

    pub fn issues(&self, repository: &Repository, numbers: &[u64]) -> Result<Vec<Issue>, String> {
        self.with_database(|connection| cache::issues(connection, repository, numbers))
    }

    pub fn pull_requests(
        &self,
        repository: &Repository,
        numbers: &[u64],
    ) -> Result<Vec<PullRequest>, String> {
        if numbers.is_empty() {
            return Ok(Vec::new());
        }
        self.with_database(|connection| cache::pulls(connection, repository, numbers))
    }

    pub fn issue_exists(&self, repository: &Repository, number: u64) -> Result<bool, String> {
        self.with_database(|connection| cache::issue_exists(connection, repository, number))
    }

    pub fn existing_issue_numbers(
        &self,
        repository: &Repository,
        numbers: &[u64],
    ) -> Result<Vec<u64>, String> {
        self.with_database(|connection| {
            cache::existing_issue_numbers(connection, repository, numbers)
        })
    }

    pub fn save_pull_requests(
        &self,
        repository: &Repository,
        items: &[PullRequest],
    ) -> Result<(), String> {
        self.with_database(|connection| cache::save_pulls(connection, repository, items))
    }

    pub fn save_comment(&self, repository: &Repository, item: &IssueComment) -> Result<(), String> {
        self.with_database(|connection| cache::save_comment(connection, repository, item))
    }

    pub fn issue_details(
        &self,
        repository: &Repository,
        number: u64,
    ) -> Result<IssueRelationships, String> {
        self.with_database(|connection| cache::issue_details(connection, repository, number))
    }

    pub fn issue_links(
        &self,
        repository: &Repository,
        numbers: &[u64],
    ) -> Result<Vec<IssueLinkPatch>, String> {
        self.with_database(|connection| cache::issue_links(connection, repository, numbers))
    }

    pub fn save_issue_details(
        &self,
        repository: &Repository,
        number: u64,
        started_at: &str,
        relationships: IssueRelationships,
    ) -> Result<IssueRelationships, String> {
        self.with_database(|connection| {
            cache::save_issue_details(connection, repository, number, started_at, relationships)
        })
    }

    pub fn save_issue_links(
        &self,
        repository: &Repository,
        numbers: &[u64],
        started_at: &str,
        updates: HashMap<u64, Vec<LinkedPullRequest>>,
    ) -> Result<Vec<IssueLinkPatch>, String> {
        self.with_database(|connection| {
            cache::save_issue_links(connection, repository, numbers, started_at, updates)
        })
    }

    pub fn discussion_comments(
        &self,
        repository: &Repository,
        number: u64,
        known_ids: &[u64],
    ) -> Result<Vec<IssueComment>, String> {
        if known_ids.is_empty() {
            return Ok(Vec::new());
        }
        self.with_database(|connection| {
            cache::discussion_comments(connection, repository, number, known_ids)
        })
    }

    pub fn pull_development(
        &self,
        repository: &Repository,
        number: u64,
    ) -> Result<Option<PullRequestDevelopment>, String> {
        self.with_database(|connection| cache::pull_development(connection, repository, number))
    }

    pub fn save_pull_development(
        &self,
        repository: &Repository,
        number: u64,
        started_at: String,
        development: PullRequestDevelopment,
    ) -> Result<PullRequestDevelopment, String> {
        self.with_database(|connection| {
            cache::save_pull_development(connection, repository, number, started_at, development)
        })
    }

    pub fn discussion_markers(
        &self,
        repository: &Repository,
        number: u64,
        pull: bool,
    ) -> Result<Option<Vec<DiscussionMarker>>, String> {
        self.with_database(|connection| {
            cache::discussion_markers(connection, repository, number, pull)
        })
    }

    pub fn save_discussion_markers(
        &self,
        repository: &Repository,
        number: u64,
        pull: bool,
        started_at: String,
        markers: Vec<DiscussionMarker>,
    ) -> Result<Vec<DiscussionMarker>, String> {
        self.with_database(|connection| {
            cache::save_discussion_markers(
                connection, repository, number, pull, started_at, markers,
            )
        })
    }

    pub fn discussion_reviews(
        &self,
        repository: &Repository,
        number: u64,
    ) -> Result<Vec<PullReviewEntry>, String> {
        self.with_database(|connection| cache::discussion_reviews(connection, repository, number))
    }

    pub fn save_discussion(
        &self,
        repository: &Repository,
        number: u64,
        update: DiscussionUpdate,
    ) -> Result<PullDiscussion, String> {
        self.with_database(|connection| {
            cache::save_discussion(connection, repository, number, update)
        })
    }

    pub fn participant_candidates(
        &self,
        repository: &Repository,
        limit: usize,
    ) -> Result<Vec<ParticipantCandidate>, String> {
        self.with_database(|connection| {
            cache::participant_candidates(connection, repository, limit)
        })
    }

    pub fn save_participants(
        &self,
        repository: &Repository,
        patches: &[ParticipantPatch],
    ) -> Result<Vec<ParticipantPatch>, String> {
        self.with_database(|connection| cache::save_participants(connection, repository, patches))
    }

    pub fn has_pending_participants(&self, repository: &Repository) -> Result<bool, String> {
        self.with_database(|connection| cache::has_pending_participants(connection, repository))
    }

    pub fn save_sync(
        &self,
        cache: &RepositoryCache,
        replacements: SyncReplacements,
    ) -> Result<RepositoryDelta, String> {
        self.with_database(|connection| cache::save_sync(connection, cache, replacements))
    }

    fn with_database<T>(
        &self,
        operation: impl FnOnce(&mut rusqlite::Connection) -> Result<T, Box<dyn std::error::Error>>,
    ) -> Result<T, String> {
        cache::open(&self.directory)
            .and_then(|mut connection| operation(&mut connection))
            .map_err(|error| format!("Could not access Packview's activity database: {error}"))
    }

    pub fn repositories(&self) -> Result<Vec<Repository>, String> {
        Ok(self.config()?.repositories)
    }

    pub fn conversation_counts(&self, repository: &Repository) -> Result<(u64, u64), String> {
        self.with_database(|connection| cache::conversation_counts(connection, repository))
    }

    pub fn repository(&self, full_name: &str) -> Result<Repository, String> {
        self.repositories()?
            .into_iter()
            .find(|repo| repo.full_name.eq_ignore_ascii_case(full_name))
            .ok_or_else(|| format!("{full_name} is not in this workspace."))
    }

    pub fn save_owner_type(&self, repository: &Repository, owner_type: &str) -> Result<(), String> {
        let _lock = self.config_lock.lock().map_err(|error| error.to_string())?;
        let mut config = self.config()?;
        let saved = config
            .repositories
            .iter_mut()
            .find(|saved| {
                saved.id == repository.id
                    && saved.full_name.eq_ignore_ascii_case(&repository.full_name)
            })
            .ok_or_else(|| format!("{} is not in this workspace.", repository.full_name))?;
        if saved.owner_type.as_deref() != Some(owner_type) {
            saved.owner_type = Some(owner_type.to_owned());
            self.save_config(&config)?;
        }
        Ok(())
    }

    pub fn add_repository(&self, repo: Repository) -> Result<RepositorySnapshot, String> {
        let _lock = self.config_lock.lock().map_err(|error| error.to_string())?;
        let mut config = self.config()?;
        if let Some(existing) = config
            .repositories
            .iter()
            .find(|saved| saved.full_name.eq_ignore_ascii_case(&repo.full_name))
        {
            return Ok(self.workspace_snapshot(existing.clone()));
        }
        if config.repositories.iter().any(|saved| saved.id == repo.id) {
            return Err(format!("This GitHub repository is already tracked under a different name. Remove its old entry before adding {}.", repo.full_name));
        }
        crate::github::validate_repository(&repo.full_name)?;
        self.with_database(|connection| cache::reset(connection, &repo))?;
        let snapshot = cache::empty_cache(&repo).snapshot;
        config.repositories.push(repo);
        self.save_config(&config)?;
        Ok(snapshot)
    }

    pub fn remove_repository(&self, full_name: &str) -> Result<Option<String>, String> {
        crate::github::validate_repository(full_name)?;
        let _lock = self.config_lock.lock().map_err(|error| error.to_string())?;
        let mut config = self.config()?;
        let removed = config
            .repositories
            .iter()
            .find(|repo| repo.full_name.eq_ignore_ascii_case(full_name))
            .cloned();
        config
            .repositories
            .retain(|repo| !repo.full_name.eq_ignore_ascii_case(full_name));
        update_membership(
            &mut config.preferences.excluded_repositories,
            full_name,
            false,
        );
        self.save_config(&config)?;
        let warning = removed.and_then(|repository| {
            self.with_database(|connection| cache::remove(connection, &repository))
                .err()
        });
        Ok(warning.map(|error| format!(
            "Removed {full_name} from the workspace. Packview could not delete all of its cached data. {error}"
        )))
    }

    pub fn refresh_github_login(
        &self,
        lookup: impl FnOnce() -> Result<String, String>,
    ) -> Result<String, String> {
        // Serialize identity lookups without blocking unrelated settings writes.
        let _refresh = self
            .login_refresh_lock
            .lock()
            .map_err(|error| error.to_string())?;
        let login = lookup()?;
        let _lock = self.config_lock.lock().map_err(|error| error.to_string())?;
        let mut config = self.config()?;
        if config.github_login.as_deref() != Some(&login) {
            config.github_login = Some(login.clone());
            self.save_config(&config)?;
        }
        Ok(login)
    }

    pub fn save_cli_version(&self, version: Option<String>) -> Result<(), String> {
        let _lock = self.config_lock.lock().map_err(|error| error.to_string())?;
        let mut config = self.config()?;
        config.cli_version = version;
        self.save_config(&config)
    }

    fn config(&self) -> Result<SettingsFile, String> {
        Ok(read_json(&self.directory.join("config.json"))
            .map_err(|error| error.message)?
            .unwrap_or_default())
    }

    fn save_config(&self, config: &SettingsFile) -> Result<(), String> {
        write_json(&self.directory.join("config.json"), config)
    }

    fn workspace_snapshot(&self, repository: Repository) -> RepositorySnapshot {
        self.with_database(|connection| cache::snapshot(connection, &repository))
            .unwrap_or_else(|error| {
                let status = crate::models::SyncStatus {
                    error: Some(error),
                    ..Default::default()
                };
                RepositorySnapshot {
                    repository,
                    issues_status: status.clone(),
                    pull_requests_status: status.clone(),
                    releases_status: status.clone(),
                    alerts_status: status.clone(),
                    comments_status: status,
                    ..Default::default()
                }
            })
    }
}

fn update_membership(items: &mut Vec<String>, name: &str, include: bool) {
    items.retain(|item| !item.eq_ignore_ascii_case(name));
    if include {
        items.push(name.to_owned());
    }
}

struct ReadError {
    message: String,
}

fn read_json<T: DeserializeOwned>(path: &Path) -> Result<Option<T>, ReadError> {
    let file = match File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => {
            return Err(ReadError {
                message: format!("Could not open {}: {error}", path.display()),
            })
        }
    };
    serde_json::from_reader(io::BufReader::new(file))
        .map(Some)
        .map_err(|error| ReadError {
            message: format!("Could not read {}: {error}", path.display()),
        })
}

fn write_json(path: &Path, value: &impl Serialize) -> Result<(), String> {
    let write = || -> Result<(), Box<dyn std::error::Error>> {
        let directory = path.parent().ok_or("Missing settings directory.")?;
        fs::create_dir_all(directory)?;
        let mut temporary = NamedTempFile::new_in(directory)?;
        {
            let mut writer = io::BufWriter::new(temporary.as_file_mut());
            serde_json::to_writer(&mut writer, value)?;
            writer.flush()?;
        }
        temporary.as_file().sync_all()?;
        temporary.persist(path)?;
        Ok(())
    };
    write().map_err(|error| format!("Could not save {}: {error}", path.display()))
}

mod cache;
pub mod window_size;

#[cfg(test)]
mod tests;
