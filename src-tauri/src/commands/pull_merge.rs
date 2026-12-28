use std::sync::Arc;

use tauri::State;
use time::{format_description::well_known::Rfc3339, OffsetDateTime};

use super::{background, require_cached_pull_request, require_repository_identity, SyncService};
use crate::{
    github,
    models::{PullMergeOptions, PullMergeRequest, PullMergeResult, Repository},
    settings::SettingsStore,
};

#[tauri::command]
pub(crate) async fn load_pull_merge_options(
    store: State<'_, SettingsStore>,
    full_name: String,
    repository_id: u64,
    number: u64,
) -> Result<PullMergeOptions, String> {
    let store = store.inner().clone();
    background(move || {
        let repository = tracked_pull(&store, &full_name, repository_id, number)?;
        github::pull_merge::options(&repository, number)
    })
    .await
}

#[tauri::command]
pub(crate) async fn merge_pull_request(
    store: State<'_, SettingsStore>,
    service: State<'_, Arc<SyncService>>,
    full_name: String,
    number: u64,
    request: PullMergeRequest,
) -> Result<PullMergeResult, String> {
    let store = store.inner().clone();
    let service = service.inner().clone();
    background(move || merge_tracked_pull(&store, &service, &full_name, number, &request)).await
}

fn merge_tracked_pull(
    store: &SettingsStore,
    service: &SyncService,
    full_name: &str,
    number: u64,
    request: &PullMergeRequest,
) -> Result<PullMergeResult, String> {
    let repository = tracked_pull(store, full_name, request.repository_id, number)?;
    let sync_lock = service.lock_for(&repository.full_name)?;
    let _sync_guard = sync_lock.lock().map_err(|error| error.to_string())?;
    // The repository or cached pull may have changed while waiting for sync.
    let repository = tracked_pull(store, full_name, request.repository_id, number)?;
    let merged = github::pull_merge::merge(&repository, number, request)?;
    if let Err(error) = save_merged_pull(store, &repository, number, &merged) {
        eprintln!("GitHub merged the pull request, but Packview could not cache it: {error}");
    }
    Ok(merged)
}

fn tracked_pull(
    store: &SettingsStore,
    full_name: &str,
    repository_id: u64,
    number: u64,
) -> Result<Repository, String> {
    let repository = store.repository(full_name)?;
    if repository.id != repository_id {
        return Err("The tracked repository changed. Reopen the pull request.".into());
    }
    require_cached_pull_request(store, &repository, number)?;
    Ok(repository)
}

fn save_merged_pull(
    store: &SettingsStore,
    repository: &Repository,
    number: u64,
    merged: &PullMergeResult,
) -> Result<(), String> {
    let lock = store.repository_lock(&repository.full_name)?;
    let _guard = lock.lock().map_err(|error| error.to_string())?;
    require_repository_identity(repository, &store.repository(&repository.full_name)?)?;
    let mut pull = store
        .pull_requests(repository, &[number])?
        .pop()
        .ok_or("The pull request is no longer cached.")?;
    pull.state = "closed".into();
    pull.draft = false;
    pull.closed_at = Some(merged.merged_at.clone());
    pull.merged_at = Some(merged.merged_at.clone());
    let cached_time = OffsetDateTime::parse(&pull.updated_at, &Rfc3339).ok();
    let merged_time = OffsetDateTime::parse(&merged.updated_at, &Rfc3339).ok();
    if cached_time <= merged_time {
        pull.updated_at.clone_from(&merged.updated_at);
    }
    store.save_pull_requests(repository, &[pull])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::PullMergeMethod;

    #[test]
    fn untracked_merge_targets_do_not_allocate_sync_locks() {
        let directory = tempfile::tempdir().unwrap();
        let store = SettingsStore::new(directory.path().into());
        let service = SyncService::default();
        let request = PullMergeRequest {
            repository_id: 1,
            base_branch: "main".into(),
            head_sha: "head".into(),
            login: "octocat".into(),
            method: PullMergeMethod::Merge,
        };
        for name in ["untracked/demo", "invalid"] {
            assert!(merge_tracked_pull(&store, &service, name, 5, &request).is_err());
        }
        assert!(service.locks.lock().unwrap().is_empty());
    }
}
