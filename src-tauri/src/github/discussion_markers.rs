use std::{
    collections::{BTreeMap, HashSet},
    fmt::Write,
    time::{Duration, Instant},
};

use serde::Deserialize;
use serde_json::{json, Value};

use super::{validate_repository, Cli};
use crate::models::DiscussionMarker;

const DEADLINE: Duration = Duration::from_secs(15);
const MAX_ROUNDS: usize = 50;
const THREAD_BATCH_SIZE: usize = 20;
const UNAVAILABLE: &str = "GitHub did not return complete discussion collapse markers.";
const MINIMIZED_FIELDS: &str = "databaseId: fullDatabaseId isMinimized minimizedReason";

pub(crate) fn fetch(
    full_name: &str,
    repository_id: u64,
    number: u64,
    pull: bool,
) -> Result<Vec<DiscussionMarker>, String> {
    validate_repository(full_name)?;
    if repository_id == 0 || !(1..=i32::MAX as u64).contains(&number) {
        return Err(unavailable());
    }
    let mut cli = Cli::find()?;
    let deadline = Instant::now() + DEADLINE;
    read_markers(
        full_name,
        repository_id,
        number,
        pull,
        |query, variables| {
            let remaining = deadline
                .checked_duration_since(Instant::now())
                .ok_or("The GitHub discussion markers request timed out.")?;
            cli.set_timeout(remaining);
            let response = cli.graphql::<Response>(&query, variables)?;
            response.into_data()
        },
    )
}

#[derive(Deserialize)]
struct Response {
    data: Option<Value>,
    #[serde(default)]
    errors: Vec<serde::de::IgnoredAny>,
}

impl Response {
    fn into_data(self) -> Result<Value, String> {
        if !self.errors.is_empty() {
            return Err(unavailable());
        }
        self.data.ok_or_else(unavailable)
    }
}

#[derive(Default)]
struct Pagination {
    count: usize,
    total: Option<usize>,
    cursor: Option<String>,
    cursors: HashSet<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Page {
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

impl Pagination {
    fn take(&mut self, data: &mut Value) -> Result<Vec<Value>, String> {
        let page: Page = serde_json::from_value(data.take()).map_err(|_| unavailable())?;
        if self.total.is_some_and(|total| total != page.total_count) {
            return Err(unavailable());
        }
        self.total = Some(page.total_count);
        self.count += page.nodes.len();
        if self.count > page.total_count
            || (!page.page_info.has_next_page && self.count != page.total_count)
        {
            return Err(unavailable());
        }
        self.cursor = if page.page_info.has_next_page {
            let cursor = page
                .page_info
                .end_cursor
                .filter(|cursor| !cursor.is_empty())
                .ok_or_else(unavailable)?;
            if self.count == page.total_count || !self.cursors.insert(cursor.clone()) {
                return Err(unavailable());
            }
            Some(cursor)
        } else {
            None
        };
        Ok(page.nodes)
    }
}

#[derive(Clone, Copy)]
enum Section {
    Comments,
    Reviews,
    Threads,
}

impl Section {
    fn field(self) -> &'static str {
        match self {
            Self::Comments => "comments",
            Self::Reviews => "reviews",
            Self::Threads => "reviewThreads",
        }
    }

    fn selection(self) -> String {
        match self {
            Self::Comments | Self::Reviews => MINIMIZED_FIELDS.to_owned(),
            Self::Threads => format!(
                "id isResolved isOutdated isCollapsed {}",
                connection("comments", 20, "", MINIMIZED_FIELDS)
            ),
        }
    }
}

#[derive(Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct ThreadState {
    id: String,
    is_resolved: bool,
    is_outdated: bool,
    is_collapsed: bool,
}

impl ThreadState {
    fn flagged(&self) -> bool {
        self.is_resolved || self.is_outdated || self.is_collapsed
    }
}

