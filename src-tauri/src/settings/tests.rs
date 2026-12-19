use super::*;

fn repository(full_name: &str) -> Repository {
    Repository {
        id: if full_name == "Owner/One" { 1 } else { 2 },
        full_name: full_name.into(),
        ..Default::default()
    }
}

#[test]
fn preference_updates_preserve_other_settings_across_restart_and_remove() {
    let directory = tempfile::tempdir().unwrap();
    let config_path = directory.path().join("config.json");
    fs::write(
        &config_path,
        r#"{"cliVersion":"gh version 2.0.0","preferences":{"detailWidth":420,"collapsedGroups":["owner"]}}"#,
    )
    .unwrap();
    let store = SettingsStore::new(directory.path().into());
    let defaults = store.load_workspace().unwrap().preferences;
    assert_eq!(defaults.detail_width, Some(420));
    assert!(defaults.excluded_repositories.is_empty());
    store.add_repository(repository("Owner/One")).unwrap();
    store.add_repository(repository("Owner/Two")).unwrap();
    store
        .update_preferences(PreferenceChange::ExcludedRepository {
            full_name: "owner/one".into(),
            excluded: true,
        })
        .unwrap();
    store
        .update_preferences(PreferenceChange::DetailWidth { width: 450 })
        .unwrap();
    assert!(store
        .update_preferences(PreferenceChange::ExcludedRepository {
            full_name: "Owner/Missing".into(),
            excluded: true
        })
        .is_err());

    let reopened = SettingsStore::new(directory.path().into());
    let workspace = reopened.load_workspace().unwrap();
    assert_eq!(workspace.cli_version.as_deref(), Some("gh version 2.0.0"));
    assert_eq!(workspace.preferences.detail_width, Some(450));
    assert_eq!(workspace.preferences.excluded_repositories, ["Owner/One"]);

    reopened.remove_repository("owner/one").unwrap();
    let preferences = reopened.load_workspace().unwrap().preferences;
    assert!(preferences.excluded_repositories.is_empty());
    reopened.remove_repository("Owner/Two").unwrap();
    let preferences = reopened.load_workspace().unwrap().preferences;
    assert_eq!(preferences.detail_width, Some(450));
}

fn issue(number: u64, title: &str, updated: &str) -> crate::models::Issue {
    serde_json::from_value(serde_json::json!({
        "number": number,
        "title": title,
        "state": "closed",
        "url": "https://github.com/Owner/One/issues/7",
        "labels": ["bug"],
        "createdAt": "2026-01-01T00:00:00Z",
        "updatedAt": updated
    }))
    .unwrap()
}

fn release(id: u64, tag: &str) -> crate::models::Release {
    serde_json::from_value(serde_json::json!({
        "id": id, "tagName": tag, "url": "", "createdAt": "",
        "draft": false, "prerelease": false
    }))
    .unwrap()
}

fn page(keys: &[u64]) -> PageValidator {
    PageValidator {
        endpoint: "/repos/Owner/One/releases?per_page=100".into(),
        etag: Some("\"test\"".into()),
        item_count: keys.len(),
        item_ids: keys.to_vec(),
        next_endpoint: None,
    }
}

