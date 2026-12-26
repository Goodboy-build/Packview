use std::time::Duration;

use serde::{de::DeserializeOwned, Deserialize};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};

use super::{
    repository_endpoint,
    response::{author_fields, ApiComment, ApiReactions, ApiRepository, User},
    Cli,
};
use crate::models::{IssueComment, PullReviewEntry, PullReviewKind, Repository};

pub(crate) fn comments(full_name: &str, number: u64) -> Result<Vec<IssueComment>, String> {
    load_comments(full_name, number, pages)
}

pub(crate) fn reviews(full_name: &str, number: u64) -> Result<Vec<PullReviewEntry>, String> {
    load_reviews(full_name, number, pages)
}

pub(crate) fn review_comments(
    full_name: &str,
    number: u64,
) -> Result<Vec<PullReviewEntry>, String> {
    load_review_comments(full_name, number, pages)
}

pub(crate) fn repository(full_name: &str) -> Result<Repository, String> {
    let endpoint = repository_endpoint(full_name, "")?;
    cli()?.get::<ApiRepository>(&endpoint).map(Into::into)
}

fn pages<T: DeserializeOwned + Send + 'static>(endpoint: &str) -> Result<Vec<T>, String> {
    cli()?.pages(endpoint)
}

fn cli() -> Result<Cli, String> {
    let mut cli = Cli::find()?;
    cli.set_timeout(Duration::from_secs(15));
    Ok(cli)
}

fn load_comments(
    full_name: &str,
    number: u64,
    fetch: impl FnOnce(&str) -> Result<Vec<ApiComment>, String>,
) -> Result<Vec<IssueComment>, String> {
    if number == 0 {
        return Err("A pull request number is required.".into());
    }
    let endpoint = repository_endpoint(
        full_name,
        &format!("/issues/{number}/comments?per_page=100"),
    )?;
    let issue_url = format!("https://api.github.com/repos/{full_name}/issues/{number}");
    fetch(&endpoint)?
        .into_iter()
        .map(|comment| {
            if !comment.issue_url().eq_ignore_ascii_case(&issue_url) {
                return Err("GitHub returned a comment for a different conversation.".into());
            }
            comment.try_into()
        })
        .collect()
}

#[derive(Deserialize)]
struct ApiReview {
    id: u64,
    user: Option<User>,
    body: Option<String>,
    state: String,
    submitted_at: Option<String>,
    html_url: String,
    pull_request_url: String,
}

#[derive(Deserialize)]
struct ApiReviewComment {
    id: u64,
    user: Option<User>,
    body: String,
    created_at: String,
    updated_at: String,
    html_url: String,
    pull_request_url: String,
    path: String,
    line: Option<u64>,
    original_line: Option<u64>,
    in_reply_to_id: Option<u64>,
    pull_request_review_id: Option<u64>,
    reactions: Option<ApiReactions>,
}

fn load_reviews(
    full_name: &str,
    number: u64,
    fetch: impl FnOnce(&str) -> Result<Vec<ApiReview>, String>,
) -> Result<Vec<PullReviewEntry>, String> {
    let endpoint = review_endpoint(full_name, number, "reviews")?;
    fetch(&endpoint)?
        .into_iter()
        .filter(|review| !review.state.eq_ignore_ascii_case("PENDING"))
        .map(|review| {
            validate_review_source(
                full_name,
                number,
                review.id,
                &review.pull_request_url,
                &review.html_url,
            )?;
            let submitted_at = review
                .submitted_at
                .ok_or("GitHub omitted the review submission time.")?;
            validate_time(&submitted_at)?;
            if review.state.trim().is_empty() {
                return Err("GitHub returned a review without a state.".into());
            }
            let (author, author_avatar_url) = author_fields(review.user);
            Ok(PullReviewEntry {
                id: format!("review:{}", review.id),
                kind: PullReviewKind::Review,
                author,
                author_avatar_url,
                body: review.body.unwrap_or_default(),
                state: Some(review.state),
                created_at: submitted_at,
                updated_at: None,
                path: None,
                line: None,
                reply_to_id: None,
                review_id: None,
                url: review.html_url,
                reactions: None,
            })
        })
        .collect()
}

