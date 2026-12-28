use super::*;

fn remote() -> MergeRepository {
    serde_json::from_value(json!({
        "fullDatabaseId": "1", "nameWithOwner": "acme/demo", "isArchived": false,
        "viewerPermission": "WRITE", "viewerDefaultMergeMethod": "SQUASH",
        "mergeCommitAllowed": true, "squashMergeAllowed": true, "rebaseMergeAllowed": false,
        "pullRequest": {
            "id": "pr-5", "number": 5, "title": "Patch", "baseRefName": "main", "headRefOid": "head",
            "state": "OPEN", "isDraft": false, "mergeStateStatus": "CLEAN",
            "mergeQueue": null, "stack": null, "mergedAt": null, "updatedAt": "2026-03-08T10:00:00Z"
        }
    })).unwrap()
}

fn options(remote: MergeRepository) -> PullMergeOptions {
    remote
        .into_current(
            &Repository {
                id: 1,
                full_name: "acme/demo".into(),
                ..Default::default()
            },
            5,
            "octocat",
        )
        .unwrap()
        .options
}

#[test]
fn exposes_repository_methods_and_revalidates_the_confirmed_target() {
    let options = options(remote());
    assert_eq!(
        options.methods,
        [PullMergeMethod::Merge, PullMergeMethod::Squash]
    );
    assert_eq!(options.default_method, Some(PullMergeMethod::Squash));
    let mut request = PullMergeRequest {
        repository_id: 1,
        base_branch: "main".into(),
        head_sha: "head".into(),
        login: "octocat".into(),
        method: PullMergeMethod::Squash,
    };
    assert!(options.confirm(&request).is_ok());
    request.head_sha = "other".into();
    assert!(options.confirm(&request).is_err());
    request.head_sha = "head".into();
    request.base_branch = "develop".into();
    assert!(options.confirm(&request).is_err());
    request.base_branch = "main".into();
    request.login = "other".into();
    assert!(options.confirm(&request).is_err());
    request.login = "octocat".into();
    request.method = PullMergeMethod::Rebase;
    assert!(options.confirm(&request).is_err());
}

#[test]
fn blocks_read_only_accounts_drafts_and_repository_merge_requirements() {
    let mut read_only = remote();
    read_only.viewer_permission = Some("READ".into());
    assert!(options(read_only).blocked_reason.is_some());

    let mut draft = remote();
    draft.pull_request.as_mut().unwrap().is_draft = true;
    assert!(options(draft).blocked_reason.is_some());

    for status in ["BLOCKED", "DIRTY", "BEHIND", "UNKNOWN"] {
        let mut blocked = remote();
        blocked.pull_request.as_mut().unwrap().merge_state_status = status.into();
        assert!(options(blocked).blocked_reason.is_some());
    }

    let mut queued = remote();
    queued.pull_request.as_mut().unwrap().merge_queue = Some(json!({"id": "queue"}));
    assert!(options(queued).blocked_reason.is_some());
}

#[test]
fn requires_an_affirmative_result_for_the_confirmed_pull_request() {
    let mut response = json!({
        "data": {"mergePullRequest": {"pullRequest": {
            "id": "pr-5", "merged": true, "mergedAt": "2026-03-08T10:00:00Z", "updatedAt": "2026-03-08T10:00:00Z"
        }}}
    });
    assert!(confirmed_merge(&response, "pr-5").is_ok());
    assert!(confirmed_merge(&response, "pr-4").is_err());
    response["data"]["mergePullRequest"]["pullRequest"]["merged"] = json!(false);
    assert!(confirmed_merge(&response, "pr-5").is_err());
}

#[test]
fn distinguishes_unverified_merges_from_rejections_and_recovered_success() {
    let current = || CurrentMerge {
        pull_id: "pr-5".into(),
        options: options(remote()),
        merged: None,
    };
    let verify = |latest| verify_merge(latest, "pr-5", "head", "merge denied".into());
    assert_eq!(verify(Ok(current())).unwrap_err(), "merge denied");

    let mut merged = current();
    merged.merged = Some(PullMergeResult {
        merged_at: "2026-03-08T10:00:00Z".into(),
        updated_at: "2026-03-08T10:00:00Z".into(),
    });
    assert!(verify(Ok(merged)).is_ok());

    let mut changed = current();
    changed.options.head_sha = "other".into();
    for latest in [Err("network timeout".into()), Ok(changed)] {
        let error = verify(latest).unwrap_err();
        assert!(error.contains("could not confirm"));
        assert!(error.contains("Check the pull request on GitHub"));
    }
}
