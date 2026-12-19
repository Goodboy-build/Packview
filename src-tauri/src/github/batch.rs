use std::{
    fmt::Write as _,
    time::{Duration, Instant},
};

use serde::Deserialize;
use serde_json::{Map, Value};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};

use super::{validate_repository, Cli};
use crate::models::Repository;

const BATCH_SIZE: usize = 25;
const PROBE_TIMEOUT: Duration = Duration::from_secs(12);
const UNAVAILABLE: &str = "GitHub did not return repository activity.";

pub(crate) struct RepositoryProbe {
    pub full_name: String,
    pub repository_id: u64,
    pub outcome: ProbeOutcome,
}

pub(crate) enum ProbeOutcome {
    Verified {
        issues: Option<Activity>,
        pulls: Option<Activity>,
        owner_type: Option<String>,
        pinned_issues: Option<Vec<u64>>,
    },
    Mismatch,
}

pub(crate) struct Activity {
    pub count: u64,
    pub updated_at: Option<String>,
}

pub(crate) fn probe(repositories: &[Repository]) -> Result<Vec<RepositoryProbe>, String> {
    if repositories.is_empty() {
        return Ok(Vec::new());
    }
    let mut cli = Cli::find()?;
    let deadline = Instant::now() + PROBE_TIMEOUT;
    let mut probes = Vec::new();
    let mut last_error = None;
    for batch in repositories.chunks(BATCH_SIZE) {
        let Some(remaining) = deadline.checked_duration_since(Instant::now()) else {
            break;
        };
        cli.set_timeout(remaining);
        let (query, variables) = build_query(batch)?;
        match cli
            .graphql::<Response>(&query, variables)
            .and_then(|response| response.probes(batch))
        {
            Ok(results) => probes.extend(results),
            Err(error) => last_error = Some(error),
        }
    }
    if probes.is_empty() {
        return Err(last_error.unwrap_or_else(|| UNAVAILABLE.to_owned()));
    }
    Ok(probes)
}

fn build_query(repositories: &[Repository]) -> Result<(String, Value), String> {
    let mut variables = Map::new();
    let mut declarations = Vec::new();
    let mut fields = String::new();
    for (index, repo) in repositories.iter().enumerate() {
        validate_repository(&repo.full_name)?;
        let (owner, name) = repo
            .full_name
            .split_once('/')
            .expect("validated repository name");
        let owner_var = format!("owner{index}");
        let name_var = format!("name{index}");
        declarations.push(format!("${owner_var}: String!, ${name_var}: String!"));
        writeln!(
            fields,
            "r{index}: repository(owner: ${owner_var}, name: ${name_var}) {{
                fullDatabaseId nameWithOwner owner {{ __typename }}
                pinnedIssues(first: 10) {{ totalCount nodes {{ issue {{ number }} }} pageInfo {{ hasNextPage }} }}
                issues(first: 1, states: [OPEN, CLOSED], orderBy: {{field: UPDATED_AT, direction: DESC}}) {{
                    totalCount nodes {{ updatedAt }}
                }}
                pullRequests(first: 1, states: [OPEN, CLOSED, MERGED], orderBy: {{field: UPDATED_AT, direction: DESC}}) {{
                    totalCount nodes {{ updatedAt }}
                }}
            }}"
        ).expect("writing to a String");
        variables.insert(owner_var, owner.into());
        variables.insert(name_var, name.into());
    }
    let declarations = declarations.join(", ");
    Ok((
        format!("query({declarations}) {{\n{fields}}}"),
        Value::Object(variables),
    ))
}

#[derive(Deserialize)]
struct Response {
    data: Option<Map<String, Value>>,
    #[serde(default)]
    errors: Vec<GraphqlError>,
}

#[derive(Deserialize)]
struct GraphqlError {
    path: Option<Vec<Value>>,
}

impl Response {
    fn probes(self, repositories: &[Repository]) -> Result<Vec<RepositoryProbe>, String> {
        let mut data = self.data.ok_or(UNAVAILABLE)?;
        for error in self.errors {
            let path = error.path.ok_or(UNAVAILABLE)?;
            let (alias, fields) = path.split_first().ok_or(UNAVAILABLE)?;
            let alias = alias.as_str().ok_or(UNAVAILABLE)?;
            if !data.contains_key(alias) {
                return Err(UNAVAILABLE.into());
            }
            match fields.first().and_then(Value::as_str) {
                Some(field @ ("issues" | "pullRequests" | "owner" | "pinnedIssues")) => {
                    if let Some(repository) = data.get_mut(alias).and_then(Value::as_object_mut) {
                        repository.remove(field);
                    }
                }
                _ => {
                    data.insert(alias.to_owned(), Value::Null);
                }
            }
        }
        Ok(repositories
            .iter()
            .enumerate()
            .filter_map(|(index, expected)| {
                let value = data.remove(&format!("r{index}"))?;
                let actual = value.as_object()?;
                let id = actual.get("fullDatabaseId")?;
                let id = id.as_u64().or_else(|| id.as_str()?.parse().ok())?;
                let name = actual.get("nameWithOwner")?.as_str()?;
                let outcome = if id == expected.id && name.eq_ignore_ascii_case(&expected.full_name)
                {
                    ProbeOutcome::Verified {
                        issues: activity(actual.get("issues")),
                        pulls: activity(actual.get("pullRequests")),
                        owner_type: actual
                            .get("owner")
                            .and_then(|owner| owner.get("__typename"))
                            .and_then(Value::as_str)
                            .and_then(super::response::owner_type),
                        pinned_issues: actual.get("pinnedIssues").and_then(pinned_issues),
                    }
                } else {
                    ProbeOutcome::Mismatch
                };
                Some(RepositoryProbe {
                    full_name: expected.full_name.clone(),
                    repository_id: expected.id,
                    outcome,
                })
            })
            .collect())
    }
}