#[test]
fn metadata_reads_skip_rows_and_reopening_restores_cached_records() {
    let directory = tempfile::tempdir().unwrap();
    let store = SettingsStore::new(directory.path().into());
    let repository = repository("Owner/One");
    store.add_repository(repository.clone()).unwrap();
    let mut update = store.cache_for_sync("OWNER/ONE").unwrap();
    let timestamp = "2026-01-01T00:00:00Z";
    update
        .snapshot
        .issues
        .push(issue(u64::MAX, "closed issue", timestamp));
    update.snapshot.issues_status.last_synced_at = Some(timestamp.into());
    update.sync.issues.last_started_at = Some(timestamp.into());
    update.snapshot.releases = vec![release(21, "next"), release(20, "previous")];
    update.sync.release_pages = vec![page(&[21, 20])];
    store
        .save_sync(&update, SyncReplacements::default())
        .unwrap();

    let reopened = SettingsStore::new(directory.path().into());
    let metadata = reopened.cache_for_sync("owner/one").unwrap();
    assert!(metadata.snapshot.issues.is_empty());
    assert!(metadata.snapshot.releases.is_empty());
    assert_eq!(
        metadata.sync.issues.last_started_at.as_deref(),
        Some(timestamp)
    );
    assert_eq!(metadata.sync.release_pages[0].item_ids, [21, 20]);
    assert_eq!(
        metadata.sync.release_pages[0].etag.as_deref(),
        Some("\"test\"")
    );
    assert!(reopened.issue_exists(&repository, u64::MAX).unwrap());
    assert!(!reopened.issue_exists(&repository, 1).unwrap());
    let workspace = reopened.load_workspace().unwrap();
    let snapshot = &workspace.repositories[0];
    assert_eq!(snapshot.issues[0].state, "closed");
    assert_eq!(snapshot.issues[0].labels[0].name, "bug");
    assert_eq!(
        snapshot.issues_status.last_synced_at.as_deref(),
        Some(timestamp)
    );
    assert_eq!(
        snapshot
            .releases
            .iter()
            .map(|item| item.id)
            .collect::<Vec<_>>(),
        [21, 20]
    );
}

#[test]
fn delta_writes_touch_only_changed_rows_and_keep_the_newest_payload() {
    let directory = tempfile::tempdir().unwrap();
    let store = SettingsStore::new(directory.path().into());
    store.add_repository(repository("Owner/One")).unwrap();
    let mut update = store.cache_for_sync("owner/one").unwrap();
    let timestamp = "2026-01-02T00:00:00Z";
    update.snapshot.issues = vec![
        issue(1, "untouched", timestamp),
        issue(2, "previous", timestamp),
    ];
    store
        .save_sync(&update, SyncReplacements::default())
        .unwrap();
    let database = cache::open(directory.path()).unwrap();
    database
        .execute_batch(
            "CREATE TRIGGER reject_update BEFORE UPDATE ON activity WHEN OLD.item_key = '1'
         BEGIN SELECT RAISE(ABORT, 'unexpected issue update'); END;",
        )
        .unwrap();

    update.snapshot.issues = vec![
        issue(1, "untouched", timestamp),
        issue(1, "stale", "2026-01-01T23:59:59Z"),
        issue(2, "edited", "2026-01-02T00:00:00.25Z"),
    ];
    let delta = store
        .save_sync(&update, SyncReplacements::default())
        .unwrap();
    assert_eq!(delta.snapshot.issues.len(), 1);
    assert_eq!(delta.snapshot.issues[0].title, "edited");
    assert!(delta.removed_issue_numbers.is_empty());
    let workspace = store.load_workspace().unwrap();
    assert_eq!(workspace.repositories[0].issues[0].title, "untouched");
    assert_eq!(workspace.repositories[0].issues[1].title, "edited");
}

#[test]
fn page_revalidation_deletes_only_items_absent_from_all_current_pages() {
    let directory = tempfile::tempdir().unwrap();
    let store = SettingsStore::new(directory.path().into());
    store.add_repository(repository("Owner/One")).unwrap();
    let mut update = store.cache_for_sync("owner/one").unwrap();
    update.snapshot.releases = vec![release(10, "unchanged"), release(11, "removed")];
    update.sync.release_pages = vec![page(&[10, 11])];
    let releases = || SyncReplacements {
        releases: true,
        ..Default::default()
    };
    store.save_sync(&update, releases()).unwrap();

    update.snapshot.releases = vec![release(12, "changed page")];
    update.sync.release_pages = vec![page(&[10]), page(&[12])];
    let delta = store.save_sync(&update, releases()).unwrap();
    assert_eq!(delta.removed_release_ids, [11]);
    assert_eq!(delta.snapshot.releases[0].id, 12);
    let workspace = store.load_workspace().unwrap();
    assert_eq!(
        workspace.repositories[0]
            .releases
            .iter()
            .map(|item| item.id)
            .collect::<Vec<_>>(),
        [10, 12]
    );
}

