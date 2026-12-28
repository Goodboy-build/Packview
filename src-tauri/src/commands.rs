use crate::{
    attachments::AttachmentCache,
    github::{
        self,
        batch::{Activity, ProbeOutcome, RepositoryProbe},
        conditional::AlertsResult,
        participants::ParticipantRequest,
    },
    models::{
        AlertsAvailability, CheckStatus, DiscussionMarker, Issue, IssueComment, IssueDetailSection,
        IssueLinkPatch, IssueRelationships, PageValidator, ParticipantDelta, ParticipantPatch,
        PreferenceChange, PullDiscussion, PullRequest, PullRequestCheckState,
        PullRequestCheckUpdate, PullRequestDevelopment, PullReviewEntry, RateLimits, Release,
        Repository, RepositoryDelta, RepositoryPage, RepositorySnapshot, SyncStatus, Workspace,
        WorkspacePreferences,
    },
    settings::{
        DeltaCheckpoint, DiscussionUpdate, RepositoryCache, SettingsStore, SyncCheckpoints,
        SyncReplacements,
    },
};
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex},
    time::{Duration as StdDuration, Instant},
};
use tauri::State;
use time::{format_description::well_known::Rfc3339, Duration, OffsetDateTime};

pub(crate) mod pull_merge;

const ALERT_SCHEMA_VERSION: u32 = 1;

async fn background<T: Send + 'static>(
    task: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn load_workspace(store: State<'_, SettingsStore>) -> Result<Workspace, String> {
    let store = store.inner().clone();
    background(move || store.load_workspace()).await
}

#[tauri::command]
pub(crate) async fn update_preferences(
    store: State<'_, SettingsStore>,
    change: PreferenceChange,
) -> Result<WorkspacePreferences, String> {
    let store = store.inner().clone();
    background(move || store.update_preferences(change)).await
}

#[tauri::command]
pub(crate) async fn check_cli(store: State<'_, SettingsStore>) -> Result<String, String> {
    let store = store.inner().clone();
    background(move || {
        let version = github::check_cli();
        store.save_cli_version(version.as_ref().ok().cloned())?;
        version
    })
    .await
}

#[tauri::command]
pub(crate) async fn refresh_github_login(
    store: State<'_, SettingsStore>,
) -> Result<String, String> {
    let store = store.inner().clone();
    background(move || store.refresh_github_login(github::active_login)).await
}

#[tauri::command]
pub(crate) async fn list_repositories(cursor: Option<String>) -> Result<RepositoryPage, String> {
    background(move || github::list_repositories(cursor)).await
}

#[tauri::command]
pub(crate) async fn add_repository(
    store: State<'_, SettingsStore>,
    full_name: String,
) -> Result<RepositorySnapshot, String> {
    let store = store.inner().clone();
    background(move || {
        let repository = github::get_repository(&full_name)?;
        let lock = store.repository_lock(&repository.full_name)?;
        let _guard = lock.lock().map_err(|error| error.to_string())?;
        store.add_repository(repository)
    })
    .await
}

#[derive(Default)]
pub(crate) struct SyncService {
    hints: Mutex<HashMap<String, (Instant, RepositoryProbe)>>,
    locks: Mutex<HashMap<String, Arc<Mutex<()>>>>,
}

impl SyncService {
    fn lock_for(&self, full_name: &str) -> Result<Arc<Mutex<()>>, String> {
        let mut locks = self.locks.lock().map_err(|error| error.to_string())?;
        Ok(locks
            .entry(full_name.to_ascii_lowercase())
            .or_default()
            .clone())
    }

    fn prepare(&self, repositories: &[Repository]) {
        let probes = github::batch::probe(repositories).unwrap_or_default();
        if let Ok(mut hints) = self.hints.lock() {
            hints.retain(|_, (expires, _)| *expires > Instant::now());
            for repository in repositories {
                hints.remove(&repository.full_name.to_ascii_lowercase());
            }
            let expires = Instant::now() + StdDuration::from_secs(60);
            for probe in probes {
                hints.insert(probe.full_name.to_ascii_lowercase(), (expires, probe));
            }
        }
    }

    fn verification(&self, repository: &Repository) -> Option<ProbeOutcome> {
        self.hints
            .lock()
            .ok()
            .and_then(|mut hints| hints.remove(&repository.full_name.to_ascii_lowercase()))
            .filter(|(expires, probe)| {
                *expires > Instant::now() && probe.repository_id == repository.id
            })
            .map(|(_, probe)| probe.outcome)
    }
}

