use super::{response::ApiAlert, *};
use crate::models::Alert;

#[test]
fn rejects_repository_names_that_could_change_the_request_path() {
    for name in [
        "",
        "-f",
        "https://github.com/acme/test",
        "acme/.",
        "acme/..",
        "../test",
        "acme/a/b",
        "acme/a?state=open",
        "acme/a%2fb",
        "acme/{repo}",
    ] {
        assert!(validate_repository(name).is_err(), "{name}");
    }
    assert!(validate_repository("Acme-Team/.github").is_ok());
    assert!(validate_repository("Acme-Team/foo_bar.v2").is_ok());
}

#[test]
fn distinguishes_issues_from_pull_requests_in_the_issues_response() {
    let mut entry = serde_json::json!({
        "number": 7,
        "title": "Title",
        "body": "Body",
        "state": "open",
        "html_url": "https://github.com/acme/demo/issues/7",
        "user": null,
        "assignees": [{"login": "person-a"}],
        "labels": [
            {"name": "bug", "color": "aB123f"},
            {"name": "missing"},
            {"name": "invalid", "color": "#ab123f"},
            {"name": "number", "color": 123456}
        ],
        "created_at": "2026-01-01T00:00:00Z",
        "updated_at": "2026-01-02T00:00:00Z",
        "closed_at": null
    });
    let issue: ApiIssue = serde_json::from_value(entry.clone()).unwrap();
    assert!(issue.pull_request.is_none());
    let issue = Issue::from(issue);
    let labels: Vec<_> = issue
        .labels
        .iter()
        .map(|label| (label.name.as_str(), label.color.as_deref()))
        .collect();
    assert_eq!(
        labels,
        [
            ("bug", Some("aB123f")),
            ("missing", None),
            ("invalid", None),
            ("number", None)
        ]
    );
    assert_eq!(issue.author, None);
    assert_eq!(
        issue.assignees.as_deref(),
        Some(["person-a".to_owned()].as_slice())
    );

    entry["pull_request"] =
        serde_json::json!({"url": "https://api.github.com/repos/acme/demo/pulls/7"});
    let issue: ApiIssue = serde_json::from_value(entry.clone()).unwrap();
    assert!(issue.pull_request.is_some());

    entry["draft"] = serde_json::json!(false);
    entry["requested_reviewers"] = serde_json::json!([{"login": "person-b"}]);
    entry["user"] = serde_json::json!({
        "login": "automation[bot]",
        "avatar_url": "https://avatars.githubusercontent.com/in/123?v=4"
    });
    let pull_request = PullRequest::from(serde_json::from_value::<ApiPullRequest>(entry).unwrap());
    assert_eq!(pull_request.labels, Issue::from(issue).labels);
    assert_eq!(pull_request.author.as_deref(), Some("automation[bot]"));
    assert_eq!(
        pull_request.requested_reviewers.as_deref(),
        Some(["person-b".to_owned()].as_slice())
    );
    assert_eq!(
        pull_request.reviewers_version.as_deref(),
        Some(pull_request.updated_at.as_str())
    );
    assert_eq!(
        pull_request.author_avatar_url.as_deref(),
        Some("https://avatars.githubusercontent.com/in/123?v=4")
    );
}