fn pinned_issues(value: &Value) -> Option<Vec<u64>> {
    let count = value.get("totalCount")?.as_u64()?;
    let nodes = value.get("nodes")?.as_array()?;
    if nodes.len() as u64 != count || value.get("pageInfo")?.get("hasNextPage")?.as_bool()? {
        return None;
    }
    nodes
        .iter()
        .map(|node| {
            node.get("issue")?
                .get("number")?
                .as_u64()
                .filter(|number| *number > 0)
        })
        .collect()
}

fn activity(value: Option<&Value>) -> Option<Activity> {
    let value = value?;
    let count = value.get("totalCount")?.as_u64()?;
    let nodes = value.get("nodes")?.as_array()?;
    let updated_at = match (count, nodes.as_slice()) {
        (0, []) => None,
        (1.., [node]) => {
            let timestamp = node.get("updatedAt")?.as_str()?;
            OffsetDateTime::parse(timestamp, &Rfc3339).ok()?;
            Some(timestamp.to_owned())
        }
        _ => return None,
    };
    Some(Activity { count, updated_at })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn repo(name: &str, id: u64) -> Repository {
        Repository {
            full_name: name.to_owned(),
            id,
            ..Default::default()
        }
    }

    #[test]
    fn builds_one_query_with_separate_variables_and_all_conversation_states() {
        let (query, vars) = build_query(&[repo("acme/one", 1), repo("acme/two", 2)]).unwrap();
        assert!(query.contains("r0: repository(owner: $owner0, name: $name0)"));
        assert!(query.contains("r1: repository(owner: $owner1, name: $name1)"));
        assert_eq!(
            query.matches("field: UPDATED_AT, direction: DESC").count(),
            4
        );
        assert!(query.contains("issues(first: 1, states: [OPEN, CLOSED]"));
        assert!(query.contains("pullRequests(first: 1, states: [OPEN, CLOSED, MERGED]"));
        assert_eq!(
            vars,
            json!({"owner0":"acme","name0":"one","owner1":"acme","name1":"two"})
        );
        assert!(!query.contains("acme"));
    }

    #[test]
    fn verifies_repository_id_name_and_empty_or_nonempty_activity() {
        let time = "2026-03-19T14:00:00Z";
        let expected = [
            repo("Acme/One", 3_000_000_000),
            repo("acme/two", 2),
            repo("acme/three", 3),
        ];
        let response: Response = serde_json::from_value(json!({"data": {
            "r0": {
                "fullDatabaseId":"3000000000",
                "nameWithOwner":"acme/one",
                "owner":{"__typename":"Organization"},
                "issues":{"totalCount":0,"nodes":[]},
                "pullRequests":{"totalCount":4,"nodes":[{"updatedAt":time}]}
            },
            "r1": {"fullDatabaseId":"9","nameWithOwner":"acme/two"},
            "r2": {"fullDatabaseId":"3","nameWithOwner":"acme/renamed"}
        }}))
        .unwrap();
        let results = response.probes(&expected).unwrap();
        let ProbeOutcome::Verified {
            issues: Some(issues),
            pulls: Some(pulls),
            owner_type,
            ..
        } = &results[0].outcome
        else {
            panic!("expected verified activity");
        };
        assert_eq!(owner_type.as_deref(), Some("Organization"));
        assert_eq!((issues.count, issues.updated_at.as_deref()), (0, None));
        assert_eq!((pulls.count, pulls.updated_at.as_deref()), (4, Some(time)));
        assert!(matches!(results[1].outcome, ProbeOutcome::Mismatch));
        assert!(matches!(results[2].outcome, ProbeOutcome::Mismatch));
    }

    #[test]
    fn scopes_partial_errors_and_leaves_missing_activity_unverified() {
        let expected = [repo("acme/one", 1), repo("acme/two", 2)];
        let response: Response = serde_json::from_value(json!({
            "data": {
                "r0": {
                    "fullDatabaseId":"1",
                    "nameWithOwner":"acme/one",
                    "issues":{"totalCount":0,"nodes":[]},
                    "pullRequests":{"totalCount":0,"nodes":[]}
                },
                "r1":{"fullDatabaseId":"2","nameWithOwner":"acme/two"}
            },
            "errors": [{"path":["r0","issues","nodes",0]}, {"path":["r1","fullDatabaseId"]}]
        }))
        .unwrap();
        let results = response.probes(&expected).unwrap();
        assert_eq!(results.len(), 1);
        assert!(matches!(
            results[0].outcome,
            ProbeOutcome::Verified {
                issues: None,
                pulls: Some(_),
                ..
            }
        ));
        assert!(activity(Some(&json!({"totalCount":1,"nodes":[]}))).is_none());
        assert!(activity(Some(
            &json!({"totalCount":1,"nodes":[{"updatedAt":"invalid"}]})
        ))
        .is_none());
    }
}