struct PendingThread {
    state: ThreadState,
    page: Pagination,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CommentState {
    database_id: Value,
    is_minimized: bool,
    minimized_reason: Option<String>,
}

#[derive(Default)]
struct Markers {
    seen_comments: HashSet<String>,
    seen_threads: HashSet<String>,
    markers: BTreeMap<String, DiscussionMarker>,
}

impl Markers {
    fn add(
        &mut self,
        prefix: &str,
        nodes: Vec<Value>,
        thread: Option<&ThreadState>,
    ) -> Result<(), String> {
        for node in nodes {
            let node: CommentState = serde_json::from_value(node).map_err(|_| unavailable())?;
            let number = positive_id(&node.database_id).ok_or_else(unavailable)?;
            let id = format!("{prefix}:{number}");
            if !self.seen_comments.insert(id.clone()) {
                return Err(unavailable());
            }
            let minimized_reason = node.is_minimized.then(|| {
                node.minimized_reason
                    .filter(|reason| !reason.trim().is_empty())
                    .unwrap_or_else(|| "minimized".to_owned())
            });
            let flagged = thread.is_some_and(ThreadState::flagged);
            if !flagged && minimized_reason.is_none() {
                continue;
            }
            self.markers.insert(
                id.clone(),
                DiscussionMarker {
                    id,
                    is_resolved: thread.map(|thread| thread.is_resolved),
                    is_outdated: thread.map(|thread| thread.is_outdated),
                    is_collapsed: thread.map(|thread| thread.is_collapsed),
                    minimized_reason,
                },
            );
        }
        Ok(())
    }

