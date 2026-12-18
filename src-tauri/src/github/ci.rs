use std::collections::{BTreeSet, HashMap, HashSet};
use std::fmt::Write as _;

use serde::Deserialize;
use serde_json::{json, Value};

use super::{validate_repository, Cli};
use crate::models::{CheckJob, PullRequestChecks};

const BATCH_SIZE: usize = 20;
const MAX_CONTEXT_PAGES: usize = 50;
const UNAVAILABLE: &str = "GitHub did not return checks for the requested pull requests.";

pub(crate) fn checks(
    full_name: &str,
    repository_id: u64,
    numbers: &[u64],
) -> Result<Vec<PullRequestChecks>, String> {
    validate_repository(full_name)?;
    let numbers: Vec<_> = numbers
        .iter()
        .copied()
        .filter(|number| (1..=i32::MAX as u64).contains(number))
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    if numbers.is_empty() {
        return Ok(Vec::new());
    }

    let cli = Cli::find()?;
    let (owner, name) = full_name
        .split_once('/')
        .expect("validated repository name");
    let fetch = |numbers: &[u64], cursor: Option<&str>| {
        let (query, variables) = build_query(owner, name, numbers, cursor);
        let response = cli.graphql::<Response>(&query, variables)?;
        response.repository(full_name, repository_id)
    };
    read_checks(&numbers, fetch)
}

fn build_query(owner: &str, name: &str, numbers: &[u64], cursor: Option<&str>) -> (String, Value) {
    let mut query = String::from(
        "query($owner: String!, $name: String!, $after: String) {
            repository(owner: $owner, name: $name) {
                databaseId: fullDatabaseId nameWithOwner",
    );
    for number in numbers {
        write!(
            query,
            " pr{number}: pullRequest(number: {number}) {{
                number headRefOid
                commits(last: 1) {{ nodes {{ commit {{
                    oid statusCheckRollup {{ contexts(first: 100, after: $after) {{
                        nodes {{
                            __typename
                            ... on CheckRun {{ id name status conclusion checkSuite {{
                                workflowRun {{ workflow {{ name }} }}
                            }} }}
                            ... on StatusContext {{ id context state }}
                        }}
                        pageInfo {{ hasNextPage endCursor }}
                    }} }}
                }} }} }}
            }}"
        )
        .expect("writing to a String");
    }
    query.push_str("}}");
    (
        query,
        json!({ "owner": owner, "name": name, "after": cursor }),
    )
}

fn read_checks(
    numbers: &[u64],
    mut fetch: impl FnMut(&[u64], Option<&str>) -> Result<RepositoryResponse, String>,
) -> Result<Vec<PullRequestChecks>, String> {
    let mut results = Vec::new();
    let mut last_error = None;
    for batch in numbers.chunks(BATCH_SIZE) {
        let repository = match fetch(batch, None) {
            Ok(repository) => repository,
            Err(error) => {
                last_error = Some(error);
                continue;
            }
        };
        for &number in batch {
            let Some(first_page) = repository.pull_request(number) else {
                continue;
            };
            match collect_checks(number, first_page, &mut fetch) {
                Ok(checks) => results.push(checks),
                Err(error) => last_error = Some(error),
            }
        }
    }
    if results.is_empty() {
        return Err(last_error.unwrap_or_else(|| UNAVAILABLE.to_owned()));
    }
    Ok(results)
}

fn collect_checks(
    number: u64,
    first_page: PullResponse,
    mut fetch: impl FnMut(&[u64], Option<&str>) -> Result<RepositoryResponse, String>,
) -> Result<PullRequestChecks, String> {
    let mut jobs = Vec::new();
    let mut seen_jobs = HashSet::new();
    let mut seen_cursors = HashSet::new();
    let mut page = first_page;
    let head_sha = page.head_ref_oid.clone();
    if head_sha.is_empty() {
        return Err(UNAVAILABLE.into());
    }
    loop {
        let [Some(node)] = page.commits.nodes.as_mut_slice() else {
            return Err(UNAVAILABLE.into());
        };
        if page.head_ref_oid != head_sha || node.commit.oid != head_sha {
            return Err(UNAVAILABLE.into());
        }
        let Some(rollup) = node.commit.status_check_rollup.take() else {
            if seen_cursors.is_empty() {
                return Ok(PullRequestChecks {
                    number,
                    head_sha,
                    jobs,
                });
            }
            return Err(UNAVAILABLE.into());
        };
        for check in rollup.contexts.nodes {
            let (id, job) = check.ok_or(UNAVAILABLE)?.into_job();
            if seen_jobs.insert(id) {
                jobs.push(job);
            }
        }
        let page_info = rollup.contexts.page_info;
        if !page_info.has_next_page {
            return Ok(PullRequestChecks {
                number,
                head_sha,
                jobs,
            });
        }
        let cursor = page_info
            .end_cursor
            .filter(|cursor| !cursor.is_empty())
            .ok_or(UNAVAILABLE)?;
        if !seen_cursors.insert(cursor.clone()) || seen_cursors.len() >= MAX_CONTEXT_PAGES {
            return Err(UNAVAILABLE.into());
        }
        page = fetch(&[number], Some(&cursor))?
            .pull_request(number)
            .ok_or(UNAVAILABLE)?;
    }
}

