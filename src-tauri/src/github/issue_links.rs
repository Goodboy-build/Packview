use std::{
    collections::{BTreeSet, HashSet},
    fmt::Write,
    time::{Duration, Instant},
};

use serde::{de::DeserializeOwned, Deserialize};
use serde_json::{json, Value};

use super::{validate_repository, Cli};
use crate::models::{
    ClosingIssue, CommentReaction, CommentReactionKind, IssueDetailSection, IssueMention,
    IssueMentionKind, IssueMilestone, IssueProject, IssueRelationships, LinkedPullRequest,
    PullRequestBranches, PullRequestDevelopment, RelatedIssue, RelatedIssueKind,
    SubIssuePullRequests,
};

const BATCH_SIZE: usize = 25;
const MAX_PAGES: usize = 5;
const DEADLINE: Duration = Duration::from_secs(15);
const UNAVAILABLE: &str = "GitHub did not return the requested issue information.";
const LINKED: &str = "closedByPullRequestsReferences";
const PROJECTS: &str = "projectItems";
const PINS: &str = "pinnedIssues";
const REACTIONS: &str = "reactionGroups";

pub(crate) fn pinned_issues(full_name: &str, repository_id: u64) -> Result<Vec<u64>, String> {
    let mut repo = RepositoryQuery::new(full_name, repository_id)?;
    let fields = [Field::pins()];
    let mut values = read_fields(&fields, |fields| repo.fetch(fields))?;
    values
        .remove(0)
        .ok_or_else(unavailable)?
        .into_iter()
        .map(|node| {
            node["issue"]["number"]
                .as_u64()
                .filter(|n| valid_number(*n))
                .ok_or_else(unavailable)
        })
        .collect()
}

pub(crate) fn linked_pulls(
    full_name: &str,
    repository_id: u64,
    numbers: &[u64],
) -> Result<Vec<(u64, Vec<LinkedPullRequest>)>, String> {
    if numbers.is_empty() {
        return Ok(Vec::new());
    }
    let mut repo = RepositoryQuery::new(full_name, repository_id)?;
    let numbers: BTreeSet<_> = numbers
        .iter()
        .copied()
        .filter(|number| valid_number(*number))
        .collect();
    let fields: Vec<_> = numbers.into_iter().map(Field::linked).collect();
    let values = read_fields(&fields, |fields| repo.fetch(fields))?;
    let links: Vec<_> = fields
        .into_iter()
        .zip(values)
        .filter_map(|(field, nodes)| {
            let links = map_nodes(nodes, PullNode::into_link)?;
            Some((field.number?, links))
        })
        .collect();
    if links.is_empty() {
        return Err(unavailable());
    }
    Ok(links)
}

pub(crate) fn pull_development(
    full_name: &str,
    repository_id: u64,
    number: u64,
) -> Result<PullRequestDevelopment, String> {
    if !valid_number(number) {
        return Err("Invalid GitHub pull request number.".into());
    }
    let mut repo = RepositoryQuery::new(full_name, repository_id)?;
    let fields = [
        Field::closing(number),
        Field::branches(number),
        Field::reactions(number, true),
    ];
    let values = read_fields(&fields, |fields| repo.fetch(fields))?;
    parse_pull_development(values)
}

fn parse_pull_development(
    values: Vec<Option<Vec<Value>>>,
) -> Result<PullRequestDevelopment, String> {
    let mut values = values.into_iter();
    let issues = map_nodes(values.next().flatten(), RelatedNode::into_closing_issue);
    let branches = values
        .next()
        .flatten()
        .and_then(|mut nodes| nodes.pop())
        .and_then(|node| serde_json::from_value::<PullRequestBranches>(node).ok())
        .filter(|branches| !branches.head.is_empty() && !branches.base.is_empty());
    let reactions = reaction_groups(values.next().flatten());
    if issues.is_none() && branches.is_none() && reactions.is_none() {
        return Err(unavailable());
    }
    Ok(PullRequestDevelopment {
        branches,
        links_stale: issues.is_none(),
        issues,
        reactions,
    })
}