fn load_review_comments(
    full_name: &str,
    number: u64,
    fetch: impl FnOnce(&str) -> Result<Vec<ApiReviewComment>, String>,
) -> Result<Vec<PullReviewEntry>, String> {
    let endpoint = review_endpoint(full_name, number, "comments")?;
    fetch(&endpoint)?
        .into_iter()
        .map(|comment| {
            validate_review_source(
                full_name,
                number,
                comment.id,
                &comment.pull_request_url,
                &comment.html_url,
            )?;
            validate_time(&comment.created_at)?;
            validate_time(&comment.updated_at)?;
            if comment.path.is_empty() {
                return Err("GitHub returned a review comment without a file path.".into());
            }
            let (author, author_avatar_url) = author_fields(comment.user);
            Ok(PullReviewEntry {
                id: format!("review-comment:{}", comment.id),
                kind: PullReviewKind::LineComment,
                author,
                author_avatar_url,
                body: comment.body,
                created_at: comment.created_at,
                updated_at: Some(comment.updated_at),
                url: comment.html_url,
                state: None,
                path: Some(comment.path),
                line: comment.line.or(comment.original_line),
                reply_to_id: comment
                    .in_reply_to_id
                    .map(|id| format!("review-comment:{id}")),
                review_id: comment
                    .pull_request_review_id
                    .map(|id| format!("review:{id}")),
                reactions: comment.reactions.and_then(ApiReactions::into_reactions),
            })
        })
        .collect()
}

fn review_endpoint(full_name: &str, number: u64, source: &str) -> Result<String, String> {
    if number == 0 {
        return Err("A pull request number is required.".into());
    }
    repository_endpoint(full_name, &format!("/pulls/{number}/{source}?per_page=100"))
}

fn validate_review_source(
    full_name: &str,
    number: u64,
    id: u64,
    api_url: &str,
    web_url: &str,
) -> Result<(), String> {
    let expected_api = format!("https://api.github.com/repos/{full_name}/pulls/{number}");
    let expected_web = format!("https://github.com/{full_name}/pull/{number}");
    let web_path = web_url.split_once('#').map_or(web_url, |(path, _)| path);
    if id == 0
        || !api_url.eq_ignore_ascii_case(&expected_api)
        || !web_path.eq_ignore_ascii_case(&expected_web)
    {
        return Err("GitHub returned review data for a different conversation.".into());
    }
    Ok(())
}

