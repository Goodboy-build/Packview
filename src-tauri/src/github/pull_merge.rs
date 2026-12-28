use std::time::Duration;

use serde::Deserialize;
use serde_json::{json, Value};

use super::{validate_repository, Cli};
use crate::models::{
    PullMergeMethod, PullMergeOptions, PullMergeRequest, PullMergeResult, Repository,
};

const OPTIONS_QUERY: &str = "query($owner: String!, $name: String!, $number: Int!) {
    viewer { login }
    repository(owner: $owner, name: $name) {
        fullDatabaseId nameWithOwner isArchived viewerPermission viewerDefaultMergeMethod
        mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed
        pullRequest(number: $number) {
            id number title baseRefName headRefOid state isDraft mergeStateStatus
            mergeQueue { id } stack { __typename } mergedAt updatedAt
        }
    }
}";

const MERGE_MUTATION: &str =
    "mutation($id: ID!, $head: GitObjectID!, $method: PullRequestMergeMethod!) {
    mergePullRequest(input: {pullRequestId: $id, expectedHeadOid: $head, mergeMethod: $method}) {
        pullRequest { id merged mergedAt updatedAt }
    }
}";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MergeRepository {
    full_database_id: Value,
    name_with_owner: String,
    is_archived: bool,
    viewer_permission: Option<String>,
    viewer_default_merge_method: String,
    merge_commit_allowed: bool,
    squash_merge_allowed: bool,
    rebase_merge_allowed: bool,
    pull_request: Option<RemotePull>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemotePull {
    id: String,
    number: i32,
    title: String,
    base_ref_name: String,
    head_ref_oid: String,
    state: String,
    is_draft: bool,
    merge_state_status: String,
    merge_queue: Option<Value>,
    stack: Option<Value>,
    merged_at: Option<String>,
    updated_at: String,
}

struct CurrentMerge {
    pull_id: String,
    options: PullMergeOptions,
    merged: Option<PullMergeResult>,
}

pub(crate) fn options(repository: &Repository, number: u64) -> Result<PullMergeOptions, String> {
    read_current(&merge_cli()?, repository, number).map(|current| current.options)
}

pub(crate) fn merge(
    repository: &Repository,
    number: u64,
    request: &PullMergeRequest,
) -> Result<PullMergeResult, String> {
    let cli = merge_cli()?;
    let current = read_current(&cli, repository, number)?;
    current.options.confirm(request)?;

    let result = cli
        .graphql::<Value>(
            MERGE_MUTATION,
            json!({
                "id": current.pull_id,
                "head": request.head_sha,
                "method": request.method.graphql_name()
            }),
        )
        .and_then(|response| confirmed_merge(&response, &current.pull_id));

    // A disconnected request can still succeed on GitHub. Verify the result without retrying the mutation.
    result.or_else(|error| {
        verify_merge(
            read_current(&cli, repository, number),
            &current.pull_id,
            &request.head_sha,
            error,
        )
    })
}

fn verify_merge(
    latest: Result<CurrentMerge, String>,
    pull_id: &str,
    head_sha: &str,
    mutation_error: String,
) -> Result<PullMergeResult, String> {
    match latest {
        Ok(current) if current.pull_id == pull_id && current.options.head_sha == head_sha => {
            current.merged.ok_or(mutation_error)
        }
        _ => Err("Packview could not confirm whether the merge succeeded. Check the pull request on GitHub before trying again.".into()),
    }
}

fn merge_cli() -> Result<Cli, String> {
    let mut cli = Cli::find()?;
    cli.set_timeout(Duration::from_secs(20));
    Ok(cli)
}

fn read_current(cli: &Cli, repository: &Repository, number: u64) -> Result<CurrentMerge, String> {
    validate_repository(&repository.full_name)?;
    let (owner, name) = repository
        .full_name
        .split_once('/')
        .expect("validated repository name");
    let number = i32::try_from(number)
        .ok()
        .filter(|number| *number > 0)
        .ok_or("Invalid GitHub pull request number.")?;
    let response: Value = cli.graphql(
        OPTIONS_QUERY,
        json!({ "owner": owner, "name": name, "number": number }),
    )?;
    if let Some(message) = graphql_error(&response) {
        return Err(message);
    }
    let login = response["data"]["viewer"]["login"]
        .as_str()
        .filter(|login| !login.is_empty())
        .ok_or("GitHub did not return an active login.")?;
    let remote: MergeRepository = serde_json::from_value(response["data"]["repository"].clone())
        .map_err(|_| "GitHub did not return information for this repository.")?;
    remote.into_current(repository, number, login)
}

