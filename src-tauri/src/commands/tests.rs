use super::*;

#[test]
fn opens_only_github_https_urls() {
    assert!(github_web_url("https://github.com/acme/demo/issues/2#issuecomment-1").is_ok());
    for candidate in [
        "http://github.com/acme/demo",
        "https://github.com.evil.example",
        "https://evil.example/?next=https://github.com",
        "https://person@github.com/",
        "https://github.com:444/",
        "file:///etc/hosts",
    ] {
        assert!(github_web_url(candidate).is_err(), "{candidate}");
    }
}

#[test]
fn issue_batch_membership_uses_cached_issue_keys() {
    let directory = tempfile::tempdir().unwrap();
    let store = SettingsStore::new(directory.path().into());
    let entry = |number: u64| {
        serde_json::json!({
            "number": number,
            "title": "Conversation",
            "state": "open",
            "url": "",
            "labels": [],
            "createdAt": "2026-03-08T10:00:00Z",
            "updatedAt": "2026-03-08T10:00:00Z",
            "draft": false
        })
    };
    for (full_name, id, issues, pulls) in [
        ("acme/demo", u64::MAX, &[2, u64::MAX][..], &[4][..]),
        ("acme/other", 2, &[3][..], &[][..]),
    ] {
        store
            .add_repository(Repository {
                full_name: full_name.into(),
                id,
                ..Default::default()
            })
            .unwrap();
        let mut cache = store.cache_for_sync(full_name).unwrap();
        cache.snapshot.issues = issues
            .iter()
            .map(|&number| serde_json::from_value(entry(number)).unwrap())
            .collect();
        cache.snapshot.pull_requests = pulls
            .iter()
            .map(|&number| serde_json::from_value(entry(number)).unwrap())
            .collect();
        store
            .save_sync(&cache, SyncReplacements::default())
            .unwrap();
    }

    let repository = store.repository("acme/demo").unwrap();
    let connection = rusqlite::Connection::open(directory.path().join("cache.sqlite3")).unwrap();
    let updated = connection
        .execute(
            "UPDATE activity SET payload = 'invalid' WHERE repository_id = ?1 AND item_key = ?2",
            [repository.id.to_string(), u64::MAX.to_string()],
        )
        .unwrap();
    assert_eq!(updated, 1);

    let numbers = vec![u64::MAX, 3, 4, 404, 2, u64::MAX];
    assert_eq!(
        cached_issue_numbers(&store, &repository, numbers).unwrap(),
        [2, u64::MAX]
    );
    let oversized = vec![2; MAX_ISSUE_LINK_REQUESTS + 1];
    assert!(cached_issue_numbers(&store, &repository, oversized).is_err());
}