pub(crate) fn details(
    full_name: &str,
    repository_id: u64,
    number: u64,
) -> Result<IssueRelationships, String> {
    if !valid_number(number) {
        return Err("Invalid GitHub issue number.".into());
    }
    let mut repo = RepositoryQuery::new(full_name, repository_id)?;
    let fields = [
        Field::linked(number),
        Field::scalar(number, "milestone", "title url state dueOn"),
        Field::scalar(number, "parent", RELATED_SELECTION),
        Field::related(number, "subIssues"),
        Field::related(number, "blocking"),
        Field::related(number, "blockedBy"),
        Field::mentions(number),
        Field::reactions(number, false),
        Field::projects(number),
    ];
    let values = read_fields(&fields, |fields| repo.fetch(fields)).or_else(|_| {
        // Some credential types reject the whole operation when it includes Projects.
        read_fields(&fields[..fields.len() - 1], |fields| repo.fetch(fields))
    })?;
    Ok(issue_details(values, full_name, number))
}

const ISSUE_SELECTION: &str = "number title state repository { nameWithOwner }";
const RELATED_SELECTION: &str =
    "number title state updatedAt repository { nameWithOwner isPrivate }";
const SUB_ISSUE_SELECTION: &str =
    "number title state updatedAt repository { nameWithOwner isPrivate }
    closedByPullRequestsReferences(first: 100, includeClosedPrs: true) {
        totalCount nodes { number title state isDraft repository { nameWithOwner } }
    }";
const MENTIONS_SELECTION: &str = "... on CrossReferencedEvent {
    referencedAt
    source {
        __typename
        ... on Issue { number title state repository { nameWithOwner isPrivate } }
        ... on PullRequest { number title state isDraft repository { nameWithOwner isPrivate } }
    }
    target { __typename ... on Issue { number repository { nameWithOwner } } }
}";

fn issue_details(
    values: Vec<Option<Vec<Value>>>,
    full_name: &str,
    number: u64,
) -> IssueRelationships {
    let mut values = values.into_iter();
    let linked_pull_requests = map_nodes(values.next().flatten(), PullNode::into_link);
    let milestone = map_nodes(values.next().flatten(), MilestoneNode::into_milestone);
    // Consume every relationship field before a failed section can short-circuit collect.
    let related_lists = [
        RelatedIssueKind::Parent,
        RelatedIssueKind::SubIssue,
        RelatedIssueKind::Blocking,
        RelatedIssueKind::BlockedBy,
    ]
    .map(|kind| {
        map_nodes(values.next().flatten(), |node: RelatedNode| {
            node.into_related(&kind)
        })
    });
    let related_issues: Option<Vec<_>> = related_lists.into_iter().collect();
    let mentioned_in = mention_nodes(values.next().flatten(), full_name, number);
    let reactions = reaction_groups(values.next().flatten());
    let projects = map_nodes(values.next().flatten(), ProjectNode::into_project);
    let unavailable = [
        (milestone.is_none(), IssueDetailSection::Milestone),
        (projects.is_none(), IssueDetailSection::Projects),
        (mentioned_in.is_none(), IssueDetailSection::MentionedIn),
        (
            linked_pull_requests.is_none(),
            IssueDetailSection::LinkedPullRequests,
        ),
        (related_issues.is_none(), IssueDetailSection::RelatedIssues),
    ]
    .into_iter()
    .filter_map(|(missing, section)| missing.then_some(section))
    .collect();
    IssueRelationships {
        milestone: milestone.and_then(|items| items.into_iter().next()),
        projects,
        linked_pull_requests,
        mentioned_in,
        reactions,
        related_issues: related_issues.map(|lists| lists.into_iter().flatten().collect()),
        checked_at: None,
        unavailable,
    }
}

fn valid_number(number: u64) -> bool {
    (1..=i32::MAX as u64).contains(&number)
}

fn unavailable() -> String {
    UNAVAILABLE.into()
}

#[derive(Clone, Copy)]
struct Field {
    number: Option<u64>,
    pull_request: bool,
    paginated: bool,
    connection: Option<&'static str>,
    arguments: &'static str,
    selection: &'static str,
}

