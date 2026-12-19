use std::{
    collections::HashSet,
    fmt::Write as _,
    time::{Duration, Instant},
};

use serde::Deserialize;
use serde_json::{json, Value};

use super::{validate_repository, Cli};

const BATCH_SIZE: usize = 40;
const MAX_PAGES: usize = 5;
const HYDRATION_TIMEOUT: Duration = Duration::from_secs(15);
const UNAVAILABLE: &str = "GitHub did not return the requested assignees or reviewers.";

pub(crate) struct ParticipantRequest {
    pub number: u64,
    pub pull: bool,
    pub assignees: bool,
    pub review_requests: bool,
}

#[derive(Default)]
pub(crate) struct ParticipantUpdate {
    pub number: u64,
    pub pull: bool,
    pub assignees: Option<Vec<String>>,
    pub review_requests: Option<Vec<String>>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Field {
    Assignees,
    ReviewRequests,
}

impl Field {
    fn name(self) -> &'static str {
        match self {
            Self::Assignees => "assignees",
            Self::ReviewRequests => "reviewRequests",
        }
    }

    fn selection(self) -> &'static str {
        match self {
            Self::Assignees => "nodes { login }",
            Self::ReviewRequests => {
                "nodes { requestedReviewer { __typename ... on User { login } } }"
            }
        }
    }
}

struct Pending {
    index: usize,
    number: u64,
    pull: bool,
    field: Field,
    after: Option<String>,
    cursors: HashSet<String>,
    logins: Vec<String>,
    count: usize,
    total: Option<usize>,
}

impl Pending {
    fn new(index: usize, request: &ParticipantRequest, field: Field) -> Self {
        Self {
            index,
            number: request.number,
            pull: request.pull,
            field,
            after: None,
            cursors: HashSet::new(),
            logins: Vec::new(),
            count: 0,
            total: None,
        }
    }