impl MergeRepository {
    fn into_current(
        self,
        tracked: &Repository,
        number: i32,
        login: &str,
    ) -> Result<CurrentMerge, String> {
        let id = self
            .full_database_id
            .as_u64()
            .or_else(|| self.full_database_id.as_str()?.parse().ok());
        if id != Some(tracked.id)
            || tracked.id == 0
            || !self
                .name_with_owner
                .eq_ignore_ascii_case(&tracked.full_name)
        {
            return Err("GitHub did not confirm the tracked repository.".into());
        }
        let pull = self
            .pull_request
            .as_ref()
            .filter(|pull| {
                pull.number == number
                    && !pull.id.is_empty()
                    && !pull.head_ref_oid.is_empty()
                    && !pull.base_ref_name.is_empty()
            })
            .ok_or("GitHub did not confirm the selected pull request.")?;
        let methods: Vec<_> = [
            (self.merge_commit_allowed, PullMergeMethod::Merge),
            (self.squash_merge_allowed, PullMergeMethod::Squash),
            (self.rebase_merge_allowed, PullMergeMethod::Rebase),
        ]
        .into_iter()
        .filter_map(|(allowed, method)| allowed.then_some(method))
        .collect();
        let default_method = methods
            .iter()
            .copied()
            .find(|method| method.graphql_name() == self.viewer_default_merge_method)
            .or_else(|| methods.first().copied());
        let blocked_reason = self.blocked_reason(pull, &methods).map(str::to_owned);
        let merged = pull.merged_at.as_ref().and_then(|merged_at| {
            (pull.state == "MERGED").then(|| PullMergeResult {
                merged_at: merged_at.clone(),
                updated_at: pull.updated_at.clone(),
            })
        });
        Ok(CurrentMerge {
            pull_id: pull.id.clone(),
            options: PullMergeOptions {
                title: pull.title.clone(),
                base_branch: pull.base_ref_name.clone(),
                head_sha: pull.head_ref_oid.clone(),
                login: login.into(),
                methods,
                default_method,
                blocked_reason,
            },
            merged,
        })
    }

    fn blocked_reason(
        &self,
        pull: &RemotePull,
        methods: &[PullMergeMethod],
    ) -> Option<&'static str> {
        if !matches!(
            self.viewer_permission.as_deref(),
            Some("ADMIN" | "MAINTAIN" | "WRITE")
        ) {
            return Some("Your GitHub account needs write access to merge this pull request.");
        }
        if self.is_archived {
            return Some("This repository is archived.");
        }
        if pull.state != "OPEN" || pull.is_draft {
            return Some("This pull request must be open and ready for review.");
        }
        if pull.merge_queue.is_some() || pull.stack.is_some() {
            return Some(
                "Open this pull request in GitHub to merge it through its queue or stack.",
            );
        }
        if methods.is_empty() {
            return Some("GitHub did not return an enabled merge method for this repository.");
        }
        match pull.merge_state_status.as_str() {
            "CLEAN" | "HAS_HOOKS" | "UNSTABLE" => None,
            "DIRTY" => Some("Resolve the merge conflicts on GitHub before merging."),
            "BEHIND" => Some("Update the source branch on GitHub before merging."),
            "BLOCKED" => Some("GitHub reports that this pull request is blocked from merging."),
            _ => Some("GitHub is checking whether this pull request can merge. Try again shortly."),
        }
    }
}

impl PullMergeOptions {
    fn confirm(&self, request: &PullMergeRequest) -> Result<(), String> {
        if self.head_sha != request.head_sha
            || self.base_branch != request.base_branch
            || self.login != request.login
        {
            return Err(
                "The pull request or GitHub account changed. Refresh the merge details.".into(),
            );
        }
        if let Some(reason) = &self.blocked_reason {
            return Err(reason.clone());
        }
        if !self.methods.contains(&request.method) {
            return Err("GitHub no longer allows the selected merge method.".into());
        }
        Ok(())
    }
}

impl PullMergeMethod {
    fn graphql_name(self) -> &'static str {
        match self {
            Self::Merge => "MERGE",
            Self::Squash => "SQUASH",
            Self::Rebase => "REBASE",
        }
    }
}

fn confirmed_merge(response: &Value, id: &str) -> Result<PullMergeResult, String> {
    let pull = &response["data"]["mergePullRequest"]["pullRequest"];
    if pull["id"].as_str() == Some(id) && pull["merged"].as_bool() == Some(true) {
        if let (Some(merged_at), Some(updated_at)) =
            (pull["mergedAt"].as_str(), pull["updatedAt"].as_str())
        {
            return Ok(PullMergeResult {
                merged_at: merged_at.into(),
                updated_at: updated_at.into(),
            });
        }
    }
    Err(graphql_error(response).unwrap_or_else(|| "GitHub did not confirm the merge.".into()))
}

fn graphql_error(response: &Value) -> Option<String> {
    response["errors"].as_array()?.first()?["message"]
        .as_str()
        .map(str::to_owned)
}

#[cfg(test)]
mod tests;