impl Field {
    fn pins() -> Self {
        Self {
            number: None,
            pull_request: false,
            paginated: true,
            connection: Some(PINS),
            arguments: "",
            selection: "issue { number }",
        }
    }

    fn linked(number: u64) -> Self {
        Self {
            number: Some(number),
            pull_request: false,
            paginated: true,
            connection: Some(LINKED),
            arguments: ", includeClosedPrs: true",
            selection: "number title state isDraft repository { nameWithOwner }",
        }
    }

    fn closing(number: u64) -> Self {
        Self {
            number: Some(number),
            pull_request: true,
            paginated: true,
            connection: Some("closingIssuesReferences"),
            arguments: ", excludeUserLinked: false",
            selection: ISSUE_SELECTION,
        }
    }

    fn branches(number: u64) -> Self {
        Self {
            number: Some(number),
            pull_request: true,
            paginated: false,
            connection: None,
            arguments: "",
            selection: "head: headRefName base: baseRefName",
        }
    }

    fn scalar(number: u64, connection: &'static str, selection: &'static str) -> Self {
        Self {
            number: Some(number),
            pull_request: false,
            paginated: false,
            connection: Some(connection),
            arguments: "",
            selection,
        }
    }

    fn reactions(number: u64, pull_request: bool) -> Self {
        Self {
            pull_request,
            ..Self::scalar(number, REACTIONS, "content reactors { totalCount }")
        }
    }

    fn related(number: u64, connection: &'static str) -> Self {
        Self {
            number: Some(number),
            pull_request: false,
            paginated: true,
            connection: Some(connection),
            arguments: "",
            selection: if connection == "subIssues" {
                SUB_ISSUE_SELECTION
            } else {
                RELATED_SELECTION
            },
        }
    }

    fn mentions(number: u64) -> Self {
        Self {
            number: Some(number),
            pull_request: false,
            paginated: true,
            connection: Some("timelineItems"),
            arguments: ", itemTypes: [CROSS_REFERENCED_EVENT]",
            selection: MENTIONS_SELECTION,
        }
    }

    fn projects(number: u64) -> Self {
        Self {
            number: Some(number),
            pull_request: false,
            paginated: true,
            connection: Some(PROJECTS),
            arguments: ", includeArchived: false",
            selection: r#"project { title url } status: fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } }"#,
        }
    }
}

struct Pending {
    index: usize,
    field: Field,
    nodes: Vec<Value>,
    cursor: Option<String>,
    seen: HashSet<String>,
    total: Option<usize>,
}

impl Pending {
    fn add_page(&mut self, data: &Value) -> Option<bool> {
        if !self.field.paginated {
            if !data.is_null() {
                self.nodes.push(data.clone());
            }
            return Some(true);
        }
        let page: Page = serde_json::from_value(data.clone()).ok()?;
        if self.total.is_some_and(|total| total != page.total_count)
            || self.nodes.len() + page.nodes.len() > page.total_count
        {
            return None;
        }
        self.total = Some(page.total_count);
        self.nodes.extend(page.nodes);
        if !page.page_info.has_next_page {
            return (self.nodes.len() == page.total_count).then_some(true);
        }
        let cursor = page
            .page_info
            .end_cursor
            .filter(|cursor| !cursor.is_empty())?;
        if self.nodes.len() == page.total_count || !self.seen.insert(cursor.clone()) {
            return None;
        }
        self.cursor = Some(cursor);
        Some(false)
    }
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

fn read_fields(
    fields: &[Field],
    mut fetch: impl FnMut(&[Pending]) -> Result<Response, String>,
) -> Result<Vec<Option<Vec<Value>>>, String> {
    let mut output = vec![None; fields.len()];
    let mut last_error = None;
    for (batch_number, chunk) in fields.chunks(BATCH_SIZE).enumerate() {
        let mut batch: Vec<_> = chunk
            .iter()
            .copied()
            .enumerate()
            .map(|(index, field)| Pending {
                index: batch_number * BATCH_SIZE + index,
                field,
                nodes: Vec::new(),
                cursor: None,
                seen: HashSet::new(),
                total: None,
            })
            .collect();
        for _ in 0..MAX_PAGES {
            let response = match fetch(&batch) {
                Ok(response) => response,
                Err(error) => {
                    last_error = Some(error);
                    break;
                }
            };
            batch = batch
                .into_iter()
                .enumerate()
                .filter_map(|(alias_index, mut item)| {
                    let data = response.field(alias_index, item.field)?;
                    if item.add_page(data)? {
                        output[item.index] = Some(item.nodes);
                        None
                    } else {
                        Some(item)
                    }
                })
                .collect();
            if batch.is_empty() {
                break;
            }
        }
    }
    if output.iter().all(Option::is_none) {
        return Err(last_error.unwrap_or_else(unavailable));
    }
    Ok(output)
}

struct RepositoryQuery<'a> {
    cli: Cli,
    full_name: &'a str,
    repository_id: u64,
    deadline: Instant,
}