#[tauri::command]
pub(crate) async fn prepare_repository_sync(
    store: State<'_, SettingsStore>,
    service: State<'_, Arc<SyncService>>,
    full_names: Vec<String>,
) -> Result<(), String> {
    let store = store.inner().clone();
    let service = service.inner().clone();
    background(move || {
        let selected: HashSet<_> = full_names
            .iter()
            .map(|name| name.to_ascii_lowercase())
            .collect();
        let repositories: Vec<_> = store
            .repositories()?
            .into_iter()
            .filter(|repository| selected.contains(&repository.full_name.to_ascii_lowercase()))
            .collect();
        if !repositories.is_empty() {
            service.prepare(&repositories);
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub(crate) async fn get_rate_limits() -> Result<RateLimits, String> {
    background(github::rate_limits::get_rate_limits).await
}

#[tauri::command]
pub(crate) async fn sync_repository(
    store: State<'_, SettingsStore>,
    service: State<'_, Arc<SyncService>>,
    full_name: String,
) -> Result<RepositoryDelta, String> {
    let store = store.inner().clone();
    let service = service.inner().clone();
    background(move || sync(&store, &service, &full_name)).await
}

fn sync(
    store: &SettingsStore,
    service: &SyncService,
    full_name: &str,
) -> Result<RepositoryDelta, String> {
    github::validate_repository(full_name)?;
    let sync_lock = service.lock_for(full_name)?;
    let _sync_guard = sync_lock.lock().map_err(|error| error.to_string())?;
    let mut cache = store.cache_for_sync(full_name)?;
    let verification = verify_repository_for_sync(service, &cache.snapshot.repository)?;
    let plan = plan_sync(store, &cache, verification.activity.as_ref())?;
    let updates = fetch_sync_updates(&cache, &plan, verification.pinned_issues);
    let replacements = apply_sync_updates(&mut cache, &plan, updates);
    save_sync_updates(store, &mut cache, verification.owner_type, replacements)
}

struct SyncVerification {
    activity: Option<(Activity, Activity)>,
    owner_type: Option<String>,
    pinned_issues: Option<Vec<u64>>,
}

fn verify_repository_for_sync(
    service: &SyncService,
    repository: &Repository,
) -> Result<SyncVerification, String> {
    match service.verification(repository) {
        Some(ProbeOutcome::Mismatch) => Err(repository_mismatch(repository)),
        Some(ProbeOutcome::Verified {
            issues,
            pulls,
            owner_type,
            pinned_issues,
        }) => Ok(SyncVerification {
            activity: issues.zip(pulls),
            owner_type,
            pinned_issues,
        }),
        None => {
            let current = github::get_repository(&repository.full_name)?;
            require_repository_identity(repository, &current)?;
            Ok(SyncVerification {
                activity: None,
                owner_type: current.owner_type,
                pinned_issues: None,
            })
        }
    }
}

struct SyncPlan {
    timestamp: String,
    issues_since: Option<String>,
    pulls_since: Option<String>,
    comments_since: Option<String>,
    shared_since: Option<String>,
    skip_conversations: bool,
}

fn plan_sync(
    store: &SettingsStore,
    cache: &RepositoryCache,
    activity: Option<&(Activity, Activity)>,
) -> Result<SyncPlan, String> {
    let snapshot = &cache.snapshot;
    let checkpoints = &cache.sync;
    let started_at = OffsetDateTime::now_utc();
    let timestamp = started_at
        .format(&Rfc3339)
        .map_err(|error| error.to_string())?;
    let issues_since = since(&checkpoints.issues, started_at);
    let pulls_since = since(&checkpoints.pull_requests, started_at);
    let comments_since = since(&checkpoints.comments, started_at);
    let shared_since = match (&issues_since, &pulls_since) {
        (Some(issues_since), Some(pulls_since)) => {
            let issues_at = OffsetDateTime::parse(issues_since, &Rfc3339).ok();
            let pulls_at = OffsetDateTime::parse(pulls_since, &Rfc3339).ok();
            if issues_at <= pulls_at {
                Some(issues_since.clone())
            } else {
                Some(pulls_since.clone())
            }
        }
        _ => None,
    };
    let skip_conversations = match (activity, shared_since.as_deref()) {
        (Some((issue_activity, pull_activity)), Some(since))
            if snapshot.issues_status.error.is_none()
                && snapshot.issues_status.last_synced_at.is_some()
                && snapshot.pull_requests_status.error.is_none()
                && snapshot.pull_requests_status.last_synced_at.is_some() =>
        {
            store
                .conversation_counts(&snapshot.repository)
                .ok()
                .is_some_and(|(issues, pulls)| {
                    no_recent_activity(issue_activity, issues, since)
                        && no_recent_activity(pull_activity, pulls, since)
                })
        }
        _ => false,
    };
    Ok(SyncPlan {
        timestamp,
        issues_since,
        pulls_since,
        comments_since,
        shared_since,
        skip_conversations,
    })
}

struct SyncUpdates {
    issues: Changes<Issue>,
    pulls: Changes<PullRequest>,
    comments: Changes<IssueComment>,
    releases: Result<(Vec<Release>, Vec<PageValidator>), String>,
    alerts: Result<AlertsResult, String>,
    pinned_issues: Option<Vec<u64>>,
}

fn fetch_sync_updates(
    cache: &RepositoryCache,
    plan: &SyncPlan,
    pins_from_probe: Option<Vec<u64>>,
) -> SyncUpdates {
    let repository = &cache.snapshot.repository;
    let checkpoints = &cache.sync;
    let full_name = repository.full_name.as_str();
    let repo_id = repository.id;
    std::thread::scope(|scope| {
        let pins = scope.spawn(|| {
            pins_from_probe.or_else(|| github::issue_links::pinned_issues(full_name, repo_id).ok())
        });
        let comments = scope.spawn(|| {
            github::conditional::comments(
                full_name,
                repo_id,
                plan.comments_since.as_deref(),
                &checkpoints.comments.validators,
            )
        });
        let releases = scope.spawn(|| {
            github::conditional::releases(full_name, repo_id, &checkpoints.release_pages)
        });
        let alerts = scope.spawn(|| {
            let validators: &[PageValidator] =
                if checkpoints.alert_schema_version == ALERT_SCHEMA_VERSION {
                    &checkpoints.alert_pages
                } else {
                    &[]
                };
            github::conditional::alerts(full_name, repo_id, validators)
        });
        let (issues, pulls) = if plan.skip_conversations {
            (
                Ok((Vec::new(), checkpoints.issues.validators.clone(), true)),
                Ok((
                    Vec::new(),
                    checkpoints.pull_requests.validators.clone(),
                    true,
                )),
            )
        } else if let Some(since) = plan.shared_since.as_deref() {
            let validators: &[PageValidator] = if plan.issues_since == plan.pulls_since
                && checkpoints.issues.validators == checkpoints.pull_requests.validators
            {
                &checkpoints.issues.validators
            } else {
                &[]
            };
            let result = finish(
                scope
                    .spawn(|| {
                        github::conditional::conversations(
                            full_name, repo_id, since, validators, true, true,
                        )
                    })
                    .join(),
            );
            match result {
                Ok((issues, pulls, validators, stable)) => (
                    Ok((issues, validators.clone(), stable)),
                    pulls.map(|pulls| (pulls, validators, stable)),
                ),
                Err(error) => (Err(error.clone()), Err(error)),
            }
        } else {
            let issues = scope.spawn(|| match plan.issues_since.as_deref() {
                Some(since) => github::conditional::conversations(
                    full_name,
                    repo_id,
                    since,
                    &checkpoints.issues.validators,
                    true,
                    false,
                )
                .map(|(issues, _, validators, stable)| (issues, validators, stable)),
                None => github::issues(full_name, None).map(|items| (items, Vec::new(), true)),
            });
            let pulls = scope.spawn(|| match plan.pulls_since.as_deref() {
                Some(since) => github::conditional::conversations(
                    full_name,
                    repo_id,
                    since,
                    &checkpoints.pull_requests.validators,
                    false,
                    true,
                )
                .and_then(|(_, pulls, validators, stable)| {
                    pulls.map(|items| (items, validators, stable))
                }),
                None => {
                    github::pull_requests(full_name, None).map(|items| (items, Vec::new(), true))
                }
            });
            (finish(issues.join()), finish(pulls.join()))
        };
        SyncUpdates {
            issues,
            pulls,
            comments: finish(comments.join()),
            releases: finish(releases.join()),
            alerts: finish(alerts.join()),
            pinned_issues: pins.join().ok().flatten(),
        }
    })
}

fn apply_sync_updates(
    cache: &mut RepositoryCache,
    plan: &SyncPlan,
    updates: SyncUpdates,
) -> SyncReplacements {
    let snapshot = &mut cache.snapshot;
    let checkpoints = &mut cache.sync;
    let timestamp = &plan.timestamp;
    let SyncUpdates {
        issues,
        pulls,
        comments,
        releases,
        alerts,
        pinned_issues,
    } = updates;
    if let Some(pins) = pinned_issues {
        snapshot.pinned_issue_numbers = Some(pins);
    }

    let shared_success =
        !plan.skip_conversations && plan.shared_since.is_some() && issues.is_ok() && pulls.is_ok();
    let shared_progress = shared_success
        && matches!(
            (&issues, &pulls),
            (Ok((issues, _, true)), Ok((pulls, _, true))) if !issues.is_empty() || !pulls.is_empty()
        );
    if shared_success && !shared_progress && plan.issues_since != plan.pulls_since {
        let checkpoint = if plan.shared_since == plan.issues_since {
            checkpoints.issues.last_started_at.clone()
        } else {
            checkpoints.pull_requests.last_started_at.clone()
        };
        checkpoints.issues.last_started_at.clone_from(&checkpoint);
        checkpoints.pull_requests.last_started_at = checkpoint;
    }
    update_history(
        &mut snapshot.issues,
        &mut snapshot.issues_status,
        &mut checkpoints.issues,
        issues,
        timestamp,
        plan.issues_since.is_none(),
        shared_progress,
    );
    update_history(
        &mut snapshot.pull_requests,
        &mut snapshot.pull_requests_status,
        &mut checkpoints.pull_requests,
        pulls,
        timestamp,
        plan.pulls_since.is_none(),
        shared_progress,
    );
    update_history(
        &mut snapshot.comments,
        &mut snapshot.comments_status,
        &mut checkpoints.comments,
        comments,
        timestamp,
        plan.comments_since.is_none(),
        false,
    );

    let mut replacements = SyncReplacements::default();
    match releases {
        Ok((items, validators)) => {
            snapshot.releases = items;
            replacements.releases = membership_changed(&checkpoints.release_pages, &validators);
            checkpoints.release_pages = validators;
            record_synced(&mut snapshot.releases_status, timestamp);
        }
        Err(error) => snapshot.releases_status.error = Some(error),
    }
    replacements.alerts = update_alerts(snapshot, checkpoints, alerts, timestamp);
    replacements
}

fn save_sync_updates(
    store: &SettingsStore,
    cache: &mut RepositoryCache,
    owner_type: Option<String>,
    replacements: SyncReplacements,
) -> Result<RepositoryDelta, String> {
    let snapshot = &mut cache.snapshot;
    let repository = &mut snapshot.repository;
    let full_name = &repository.full_name;
    let lock = store.repository_lock(full_name)?;
    let _guard = lock.lock().map_err(|error| error.to_string())?;
    if store.repository(full_name)?.id != repository.id {
        return Err(repository_mismatch(repository));
    }
    if let Some(owner_type) =
        owner_type.filter(|owner_type| repository.owner_type.as_ref() != Some(owner_type))
    {
        if let Err(error) = store.save_owner_type(repository, &owner_type) {
            eprintln!("{error}");
        }
        repository.owner_type = Some(owner_type);
    }
    let sparse_issues: Vec<_> = snapshot
        .issues
        .iter()
        .filter(|item| item.assignees.is_none())
        .map(|item| item.number)
        .collect();
    if !sparse_issues.is_empty() {
        let mut cached_assignees: HashMap<_, _> = store
            .issues(repository, &sparse_issues)?
            .into_iter()
            .filter_map(|item| item.assignees.map(|assignees| (item.number, assignees)))
            .collect();
        for issue in snapshot
            .issues
            .iter_mut()
            .filter(|item| item.assignees.is_none())
        {
            issue.assignees = cached_assignees.remove(&issue.number);
        }
    }
    let numbers: Vec<_> = snapshot
        .pull_requests
        .iter()
        .map(|item| item.number)
        .collect();
    if !numbers.is_empty() {
        let previous = store.pull_requests(repository, &numbers)?;
        preserve_pull_request_metadata(&mut snapshot.pull_requests, previous);
    }
    store.save_sync(cache, replacements)
}

fn no_recent_activity(activity: &Activity, count: u64, since: &str) -> bool {
    if activity.count != count {
        return false;
    }
    let Some(updated_at) = activity.updated_at.as_deref() else {
        return count == 0;
    };
    let timestamps = OffsetDateTime::parse(updated_at, &Rfc3339)
        .and_then(|updated| OffsetDateTime::parse(since, &Rfc3339).map(|since| (updated, since)));
    timestamps.is_ok_and(|(updated, since)| updated < since)
}

fn membership_changed(previous: &[PageValidator], current: &[PageValidator]) -> bool {
    previous.is_empty()
        || previous
            .iter()
            .any(|page| page.item_count != page.item_ids.len())
        || previous
            .iter()
            .flat_map(|page| &page.item_ids)
            .ne(current.iter().flat_map(|page| &page.item_ids))
}

fn since(checkpoint: &DeltaCheckpoint, started_at: OffsetDateTime) -> Option<String> {
    let last_started =
        OffsetDateTime::parse(checkpoint.last_started_at.as_deref()?, &Rfc3339).ok()?;
    (last_started.min(started_at) - Duration::minutes(1))
        .format(&Rfc3339)
        .ok()
}

type Changes<T> = Result<(Vec<T>, Vec<PageValidator>, bool), String>;

fn update_history<T>(
    current: &mut Vec<T>,
    status: &mut SyncStatus,
    checkpoint: &mut DeltaCheckpoint,
    result: Changes<T>,
    timestamp: &str,
    baseline: bool,
    shared_progress: bool,
) {
    match result {
        Ok((items, validators, stable)) => {
            if baseline || stable && (shared_progress || !items.is_empty()) {
                checkpoint.last_started_at = Some(timestamp.into());
                checkpoint.validators.clear();
            } else {
                checkpoint.validators = validators;
            }
            if baseline {
                checkpoint.last_full_at = Some(timestamp.into());
            }
            *current = items;
            record_synced(status, timestamp);
        }
        Err(error) => status.error = Some(error),
    }
}

fn preserve_pull_request_metadata(items: &mut [PullRequest], previous: Vec<PullRequest>) {
    let mut previous: HashMap<_, _> = previous
        .into_iter()
        .map(|item| (item.number, item))
        .collect();
    for item in items {
        if let Some(cached) = previous.remove(&item.number) {
            if item.assignees.is_none() {
                item.assignees = cached.assignees;
            }
            if item.requested_reviewers.is_none() {
                item.requested_reviewers = cached.requested_reviewers;
                item.reviewers_version = cached.reviewers_version;
            }
            if item.head_sha.is_none() {
                item.head_sha = cached.head_sha.clone();
            }
            if item.head_sha == cached.head_sha && item.checks.is_none() {
                item.checks = cached.checks;
            }
        }
    }
}

fn finish<T>(result: std::thread::Result<Result<T, String>>) -> Result<T, String> {
    result.unwrap_or_else(|_| Err("The GitHub request ended unexpectedly.".into()))
}

fn record_synced(status: &mut SyncStatus, timestamp: &str) {
    status.last_synced_at = Some(timestamp.into());
    status.error = None;
}

fn update_alerts(
    snapshot: &mut RepositorySnapshot,
    checkpoints: &mut SyncCheckpoints,
    result: Result<AlertsResult, String>,
    timestamp: &str,
) -> bool {
    match result {
        Ok(AlertsResult::Enabled { items, validators }) => {
            snapshot.alerts = items;
            let membership_changed = membership_changed(&checkpoints.alert_pages, &validators);
            checkpoints.alert_pages = validators;
            checkpoints.alert_schema_version = ALERT_SCHEMA_VERSION;
            snapshot.alerts_availability = AlertsAvailability::Enabled;
            record_synced(&mut snapshot.alerts_status, timestamp);
            membership_changed
        }
        Ok(outcome @ (AlertsResult::Disabled | AlertsResult::Inaccessible)) => {
            snapshot.alerts_availability = if matches!(outcome, AlertsResult::Disabled) {
                AlertsAvailability::Disabled
            } else {
                AlertsAvailability::Inaccessible
            };
            checkpoints.alert_pages.clear();
            snapshot.alerts_status.error = None;
            false
        }
        Err(error) => {
            snapshot.alerts_status.error = Some(error);
            false
        }
    }
}

const MAX_PARTICIPANT_REQUESTS: usize = 40;

#[tauri::command]
pub(crate) async fn refresh_repository_participants(
    store: State<'_, SettingsStore>,
    full_name: String,
) -> Result<ParticipantDelta, String> {
    let store = store.inner().clone();
    background(move || refresh_participants(&store, &full_name)).await
}

fn refresh_participants(
    store: &SettingsStore,
    full_name: &str,
) -> Result<ParticipantDelta, String> {
    let repository = store.repository(full_name)?;
    let candidates = store.participant_candidates(&repository, MAX_PARTICIPANT_REQUESTS)?;
    let requests: Vec<_> = candidates
        .iter()
        .map(|candidate| ParticipantRequest {
            number: candidate.number,
            pull: candidate.pull,
            assignees: candidate.assignees,
            review_requests: candidate.review_requests,
        })
        .collect();
    if requests.is_empty() {
        return Ok(ParticipantDelta {
            patches: Vec::new(),
            pending: store.has_pending_participants(&repository)?,
        });
    }

    let updates = github::participants::fetch(&repository.full_name, repository.id, &requests)?;
    let candidates: HashMap<_, _> = candidates
        .into_iter()
        .map(|candidate| ((candidate.number, candidate.pull), candidate))
        .collect();
    let patches: Vec<_> = updates
        .into_iter()
        .filter_map(|update| {
            let candidate = candidates.get(&(update.number, update.pull))?;
            let assignees = update.assignees.filter(|_| candidate.assignees);
            let requested_reviewers = update.review_requests.filter(|_| candidate.review_requests);
            (assignees.is_some() || requested_reviewers.is_some()).then(|| ParticipantPatch {
                number: update.number,
                pull: update.pull,
                updated_at: candidate.updated_at.clone(),
                assignees,
                requested_reviewers,
            })
        })
        .collect();

    let lock = store.repository_lock(full_name)?;
    let _guard = lock.lock().map_err(|error| error.to_string())?;
    if store.repository(full_name)?.id != repository.id {
        return Err(repository_mismatch(&repository));
    }
    let patches = store.save_participants(&repository, &patches)?;
    Ok(ParticipantDelta {
        patches,
        pending: store.has_pending_participants(&repository)?,
    })
}

const MAX_CHECK_REQUESTS: usize = 50;

#[tauri::command]
pub(crate) async fn refresh_pull_request_checks(
    store: State<'_, SettingsStore>,
    full_name: String,
    numbers: Vec<u64>,
) -> Result<Vec<PullRequestCheckUpdate>, String> {
    let store = store.inner().clone();
    background(move || refresh_checks(&store, &full_name, numbers)).await
}

fn refresh_checks(
    store: &SettingsStore,
    full_name: &str,
    mut numbers: Vec<u64>,
) -> Result<Vec<PullRequestCheckUpdate>, String> {
    if numbers.len() > MAX_CHECK_REQUESTS {
        return Err(format!(
            "Request up to {MAX_CHECK_REQUESTS} pull requests at a time."
        ));
    }
    let lock = store.repository_lock(full_name)?;
    let repository = store.repository(full_name)?;
    numbers.sort_unstable();
    numbers.dedup();
    let baseline: HashMap<_, _> = store
        .pull_requests(&repository, &numbers)?
        .into_iter()
        .map(|item| (item.number, item.head_sha))
        .collect();
    numbers.retain(|number| baseline.contains_key(number));
    if numbers.is_empty() {
        return Ok(Vec::new());
    }

    let started_at = OffsetDateTime::now_utc();
    let timestamp = started_at
        .format(&Rfc3339)
        .map_err(|error| error.to_string())?;
    // Check requests leave the repository lock available during network I/O.
    let mut results: HashMap<_, _> =
        github::ci::checks(&repository.full_name, repository.id, &numbers)
            .unwrap_or_default()
            .into_iter()
            .map(|item| (item.number, item))
            .collect();

    let _guard = lock.lock().map_err(|error| error.to_string())?;
    if store.repository(full_name)?.id != repository.id {
        return Ok(Vec::new());
    }
    let mut updates = Vec::new();
    let mut updated_pulls = Vec::new();
    for mut item in store.pull_requests(&repository, &numbers)? {
        let result = results.remove(&item.number);
        if !check_attempt_is_current(
            &item,
            baseline[&item.number].as_deref(),
            result.as_ref().map(|result| result.head_sha.as_str()),
            started_at,
        ) {
            continue;
        }
        let previous_head_sha = item.head_sha.clone();
        let checks = match result {
            Some(result) => {
                let status = if result.jobs.is_empty() {
                    CheckStatus::NoChecks
                } else {
                    CheckStatus::Ready
                };
                item.head_sha = Some(result.head_sha.clone());
                PullRequestCheckState {
                    head_sha: Some(result.head_sha),
                    status,
                    checked_at: Some(timestamp.clone()),
                    updated_at: timestamp.clone(),
                    jobs: result.jobs,
                }
            }
            None => {
                let mut last_known = item.checks.take().unwrap_or_else(|| PullRequestCheckState {
                    head_sha: item.head_sha.clone(),
                    status: CheckStatus::Unavailable,
                    checked_at: None,
                    updated_at: timestamp.clone(),
                    jobs: Vec::new(),
                });
                last_known.status = CheckStatus::Unavailable;
                last_known.updated_at.clone_from(&timestamp);
                last_known
            }
        };
        item.checks = Some(checks.clone());
        updates.push(PullRequestCheckUpdate {
            number: item.number,
            previous_head_sha,
            checks,
        });
        updated_pulls.push(item);
    }
    if !updated_pulls.is_empty() {
        store.save_pull_requests(&repository, &updated_pulls)?;
    }
    Ok(updates)
}

fn check_attempt_is_current(
    item: &PullRequest,
    previous_head_sha: Option<&str>,
    fetched_head_sha: Option<&str>,
    requested_at: OffsetDateTime,
) -> bool {
    let current_head = item.head_sha.as_deref();
    if current_head != previous_head_sha && current_head != fetched_head_sha {
        return false;
    }
    !item
        .checks
        .as_ref()
        .and_then(|checks| OffsetDateTime::parse(&checks.updated_at, &Rfc3339).ok())
        .is_some_and(|last_attempt| last_attempt >= requested_at)
}

#[tauri::command]
pub(crate) async fn remove_repository(
    store: State<'_, SettingsStore>,
    attachments: State<'_, AttachmentCache>,
    full_name: String,
) -> Result<Option<String>, String> {
    let store = store.inner().clone();
    let attachments = attachments.inner().clone();
    background(move || {
        let lock = store.repository_lock(&full_name)?;
        let _guard = lock.lock().map_err(|error| error.to_string())?;
        let repository = store.repository(&full_name).ok();
        let warning = store.remove_repository(&full_name)?;
        let attachment_warning =
            repository.and_then(|repository| attachments.remove_repository(repository.id).err());
        Ok(match (warning, attachment_warning) {
            (Some(warning), Some(attachments)) => Some(format!("{warning} {attachments}")),
            (warning, attachments) => warning.or(attachments),
        })
    })
    .await
}

#[tauri::command]
pub(crate) async fn load_issue_details(
    store: State<'_, SettingsStore>,
    full_name: String,
    number: u64,
) -> Result<IssueRelationships, String> {
    let store = store.inner().clone();
    background(move || cached_issue_details(&store, &full_name, number)).await
}

fn cached_issue_details(
    store: &SettingsStore,
    full_name: &str,
    number: u64,
) -> Result<IssueRelationships, String> {
    let repository = store.repository(full_name)?;
    let issue = require_cached_issue(store, &repository, number)?;
    let mut details = store.issue_details(&repository, number)?;
    if details.checked_at.is_none()
        || details.milestone.is_none()
            && details.unavailable.contains(&IssueDetailSection::Milestone)
    {
        details.milestone = issue.milestone;
    }
    Ok(details)
}

#[tauri::command]
pub(crate) async fn refresh_issue_details(
    store: State<'_, SettingsStore>,
    full_name: String,
    number: u64,
) -> Result<IssueRelationships, String> {
    let store = store.inner().clone();
    background(move || refresh_issue_relationships(&store, &full_name, number)).await
}

fn refresh_issue_relationships(
    store: &SettingsStore,
    full_name: &str,
    number: u64,
) -> Result<IssueRelationships, String> {
    let repository = store.repository(full_name)?;
    require_cached_issue(store, &repository, number)?;
    let started_at = OffsetDateTime::now_utc()
        .format(&Rfc3339)
        .map_err(|error| error.to_string())?;
    let details = github::issue_links::details(&repository.full_name, repository.id, number)?;

    let lock = store.repository_lock(full_name)?;
    let _guard = lock.lock().map_err(|error| error.to_string())?;
    require_repository_identity(&repository, &store.repository(full_name)?)?;
    let issue = require_cached_issue(store, &repository, number)?;
    let mut details = store.save_issue_details(&repository, number, &started_at, details)?;
    if details.milestone.is_none() && details.unavailable.contains(&IssueDetailSection::Milestone) {
        details.milestone = issue.milestone;
    }
    Ok(details)
}

fn require_cached_issue(
    store: &SettingsStore,
    repository: &Repository,
    number: u64,
) -> Result<Issue, String> {
    store.issues(repository, &[number])?.pop().ok_or_else(|| {
        format!(
            "Issue #{number} is not cached for {}.",
            repository.full_name
        )
    })
}

const MAX_ISSUE_LINK_REQUESTS: usize = 40;

#[tauri::command]
pub(crate) async fn load_issue_relationships_batch(
    store: State<'_, SettingsStore>,
    full_name: String,
    numbers: Vec<u64>,
) -> Result<Vec<IssueLinkPatch>, String> {
    let store = store.inner().clone();
    background(move || {
        let repository = store.repository(&full_name)?;
        let numbers = cached_issue_numbers(&store, &repository, numbers)?;
        store.issue_links(&repository, &numbers)
    })
    .await
}

#[tauri::command]
pub(crate) async fn refresh_issue_relationships_batch(
    store: State<'_, SettingsStore>,
    full_name: String,
    numbers: Vec<u64>,
) -> Result<Vec<IssueLinkPatch>, String> {
    let store = store.inner().clone();
    background(move || refresh_issue_links(&store, &full_name, numbers)).await
}

fn refresh_issue_links(
    store: &SettingsStore,
    full_name: &str,
    numbers: Vec<u64>,
) -> Result<Vec<IssueLinkPatch>, String> {
    let repository = store.repository(full_name)?;
    let numbers = cached_issue_numbers(store, &repository, numbers)?;
    if numbers.is_empty() {
        return Ok(Vec::new());
    }
    let started_at = OffsetDateTime::now_utc()
        .format(&Rfc3339)
        .map_err(|error| error.to_string())?;
    let links = github::issue_links::linked_pulls(&repository.full_name, repository.id, &numbers)
        .unwrap_or_default()
        .into_iter()
        .collect();

    let lock = store.repository_lock(full_name)?;
    let _guard = lock.lock().map_err(|error| error.to_string())?;
    require_repository_identity(&repository, &store.repository(full_name)?)?;
    let numbers = cached_issue_numbers(store, &repository, numbers)?;
    store.save_issue_links(&repository, &numbers, &started_at, links)
}

fn cached_issue_numbers(
    store: &SettingsStore,
    repository: &Repository,
    mut numbers: Vec<u64>,
) -> Result<Vec<u64>, String> {
    if numbers.len() > MAX_ISSUE_LINK_REQUESTS {
        return Err(format!(
            "Request up to {MAX_ISSUE_LINK_REQUESTS} issues at a time."
        ));
    }
    numbers.sort_unstable();
    numbers.dedup();
    store.existing_issue_numbers(repository, &numbers)
}

#[tauri::command]
pub(crate) async fn load_pull_development(
    store: State<'_, SettingsStore>,
    full_name: String,
    number: u64,
) -> Result<Option<PullRequestDevelopment>, String> {
    let store = store.inner().clone();
    background(move || cached_pull_development(&store, &full_name, number)).await
}

fn cached_pull_development(
    store: &SettingsStore,
    full_name: &str,
    number: u64,
) -> Result<Option<PullRequestDevelopment>, String> {
    let repository = store.repository(full_name)?;
    require_cached_pull_request(store, &repository, number)?;
    store.pull_development(&repository, number)
}

#[tauri::command]
pub(crate) async fn refresh_pull_development(
    store: State<'_, SettingsStore>,
    full_name: String,
    number: u64,
) -> Result<PullRequestDevelopment, String> {
    let store = store.inner().clone();
    background(move || refresh_development(&store, &full_name, number)).await
}

fn refresh_development(
    store: &SettingsStore,
    full_name: &str,
    number: u64,
) -> Result<PullRequestDevelopment, String> {
    let repository = store.repository(full_name)?;
    require_cached_pull_request(store, &repository, number)?;
    let started_at = OffsetDateTime::now_utc()
        .format(&Rfc3339)
        .map_err(|error| error.to_string())?;
    let development =
        github::issue_links::pull_development(&repository.full_name, repository.id, number)?;

    let lock = store.repository_lock(full_name)?;
    let _guard = lock.lock().map_err(|error| error.to_string())?;
    require_repository_identity(&repository, &store.repository(full_name)?)?;
    require_cached_pull_request(store, &repository, number)?;
    store.save_pull_development(&repository, number, started_at, development)
}

#[tauri::command]
pub(crate) async fn load_discussion_markers(
    store: State<'_, SettingsStore>,
    full_name: String,
    number: u64,
    pull: bool,
) -> Result<Option<Vec<DiscussionMarker>>, String> {
    let store = store.inner().clone();
    background(move || cached_discussion_markers(&store, &full_name, number, pull)).await
}

fn cached_discussion_markers(
    store: &SettingsStore,
    full_name: &str,
    number: u64,
    pull: bool,
) -> Result<Option<Vec<DiscussionMarker>>, String> {
    let repository = store.repository(full_name)?;
    require_discussion_subject(store, &repository, number, pull)?;
    store.discussion_markers(&repository, number, pull)
}

#[tauri::command]
pub(crate) async fn refresh_discussion_markers(
    store: State<'_, SettingsStore>,
    full_name: String,
    number: u64,
    pull: bool,
) -> Result<Vec<DiscussionMarker>, String> {
    let store = store.inner().clone();
    background(move || refresh_markers(&store, &full_name, number, pull)).await
}

fn refresh_markers(
    store: &SettingsStore,
    full_name: &str,
    number: u64,
    pull: bool,
) -> Result<Vec<DiscussionMarker>, String> {
    let repository = store.repository(full_name)?;
    require_discussion_subject(store, &repository, number, pull)?;
    let started_at = OffsetDateTime::now_utc()
        .format(&Rfc3339)
        .map_err(|error| error.to_string())?;
    let markers =
        github::discussion_markers::fetch(&repository.full_name, repository.id, number, pull)?;

    let lock = store.repository_lock(full_name)?;
    let _guard = lock.lock().map_err(|error| error.to_string())?;
    require_repository_identity(&repository, &store.repository(full_name)?)?;
    require_discussion_subject(store, &repository, number, pull)?;
    store.save_discussion_markers(&repository, number, pull, started_at, markers)
}

fn require_discussion_subject(
    store: &SettingsStore,
    repository: &Repository,
    number: u64,
    pull: bool,
) -> Result<(), String> {
    if pull {
        require_cached_pull_request(store, repository, number)
    } else if store.issue_exists(repository, number)? {
        Ok(())
    } else {
        Err(format!(
            "Issue #{number} is not cached for {}.",
            repository.full_name
        ))
    }
}

#[tauri::command]
pub(crate) async fn load_pull_request_reviews(
    store: State<'_, SettingsStore>,
    full_name: String,
    number: u64,
) -> Result<Vec<PullReviewEntry>, String> {
    let store = store.inner().clone();
    background(move || {
        let repository = store.repository(&full_name)?;
        require_cached_pull_request(&store, &repository, number)?;
        store.discussion_reviews(&repository, number)
    })
    .await
}

#[tauri::command]
pub(crate) async fn refresh_pull_request_comments(
    store: State<'_, SettingsStore>,
    full_name: String,
    number: u64,
    known_comment_ids: Option<Vec<u64>>,
) -> Result<PullDiscussion, String> {
    let store = store.inner().clone();
    background(move || {
        refresh_discussion(
            &store,
            &full_name,
            number,
            known_comment_ids.unwrap_or_default(),
        )
    })
    .await
}

fn refresh_discussion(
    store: &SettingsStore,
    full_name: &str,
    number: u64,
    mut known_comment_ids: Vec<u64>,
) -> Result<PullDiscussion, String> {
    let repository = store.repository(full_name)?;
    require_cached_pull_request(store, &repository, number)?;
    let started_at = OffsetDateTime::now_utc()
        .format(&Rfc3339)
        .map_err(|error| error.to_string())?;
    known_comment_ids.sort_unstable();
    known_comment_ids.dedup();
    let known_comments = store.discussion_comments(&repository, number, &known_comment_ids)?;
    let current = github::discussion::repository(&repository.full_name)?;
    require_repository_identity(&repository, &current)?;
    let (comments, reviews, line_comments) = std::thread::scope(|scope| {
        let comments = scope.spawn(|| github::discussion::comments(&repository.full_name, number));
        let reviews = scope.spawn(|| github::discussion::reviews(&repository.full_name, number));
        let line_comments =
            scope.spawn(|| github::discussion::review_comments(&repository.full_name, number));
        (
            finish(comments.join()),
            finish(reviews.join()),
            finish(line_comments.join()),
        )
    });
    let mut errors = Vec::new();
    let update = DiscussionUpdate {
        started_at,
        comments: discussion_source(comments, "Conversation comments", &mut errors),
        known_comments,
        reviews: discussion_source(reviews, "Submitted reviews", &mut errors),
        line_comments: discussion_source(line_comments, "File comments", &mut errors),
    };

    // The targeted read never holds the repository lock during network I/O.
    let lock = store.repository_lock(full_name)?;
    let _guard = lock.lock().map_err(|error| error.to_string())?;
    if store.repository(full_name)?.id != repository.id {
        return Err(repository_mismatch(&repository));
    }
    require_cached_pull_request(store, &repository, number)?;
    let mut discussion = store.save_discussion(&repository, number, update)?;
    discussion.errors = errors;
    Ok(discussion)
}

fn discussion_source<T>(
    result: Result<T, String>,
    name: &str,
    errors: &mut Vec<String>,
) -> Option<T> {
    match result {
        Ok(value) => Some(value),
        Err(error) => {
            errors.push(format!("{name}: {error}"));
            None
        }
    }
}

fn require_cached_pull_request(
    store: &SettingsStore,
    repository: &Repository,
    number: u64,
) -> Result<(), String> {
    if number == 0 || store.pull_requests(repository, &[number])?.is_empty() {
        return Err(format!(
            "Pull request #{number} is not cached for {}.",
            repository.full_name
        ));
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn comment_issue(
    store: State<'_, SettingsStore>,
    full_name: String,
    number: u64,
    body: String,
) -> Result<IssueComment, String> {
    let store = store.inner().clone();
    background(move || post_comment(&store, &full_name, number, &body)).await
}

fn post_comment(
    store: &SettingsStore,
    full_name: &str,
    number: u64,
    body: &str,
) -> Result<IssueComment, String> {
    let lock = store.repository_lock(full_name)?;
    let _guard = lock.lock().map_err(|error| error.to_string())?;
    let repository = store.repository(full_name)?;
    if !store.issue_exists(&repository, number)? {
        return Err(format!(
            "Issue #{number} is not cached for {}.",
            repository.full_name
        ));
    }
    verify_repository(&repository)?;
    let comment = github::comment_issue(&repository.full_name, number, body)?;
    if let Err(error) = store.save_comment(&repository, &comment) {
        eprintln!("GitHub accepted the comment, but Packview could not cache it: {error}");
    }
    Ok(comment)
}

fn verify_repository(saved: &Repository) -> Result<(), String> {
    let current = github::get_repository(&saved.full_name)?;
    require_repository_identity(saved, &current)
}

fn require_repository_identity(saved: &Repository, current: &Repository) -> Result<(), String> {
    if current.id != saved.id || !current.full_name.eq_ignore_ascii_case(&saved.full_name) {
        return Err(repository_mismatch(saved));
    }
    Ok(())
}

fn repository_mismatch(repository: &Repository) -> String {
    format!(
        "GitHub returned a different repository for {}. Remove it from Packview and add the repository you want to track.",
        repository.full_name
    )
}

fn github_web_url(input: &str) -> Result<tauri::Url, String> {
    let url = tauri::Url::parse(input).map_err(|_| "Expected an HTTPS URL on github.com.")?;
    if url.scheme() != "https"
        || url.host_str() != Some("github.com")
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("Expected an HTTPS URL on github.com.".into());
    }
    Ok(url)
}

fn markdown_web_url(input: &str) -> Result<tauri::Url, String> {
    const INVALID_LINK: &str = "Expected an absolute HTTPS link without credentials.";
    let (scheme, address) = input.split_once("://").ok_or(INVALID_LINK)?;
    let authority = address.split(['/', '?', '#']).next().unwrap_or_default();
    if !scheme.eq_ignore_ascii_case("https")
        || authority.is_empty()
        || authority.contains('@')
        || input.contains('\\')
        || input.chars().any(char::is_control)
    {
        return Err(INVALID_LINK.into());
    }
    let url = tauri::Url::parse(input).map_err(|_| INVALID_LINK)?;
    if url.scheme() != "https" || !url.has_host() {
        return Err(INVALID_LINK.into());
    }
    Ok(url)
}

fn open_in_browser(url: &tauri::Url, destination: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let mut command = std::process::Command::new("/usr/bin/open");
    #[cfg(target_os = "linux")]
    let mut command = std::process::Command::new("xdg-open");
    #[cfg(target_os = "windows")]
    let mut command = {
        let mut command = std::process::Command::new("rundll32.exe");
        command.arg("url.dll,FileProtocolHandler");
        command
    };
    let status = command
        .arg(url.as_str())
        .status()
        .map_err(|error| format!("Could not open {destination}: {error}"))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("Could not open {destination} ({status})."))
    }
}

#[tauri::command]
pub(crate) async fn open_web_url(url: String) -> Result<(), String> {
    background(move || open_in_browser(&github_web_url(&url)?, "GitHub")).await
}

#[tauri::command]
pub(crate) async fn open_markdown_url(url: String) -> Result<(), String> {
    background(move || open_in_browser(&markdown_web_url(&url)?, "the link")).await
}

#[cfg(test)]
mod tests;
