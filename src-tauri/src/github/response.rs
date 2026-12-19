use crate::models::{
    Alert, Issue, IssueComment, IssueMilestone, Label, PullRequest, Release, Repository,
};
use serde::Deserialize;

#[derive(Deserialize)]
pub(super) struct ApiRepository {
    id: u64,
    full_name: String,
    description: Option<String>,
    html_url: String,
    private: bool,
    owner: Option<ApiOwner>,
}

#[derive(Deserialize)]
struct ApiOwner {
    #[serde(rename = "type")]
    kind: Option<String>,
}

pub(super) fn owner_type(kind: &str) -> Option<String> {
    matches!(kind, "User" | "Organization").then(|| kind.to_owned())
}

impl From<ApiRepository> for Repository {
    fn from(repo: ApiRepository) -> Self {
        Self {
            id: repo.id,
            full_name: repo.full_name,
            description: repo.description,
            url: repo.html_url,
            private: repo.private,
            owner_type: repo
                .owner
                .and_then(|owner| owner.kind)
                .as_deref()
                .and_then(owner_type),
        }
    }
}

#[derive(Deserialize)]
pub(super) struct User {
    login: String,
    avatar_url: Option<String>,
}

pub(super) fn author_fields(user: Option<User>) -> (Option<String>, Option<String>) {
    user.map(|user| (Some(user.login), user.avatar_url))
        .unwrap_or_default()
}

fn logins(users: Option<Vec<User>>) -> Option<Vec<String>> {
    users.map(|users| users.into_iter().map(|user| user.login).collect())
}

#[derive(Deserialize)]
struct Conversation {
    number: u64,
    title: String,
    body: Option<String>,
    state: String,
    html_url: String,
    user: Option<User>,
    assignees: Option<Vec<User>>,
    labels: Vec<Label>,
    created_at: String,
    updated_at: String,
    closed_at: Option<String>,
    milestone: Option<ApiMilestone>,
}

#[derive(Deserialize)]
struct ApiMilestone {
    title: String,
    html_url: String,
    state: String,
    due_on: Option<String>,
}

impl From<ApiMilestone> for IssueMilestone {
    fn from(milestone: ApiMilestone) -> Self {
        Self {
            title: milestone.title,
            url: milestone.html_url,
            state: milestone.state,
            due_on: milestone.due_on,
        }
    }
}

#[derive(Deserialize)]
pub(super) struct ApiIssue {
    #[serde(flatten)]
    conversation: Conversation,
    pub(super) pull_request: Option<PullRequestLink>,
    draft: Option<bool>,
}

#[derive(Deserialize)]
pub(super) struct PullRequestLink {
    // The issue response may omit this field. A JSON null means it is unmerged.
    #[serde(default, deserialize_with = "present_merged_at")]
    merged_at: Option<Option<String>>,
}

fn present_merged_at<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<Option<String>>, D::Error> {
    Option::<String>::deserialize(deserializer).map(Some)
}

impl ApiIssue {
    pub(super) fn into_pull_request(self) -> Result<PullRequest, u64> {
        let number = self.conversation.number;
        let draft = self.draft.ok_or(number)?;
        let merged_at = self
            .pull_request
            .and_then(|link| link.merged_at)
            .ok_or(number)?;
        Ok(ApiPullRequest {
            conversation: self.conversation,
            merged_at,
            draft,
            head: None,
            requested_reviewers: None,
        }
        .into())
    }
}

impl From<ApiIssue> for Issue {
    fn from(issue: ApiIssue) -> Self {
        let issue = issue.conversation;
        let (author, author_avatar_url) = author_fields(issue.user);
        Self {
            number: issue.number,
            title: issue.title,
            body: issue.body,
            state: issue.state,
            url: issue.html_url,
            author,
            author_avatar_url,
            labels: issue.labels,
            assignees: logins(issue.assignees),
            milestone: issue.milestone.map(Into::into),
            created_at: issue.created_at,
            updated_at: issue.updated_at,
            closed_at: issue.closed_at,
        }
    }
}

#[derive(Deserialize)]
pub(super) struct ApiPullRequest {
    #[serde(flatten)]
    conversation: Conversation,
    merged_at: Option<String>,
    draft: bool,
    head: Option<PullRequestHead>,
    requested_reviewers: Option<Vec<User>>,
}

#[derive(Deserialize)]
struct PullRequestHead {
    sha: String,
}