impl<'a> RepositoryQuery<'a> {
    fn new(full_name: &'a str, repository_id: u64) -> Result<Self, String> {
        validate_repository(full_name)?;
        Ok(Self {
            cli: Cli::find()?,
            full_name,
            repository_id,
            deadline: Instant::now() + DEADLINE,
        })
    }

    fn fetch(&mut self, fields: &[Pending]) -> Result<Response, String> {
        let remaining = self
            .deadline
            .checked_duration_since(Instant::now())
            .ok_or("The GitHub issue information request timed out.")?;
        self.cli.set_timeout(remaining);
        let (owner, name) = self
            .full_name
            .split_once('/')
            .expect("validated repository name");
        let (query, variables) = build_query(owner, name, fields);
        let response = self.cli.graphql::<Response>(&query, variables)?;
        response.verify(self.full_name, self.repository_id)?;
        Ok(response)
    }
}

fn build_query(owner: &str, name: &str, fields: &[Pending]) -> (String, Value) {
    let mut declaration = String::from("query($owner: String!, $name: String!");
    let mut variables = json!({ "owner": owner, "name": name });
    let mut query = String::from(
        ") { repository(owner: $owner, name: $name) { databaseId: fullDatabaseId nameWithOwner",
    );
    for (index, item) in fields.iter().enumerate() {
        let after = if let Some(cursor) = &item.cursor {
            write!(declaration, ", $after{index}: String").expect("writing to a String");
            variables[format!("after{index}")] = json!(cursor);
            format!(", after: $after{index}")
        } else {
            String::new()
        };
        write!(query, " p{index}: ").expect("writing to a String");
        if let Some(number) = item.field.number {
            let subject = if item.field.pull_request {
                "pullRequest"
            } else {
                "issue"
            };
            write!(query, "{subject}(number: {number}) {{ number ").expect("writing to a String");
        }
        match item.field.connection {
            Some(connection) if item.field.paginated => {
                write!(
                    query, "{connection}(first: 100{}{after}) {{ totalCount pageInfo {{ hasNextPage endCursor }} nodes {{ {} }} }}",
                    item.field.arguments, item.field.selection
                ).expect("writing to a String");
            }
            Some(connection) => {
                write!(query, "{connection} {{ {} }}", item.field.selection)
                    .expect("writing to a String");
            }
            None => query.push_str(item.field.selection),
        }
        if item.field.number.is_some() {
            query.push('}');
        }
    }
    query.push_str("}}");
    declaration.push_str(&query);
    (declaration, variables)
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
    fn verify(&self, full_name: &str, repository_id: u64) -> Result<(), String> {
        let repo = self.repository().ok_or_else(unavailable)?;
        let id = repo["databaseId"]
            .as_u64()
            .or_else(|| repo["databaseId"].as_str()?.parse().ok());
        if id != Some(repository_id)
            || repository_id == 0
            || !repo["nameWithOwner"]
                .as_str()
                .is_some_and(|name| name.eq_ignore_ascii_case(full_name))
        {
            return Err("GitHub did not confirm the tracked repository.".to_owned());
        }
        Ok(())
    }

    fn repository(&self) -> Option<&Value> {
        self.data.as_ref()?.repository.as_ref()
    }

    fn field(&self, index: usize, field: Field) -> Option<&Value> {
        let alias = format!("p{index}");
        if self.errors.iter().any(|error| {
            error.path.first().and_then(Value::as_str) != Some("repository")
                || error
                    .path
                    .get(1)
                    .and_then(Value::as_str)
                    .is_none_or(|key| key == alias || matches!(key, "databaseId" | "nameWithOwner"))
        }) {
            return None;
        }
        let data = self.repository()?.get(&alias)?;
        if let Some(number) = field.number {
            if data["number"].as_u64() != Some(number) {
                return None;
            }
            return field.connection.map_or(Some(data), |key| data.get(key));
        }
        Some(data)
    }
}