#[test]
fn parses_alerts_with_package_and_vulnerability_details() {
    let alert: ApiAlert = serde_json::from_value(serde_json::json!({
        "number": 1,
        "state": "open",
        "html_url": "https://github.com/acme/demo/security/dependabot/1",
        "created_at": "2026-01-01T00:00:00Z",
        "updated_at": "2026-01-02T00:00:00Z",
        "dependency": {"package": {"name": "example", "ecosystem": "npm"}, "manifest_path": "package-lock.json"},
        "security_advisory": {"summary": "Advisory", "severity": "critical", "description": "## Impact", "ghsa_id": "GHSA-abcd-efgh-ijkl", "cve_id": "CVE-2026-1234"},
        "security_vulnerability": {"severity": "high", "vulnerable_version_range": "< 2.0.0", "first_patched_version": {"identifier": "2.0.0"}}
    }))
    .unwrap();
    let alert = Alert::from(alert);
    assert_eq!(alert.title, "Advisory");
    assert_eq!(alert.package_name, "example");
    assert_eq!(alert.severity, "high");
    assert_eq!(alert.ecosystem.as_deref(), Some("npm"));
    assert_eq!(alert.vulnerable_version_range.as_deref(), Some("< 2.0.0"));
    assert_eq!(alert.first_patched_version.as_deref(), Some("2.0.0"));
    assert_eq!(alert.description.as_deref(), Some("## Impact"));
    assert_eq!(alert.ghsa_id.as_deref(), Some("GHSA-abcd-efgh-ijkl"));
    assert_eq!(alert.cve_id.as_deref(), Some("CVE-2026-1234"));
    assert_eq!(alert.manifest_path.as_deref(), Some("package-lock.json"));
}

#[test]
fn retains_github_repository_identity() {
    let repository: ApiRepository = serde_json::from_value(serde_json::json!({
        "id": 1234,
        "full_name": "Acme/Example",
        "description": null,
        "html_url": "https://github.com/Acme/Example",
        "private": true
    }))
    .unwrap();
    let repository = Repository::from(repository);
    assert_eq!(repository.id, 1234);
    assert_eq!(repository.full_name, "Acme/Example");
}

#[test]
fn repository_picker_fetches_a_single_page_and_stops_at_the_end() {
    fn repositories(count: usize) -> Vec<ApiRepository> {
        (0..count)
            .map(|index| {
                serde_json::from_value(serde_json::json!({
                    "id": index + 1,
                    "full_name": format!("Acme/Example-{index}"),
                    "description": null,
                    "html_url": format!("https://github.com/Acme/Example-{index}"),
                    "private": false
                }))
                .unwrap()
            })
            .collect()
    }

    let first = repository_page(None, |endpoint| {
        assert_eq!(
            endpoint,
            "user/repos?per_page=100&sort=full_name&direction=asc&page=1"
        );
        Ok(repositories(100))
    })
    .unwrap();
    assert_eq!(first.repositories.len(), 100);
    assert_eq!(first.next_cursor.as_deref(), Some("2"));

    let last = repository_page(first.next_cursor.as_deref(), |endpoint| {
        assert_eq!(
            endpoint,
            "user/repos?per_page=100&sort=full_name&direction=asc&page=2"
        );
        Ok(repositories(1))
    })
    .unwrap();
    assert_eq!(last.repositories.len(), 1);
    assert_eq!(last.next_cursor, None);

    let empty = repository_page(Some("3"), |_| Ok(vec![])).unwrap();
    assert!(empty.repositories.is_empty());
    assert_eq!(empty.next_cursor, None);
}

#[test]
fn repository_picker_rejects_invalid_page_cursors_before_fetching() {
    for cursor in ["", "0", "-1", "1&sort=pushed", "4294967296"] {
        assert!(repository_page(Some(cursor), |_| panic!("unexpected fetch")).is_err());
    }
}

#[test]
fn normalizes_and_safely_encodes_the_sync_cutoff() {
    assert_eq!(
        updates_endpoint(
            "Acme/Example",
            "/issues?state=all&per_page=100",
            Some("2026-01-01T10:30:45.1234+02:00"),
        )
        .unwrap(),
        "repos/Acme/Example/issues?state=all&per_page=100&sort=updated&direction=desc&since=2026-01-01T08%3A30%3A45Z"
    );
    assert_eq!(
        updates_endpoint("Acme/Example", "/issues/comments?per_page=100", None).unwrap(),
        "repos/Acme/Example/issues/comments?per_page=100"
    );
    assert!(updates_endpoint(
        "Acme/Example",
        "/issues/comments?per_page=100",
        Some("2026-01-01T00:00:00Z&per_page=1"),
    )
    .is_err());
}