    fn first_threads(
        &mut self,
        nodes: Vec<Value>,
        pending: &mut Vec<PendingThread>,
    ) -> Result<(), String> {
        for mut node in nodes {
            let mut reply_page = node.get_mut("comments").ok_or_else(unavailable)?.take();
            let state: ThreadState = serde_json::from_value(node).map_err(|_| unavailable())?;
            if state.id.is_empty() || !self.seen_threads.insert(state.id.clone()) {
                return Err(unavailable());
            }
            let mut page = Pagination::default();
            self.add("review-comment", page.take(&mut reply_page)?, Some(&state))?;
            if page.cursor.is_some() {
                pending.push(PendingThread { state, page });
            }
        }
        Ok(())
    }
}

fn read_markers(
    full_name: &str,
    repository_id: u64,
    number: u64,
    pull: bool,
    mut fetch: impl FnMut(String, Value) -> Result<Value, String>,
) -> Result<Vec<DiscussionMarker>, String> {
    let (owner, name) = full_name.split_once('/').ok_or_else(unavailable)?;
    let mut sections = vec![(Section::Comments, Pagination::default())];
    if pull {
        sections.extend([
            (Section::Reviews, Pagination::default()),
            (Section::Threads, Pagination::default()),
        ]);
    }

    let mut markers = Markers::default();
    let mut threads = Vec::new();
    for _ in 0..MAX_ROUNDS {
        let (query, variables) = subject_query(owner, name, number, pull, &sections);
        let mut data = fetch(query, variables)?;
        let repo = data.get_mut("repository").ok_or_else(unavailable)?;
        verify_subject(&repo["subject"], repo, full_name, repository_id, number)?;
        let subject = repo.get_mut("subject").ok_or_else(unavailable)?;
        for (section, page) in &mut sections {
            let nodes = page.take(subject.get_mut(section.field()).ok_or_else(unavailable)?)?;
            match section {
                Section::Comments => markers.add("comment", nodes, None)?,
                Section::Reviews => markers.add("review", nodes, None)?,
                Section::Threads => markers.first_threads(nodes, &mut threads)?,
            }
        }
        sections.retain(|(_, page)| page.cursor.is_some());
        if sections.is_empty() {
            break;
        }
    }
    if !sections.is_empty() {
        return Err(unavailable());
    }

    for _ in 0..MAX_ROUNDS {
        if threads.is_empty() {
            return Ok(markers.markers.into_values().collect());
        }
        for batch in threads.chunks_mut(THREAD_BATCH_SIZE) {
            let (query, variables) = thread_query(batch);
            let mut data = fetch(query, variables)?;
            for (index, thread) in batch.iter_mut().enumerate() {
                let subject = data
                    .get_mut(format!("thread{index}"))
                    .ok_or_else(unavailable)?;
                let pull_request = &subject["pullRequest"];
                verify_subject(
                    pull_request,
                    &pull_request["repository"],
                    full_name,
                    repository_id,
                    number,
                )?;
                let nodes = thread
                    .page
                    .take(subject.get_mut("comments").ok_or_else(unavailable)?)?;
                let state: ThreadState =
                    serde_json::from_value(subject.take()).map_err(|_| unavailable())?;
                if state != thread.state {
                    return Err(unavailable());
                }
                markers.add("review-comment", nodes, Some(&thread.state))?;
            }
        }
        threads.retain(|thread| thread.page.cursor.is_some());
    }
    if !threads.is_empty() {
        return Err(unavailable());
    }
    Ok(markers.markers.into_values().collect())
}

fn subject_query(
    owner: &str,
    name: &str,
    number: u64,
    pull: bool,
    sections: &[(Section, Pagination)],
) -> (String, Value) {
    let mut declaration = String::from("query($owner: String!, $name: String!");
    let mut variables = json!({"owner": owner, "name": name});
    let subject = if pull { "pullRequest" } else { "issue" };
    let mut fields = format!(
        ") {{ repository(owner: $owner, name: $name) {{ databaseId: fullDatabaseId nameWithOwner subject: {subject}(number: {number}) {{ number"
    );
    for (index, (section, page)) in sections.iter().enumerate() {
        let after = if let Some(cursor) = &page.cursor {
            write!(declaration, ", $after{index}: String").expect("writing to a String");
            variables[format!("after{index}")] = json!(cursor);
            format!(", after: $after{index}")
        } else {
            String::new()
        };
        fields.push_str(&connection(
            section.field(),
            100,
            &after,
            &section.selection(),
        ));
    }
    fields.push_str("}}}");
    declaration.push_str(&fields);
    (declaration, variables)
}

fn thread_query(threads: &[PendingThread]) -> (String, Value) {
    let mut declarations = Vec::new();
    let mut fields = String::new();
    let mut variables = json!({});
    for (index, thread) in threads.iter().enumerate() {
        declarations.push(format!("$id{index}: ID!, $after{index}: String!"));
        variables[format!("id{index}")] = json!(thread.state.id);
        variables[format!("after{index}")] = json!(thread.page.cursor);
        write!(
            fields,
            " thread{index}: node(id: $id{index}) {{ ... on PullRequestReviewThread {{
                id isResolved isOutdated isCollapsed
                pullRequest {{ number repository {{ databaseId: fullDatabaseId nameWithOwner }} }}
                {}
            }} }}",
            connection(
                "comments",
                100,
                &format!(", after: $after{index}"),
                MINIMIZED_FIELDS
            )
        )
        .expect("writing to a String");
    }
    (
        format!("query({}) {{{fields}}}", declarations.join(", ")),
        variables,
    )
}

fn connection(field: &str, first: usize, arguments: &str, selection: &str) -> String {
    format!(" {field}(first: {first}{arguments}) {{ totalCount pageInfo {{ hasNextPage endCursor }} nodes {{ {selection} }} }}")
}

fn verify_subject(
    subject: &Value,
    repository: &Value,
    full_name: &str,
    repository_id: u64,
    number: u64,
) -> Result<(), String> {
    if subject["number"].as_u64() == Some(number)
        && positive_id(&repository["databaseId"]) == Some(repository_id)
        && repository["nameWithOwner"]
            .as_str()
            .is_some_and(|name| name.eq_ignore_ascii_case(full_name))
    {
        return Ok(());
    }
    Err("GitHub did not confirm the tracked discussion.".to_owned())
}

fn positive_id(value: &Value) -> Option<u64> {
    value
        .as_u64()
        .or_else(|| value.as_str()?.parse().ok())
        .filter(|id| *id != 0)
}

fn unavailable() -> String {
    UNAVAILABLE.to_owned()
}

#[cfg(test)]
mod tests;