fn map_nodes<T: DeserializeOwned, U>(
    nodes: Option<Vec<Value>>,
    convert: impl Fn(T) -> Option<U>,
) -> Option<Vec<U>> {
    nodes?
        .into_iter()
        .map(|node| serde_json::from_value(node).ok().and_then(&convert))
        .collect()
}

#[derive(Deserialize)]
struct ReactionGroup {
    content: String,
    reactors: ReactorCount,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReactorCount {
    total_count: u64,
}

impl ReactionGroup {
    fn into_reaction(self) -> Option<CommentReaction> {
        use CommentReactionKind::*;

        let kind = match self.content.as_str() {
            "THUMBS_UP" => ThumbsUp,
            "THUMBS_DOWN" => ThumbsDown,
            "LAUGH" => Laugh,
            "HOORAY" => Hooray,
            "CONFUSED" => Confused,
            "HEART" => Heart,
            "ROCKET" => Rocket,
            "EYES" => Eyes,
            _ => return None,
        };
        let count = self.reactors.total_count;
        (count > 0).then_some(CommentReaction { kind, count })
    }
}

fn reaction_groups(nodes: Option<Vec<Value>>) -> Option<Vec<CommentReaction>> {
    // A null non-paged field has no node. A returned array, even when empty, has one.
    let groups: Vec<ReactionGroup> = serde_json::from_value(nodes?.pop()?).ok()?;
    Some(
        groups
            .into_iter()
            .filter_map(ReactionGroup::into_reaction)
            .collect(),
    )
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PullNode {
    number: u64,
    title: String,
    state: String,
    is_draft: bool,
    repository: NodeRepository,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NodeRepository {
    name_with_owner: String,
    is_private: Option<bool>,
}

impl PullNode {
    fn into_link(self) -> Option<LinkedPullRequest> {
        let state = match self.state.as_str() {
            "OPEN" => "open",
            "CLOSED" => "closed",
            "MERGED" => "merged",
            _ => return None,
        };
        let repository = self.repository.name_with_owner;
        validate_repository(&repository).ok()?;
        if !valid_number(self.number) {
            return None;
        }
        Some(LinkedPullRequest {
            number: self.number,
            title: self.title,
            state: state.into(),
            url: format!("https://github.com/{repository}/pull/{}", self.number),
            repository,
            draft: self.is_draft,
        })
    }
}

#[derive(Deserialize)]
struct ProjectNode {
    project: Project,
    status: Option<ProjectStatus>,
}
#[derive(Deserialize)]
struct Project {
    title: String,
    url: String,
}
#[derive(Deserialize)]
struct ProjectStatus {
    name: Option<String>,
}

impl ProjectNode {
    fn into_project(self) -> Option<IssueProject> {
        let Project { title, url } = self.project;
        url.strip_prefix("https://github.com/")?;
        Some(IssueProject {
            title,
            url,
            status: self.status.and_then(|status| status.name),
        })
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PullConnection {
    total_count: u64,
    nodes: Option<Vec<Value>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RelatedNode {
    number: u64,
    title: String,
    state: String,
    repository: NodeRepository,
    updated_at: Option<String>,
    closed_by_pull_requests_references: Option<PullConnection>,
}

impl RelatedNode {
    fn into_related(mut self, kind: &RelatedIssueKind) -> Option<RelatedIssue> {
        let updated_at = self.updated_at.take();
        let private = self.repository.is_private;
        let pull_requests =
            self.closed_by_pull_requests_references
                .take()
                .map(|pulls| SubIssuePullRequests {
                    total_count: pulls.total_count,
                    links: map_nodes(pulls.nodes, PullNode::into_link).unwrap_or_default(),
                });
        let ClosingIssue {
            repository,
            number,
            title,
            state,
            url,
        } = self.into_closing_issue()?;
        Some(RelatedIssue {
            kind: kind.clone(),
            number,
            title,
            state,
            url,
            repository,
            updated_at,
            private,
            pull_requests,
        })
    }

    fn into_closing_issue(self) -> Option<ClosingIssue> {
        let state = issue_state(&self.state)?;
        let repository = self.repository.name_with_owner;
        validate_repository(&repository).ok()?;
        if !valid_number(self.number) {
            return None;
        }
        Some(ClosingIssue {
            number: self.number,
            title: self.title,
            state,
            url: format!("https://github.com/{repository}/issues/{}", self.number),
            repository,
        })
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MilestoneNode {
    title: String,
    url: String,
    state: String,
    due_on: Option<String>,
}

impl MilestoneNode {
    fn into_milestone(self) -> Option<IssueMilestone> {
        self.url.strip_prefix("https://github.com/")?;
        Some(IssueMilestone {
            title: self.title,
            url: self.url,
            state: issue_state(&self.state)?,
            due_on: self.due_on,
        })
    }
}

fn issue_state(state: &str) -> Option<String> {
    match state {
        "OPEN" => Some("open".into()),
        "CLOSED" => Some("closed".into()),
        _ => None,
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MentionEvent {
    referenced_at: String,
    source: Value,
    target: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MentionSource {
    #[serde(rename = "__typename")]
    kind: String,
    number: u64,
    title: String,
    state: String,
    is_draft: Option<bool>,
    repository: NodeRepository,
}

fn mention_nodes(
    nodes: Option<Vec<Value>>,
    full_name: &str,
    issue_number: u64,
) -> Option<Vec<IssueMention>> {
    use time::{format_description::well_known::Rfc3339, OffsetDateTime};

    let mut mentions = Vec::new();
    for node in nodes? {
        let event: MentionEvent = serde_json::from_value(node).ok()?;
        if event.target["__typename"].as_str()? != "Issue" {
            continue;
        }
        let target_number = event.target["number"].as_u64()?;
        let target_repository = event.target["repository"]["nameWithOwner"].as_str()?;
        if target_number != issue_number || !target_repository.eq_ignore_ascii_case(full_name) {
            continue;
        }
        if event.source.is_null() {
            continue;
        }

        let source: MentionSource = serde_json::from_value(event.source).ok()?;
        let repository = source.repository.name_with_owner;
        validate_repository(&repository).ok()?;
        if !valid_number(source.number) {
            return None;
        }
        if source.number == issue_number && repository.eq_ignore_ascii_case(full_name) {
            continue;
        }
        let (kind, path, draft) = match source.kind.as_str() {
            "Issue" => (IssueMentionKind::Issue, "issues", false),
            "PullRequest" => (IssueMentionKind::Pull, "pull", source.is_draft?),
            _ => return None,
        };
        let state = match (path, source.state.as_str()) {
            ("pull", "MERGED") => "merged".into(),
            (_, state) => issue_state(state)?,
        };
        let at = OffsetDateTime::parse(&event.referenced_at, &Rfc3339).ok()?;
        mentions.push((
            at,
            IssueMention {
                kind,
                url: format!("https://github.com/{repository}/{path}/{}", source.number),
                repository,
                number: source.number,
                title: source.title,
                state,
                draft,
                private: source.repository.is_private?,
                referenced_at: event.referenced_at,
            },
        ));
    }
    mentions.sort_by_key(|(at, _)| std::cmp::Reverse(*at));
    let mut seen = HashSet::new();
    Some(
        mentions
            .into_iter()
            .map(|(_, mention)| mention)
            .filter(|mention| {
                seen.insert((mention.repository.to_ascii_lowercase(), mention.number))
            })
            .collect(),
    )
}

#[cfg(test)]
mod tests;