#[derive(Deserialize)]
struct Response {
    data: Option<ResponseData>,
    #[serde(default)]
    errors: Vec<GraphqlError>,
}

#[derive(Deserialize)]
struct GraphqlError {
    path: Option<Vec<Value>>,
}

#[derive(Deserialize)]
struct ResponseData {
    repository: Option<RepositoryResponse>,
}

impl Response {
    fn repository(self, full_name: &str, repository_id: u64) -> Result<RepositoryResponse, String> {
        let mut repository = self
            .data
            .and_then(|data| data.repository)
            .ok_or(UNAVAILABLE)?;
        if repository.database_id.as_ref().and_then(DatabaseId::number) != Some(repository_id)
            || !repository.name_with_owner.eq_ignore_ascii_case(full_name)
        {
            return Err("GitHub returned a different repository while loading checks.".into());
        }
        for error in self.errors {
            let path = error.path.ok_or(UNAVAILABLE)?;
            let [repository_field, alias, ..] = path.as_slice() else {
                return Err(UNAVAILABLE.into());
            };
            let alias = alias.as_str().ok_or(UNAVAILABLE)?;
            if repository_field.as_str() != Some("repository")
                || !repository.pulls.contains_key(alias)
            {
                return Err(UNAVAILABLE.into());
            }
            repository.pulls.insert(alias.to_owned(), Value::Null);
        }
        Ok(repository)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RepositoryResponse {
    database_id: Option<DatabaseId>,
    name_with_owner: String,
    #[serde(flatten)]
    pulls: HashMap<String, Value>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum DatabaseId {
    Number(u64),
    Text(String),
}

impl DatabaseId {
    fn number(&self) -> Option<u64> {
        match self {
            Self::Number(number) => Some(*number),
            Self::Text(text) => text.parse().ok(),
        }
    }
}

impl RepositoryResponse {
    fn pull_request(&self, number: u64) -> Option<PullResponse> {
        let pull =
            serde_json::from_value::<PullResponse>(self.pulls.get(&format!("pr{number}"))?.clone())
                .ok()?;
        (pull.number == number).then_some(pull)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PullResponse {
    number: u64,
    head_ref_oid: String,
    commits: Commits,
}

#[derive(Deserialize)]
struct Commits {
    nodes: Vec<Option<CommitNode>>,
}

#[derive(Deserialize)]
struct CommitNode {
    commit: Commit,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Commit {
    oid: String,
    status_check_rollup: Option<Rollup>,
}

#[derive(Deserialize)]
struct Rollup {
    contexts: Contexts,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Contexts {
    nodes: Vec<Option<Context>>,
    page_info: PageInfo,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PageInfo {
    has_next_page: bool,
    end_cursor: Option<String>,
}

#[derive(Deserialize)]
#[serde(tag = "__typename")]
enum Context {
    CheckRun {
        id: String,
        name: String,
        status: String,
        conclusion: Option<String>,
        #[serde(rename = "checkSuite")]
        check_suite: CheckSuite,
    },
    StatusContext {
        id: String,
        context: String,
        state: String,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CheckSuite {
    workflow_run: Option<WorkflowRun>,
}

#[derive(Deserialize)]
struct WorkflowRun {
    workflow: Workflow,
}

#[derive(Deserialize)]
struct Workflow {
    name: String,
}

impl Context {
    fn into_job(self) -> (String, CheckJob) {
        match self {
            Self::CheckRun {
                id,
                name,
                status,
                conclusion,
                check_suite,
            } => (
                id,
                CheckJob {
                    name,
                    workflow: check_suite.workflow_run.map(|run| run.workflow.name),
                    state: conclusion.unwrap_or(status),
                },
            ),
            Self::StatusContext { id, context, state } => (
                id,
                CheckJob {
                    name: context,
                    workflow: None,
                    state,
                },
            ),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pull(head: &str, contexts: Value) -> Value {
        json!({
            "number": 5, "headRefOid": head,
            "commits": {"nodes": [{"commit": {
                "oid": head, "statusCheckRollup": contexts
            }}]}
        })
    }

    fn repository(pr: Value) -> RepositoryResponse {
        serde_json::from_value(json!({
            "databaseId": 1, "nameWithOwner": "acme/demo", "pr5": pr,
            "pr6": null
        }))
        .unwrap()
    }

    #[test]
    fn reads_paginated_checks_once_per_id_and_keeps_distinct_jobs() {
        let run = json!({
            "__typename": "CheckRun", "id": "run", "name": "build",
            "status": "COMPLETED", "conclusion": "SUCCESS",
            "checkSuite": {"workflowRun": {"workflow": {"name": "CI"}}}
        });
        let mut first: Vec<_> = (0..99)
            .map(|id| {
                json!({
                    "__typename": "StatusContext", "id": id.to_string(),
                    "context": "build", "state": "PENDING"
                })
            })
            .collect();
        first.push(run.clone());
        let results = read_checks(&[5, 6], |numbers, cursor| {
            let contexts = if cursor.is_none() {
                assert_eq!(numbers, &[5, 6]);
                json!({"nodes": first, "pageInfo": {"hasNextPage": true, "endCursor": "next"}})
            } else {
                assert_eq!((numbers, cursor), (&[5][..], Some("next")));
                json!({"nodes": [run, {
                    "__typename": "StatusContext", "id": "last",
                    "context": "build", "state": "FAILURE"
                }], "pageInfo": {"hasNextPage": false}})
            };
            Ok(repository(pull("head", json!({"contexts": contexts}))))
        })
        .unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].head_sha, "head");
        assert_eq!(results[0].jobs.len(), 101);
        assert_eq!(results[0].jobs[99].workflow.as_deref(), Some("CI"));
        assert_eq!(results[0].jobs[99].state, "SUCCESS");
        assert_eq!(results[0].jobs[100].state, "FAILURE");
    }

    #[test]
    fn distinguishes_no_checks_from_a_head_change_during_pagination() {
        let empty = read_checks(&[5], |_, _| Ok(repository(pull("head", Value::Null)))).unwrap();
        assert!(empty[0].jobs.is_empty());
        let changed = read_checks(&[5], |_, cursor| {
            let pr = if cursor.is_none() {
                pull(
                    "head",
                    json!({"contexts": {
                        "nodes": [], "pageInfo": {"hasNextPage": true, "endCursor": "next"}
                    }}),
                )
            } else {
                pull("new head", Value::Null)
            };
            Ok(repository(pr))
        });
        assert!(changed.is_err());
    }

    #[test]
    fn graph_ql_errors_only_invalidate_the_affected_pull_request() {
        let response = |path| Response {
            data: Some(ResponseData {
                repository: Some(repository(pull("head", Value::Null))),
            }),
            errors: vec![GraphqlError { path }],
        };
        let partial = response(Some(vec![json!("repository"), json!("pr6")]))
            .repository("acme/demo", 1)
            .unwrap();
        assert!(partial.pull_request(5).is_some());
        assert!(partial.pull_request(6).is_none());
        let errored = response(Some(vec![
            json!("repository"),
            json!("pr5"),
            json!("commits"),
        ]))
        .repository("acme/demo", 1)
        .unwrap();
        assert!(errored.pull_request(5).is_none());
        assert!(response(None).repository("acme/demo", 1).is_err());
    }

    #[test]
    fn verifies_repository_id_and_name() {
        let response = || Response {
            errors: Vec::new(),
            data: Some(ResponseData {
                repository: Some(repository(Value::Null)),
            }),
        };
        assert!(response().repository("Acme/Demo", 1).is_ok());
        assert!(response().repository("acme/demo", 2).is_err());
        assert!(response().repository("acme/another", 1).is_err());
    }
}