#[cfg(unix)]
#[test]
fn workspace_lifecycle_with_fake_cli() {
    use std::{env, fs, os::unix::fs::PermissionsExt, path::PathBuf, process::Command};

    use crate::models::{CommentReaction, CommentReactionKind};

    // Isolate PATH for the fixture in a child test process so parallel tests keep their own environment.
    let Some(directory) = env::var_os("PACKVIEW_TEST_WORKSPACE") else {
        let temporary = tempfile::tempdir().unwrap();
        let executable = temporary.path().join("gh");
        fs::write(&executable, include_str!("fake-gh.sh")).unwrap();
        fs::set_permissions(executable, fs::Permissions::from_mode(0o700)).unwrap();
        let output = Command::new(env::current_exe().unwrap())
            .args([
                "--exact",
                "commands::tests::workspace_lifecycle_with_fake_cli",
            ])
            .env("PACKVIEW_TEST_WORKSPACE", temporary.path())
            .env("PATH", temporary.path())
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stdout)
        );
        return;
    };

    let directory = PathBuf::from(directory);
    let request_count = |name: &str| {
        fs::read_to_string(directory.join(name))
            .map(|requests| requests.lines().count())
            .unwrap_or_default()
    };
    let store = SettingsStore::new(directory.join(".packview"));
    assert!(store.load_workspace().unwrap().github_login.is_none());
    assert_eq!(
        store.refresh_github_login(github::active_login).unwrap(),
        "First-Account"
    );
    assert!(!fs::read_to_string(directory.join(".packview/config.json"))
        .unwrap()
        .contains("unused@example.test"));
    fs::write(directory.join("login-offline"), "").unwrap();
    assert!(store.refresh_github_login(github::active_login).is_err());
    let reopened = SettingsStore::new(directory.join(".packview"));
    assert_eq!(
        reopened.load_workspace().unwrap().github_login.as_deref(),
        Some("First-Account")
    );
    fs::remove_file(directory.join("login-offline")).unwrap();
    fs::write(directory.join("account-switched"), "").unwrap();
    assert_eq!(
        store.refresh_github_login(github::active_login).unwrap(),
        "Second-Account"
    );

    let service = SyncService::default();
    let sync_demo = || sync(&store, &service, "acme/demo");
    store
        .save_cli_version(Some(github::check_cli().unwrap()))
        .unwrap();
    assert_eq!(
        store.load_workspace().unwrap().github_login.as_deref(),
        Some("Second-Account")
    );
    let repo = github::get_repository("acme/demo").unwrap();
    let mut legacy_repository = repo.clone();
    legacy_repository.owner_type = None;
    store.add_repository(legacy_repository).unwrap();
    assert!(store.repository("acme/demo").unwrap().owner_type.is_none());
    let first = sync_demo().unwrap().snapshot;
    assert_eq!(first.issues[0].number, 3);
    assert_eq!(first.repository.owner_type.as_deref(), Some("Organization"));
    assert_eq!(
        store.repository("acme/demo").unwrap().owner_type.as_deref(),
        Some("Organization")
    );
    assert_eq!(first.pinned_issue_numbers.as_deref(), Some(&[3][..]));
    assert_eq!(first.pull_requests[0].number, 5);
    assert_eq!(first.releases[0].id, 20);
    assert!(first.alerts_status.last_synced_at.is_some());
    assert_eq!(first.alerts[0].number, 1);
    assert_eq!(first.alerts[0].ecosystem.as_deref(), Some("npm"));
    assert_eq!(first.alerts[0].first_patched_version, None);
    assert_eq!(first.alerts[0].cve_id, None);
    assert_eq!(request_count("issue-baseline-requests"), 1);
    assert_eq!(request_count("pull-baseline-requests"), 1);
    assert_eq!(request_count("alert-bodies"), 1);

    assert_eq!(first.participants_pending, Some(true));
    assert_eq!(request_count("participant-requests"), 0);
    let participant_delta = refresh_participants(&store, "acme/demo").unwrap();
    assert_eq!(participant_delta.patches.len(), 2);
    assert!(!participant_delta.pending);
    assert_eq!(request_count("participant-requests"), 1);

    let reopened = SettingsStore::new(directory.join(".packview"));
    let workspace = reopened.load_workspace().unwrap();
    let repo_snapshot = &workspace.repositories[0];
    assert_eq!(repo_snapshot.participants_pending, Some(false));
    assert_eq!(
        repo_snapshot.issues[0].assignees.as_deref(),
        Some(["Second-Account".to_owned()].as_slice())
    );
    assert_eq!(
        repo_snapshot.pull_requests[0]
            .requested_reviewers
            .as_deref(),
        Some(["Second-Account".to_owned()].as_slice())
    );
    assert!(refresh_participants(&store, "acme/demo")
        .unwrap()
        .patches
        .is_empty());
    assert_eq!(request_count("participant-requests"), 1);

    let second_repo = Repository {
        full_name: "acme/other".into(),
        id: 7,
        ..Default::default()
    };
    store.add_repository(second_repo.clone()).unwrap();
    let identities = request_count("identity-requests");
    fs::write(directory.join("unpinned"), "").unwrap();
    service.prepare(&[repo.clone(), second_repo.clone()]);
    assert_eq!(request_count("preflight-requests"), 1);
    let pin_requests = request_count("pin-requests");
    let skipped = sync_demo().unwrap();
    assert_eq!(request_count("pin-requests"), pin_requests);
    assert!(skipped.snapshot.issues.is_empty());
    assert!(skipped.snapshot.pull_requests.is_empty());
    assert_eq!(
        skipped.snapshot.pinned_issue_numbers.as_deref(),
        Some(&[][..])
    );
    assert_eq!(
        store.load_workspace().unwrap().repositories[0]
            .pinned_issue_numbers
            .as_deref(),
        Some(&[][..])
    );
    fs::remove_file(directory.join("unpinned")).unwrap();
    assert_eq!(request_count("issue-delta-requests"), 0);
    assert_eq!(request_count("identity-requests"), identities);
    assert_eq!(request_count("preflight-requests"), 1);
    assert!(matches!(
        service.verification(&second_repo),
        Some(ProbeOutcome::Verified { .. })
    ));
    store.remove_repository("acme/other").unwrap();

    // A verified hint applies once. Subsequent requests fall back to REST verification.
    sync_demo().unwrap();
    assert_eq!(request_count("identity-requests"), identities + 1);
    assert_eq!(request_count("issue-delta-requests"), 1);

    // Every unchanged section keeps its same validator and avoids another body.
    let before_304 = store.cache_for_sync("acme/demo").unwrap().sync;
    let unchanged = sync_demo().unwrap();
    assert!(unchanged.snapshot.issues.is_empty());
    assert!(unchanged.snapshot.pull_requests.is_empty());
    assert!(unchanged.snapshot.comments.is_empty());
    assert!(unchanged.snapshot.releases.is_empty());
    assert!(unchanged.snapshot.alerts.is_empty());
    let after_304 = store.cache_for_sync("acme/demo").unwrap().sync;
    assert_eq!(
        after_304.issues.last_started_at,
        before_304.issues.last_started_at
    );
    assert_eq!(after_304.issues.validators, before_304.issues.validators);
    assert_eq!(
        after_304.comments.last_started_at,
        before_304.comments.last_started_at
    );
    assert_eq!(
        after_304.comments.validators,
        before_304.comments.validators
    );
    assert_eq!(after_304.release_pages, before_304.release_pages);
    assert_eq!(after_304.alert_pages, before_304.alert_pages);
    for (name, etag) in [
        ("issue-delta-requests", "issues-v1"),
        ("comment-requests", "comments-v1"),
        ("release-requests", "releases-v1"),
        ("alert-requests", "alerts-v1"),
    ] {
        let requests = fs::read_to_string(directory.join(name)).unwrap();
        assert!(
            requests
                .lines()
                .last()
                .unwrap()
                .contains(&format!(r#"If-None-Match: "{etag}""#)),
            "{requests}"
        );
    }
    assert_eq!(request_count("alert-bodies"), 1);

    fs::write(directory.join("fail-pins"), "").unwrap();
    let failed_pins = sync_demo().unwrap();
    assert_eq!(
        failed_pins.snapshot.pinned_issue_numbers.as_deref(),
        Some(&[3][..])
    );
    fs::remove_file(directory.join("fail-pins")).unwrap();

    fs::write(directory.join("incomplete-pin-probe"), "").unwrap();
    let pin_requests = request_count("pin-requests");
    service.prepare(std::slice::from_ref(&repo));
    let paginated_pins = sync_demo().unwrap();
    assert_eq!(
        paginated_pins.snapshot.pinned_issue_numbers.as_deref(),
        Some(&[3, 4][..])
    );
    assert_eq!(request_count("pin-requests"), pin_requests + 2);

    fs::write(directory.join("fail-pin-page"), "").unwrap();
    service.prepare(std::slice::from_ref(&repo));
    let failed_page = sync_demo().unwrap();
    assert_eq!(request_count("pin-requests"), pin_requests + 4);
    assert_eq!(
        failed_page.snapshot.pinned_issue_numbers.as_deref(),
        Some(&[3, 4][..])
    );
    fs::remove_file(directory.join("incomplete-pin-probe")).unwrap();
    fs::remove_file(directory.join("fail-pin-page")).unwrap();

    fs::write(directory.join("fail-preflight"), "").unwrap();
    service.prepare(std::slice::from_ref(&repo));
    let identities = request_count("identity-requests");
    let issue_requests = request_count("issue-delta-requests");
    sync_demo().unwrap();
    assert_eq!(request_count("identity-requests"), identities + 1);
    assert_eq!(request_count("issue-delta-requests"), issue_requests + 1);
    fs::remove_file(directory.join("fail-preflight")).unwrap();

    for marker in ["missing-activity", "changed-count", "recent-activity"] {
        let marker = directory.join(marker);
        fs::write(&marker, "").unwrap();
        service.prepare(std::slice::from_ref(&repo));
        let identities = request_count("identity-requests");
        let issue_requests = request_count("issue-delta-requests");
        sync_demo().unwrap();
        assert_eq!(request_count("identity-requests"), identities);
        assert_eq!(request_count("issue-delta-requests"), issue_requests + 1);
        fs::remove_file(marker).unwrap();
    }

    service.prepare(std::slice::from_ref(&repo));
    service
        .hints
        .lock()
        .unwrap()
        .get_mut("acme/demo")
        .unwrap()
        .0 = Instant::now();
    let identities = request_count("identity-requests");
    sync_demo().unwrap();
    assert_eq!(request_count("identity-requests"), identities + 1);

    let ci_requests = directory.join("ci-requests");
    assert!(!ci_requests.exists());
    assert!(refresh_checks(&store, "acme/demo", vec![404])
        .unwrap()
        .is_empty());
    assert!(!ci_requests.exists());
    let checks = refresh_checks(&store, "ACME/Demo", vec![5, 5, 404]).unwrap();
    assert_eq!(checks.len(), 1);
    assert_eq!(checks[0].number, 5);
    assert!(matches!(checks[0].checks.status, CheckStatus::Ready));
    assert_eq!(checks[0].checks.jobs[0].name, "unit");
    assert_eq!(fs::read_to_string(&ci_requests).unwrap().lines().count(), 1);

    let reopened_ci = SettingsStore::new(directory.join(".packview"));
    let workspace_ci = reopened_ci.load_workspace().unwrap();
    let cached_checks = workspace_ci.repositories[0].pull_requests[0]
        .checks
        .as_ref()
        .unwrap();
    assert!(matches!(cached_checks.status, CheckStatus::Ready));
    assert_eq!(cached_checks.jobs[0].name, "unit");

    let failure_marker = directory.join("fail-ci");
    fs::write(&failure_marker, "").unwrap();
    let unavailable = refresh_checks(&store, "acme/demo", vec![5]).unwrap();
    assert!(matches!(
        unavailable[0].checks.status,
        CheckStatus::Unavailable
    ));
    assert_eq!(unavailable[0].checks.checked_at, cached_checks.checked_at);
    assert_eq!(unavailable[0].checks.jobs[0].name, "unit");
    fs::remove_file(failure_marker).unwrap();

    let no_checks_marker = directory.join("no-checks");
    fs::write(&no_checks_marker, "").unwrap();
    let empty = refresh_checks(&store, "acme/demo", vec![5]).unwrap();
    assert!(matches!(empty[0].checks.status, CheckStatus::NoChecks));
    assert!(empty[0].checks.jobs.is_empty());
    fs::remove_file(no_checks_marker).unwrap();
    let retried = refresh_checks(&store, "acme/demo", vec![5]).unwrap();
    assert!(matches!(retried[0].checks.status, CheckStatus::Ready));
    assert_eq!(fs::read_to_string(&ci_requests).unwrap().lines().count(), 4);

    assert!(post_comment(&store, "acme/demo", 4, "Unknown issue").is_err());
    let comment = post_comment(&store, "ACME/Demo", 3, "Great catch").unwrap();
    assert_eq!(comment.body, "Great catch");

    let reopened = SettingsStore::new(directory.join(".packview"));
    let workspace = reopened.load_workspace().unwrap();
    assert_eq!(workspace.cli_version.as_deref(), Some("gh version 2.0.0"));
    assert_eq!(workspace.repositories[0].comments[0].id, comment.id);
    let reopened_sync = || sync(&reopened, &service, "acme/demo");
    let unchanged = reopened_sync().unwrap();
    assert!(unchanged.snapshot.issues.is_empty());
    let saved = reopened.load_workspace().unwrap();
    let saved = &saved.repositories[0];
    assert_eq!(saved.issues[0].number, 3);
    assert_eq!(saved.pull_requests[0].number, 5);
    assert_eq!(
        saved.pull_requests[0].checks.as_ref().unwrap().jobs[0].name,
        "unit"
    );
    assert_eq!(request_count("ci-requests"), 4);
    assert_eq!(saved.comments[0].id, comment.id);
    assert_eq!(saved.releases[0].id, 20);
    assert_eq!(saved.alerts[0].number, 1);

    for (marker, expected) in [
        ("disabled-alerts", AlertsAvailability::Disabled),
        ("inaccessible-alerts", AlertsAvailability::Inaccessible),
    ] {
        let marker = directory.join(marker);
        fs::write(&marker, "").unwrap();
        let unavailable = reopened_sync().unwrap();
        assert_eq!(unavailable.snapshot.alerts_availability, expected);
        assert!(unavailable.snapshot.alerts_status.error.is_none());
        assert_eq!(
            unavailable.snapshot.alerts_status.last_synced_at,
            unchanged.snapshot.alerts_status.last_synced_at
        );
        assert!(unavailable.snapshot.alerts.is_empty());
        assert!(unavailable.removed_alert_numbers.is_empty());
        assert_eq!(
            reopened.load_workspace().unwrap().repositories[0].alerts[0].number,
            1
        );
        assert!(reopened
            .cache_for_sync("acme/demo")
            .unwrap()
            .sync
            .alert_pages
            .is_empty());
        fs::remove_file(marker).unwrap();
    }
    let unchanged = reopened_sync().unwrap();
    assert_eq!(
        unchanged.snapshot.alerts_availability,
        AlertsAvailability::Enabled
    );
    assert!(unchanged.snapshot.alerts.is_empty());

    let saved = reopened.cache_for_sync("acme/demo").unwrap().sync;
    fs::write(directory.join("fail-comments"), "").unwrap();
    fs::write(directory.join("fail-alerts"), "").unwrap();
    let refreshed = reopened_sync().unwrap().snapshot;
    assert_eq!(
        refreshed.alerts_status.last_synced_at,
        unchanged.snapshot.alerts_status.last_synced_at
    );
    assert!(refreshed.alerts_status.error.is_some());
    assert!(refreshed.alerts.is_empty());
    assert!(refreshed.issues_status.error.is_none());
    assert!(refreshed
        .comments_status
        .error
        .unwrap()
        .contains("authentication"));
    let retained = reopened.load_workspace().unwrap();
    assert_eq!(retained.repositories[0].comments[0].body, "Great catch");
    assert_eq!(retained.repositories[0].alerts[0].number, 1);
    let after_failure = reopened.cache_for_sync("acme/demo").unwrap().sync;
    assert_eq!(
        after_failure.comments.last_started_at,
        saved.comments.last_started_at
    );
    assert_eq!(after_failure.comments.validators, saved.comments.validators);
    assert_eq!(after_failure.alert_pages, saved.alert_pages);
    fs::remove_file(directory.join("fail-comments")).unwrap();
    fs::remove_file(directory.join("fail-alerts")).unwrap();

    fs::write(directory.join("changed"), "").unwrap();
    let changed = reopened_sync().unwrap();
    assert_eq!(changed.snapshot.issues.len(), 1);
    assert_eq!(changed.snapshot.issues[0].state, "closed");
    assert_eq!(
        changed.snapshot.issues[0].assignees.as_deref(),
        Some(["Second-Account".to_owned()].as_slice())
    );
    assert_eq!(changed.snapshot.pull_requests[0].state, "closed");
    assert_eq!(
        changed.snapshot.pull_requests[0].assignees.as_deref(),
        Some(["Second-Account".to_owned()].as_slice())
    );
    assert_eq!(
        changed.snapshot.pull_requests[0]
            .requested_reviewers
            .as_deref(),
        Some([].as_slice())
    );
    assert!(changed.snapshot.pull_requests[0].merged_at.is_some());
    assert_eq!(
        changed.snapshot.pull_requests[0]
            .checks
            .as_ref()
            .unwrap()
            .jobs[0]
            .name,
        "unit"
    );
    assert_eq!(changed.snapshot.comments.len(), 1);
    assert_eq!(changed.snapshot.comments[0].body, "Edited comment");
    assert_eq!(changed.removed_release_ids, [20]);
    assert_eq!(changed.removed_alert_numbers, [1]);
    let workspace = reopened.load_workspace().unwrap();
    assert!(workspace.repositories[0].releases.is_empty());
    assert!(workspace.repositories[0].alerts.is_empty());
    fs::remove_file(directory.join("changed")).unwrap();

    fs::write(directory.join("deleted"), "").unwrap();
    let incremental = reopened_sync().unwrap();
    assert!(incremental.snapshot.issues.is_empty());
    assert!(incremental.removed_issue_numbers.is_empty());
    let retained = reopened.load_workspace().unwrap();
    assert_eq!(retained.repositories[0].issues[0].state, "closed");
    assert_eq!(request_count("issue-baseline-requests"), 1);
    assert_eq!(request_count("pull-baseline-requests"), 1);
    assert_eq!(request_count("ci-requests"), 4);

    let checkpoints = reopened.cache_for_sync("acme/demo").unwrap().sync;
    assert!(refresh_discussion(&reopened, "acme/untracked", 5, vec![]).is_err());
    assert!(refresh_discussion(&reopened, "acme/demo", 3, vec![]).is_err());
    assert_eq!(request_count("discussion-comments"), 0);

    let discussion = refresh_discussion(&reopened, "ACME/Demo", 5, vec![]).unwrap();
    assert!(discussion.errors.is_empty());
    assert_eq!(discussion.comments.len(), 1);
    assert_eq!(discussion.comments[0].issue_number, 5);
    assert_eq!(discussion.comments[0].body, "Latest conversation comment");
    let thumbs_up = CommentReaction {
        kind: CommentReactionKind::ThumbsUp,
        count: 1,
    };
    assert_eq!(
        discussion.comments[0].reactions.as_deref(),
        Some(std::slice::from_ref(&thumbs_up))
    );
    assert_eq!(discussion.reviews[0].id, "review:31");
    assert_eq!(discussion.reviews[1].id, "review-comment:31");
    let heart = CommentReaction {
        kind: CommentReactionKind::Heart,
        count: 2,
    };
    assert_eq!(
        discussion.reviews[1].reactions.as_deref(),
        Some(std::slice::from_ref(&heart))
    );

    fs::write(directory.join("discussion-older"), "").unwrap();
    fs::write(directory.join("discussion-review-changed"), "").unwrap();
    fs::write(directory.join("discussion-line-fail"), "").unwrap();
    let partial = refresh_discussion(&reopened, "acme/demo", 5, vec![]).unwrap();
    assert_eq!(partial.errors.len(), 1);
    assert!(partial.errors[0].starts_with("File comments:"));
    assert_eq!(partial.comments[0].body, "Latest conversation comment");
    assert_eq!(partial.reviews[0].body, "Updated submitted review");
    assert_eq!(partial.reviews[1].body, "Inline feedback");

    let cold = SettingsStore::new(directory.join(".packview"));
    let cached_reviews = cold.discussion_reviews(&repo, 5).unwrap();
    assert_eq!(cached_reviews.len(), 2);
    assert!(cold.discussion_reviews(&repo, 3).unwrap().is_empty());
    assert_eq!(cached_reviews[0].body, "Updated submitted review");
    assert_eq!(cached_reviews[1].body, "Inline feedback");
    assert!(cached_reviews[0].reactions.is_none());
    assert_eq!(
        cached_reviews[1].reactions.as_deref(),
        Some(std::slice::from_ref(&heart))
    );
    let late = cold
        .save_discussion(
            &repo,
            5,
            DiscussionUpdate {
                started_at: "2020-01-01T00:00:00Z".into(),
                comments: Some(Vec::new()),
                known_comments: vec![discussion.comments[0].clone()],
                reviews: Some(Vec::new()),
                line_comments: Some(Vec::new()),
            },
        )
        .unwrap();
    assert_eq!(late.reviews.len(), 2);
    assert!(late.removed_comment_ids.is_empty());

    fs::write(directory.join("discussion-comments-fail"), "").unwrap();
    let offline = refresh_discussion(&reopened, "acme/demo", 5, vec![31]).unwrap();
    assert!(offline.comments.is_empty());
    assert!(offline.removed_comment_ids.is_empty());
    assert!(offline
        .errors
        .iter()
        .any(|error| error.starts_with("Conversation comments:")));
    let workspace = cold.load_workspace().unwrap();
    assert!(workspace.repositories[0]
        .comments
        .iter()
        .any(|comment| comment.issue_number == 5 && comment.body == "Latest conversation comment"));
    let cached_comments = cold.discussion_comments(&repo, 5, &[31]).unwrap();
    assert_eq!(
        cached_comments[0].reactions.as_deref(),
        Some(std::slice::from_ref(&thumbs_up))
    );
    fs::remove_file(directory.join("discussion-comments-fail")).unwrap();
    fs::remove_file(directory.join("discussion-older")).unwrap();
    fs::remove_file(directory.join("discussion-line-fail")).unwrap();

    for count in [3, 0] {
        fs::write(
            directory.join("discussion-reaction-count"),
            count.to_string(),
        )
        .unwrap();
        let updated = refresh_discussion(&reopened, "acme/demo", 5, vec![31]).unwrap();
        assert!(updated.errors.is_empty());
        assert_eq!(
            updated.comments[0].updated_at,
            discussion.comments[0].updated_at
        );
        assert_eq!(
            updated.reviews[1].updated_at,
            discussion.reviews[1].updated_at
        );
        let expected = |kind| (count > 0).then(|| vec![CommentReaction { kind, count }]);
        let expected_comment = expected(CommentReactionKind::ThumbsUp);
        let expected_inline = expected(CommentReactionKind::Heart);
        assert_eq!(updated.comments[0].reactions, expected_comment);
        assert_eq!(updated.reviews[1].reactions, expected_inline);
        assert_eq!(
            cold.discussion_comments(&repo, 5, &[31]).unwrap()[0].reactions,
            expected_comment
        );
        assert_eq!(
            cold.discussion_reviews(&repo, 5).unwrap()[1].reactions,
            expected_inline
        );
    }

    let baseline = cold.discussion_comments(&repo, 5, &[31]).unwrap();
    let mut concurrently_updated = baseline[0].clone();
    concurrently_updated.body = "Updated during refresh".into();
    cold.save_comment(&repo, &concurrently_updated).unwrap();
    let merge = cold
        .save_discussion(
            &repo,
            5,
            DiscussionUpdate {
                started_at: OffsetDateTime::now_utc().format(&Rfc3339).unwrap(),
                comments: Some(Vec::new()),
                known_comments: baseline,
                reviews: None,
                line_comments: None,
            },
        )
        .unwrap();
    assert!(merge.removed_comment_ids.is_empty());
    assert_eq!(
        cold.discussion_comments(&repo, 5, &[31]).unwrap(),
        [concurrently_updated]
    );

    fs::write(directory.join("discussion-comments-empty"), "").unwrap();
    let deleted = refresh_discussion(&reopened, "acme/demo", 5, vec![31, 31, comment.id]).unwrap();
    assert!(deleted.comments.is_empty());
    assert_eq!(deleted.removed_comment_ids, [31]);
    let workspace = cold.load_workspace().unwrap();
    let comments = &workspace.repositories[0].comments;
    assert!(!comments.iter().any(|entry| entry.id == 31));
    assert!(comments.iter().any(|entry| entry.id == comment.id
        && entry.issue_number == 3
        && entry.reactions.is_none()));
    let after_discussion = reopened.cache_for_sync("acme/demo").unwrap().sync;
    assert_eq!(
        after_discussion.comments.last_started_at,
        checkpoints.comments.last_started_at
    );
    assert_eq!(
        after_discussion.comments.validators,
        checkpoints.comments.validators
    );

    verify_issue_metadata(&reopened, &directory, request_count);

    assert_eq!(request_count("discussion-marker-requests"), 0);
    assert!(cached_discussion_markers(&reopened, "acme/demo", 3, false)
        .unwrap()
        .is_none());
    assert!(refresh_markers(&reopened, "acme/demo", 5, false).is_err());
    assert!(refresh_markers(&reopened, "acme/untracked", 5, true).is_err());
    assert_eq!(request_count("discussion-marker-requests"), 0);
    let issue_markers = refresh_markers(&reopened, "ACME/Demo", 3, false).unwrap();
    assert_eq!(issue_markers.len(), 1);
    assert_eq!(issue_markers[0].id, "comment:31");
    assert_eq!(
        issue_markers[0].minimized_reason.as_deref(),
        Some("off-topic")
    );
    let pr_markers = refresh_markers(&reopened, "acme/demo", 5, true).unwrap();
    let review = pr_markers
        .iter()
        .find(|marker| marker.id == "review:31")
        .unwrap();
    assert_eq!(review.minimized_reason.as_deref(), Some("minimized"));
    let reply = pr_markers
        .iter()
        .find(|marker| marker.id == "review-comment:31")
        .unwrap();
    assert_eq!(reply.is_resolved, Some(true));
    assert_eq!(reply.is_collapsed, Some(true));
    assert_eq!(request_count("discussion-marker-requests"), 2);

    let marker_cache = SettingsStore::new(directory.join(".packview"));
    for marker in ["markers-offline", "markers-partial"] {
        fs::write(directory.join(marker), "").unwrap();
        assert!(refresh_markers(&reopened, "acme/demo", 5, true).is_err());
        assert_eq!(
            cached_discussion_markers(&marker_cache, "acme/demo", 5, true)
                .unwrap()
                .as_ref(),
            Some(&pr_markers)
        );
        fs::remove_file(directory.join(marker)).unwrap();
    }
    fs::write(directory.join("markers-empty"), "").unwrap();
    assert!(refresh_markers(&reopened, "acme/demo", 5, true)
        .unwrap()
        .is_empty());
    assert_eq!(
        cached_discussion_markers(&marker_cache, "acme/demo", 5, true).unwrap(),
        Some(Vec::new())
    );
    assert_eq!(
        cached_discussion_markers(&marker_cache, "acme/demo", 3, false).unwrap(),
        Some(issue_markers)
    );
    fs::remove_file(directory.join("markers-empty")).unwrap();

    assert_eq!(request_count("closing-issues-requests"), 0);
    assert!(cached_pull_development(&reopened, "acme/demo", 5)
        .unwrap()
        .is_none());
    assert!(refresh_development(&reopened, "acme/demo", 3).is_err());
    assert_eq!(request_count("closing-issues-requests"), 0);
    let development = refresh_development(&reopened, "ACME/Demo", 5).unwrap();
    let branches = development.branches.as_ref().unwrap();
    assert_eq!(branches.head, "fix/service");
    assert_eq!(branches.base, "main");
    assert_eq!(
        development.reactions,
        Some(vec![CommentReaction {
            kind: CommentReactionKind::Rocket,
            count: 2,
        }])
    );
    let links = development.issues.as_ref().unwrap();
    assert_eq!(links[0].number, 27);
    assert_eq!(links[0].repository, "acme/service");
    assert_eq!(links[0].url, "https://github.com/acme/service/issues/27");
    assert_eq!(request_count("closing-issues-requests"), 1);

    fs::write(directory.join("closing-issues-offline"), "").unwrap();
    assert!(refresh_development(&reopened, "acme/demo", 5).is_err());
    let cold = SettingsStore::new(directory.join(".packview"));
    assert_eq!(
        cached_pull_development(&cold, "acme/demo", 5).unwrap(),
        Some(development.clone())
    );
    fs::remove_file(directory.join("closing-issues-offline")).unwrap();
    fs::write(directory.join("closing-issues-unavailable"), "").unwrap();
    let partial = refresh_development(&reopened, "acme/demo", 5).unwrap();
    assert!(partial.links_stale);
    assert_eq!(partial.issues.as_ref(), Some(links));
    assert_eq!(partial.branches.as_ref().unwrap().base, "release/2");
    fs::remove_file(directory.join("closing-issues-unavailable")).unwrap();
    fs::write(directory.join("closing-issues-empty"), "").unwrap();
    fs::write(directory.join("branches-unavailable"), "").unwrap();
    let refreshed = refresh_development(&reopened, "acme/demo", 5).unwrap();
    assert!(!refreshed.links_stale);
    assert_eq!(refreshed.issues, Some(Vec::new()));
    assert_eq!(refreshed.branches, partial.branches);
    assert_eq!(
        cached_pull_development(&cold, "acme/demo", 5).unwrap(),
        Some(refreshed.clone())
    );
    fs::remove_file(directory.join("branches-unavailable")).unwrap();

    fs::write(directory.join("replaced"), "").unwrap();
    service.prepare(std::slice::from_ref(&repo));
    let identities = request_count("identity-requests");
    let requests = request_count("issue-delta-requests");
    let error = reopened_sync().unwrap_err();
    assert!(error.contains("different repository"));
    assert_eq!(request_count("identity-requests"), identities);
    assert_eq!(request_count("issue-delta-requests"), requests);
    assert!(reopened_sync()
        .unwrap_err()
        .contains("different repository"));
    assert_eq!(request_count("identity-requests"), identities + 1);
    let discussions = request_count("discussion-comments");
    assert!(refresh_discussion(&reopened, "acme/demo", 5, vec![])
        .unwrap_err()
        .contains("different repository"));
    assert_eq!(request_count("discussion-comments"), discussions);
    assert!(refresh_development(&reopened, "acme/demo", 5).is_err());
    assert_eq!(
        cached_pull_development(&reopened, "acme/demo", 5).unwrap(),
        Some(refreshed)
    );
    assert!(refresh_markers(&reopened, "acme/demo", 5, true).is_err());
    assert_eq!(
        cached_discussion_markers(&marker_cache, "acme/demo", 5, true).unwrap(),
        Some(Vec::new())
    );
    let foreign = refresh_checks(&reopened, "acme/demo", vec![5]).unwrap();
    assert!(matches!(foreign[0].checks.status, CheckStatus::Unavailable));
    assert_eq!(foreign[0].checks.jobs[0].name, "unit");
    fs::remove_file(directory.join("comment.json")).unwrap();
    let error = post_comment(&reopened, "acme/demo", 3, "Great catch").unwrap_err();
    assert!(error.contains("different repository"));
    assert!(!directory.join("comment.json").exists());
    assert_eq!(
        reopened.load_workspace().unwrap().repositories[0]
            .repository
            .id,
        1
    );

    reopened.remove_repository("acme/demo").unwrap();
    assert!(reopened.load_workspace().unwrap().repositories.is_empty());
}

#[cfg(unix)]
fn verify_issue_metadata(
    store: &SettingsStore,
    directory: &std::path::Path,
    request_count: impl Fn(&str) -> usize,
) {
    use crate::models::{
        CommentReaction, CommentReactionKind, IssueDetailSection, IssueMentionKind,
    };
    use std::fs;

    let full_name = "acme/demo";
    let workspace = store.load_workspace().unwrap();
    let mut issue = workspace.repositories[0].issues[0].clone();
    issue.number = 4;
    issue.url = "https://github.com/acme/demo/issues/4".into();
    let mut cache = store.cache_for_sync(full_name).unwrap();
    cache.snapshot.issues.push(issue);
    store
        .save_sync(&cache, SyncReplacements::default())
        .unwrap();

    let links = refresh_issue_links(store, full_name, vec![4, 3, 3, 404]).unwrap();
    assert_eq!(links.len(), 2);
    let linked = links.iter().find(|patch| patch.number == 3).unwrap();
    assert_eq!(linked.linked_pull_requests.as_ref().unwrap()[0].number, 5);
    let unlinked = links.iter().find(|patch| patch.number == 4).unwrap();
    assert!(unlinked.linked_pull_requests.as_ref().unwrap().is_empty());
    assert_eq!(request_count("issue-links-requests"), 1);

    let details = refresh_issue_relationships(store, full_name, 3).unwrap();
    assert!(details.checked_at.is_some());
    assert!(details.unavailable.is_empty());
    assert_eq!(
        details.reactions,
        Some(vec![CommentReaction {
            kind: CommentReactionKind::ThumbsUp,
            count: 1,
        }])
    );
    assert_eq!(details.milestone.as_ref().unwrap().title, "Next");
    assert_eq!(
        details.projects.as_ref().unwrap()[0].status.as_deref(),
        Some("In Progress")
    );
    assert_eq!(
        details.related_issues.as_ref().unwrap()[0].repository,
        "acme/other"
    );
    assert_eq!(details.linked_pull_requests.as_ref().unwrap()[0].number, 5);
    let parent = &details.related_issues.as_ref().unwrap()[0];
    assert_eq!(parent.updated_at.as_deref(), Some("2026-03-07T10:00:00Z"));
    assert_eq!(parent.private, Some(true));
    assert!(parent.pull_requests.is_none());
    fn child_pulls(
        details: &crate::models::IssueRelationships,
    ) -> &crate::models::SubIssuePullRequests {
        details.related_issues.as_ref().unwrap()[1]
            .pull_requests
            .as_ref()
            .unwrap()
    }
    let pulls = child_pulls(&details);
    assert_eq!(pulls.total_count, 1);
    assert_eq!(
        pulls.links[0].url,
        "https://github.com/acme/service/pull/42"
    );
    assert_eq!(pulls.links[0].state, "merged");
    let mention = &details.mentioned_in.as_ref().unwrap()[0];
    assert_eq!(mention.kind, IssueMentionKind::Pull);
    assert_eq!(mention.number, 17);
    assert_eq!(mention.url, "https://github.com/acme/other/pull/17");
    assert!(mention.draft && mention.private);
    assert_eq!(mention.referenced_at, "2026-03-08T10:00:00Z");
    assert_eq!(request_count("issue-details-requests"), 1);

    fs::write(directory.join("no-project-access"), "").unwrap();
    let partial = refresh_issue_relationships(store, full_name, 3).unwrap();
    assert_eq!(partial.unavailable, [IssueDetailSection::Projects]);
    assert_eq!(partial.milestone.as_ref().unwrap().title, "Later");
    assert_eq!(
        partial.projects.as_ref().unwrap()[0].status.as_deref(),
        Some("In Progress")
    );
    fs::remove_file(directory.join("no-project-access")).unwrap();

    fs::write(directory.join("replaced"), "").unwrap();
    if let Ok(mismatch) = refresh_issue_relationships(store, full_name, 3) {
        assert!(!mismatch.unavailable.is_empty());
    }
    fs::remove_file(directory.join("replaced")).unwrap();

    fs::write(directory.join("details-offline"), "").unwrap();
    let reopened = SettingsStore::new(directory.join(".packview"));
    let requests = request_count("issue-details-requests");
    let cached = cached_issue_details(&reopened, full_name, 3).unwrap();
    assert_eq!(cached.milestone.as_ref().unwrap().title, "Later");
    assert_eq!(
        cached.projects.as_ref().unwrap()[0].status.as_deref(),
        Some("In Progress")
    );
    assert_eq!(cached.linked_pull_requests.as_ref().unwrap()[0].number, 5);
    assert_eq!(request_count("issue-details-requests"), requests);
    fs::remove_file(directory.join("details-offline")).unwrap();
    assert_eq!(cached.mentioned_in, details.mentioned_in);
    assert_eq!(cached.reactions, details.reactions);
    assert_eq!(child_pulls(&cached).links[0].number, 42);

    fs::write(directory.join("child-links-unavailable"), "").unwrap();
    let partial = refresh_issue_relationships(&reopened, full_name, 3).unwrap();
    assert_eq!(partial.unavailable, [IssueDetailSection::RelatedIssues]);
    assert_eq!(child_pulls(&partial).links[0].number, 42);
    assert_eq!(partial.mentioned_in, details.mentioned_in);
    assert_eq!(partial.reactions, details.reactions);
    fs::remove_file(directory.join("child-links-unavailable")).unwrap();

    fs::write(directory.join("no-child-links"), "").unwrap();
    let cleared = refresh_issue_relationships(&reopened, full_name, 3).unwrap();
    assert_eq!(child_pulls(&cleared).total_count, 0);
    assert!(child_pulls(&cleared).links.is_empty());
    fs::remove_file(directory.join("no-child-links")).unwrap();

    fs::write(directory.join("no-mentions-access"), "").unwrap();
    let partial = refresh_issue_relationships(&reopened, full_name, 3).unwrap();
    assert_eq!(partial.unavailable, [IssueDetailSection::MentionedIn]);
    assert_eq!(partial.mentioned_in, details.mentioned_in);
    fs::remove_file(directory.join("no-mentions-access")).unwrap();

    fs::write(directory.join("no-mentions"), "").unwrap();
    let cleared = refresh_issue_relationships(&reopened, full_name, 3).unwrap();
    assert_eq!(cleared.mentioned_in, Some(Vec::new()));
    assert!(cleared.unavailable.is_empty());
    fs::remove_file(directory.join("no-mentions")).unwrap();
}

#[test]
fn overlaps_incremental_windows() {
    let now = OffsetDateTime::parse("2026-03-08T10:00:00Z", &Rfc3339).unwrap();
    let checkpoint = DeltaCheckpoint {
        last_started_at: Some("2026-03-08T09:45:00Z".into()),
        ..Default::default()
    };
    assert_eq!(
        since(&checkpoint, now).as_deref(),
        Some("2026-03-08T09:44:00Z")
    );
    assert_eq!(since(&DeltaCheckpoint::default(), now), None);
}

#[test]
fn pull_request_merges_keep_checks_until_the_head_changes() {
    let first_head = "a".repeat(40);
    let next_head = "b".repeat(40);
    let now = "2026-03-08T10:00:00Z";
    let entry = serde_json::json!({
        "number": 7,
        "title": "Patch",
        "state": "open",
        "url": "https://github.com/acme/demo/pull/7",
        "labels": [],
        "createdAt": now,
        "updatedAt": now,
        "draft": false
    });
    let old_data: PullRequest = serde_json::from_value(entry.clone()).unwrap();
    assert!(old_data.head_sha.is_none() && old_data.checks.is_none());
    let mut current = [old_data.clone()];
    current[0].head_sha = Some(first_head.clone());
    current[0].requested_reviewers = Some(vec!["reviewer".into()]);
    current[0].reviewers_version = Some(now.into());
    current[0].checks = Some(PullRequestCheckState {
        head_sha: Some(first_head.clone()),
        status: CheckStatus::Ready,
        checked_at: Some(now.into()),
        updated_at: now.into(),
        jobs: Vec::new(),
    });

    let previous = current.to_vec();
    current[0] = old_data.clone();
    current[0].updated_at = "2026-03-08T11:00:00Z".into();
    preserve_pull_request_metadata(&mut current, previous);
    assert_eq!(current[0].head_sha.as_deref(), Some(first_head.as_str()));
    assert!(current[0].checks.is_some());
    assert_eq!(
        current[0].requested_reviewers.as_deref(),
        Some(["reviewer".to_owned()].as_slice())
    );
    assert_eq!(current[0].reviewers_version.as_deref(), Some(now));
    assert_ne!(
        current[0].reviewers_version.as_deref(),
        Some(current[0].updated_at.as_str())
    );
    assert!(!check_attempt_is_current(
        &current[0],
        Some(&first_head),
        Some(&first_head),
        OffsetDateTime::parse(now, &Rfc3339).unwrap() - Duration::seconds(1),
    ));

    let mut new_data = old_data.clone();
    new_data.head_sha = Some(first_head.clone());
    let previous = current.to_vec();
    current[0] = new_data.clone();
    preserve_pull_request_metadata(&mut current, previous);
    assert!(current[0].checks.is_some());

    new_data.head_sha = Some(next_head.clone());
    let previous = current.to_vec();
    current[0] = new_data;
    preserve_pull_request_metadata(&mut current, previous);
    assert_eq!(current[0].head_sha.as_deref(), Some(next_head.as_str()));
    assert!(current[0].checks.is_none());
    assert!(!check_attempt_is_current(
        &current[0],
        Some(&first_head),
        Some(&first_head),
        OffsetDateTime::now_utc(),
    ));
}

#[test]
fn accepts_external_markdown_https_links_with_query_and_fragment() {
    let path = "/project/123/replay/456";
    let query = format!("filters={}&session=%2Fdemo", "a".repeat(900));
    let input = format!("https://eu.posthog.com{path}?{query}#selected-event");
    let url = markdown_web_url(&input).unwrap();
    assert_eq!(url.host_str(), Some("eu.posthog.com"));
    assert_eq!(url.path(), path);
    assert_eq!(url.query(), Some(query.as_str()));
    assert_eq!(url.fragment(), Some("selected-event"));
    assert!(markdown_web_url("HTTPS://example.com:443/").is_ok());
    assert_eq!(
        markdown_web_url("https://example.com:8443/docs")
            .unwrap()
            .port(),
        Some(8443)
    );
    assert!(github_web_url("https://github.com:8443/").is_err());
    assert!(github_web_url(&input).is_err());
}

#[test]
fn rejects_unsafe_or_ambiguous_markdown_urls() {
    for input in [
        "http://example.com/",
        "//example.com/",
        "https:/example.com/",
        "https:example.com",
        "https:///example.com/",
        "https://",
        "https://example.com:65536/",
        "https://example.com:docs/",
        "https://user:password@example.com/",
        "https://@example.com/",
        "https://example.com\\@github.com/",
        "https://exam\nple.com/",
        "https://example.com/\u{7f}",
        "javascript:alert(1)",
        "data:text/html,test",
        "file:///tmp/test",
        "mailto:person@example.com",
    ] {
        assert!(markdown_web_url(input).is_err(), "{input:?}");
    }
}