    fn add_page(&mut self, alias: &Value) -> Option<bool> {
        if alias.get("number")?.as_u64()? != self.number {
            return None;
        }
        let page: Connection =
            serde_json::from_value(alias.get(self.field.name())?.clone()).ok()?;
        if self.total.is_some_and(|total| total != page.total_count) {
            return None;
        }
        self.total = Some(page.total_count);
        self.count += page.nodes.len();
        if self.count > page.total_count {
            return None;
        }
        for node in page.nodes {
            let login = match self.field {
                Field::Assignees => node.get("login")?.as_str()?,
                Field::ReviewRequests => {
                    let reviewer = node.get("requestedReviewer")?;
                    // GitHub may omit the actor while still returning the request.
                    if reviewer.is_null() {
                        continue;
                    }
                    match reviewer.get("__typename")?.as_str()? {
                        "User" => reviewer.get("login")?.as_str()?,
                        // Only direct requests to users participate in this filter.
                        "Team" | "EnterpriseTeam" | "Bot" | "Mannequin" => continue,
                        _ => return None,
                    }
                }
            };
            if login.trim().is_empty() {
                return None;
            }
            self.logins.push(login.to_owned());
        }
        if !page.page_info.has_next_page {
            return (self.count == page.total_count).then_some(true);
        }
        let cursor = page
            .page_info
            .end_cursor
            .filter(|cursor| !cursor.is_empty())?;
        if self.count >= page.total_count || !self.cursors.insert(cursor.clone()) {
            return None;
        }
        self.after = Some(cursor);
        Some(false)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Connection {
    nodes: Vec<Value>,
    total_count: usize,
    page_info: PageInfo,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PageInfo {
    has_next_page: bool,
    end_cursor: Option<String>,
}

#[derive(Deserialize)]
struct Response {
    data: Option<Data>,
    #[serde(default)]
    errors: Vec<GraphqlError>,
}

#[derive(Deserialize)]
struct Data {
    repository: Option<Value>,
}

#[derive(Deserialize)]
struct GraphqlError {
    #[serde(default)]
    path: Vec<Value>,
}

impl Response {
    fn affects(&self, alias: &str) -> bool {
        self.errors.iter().any(|error| {
            error.path.first().and_then(Value::as_str) != Some("repository")
                || error
                    .path
                    .get(1)
                    .and_then(Value::as_str)
                    .is_none_or(|key| key == alias || matches!(key, "databaseId" | "nameWithOwner"))
        })
    }
}

pub(crate) fn fetch(
    full_name: &str,
    repository_id: u64,
    items: &[ParticipantRequest],
) -> Result<Vec<ParticipantUpdate>, String> {
    validate_repository(full_name)?;
    let (owner, name) = full_name
        .split_once('/')
        .expect("validated repository name");
    if items.is_empty() {
        return Ok(Vec::new());
    }
    let mut cli = Cli::find()?;
    let deadline = Instant::now() + HYDRATION_TIMEOUT;
    read_participants(full_name, repository_id, items, |batch| {
        let remaining = deadline
            .checked_duration_since(Instant::now())
            .ok_or("The GitHub assignee and reviewer request timed out.")?;
        cli.set_timeout(remaining);
        let (query, variables) = build_query(owner, name, batch);
        cli.graphql(&query, variables)
    })
}

fn build_query(owner: &str, name: &str, batch: &[Pending]) -> (String, Value) {
    let mut query = String::from("query($owner: String!, $name: String!");
    let mut variables = json!({ "owner": owner, "name": name });
    for (index, item) in batch.iter().enumerate() {
        if let Some(after) = &item.after {
            write!(query, ", $after{index}: String").expect("writing to a String");
            variables[format!("after{index}")] = json!(after);
        }
    }
    query.push_str(
        ") { repository(owner: $owner, name: $name) {
        databaseId: fullDatabaseId nameWithOwner",
    );
    for (index, item) in batch.iter().enumerate() {
        let node = if item.pull { "pullRequest" } else { "issue" };
        write!(
            query,
            " p{index}: {node}(number: {}) {{ number {}(first: 100",
            item.number,
            item.field.name(),
        )
        .expect("writing to a String");
        if item.after.is_some() {
            write!(query, ", after: $after{index}").expect("writing to a String");
        }
        write!(
            query,
            ") {{ totalCount pageInfo {{ hasNextPage endCursor }} {} }} }}",
            item.field.selection(),
        )
        .expect("writing to a String");
    }
    query.push_str("}}");
    (query, variables)
}

fn read_participants(
    full_name: &str,
    repository_id: u64,
    items: &[ParticipantRequest],
    mut fetch: impl FnMut(&[Pending]) -> Result<Response, String>,
) -> Result<Vec<ParticipantUpdate>, String> {
    let mut pending = Vec::new();
    let mut updates = Vec::new();
    for request in items {
        if !(1..=i32::MAX as u64).contains(&request.number) {
            continue;
        }
        let index = updates.len();
        updates.push(ParticipantUpdate {
            number: request.number,
            pull: request.pull,
            ..ParticipantUpdate::default()
        });
        if request.assignees {
            pending.push(Pending::new(index, request, Field::Assignees));
        }
        if request.pull && request.review_requests {
            pending.push(Pending::new(index, request, Field::ReviewRequests));
        }
    }
    if pending.is_empty() {
        return Ok(Vec::new());
    }
    let mut last_error = UNAVAILABLE.to_owned();
    let mut pending = pending.into_iter();
    loop {
        let mut batch: Vec<_> = pending.by_ref().take(BATCH_SIZE).collect();
        if batch.is_empty() {
            break;
        }
        for _ in 0..MAX_PAGES {
            let response = match fetch(&batch) {
                Ok(response) => response,
                Err(error) => {
                    last_error = error;
                    break;
                }
            };
            let Some(repository) = response
                .data
                .as_ref()
                .and_then(|data| data.repository.as_ref())
            else {
                break;
            };
            if repository
                .get("databaseId")
                .and_then(repository_database_id)
                != Some(repository_id)
                || !repository
                    .get("nameWithOwner")
                    .and_then(Value::as_str)
                    .is_some_and(|name| name.eq_ignore_ascii_case(full_name))
            {
                return Err("GitHub did not confirm the tracked repository.".to_owned());
            }
            batch = batch
                .into_iter()
                .enumerate()
                .filter_map(|(alias_index, mut item)| {
                    let alias = format!("p{alias_index}");
                    if response.affects(&alias) {
                        return None;
                    }
                    if !item.add_page(repository.get(&alias)?)? {
                        return Some(item);
                    }
                    let mut unique = HashSet::new();
                    item.logins
                        .retain(|login| unique.insert(login.to_ascii_lowercase()));
                    let update = &mut updates[item.index];
                    match item.field {
                        Field::Assignees => update.assignees = Some(item.logins),
                        Field::ReviewRequests => update.review_requests = Some(item.logins),
                    }
                    None
                })
                .collect();
            if batch.is_empty() {
                break;
            }
        }
    }

    updates.retain(|item| item.assignees.is_some() || item.review_requests.is_some());
    if updates.is_empty() {
        return Err(last_error);
    }
    Ok(updates)
}

fn repository_database_id(value: &Value) -> Option<u64> {
    value.as_u64().or_else(|| value.as_str()?.parse().ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(number: u64, pull: bool) -> ParticipantRequest {
        ParticipantRequest {
            number,
            pull,
            assignees: true,
            review_requests: pull,
        }
    }

    fn repository(mut aliases: Value) -> Value {
        aliases["databaseId"] = json!("4294967300");
        aliases["nameWithOwner"] = json!("Acme/Demo");
        aliases
    }

    fn connection(nodes: Value, count: usize, cursor: Option<&str>) -> Value {
        json!({
            "nodes": nodes,
            "totalCount": count,
            "pageInfo": { "endCursor": cursor, "hasNextPage": cursor.is_some() }
        })
    }

    fn response(aliases: Value, errors: Value) -> Response {
        serde_json::from_value(json!({
            "data": {"repository": repository(aliases)},
            "errors": errors,
        }))
        .unwrap()
    }

    #[test]
    fn batches_fields_and_paginates_only_the_incomplete_fields() {
        let items = [request(2, false), request(7, true)];
        let mut calls = 0;
        let updates = read_participants("acme/demo", 4294967300, &items, |batch| {
            calls += 1;
            let (query, vars) = build_query("acme", "demo", batch);
            if calls == 1 {
                assert_eq!(batch.len(), 3);
                assert!(query.contains("p0: issue(number: 2)"));
                assert!(query.contains("p1: pullRequest(number: 7)"));
                assert!(query.contains("p2: pullRequest(number: 7)"));
                assert!(!query.contains("after"));
                return Ok(response(
                    json!({
                        "p0": {"number": 2, "assignees": connection(json!([{"login": "Mona"}]), 1, None)},
                        "p1": {"number": 7, "assignees": connection(json!([]), 0, None)},
                        "p2": {"number": 7, "reviewRequests": connection(json!([
                            {"requestedReviewer": {"__typename": "User", "login": "Mona"}}
                        ]), 4, Some("opaque&cursor"))}
                    }),
                    json!([]),
                ));
            }
            assert_eq!(calls, 2);
            assert_eq!(batch.len(), 1);
            assert!(query.contains("reviewRequests(first: 100, after: $after0)"));
            assert!(!query.contains("opaque"));
            assert!(!query.contains("assignees"));
            assert_eq!(vars["after0"], "opaque&cursor");
            Ok(response(
                json!({
                    "p0": {"number": 7, "reviewRequests": connection(json!([
                        {"requestedReviewer": {"__typename": "Team"}},
                        {"requestedReviewer": null},
                        {"requestedReviewer": {"__typename": "User", "login": "Octo"}}
                    ]), 4, None)}
                }),
                json!([]),
            ))
        })
        .unwrap();
        assert_eq!(calls, 2);
        assert_eq!(updates[0].number, 2);
        assert!(!updates[0].pull);
        assert_eq!(updates[0].assignees.as_ref().unwrap(), &["Mona"]);
        assert!(updates[0].review_requests.is_none());
        assert_eq!(updates[1].number, 7);
        assert!(updates[1].pull);
        assert!(updates[1].assignees.as_ref().unwrap().is_empty());
        assert_eq!(
            updates[1].review_requests.as_ref().unwrap(),
            &["Mona", "Octo"]
        );
    }

    #[test]
    fn fits_forty_assignee_requests_in_one_batch() {
        let requests: Vec<_> = (1..=40).map(|number| request(number, false)).collect();
        let mut calls = 0;
        let updates = read_participants("acme/demo", 4294967300, &requests, |batch| {
            calls += 1;
            assert_eq!(batch.len(), 40);
            let aliases = batch
                .iter()
                .enumerate()
                .map(|(index, item)| {
                    (
                        format!("p{index}"),
                        json!({
                            "number": item.number,
                            "assignees": connection(json!([]), 0, None)
                        }),
                    )
                })
                .collect::<serde_json::Map<_, _>>();
            Ok(response(Value::Object(aliases), json!([])))
        })
        .unwrap();
        assert_eq!(calls, 1);
        assert_eq!(updates.len(), 40);
    }

    #[test]
    fn preserves_unknown_fields_when_an_adjacent_field_succeeds() {
        let updates = read_participants("acme/demo", 4294967300, &[request(7, true)], |_| {
            Ok(response(
                json!({
                    "p0": {"number": 7, "assignees": connection(json!([]), 0, None)},
                    "p1": {"number": 7, "reviewRequests": connection(json!([]), 0, None)},
                }),
                json!([{"path": ["repository", "p1", "reviewRequests"]}]),
            ))
        })
        .unwrap();
        assert!(updates[0].assignees.as_ref().unwrap().is_empty());
        assert!(updates[0].review_requests.is_none());
    }

    #[test]
    fn leaves_malformed_reviewers_unknown() {
        for node in [
            json!({}),
            json!({"requestedReviewer": {"__typename": "User"}}),
        ] {
            let updates = read_participants("acme/demo", 4294967300, &[request(7, true)], |_| {
                Ok(response(
                    json!({
                        "p0": {"number": 7, "assignees": connection(json!([]), 0, None)},
                        "p1": {"number": 7, "reviewRequests": connection(json!([node]), 1, None)},
                    }),
                    json!([]),
                ))
            })
            .unwrap();
            assert!(updates[0].review_requests.is_none());
        }
    }

    #[test]
    fn returns_known_empty_when_no_direct_reviewers_are_present() {
        let updates = read_participants("acme/demo", 4294967300, &[request(7, true)], |_| {
            Ok(response(
                json!({
                    "p0": {"number": 7, "assignees": connection(json!([]), 0, None)},
                    "p1": {"number": 7, "reviewRequests": connection(json!([{"requestedReviewer": null}]), 1, None)},
                }),
                json!([]),
            ))
        })
        .unwrap();
        assert_eq!(updates[0].review_requests, Some(Vec::new()));
    }

    #[test]
    fn rejects_mismatched_repository_identity() {
        let updates = read_participants("acme/demo", 3, &[request(7, true)], |_| {
            Ok(response(json!({}), json!([])))
        });
        assert!(updates.is_err());
    }

    #[test]
    fn does_not_return_incomplete_or_repeated_pages() {
        let mut calls = 0;
        let updates = read_participants("acme/demo", 4294967300, &[request(2, false)], |_| {
            calls += 1;
            Ok(response(
                json!({
                    "p0": {"number": 2, "assignees": connection(json!([{"login": "Mona"}]), 8, Some("repeated"))}
                }),
                json!([]),
            ))
        });
        assert!(updates.is_err());
        assert_eq!(calls, 2);
    }
}