fn validate_time(timestamp: &str) -> Result<(), String> {
    OffsetDateTime::parse(timestamp, &Rfc3339)
        .map(|_| ())
        .map_err(|_| "GitHub returned an invalid review timestamp.".into())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn comment(id: u64, issue_url: &str) -> ApiComment {
        serde_json::from_value(json!({
            "id": id, "issue_url": issue_url,
            "html_url": "https://github.com/acme/demo/pull/42#issuecomment-1",
            "body": "Hello", "created_at": "2026-01-01T00:00:00Z",
            "updated_at": "2026-01-01T00:00:00Z"
        }))
        .unwrap()
    }

    #[test]
    fn reads_only_the_requested_conversation() {
        let items = load_comments("acme/demo", 42, |endpoint| {
            assert_eq!(endpoint, "repos/acme/demo/issues/42/comments?per_page=100");
            Ok(vec![
                comment(1, "https://api.github.com/repos/Acme/Demo/issues/42"),
                comment(2, "https://api.github.com/repos/acme/demo/issues/42"),
            ])
        })
        .unwrap();
        assert_eq!(items.len(), 2);
        assert!(items.iter().all(|item| item.issue_number == 42));
    }

    #[test]
    fn rejects_invalid_request_and_foreign_comments() {
        for (name, number) in [("acme/demo", 0), ("acme/demo?x", 42)] {
            assert!(load_comments(name, number, |_| panic!("invalid request")).is_err());
        }
        for issue_url in [
            "https://api.github.com/repos/acme/demo/issues/43",
            "https://api.github.com/repos/acme/other/issues/42",
            "https://example.com/repos/acme/demo/issues/42",
        ] {
            assert!(load_comments("acme/demo", 42, |_| Ok(vec![comment(1, issue_url)])).is_err());
        }
    }
    #[test]
    fn keeps_submitted_reviews_and_excludes_pending_reviews() {
        let submitted = json!({
            "id": 80, "user": {"login": "reviewer", "avatar_url": "https://avatars.githubusercontent.com/u/2"},
            "body": "Please revise", "state": "CHANGES_REQUESTED",
            "submitted_at": "2026-01-01T04:05:06Z",
            "pull_request_url": "https://api.github.com/repos/Acme/Demo/pulls/42",
            "html_url": "https://github.com/acme/demo/pull/42#pullrequestreview-80"
        });
        let mut pending = submitted.clone();
        pending["state"] = json!("PENDING");
        pending["submitted_at"] = serde_json::Value::Null;
        let entries = load_reviews("acme/demo", 42, |endpoint| {
            assert_eq!(endpoint, "repos/acme/demo/pulls/42/reviews?per_page=100");
            Ok(serde_json::from_value(json!([submitted, pending])).unwrap())
        })
        .unwrap();
        assert_eq!(entries.len(), 1);
        assert!(matches!(entries[0].kind, PullReviewKind::Review));
        assert_eq!(entries[0].id, "review:80");
        assert_eq!(entries[0].body, "Please revise");
        assert_eq!(entries[0].author.as_deref(), Some("reviewer"));
        assert!(entries[0].author_avatar_url.is_some());
        assert_eq!(entries[0].state.as_deref(), Some("CHANGES_REQUESTED"));
    }

    #[test]
    fn retains_line_metadata_and_rejects_mismatched_review_links() {
        let valid = json!({
            "id": 100, "body": "Discussion",
            "created_at": "2026-01-01T04:05:06Z",
            "updated_at": "2026-01-02T04:05:06Z",
            "pull_request_url": "https://api.github.com/repos/acme/demo/pulls/42",
            "html_url": "https://github.com/acme/demo/pull/42#discussion_r100",
            "path": "src/lib.rs", "line": null, "original_line": 8,
            "in_reply_to_id": 95, "pull_request_review_id": 80
        });
        let load = |value| {
            load_review_comments("acme/demo", 42, |endpoint| {
                assert_eq!(endpoint, "repos/acme/demo/pulls/42/comments?per_page=100");
                Ok(vec![serde_json::from_value(value).unwrap()])
            })
        };
        let entries = load(valid.clone()).unwrap();
        let entry = &entries[0];
        assert!(matches!(entry.kind, PullReviewKind::LineComment));
        assert_eq!(entry.id, "review-comment:100");
        assert_eq!(entry.path.as_deref(), Some("src/lib.rs"));
        assert_eq!(entry.line, Some(8));
        assert_eq!(entry.reply_to_id.as_deref(), Some("review-comment:95"));
        assert_eq!(entry.review_id.as_deref(), Some("review:80"));

        for (field, invalid) in [
            (
                "pull_request_url",
                "https://api.github.com/repos/acme/other/pulls/42",
            ),
            (
                "html_url",
                "https://github.com/acme/demo/pull/420#discussion_r100",
            ),
            ("updated_at", "invalid"),
            ("path", ""),
        ] {
            let mut item = valid.clone();
            item[field] = json!(invalid);
            assert!(load(item).is_err(), "{field}");
        }
    }
}