impl From<ApiPullRequest> for PullRequest {
    fn from(pr: ApiPullRequest) -> Self {
        let conversation = pr.conversation;
        let (author, author_avatar_url) = author_fields(conversation.user);
        let requested_reviewers = if conversation.state == "closed" {
            Some(Vec::new())
        } else {
            logins(pr.requested_reviewers)
        };
        let reviewers_version = requested_reviewers
            .as_ref()
            .map(|_| conversation.updated_at.clone());
        Self {
            number: conversation.number,
            title: conversation.title,
            body: conversation.body,
            state: conversation.state,
            url: conversation.html_url,
            author,
            author_avatar_url,
            labels: conversation.labels,
            assignees: logins(conversation.assignees),
            requested_reviewers,
            reviewers_version,
            created_at: conversation.created_at,
            updated_at: conversation.updated_at,
            closed_at: conversation.closed_at,
            merged_at: pr.merged_at,
            draft: pr.draft,
            head_sha: pr.head.map(|head| head.sha),
            checks: None,
        }
    }
}

#[derive(Deserialize)]
pub(super) struct ApiRelease {
    id: u64,
    tag_name: String,
    name: Option<String>,
    body: Option<String>,
    html_url: String,
    author: Option<User>,
    created_at: String,
    published_at: Option<String>,
    draft: bool,
    prerelease: bool,
}

impl From<ApiRelease> for Release {
    fn from(release: ApiRelease) -> Self {
        let (author, author_avatar_url) = author_fields(release.author);
        Self {
            id: release.id,
            tag_name: release.tag_name,
            name: release.name,
            body: release.body,
            url: release.html_url,
            author,
            author_avatar_url,
            created_at: release.created_at,
            published_at: release.published_at,
            draft: release.draft,
            prerelease: release.prerelease,
        }
    }
}

#[derive(Deserialize)]
struct Package {
    name: String,
    ecosystem: Option<String>,
}

#[derive(Deserialize)]
struct Dependency {
    package: Package,
    manifest_path: Option<String>,
}

#[derive(Deserialize)]
struct Advisory {
    summary: String,
    description: Option<String>,
    ghsa_id: Option<String>,
    cve_id: Option<String>,
}

#[derive(Deserialize)]
struct Vulnerability {
    severity: String,
    vulnerable_version_range: Option<String>,
    first_patched_version: Option<PatchedVersion>,
}

#[derive(Deserialize)]
struct PatchedVersion {
    identifier: String,
}

#[derive(Deserialize)]
pub(super) struct ApiAlert {
    number: u64,
    state: String,
    html_url: String,
    created_at: String,
    updated_at: String,
    dependency: Dependency,
    security_advisory: Advisory,
    security_vulnerability: Vulnerability,
}

impl From<ApiAlert> for Alert {
    fn from(alert: ApiAlert) -> Self {
        Self {
            number: alert.number,
            title: alert.security_advisory.summary,
            package_name: alert.dependency.package.name,
            ecosystem: alert.dependency.package.ecosystem,
            vulnerable_version_range: alert.security_vulnerability.vulnerable_version_range,
            first_patched_version: alert
                .security_vulnerability
                .first_patched_version
                .map(|version| version.identifier),
            description: alert.security_advisory.description,
            ghsa_id: alert.security_advisory.ghsa_id,
            cve_id: alert.security_advisory.cve_id,
            manifest_path: alert.dependency.manifest_path,
            severity: alert.security_vulnerability.severity,
            state: alert.state,
            url: alert.html_url,
            created_at: alert.created_at,
            updated_at: alert.updated_at,
        }
    }
}

#[derive(Deserialize)]
pub(super) struct ApiComment {
    id: u64,
    issue_url: String,
    body: String,
    html_url: String,
    user: Option<User>,
    created_at: String,
    updated_at: String,
}

impl ApiComment {
    pub(super) fn issue_url(&self) -> &str {
        &self.issue_url
    }
}

impl TryFrom<ApiComment> for IssueComment {
    type Error = String;

    fn try_from(comment: ApiComment) -> Result<Self, Self::Error> {
        let issue_number = comment
            .issue_url
            .rsplit_once("/issues/")
            .and_then(|(_, number)| number.parse().ok())
            .filter(|number| *number > 0)
            .ok_or("GitHub returned a comment without a valid issue number.")?;
        let (author, author_avatar_url) = author_fields(comment.user);
        Ok(Self {
            id: comment.id,
            issue_number,
            body: comment.body,
            url: comment.html_url,
            author,
            author_avatar_url,
            created_at: comment.created_at,
            updated_at: comment.updated_at,
        })
    }
}
