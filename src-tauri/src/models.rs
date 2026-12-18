use serde::{Deserialize, Serialize};

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Repository {
    pub id: u64,
    pub full_name: String,
    pub description: Option<String>,
    pub url: String,
    pub private: bool,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RepositoryPage {
    pub repositories: Vec<Repository>,
    pub next_cursor: Option<String>,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub(crate) struct Label {
    pub name: String,
    pub color: Option<String>,
}

impl<'de> Deserialize<'de> for Label {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum SavedLabel {
            Named {
                name: String,
                color: Option<serde_json::Value>,
            },
            Legacy(String),
        }

        Ok(match SavedLabel::deserialize(deserializer)? {
            SavedLabel::Named { name, color } => {
                let color = match color {
                    Some(serde_json::Value::String(value))
                        if value.len() == 6
                            && value.bytes().all(|byte| byte.is_ascii_hexdigit()) =>
                    {
                        Some(value)
                    }
                    _ => None,
                };
                Self { name, color }
            }
            SavedLabel::Legacy(name) => Self { name, color: None },
        })
    }
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Issue {
    pub number: u64,
    pub title: String,
    pub body: Option<String>,
    pub state: String,
    pub url: String,
    pub author: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub author_avatar_url: Option<String>,
    pub labels: Vec<Label>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub assignees: Option<Vec<String>>,
    pub created_at: String,
    pub updated_at: String,
    pub closed_at: Option<String>,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PullRequest {
    pub number: u64,
    pub title: String,
    pub body: Option<String>,
    pub state: String,
    pub url: String,
    pub author: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub author_avatar_url: Option<String>,
    pub labels: Vec<Label>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub assignees: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub requested_reviewers: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub reviewers_version: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub closed_at: Option<String>,
    pub merged_at: Option<String>,
    pub draft: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub head_sha: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub checks: Option<PullRequestCheckState>,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CheckJob {
    pub name: String,
    pub workflow: Option<String>,
    pub state: String,
}

pub(crate) struct PullRequestChecks {
    pub number: u64,
    pub head_sha: String,
    pub jobs: Vec<CheckJob>,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum CheckStatus {
    Ready,
    NoChecks,
    Unavailable,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PullRequestCheckState {
    pub head_sha: Option<String>,
    pub status: CheckStatus,
    pub checked_at: Option<String>,
    pub updated_at: String,
    pub jobs: Vec<CheckJob>,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PullRequestCheckUpdate {
    pub number: u64,
    pub previous_head_sha: Option<String>,
    pub checks: PullRequestCheckState,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Release {
    pub id: u64,
    pub tag_name: String,
    pub name: Option<String>,
    pub body: Option<String>,
    pub url: String,
    pub author: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub author_avatar_url: Option<String>,
    pub created_at: String,
    pub published_at: Option<String>,
    pub draft: bool,
    pub prerelease: bool,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Alert {
    pub number: u64,
    pub title: String,
    pub package_name: String,
    pub ecosystem: Option<String>,
    pub vulnerable_version_range: Option<String>,
    pub first_patched_version: Option<String>,
    pub description: Option<String>,
    pub ghsa_id: Option<String>,
    pub cve_id: Option<String>,
    pub manifest_path: Option<String>,
    pub severity: String,
    pub state: String,
    pub url: String,
    pub created_at: String,
    pub updated_at: String,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IssueComment {
    pub id: u64,
    pub issue_number: u64,
    pub body: String,
    pub url: String,
    pub author: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub author_avatar_url: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PageValidator {
    pub endpoint: String,
    pub etag: Option<String>,
    pub item_count: usize,
    #[serde(default)]
    pub item_ids: Vec<u64>,
    pub next_endpoint: Option<String>,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum PullReviewKind {
    Review,
    LineComment,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PullReviewEntry {
    pub id: String,
    pub kind: PullReviewKind,
    pub author: Option<String>,
    pub author_avatar_url: Option<String>,
    pub body: String,
    pub url: String,
    pub created_at: String,
    pub updated_at: Option<String>,
    pub state: Option<String>,
    pub path: Option<String>,
    pub line: Option<u64>,
    pub reply_to_id: Option<String>,
    pub review_id: Option<String>,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PullDiscussion {
    pub comments: Vec<IssueComment>,
    pub removed_comment_ids: Vec<u64>,
    pub reviews: Vec<PullReviewEntry>,
    pub errors: Vec<String>,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SyncStatus {
    pub last_synced_at: Option<String>,
    pub error: Option<String>,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Clone, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum AlertsAvailability {
    #[default]
    Unknown,
    Enabled,
    Disabled,
    Inaccessible,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RepositorySnapshot {
    pub repository: Repository,
    pub issues: Vec<Issue>,
    pub pull_requests: Vec<PullRequest>,
    pub releases: Vec<Release>,
    pub alerts: Vec<Alert>,
    pub comments: Vec<IssueComment>,
    pub issues_status: SyncStatus,
    pub pull_requests_status: SyncStatus,
    pub releases_status: SyncStatus,
    pub alerts_status: SyncStatus,
    #[serde(default)]
    pub alerts_availability: AlertsAvailability,
    pub comments_status: SyncStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub participants_pending: Option<bool>,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Workspace {
    pub repositories: Vec<RepositorySnapshot>,
    pub cli_version: Option<String>,
    pub github_login: Option<String>,
    pub preferences: WorkspacePreferences,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct WorkspacePreferences {
    pub detail_width: Option<u32>,
    pub excluded_repositories: Vec<String>,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum PreferenceChange {
    DetailWidth {
        width: u32,
    },
    ExcludedRepository {
        #[serde(rename = "fullName")]
        full_name: String,
        excluded: bool,
    },
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RepositoryDelta {
    pub snapshot: RepositorySnapshot,
    pub removed_issue_numbers: Vec<u64>,
    pub removed_pull_request_numbers: Vec<u64>,
    pub removed_comment_ids: Vec<u64>,
    pub removed_release_ids: Vec<u64>,
    pub removed_alert_numbers: Vec<u64>,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct RateLimit {
    pub remaining: u32,
    pub limit: u32,
    pub reset: u32,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Clone, Debug, Serialize)]
pub(crate) struct RateLimits {
    pub rest: RateLimit,
    pub graphql: RateLimit,
}

pub(crate) struct ParticipantCandidate {
    pub number: u64,
    pub pull: bool,
    pub updated_at: String,
    pub assignees: bool,
    pub review_requests: bool,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ParticipantPatch {
    pub number: u64,
    pub pull: bool,
    pub updated_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub assignees: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub requested_reviewers: Option<Vec<String>>,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Debug, Serialize)]
pub(crate) struct ParticipantDelta {
    pub patches: Vec<ParticipantPatch>,
    pub pending: bool,
}
