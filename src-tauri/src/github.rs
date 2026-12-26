pub(crate) mod batch;
pub(crate) mod ci;
pub(crate) mod discussion;
pub(crate) mod discussion_markers;
pub(crate) mod issue_links;

mod cli;
pub(crate) mod conditional;
pub(crate) mod participants;
pub(crate) mod pull_merge;
pub(crate) mod rate_limits;
mod response;

use crate::models::{Issue, IssueComment, PullRequest, Repository, RepositoryPage};

use cli::Cli;
use response::{ApiComment, ApiIssue, ApiPullRequest, ApiRepository};

pub(crate) fn download_attachment(id: &str, max_bytes: usize) -> Result<Vec<u8>, String> {
    let mut cli = Cli::find()?;
    cli.set_timeout(std::time::Duration::from_secs(30));
    cli.attachment(id, max_bytes)
}

pub(crate) fn check_cli() -> Result<String, String> {
    Cli::find()?.version()
}

pub(crate) fn active_login() -> Result<String, String> {
    #[derive(serde::Deserialize)]
    struct ActiveUser {
        login: String,
    }

    let mut cli = Cli::find()?;
    cli.set_timeout(std::time::Duration::from_secs(8));
    let user: ActiveUser = cli.get("user")?;
    if user.login.trim().is_empty() {
        return Err("GitHub did not return an active login.".into());
    }
    Ok(user.login)
}

pub(crate) fn validate_repository(full_name: &str) -> Result<(), String> {
    if let Some((owner, name)) = full_name.split_once('/') {
        let valid_owner = !owner.is_empty()
            && owner
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-');
        let valid_name = !name.is_empty()
            && !matches!(name, "." | "..")
            && name
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"-_.".contains(&byte));
        if valid_owner && valid_name {
            return Ok(());
        }
    }

    Err("Enter a GitHub repository as owner/name.".into())
}

const REPOSITORY_PAGE_SIZE: usize = 100;

pub(crate) fn list_repositories(cursor: Option<String>) -> Result<RepositoryPage, String> {
    repository_page(cursor.as_deref(), |endpoint| Cli::find()?.get(endpoint))
}

fn repository_page(
    cursor: Option<&str>,
    fetch: impl FnOnce(&str) -> Result<Vec<ApiRepository>, String>,
) -> Result<RepositoryPage, String> {
    let page = match cursor {
        None => 1,
        Some(cursor) => cursor
            .parse::<u32>()
            .ok()
            .filter(|page| *page > 0)
            .ok_or("Invalid repository page.")?,
    };
    let endpoint = format!(
        "user/repos?per_page={REPOSITORY_PAGE_SIZE}&sort=full_name&direction=asc&page={page}"
    );
    let repositories = fetch(&endpoint)?;
    let next_cursor = if repositories.len() == REPOSITORY_PAGE_SIZE {
        page.checked_add(1).map(|next| next.to_string())
    } else {
        None
    };
    Ok(RepositoryPage {
        repositories: repositories.into_iter().map(Into::into).collect(),
        next_cursor,
    })
}

pub(crate) fn get_repository(full_name: &str) -> Result<Repository, String> {
    let endpoint = repository_endpoint(full_name, "")?;
    Cli::find()?.get::<ApiRepository>(&endpoint).map(Into::into)
}

pub(crate) fn issues(full_name: &str, since: Option<&str>) -> Result<Vec<Issue>, String> {
    let endpoint = issue_endpoint(full_name, since)?;
    Ok(Cli::find()?
        .pages::<ApiIssue>(&endpoint)?
        .into_iter()
        .filter(|issue| issue.pull_request.is_none())
        .map(Into::into)
        .collect())
}

pub(crate) fn pull_requests(
    full_name: &str,
    since: Option<&str>,
) -> Result<Vec<PullRequest>, String> {
    let Some(since) = since else {
        return repo_pages::<ApiPullRequest, _>(full_name, "/pulls?state=all&per_page=100");
    };
    // The issue feed includes pull requests and supports filtering by update time.
    let endpoint = issue_endpoint(full_name, Some(since))?;
    let cli = Cli::find()?;
    cli.pages::<ApiIssue>(&endpoint)?
        .into_iter()
        .filter(|issue| issue.pull_request.is_some())
        .map(|issue| pull_request_from_issue(&cli, full_name, issue))
        .collect()
}

fn issue_endpoint(full_name: &str, since: Option<&str>) -> Result<String, String> {
    updates_endpoint(full_name, "/issues?state=all&per_page=100", since)
}

fn pull_request_from_issue(
    cli: &Cli,
    full_name: &str,
    issue: ApiIssue,
) -> Result<PullRequest, String> {
    issue.into_pull_request().or_else(|number| {
        let endpoint = repository_endpoint(full_name, &format!("/pulls/{number}"))?;
        cli.get::<ApiPullRequest>(&endpoint).map(Into::into)
    })
}

pub(crate) fn comment_issue(
    full_name: &str,
    number: u64,
    body: &str,
) -> Result<IssueComment, String> {
    if number == 0 || body.trim().is_empty() {
        return Err("An issue number and comment body are required.".into());
    }
    let endpoint = repository_endpoint(full_name, &format!("/issues/{number}/comments"))?;
    let payload = serde_json::to_vec(&serde_json::json!({ "body": body }))
        .map_err(|_| "Could not encode the issue comment.")?;
    let response = Cli::find()?.post::<ApiComment>(&endpoint, payload)?;
    IssueComment::try_from(response).map_err(|error| cli::unconfirmed_comment(&error))
}

fn repository_endpoint(full_name: &str, suffix: &str) -> Result<String, String> {
    validate_repository(full_name)?;
    Ok(format!("repos/{full_name}{suffix}"))
}

fn updates_endpoint(full_name: &str, suffix: &str, since: Option<&str>) -> Result<String, String> {
    use time::{format_description::well_known::Rfc3339, OffsetDateTime, UtcOffset};

    let mut endpoint = repository_endpoint(full_name, suffix)?;
    if let Some(since) = since {
        let since = OffsetDateTime::parse(since, &Rfc3339)
            .map_err(|_| "Invalid GitHub sync timestamp.")?
            .to_offset(UtcOffset::UTC)
            .replace_nanosecond(0)
            .map_err(|_| "Invalid GitHub sync timestamp.")?
            .format(&Rfc3339)
            .map_err(|_| "Invalid GitHub sync timestamp.")?
            .replace(':', "%3A");
        endpoint.push_str("&sort=updated&direction=desc&since=");
        endpoint.push_str(&since);
    }
    Ok(endpoint)
}

fn repo_pages<T: serde::de::DeserializeOwned + Into<U> + Send + 'static, U>(
    full_name: &str,
    suffix: &str,
) -> Result<Vec<U>, String> {
    let endpoint = repository_endpoint(full_name, suffix)?;
    Ok(Cli::find()?
        .pages::<T>(&endpoint)?
        .into_iter()
        .map(Into::into)
        .collect())
}

#[cfg(test)]
mod tests;