#[test]
fn invalid_page_membership_rolls_back_rows_and_checkpoints() {
    let directory = tempfile::tempdir().unwrap();
    let store = SettingsStore::new(directory.path().into());
    store.add_repository(repository("Owner/One")).unwrap();
    let mut update = store.cache_for_sync("owner/one").unwrap();
    update.snapshot.issues.push(issue(2, "partial refresh", ""));
    update.sync.issues.last_started_at = Some("new checkpoint".into());
    let mut bad_page = page(&[]);
    bad_page.item_count = 1;
    update.sync.release_pages.push(bad_page);
    assert!(store
        .save_sync(
            &update,
            SyncReplacements {
                releases: true,
                ..Default::default()
            }
        )
        .is_err());

    let workspace = store.load_workspace().unwrap();
    assert!(workspace.repositories[0].issues.is_empty());
    let saved = store.cache_for_sync("owner/one").unwrap();
    assert!(saved.sync.issues.last_started_at.is_none());
    assert!(saved.sync.release_pages.is_empty());
}

#[test]
fn removing_and_readding_a_repository_does_not_restore_deleted_rows() {
    let directory = tempfile::tempdir().unwrap();
    let store = SettingsStore::new(directory.path().into());
    let repository = repository("Owner/One");
    store.add_repository(repository.clone()).unwrap();
    let mut update = store.cache_for_sync("owner/one").unwrap();
    update.snapshot.issues.push(issue(11, "old issue", ""));
    store
        .save_sync(&update, SyncReplacements::default())
        .unwrap();

    assert!(store.remove_repository("owner/one").unwrap().is_none());
    assert!(!store.issue_exists(&repository, 11).unwrap());
    store.add_repository(repository).unwrap();
    assert!(store.load_workspace().unwrap().repositories[0]
        .issues
        .is_empty());
}

#[test]
fn refresh_reads_only_requested_pulls_and_updates_counts_on_insert() {
    let directory = tempfile::tempdir().unwrap();
    let store = SettingsStore::new(directory.path().into());
    let repository = repository("Owner/One");
    store.add_repository(repository.clone()).unwrap();
    let mut update = store.cache_for_sync("owner/one").unwrap();
    let make_pull = |number| {
        let issue = issue(number, "cached pull", "2026-01-02T00:00:00Z");
        let mut payload = serde_json::to_value(issue).unwrap();
        payload["draft"] = serde_json::Value::Bool(false);
        serde_json::from_value(payload).unwrap()
    };
    update.snapshot.pull_requests = vec![make_pull(5), make_pull(8)];
    update.snapshot.issues = vec![issue(1, "cached issue", "")];
    store
        .save_sync(&update, SyncReplacements::default())
        .unwrap();
    assert_eq!(store.conversation_counts(&repository).unwrap(), (1, 2));

    // An unrelated bad payload would blow up a full read, but not the indexed subset.
    let database = cache::open(directory.path()).unwrap();
    database
        .execute(
            "UPDATE activity SET payload = 'bad' WHERE kind = 2 AND item_key = '5'",
            [],
        )
        .unwrap();
    let mut pulls = store.pull_requests(&repository, &[8, 999]).unwrap();
    assert_eq!(pulls.len(), 1);
    assert_eq!(pulls[0].number, 8);
    pulls[0].head_sha = Some("newly-cached-head".into());
    store.save_pull_requests(&repository, &pulls).unwrap();
    let refreshed = store.pull_requests(&repository, &[8]).unwrap();
    assert_eq!(refreshed[0].head_sha.as_deref(), Some("newly-cached-head"));
    assert_eq!(store.conversation_counts(&repository).unwrap(), (1, 2));
}

#[cfg(unix)]
#[test]
fn new_database_is_private() {
    use std::os::unix::fs::PermissionsExt;

    let directory = tempfile::tempdir().unwrap();
    cache::open(directory.path()).unwrap();
    let permissions = fs::metadata(directory.path().join("cache.sqlite3"))
        .unwrap()
        .permissions();
    assert_eq!(permissions.mode() & 0o077, 0);
}
