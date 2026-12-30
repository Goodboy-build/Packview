use std::collections::HashMap;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::models::{
    IssueDetailSection, IssueLinkPatch, IssueRelationships, LinkedPullRequest, Repository,
};

use super::{begin, current_update, read_items, upsert, Activity, DbResult, Kind};
use IssueDetailSection::{LinkedPullRequests, MentionedIn, Milestone};

#[derive(Clone, Default, Deserialize, Serialize)]
struct IssueDetailRecord {
    number: u64,
    relationships: IssueRelationships,
    links_checked_at: Option<String>,
}

impl Activity for IssueDetailRecord {
    const KIND: Kind = Kind::IssueDetails;
    fn key(&self) -> u64 {
        self.number
    }
}

impl IssueDetailRecord {
    fn new(number: u64) -> Self {
        Self {
            number,
            ..Default::default()
        }
    }

    fn set_links(&mut self, links: Option<Vec<LinkedPullRequest>>, started_at: &str) {
        if self
            .links_checked_at
            .as_deref()
            .is_some_and(|previous| !current_update(started_at, previous))
        {
            return;
        }
        self.relationships
            .unavailable
            .retain(|section| *section != LinkedPullRequests);
        if let Some(links) = links {
            self.relationships.linked_pull_requests = Some(links);
        } else {
            self.relationships.unavailable.push(LinkedPullRequests);
        }
        self.links_checked_at = Some(started_at.into());
    }

    fn into_link_patch(self) -> IssueLinkPatch {
        IssueLinkPatch {
            number: self.number,
            linked_pull_requests: self.relationships.linked_pull_requests,
            checked_at: self.links_checked_at,
            unavailable: self.relationships.unavailable.contains(&LinkedPullRequests),
        }
    }
}

pub(in crate::settings) fn issue_details(
    connection: &Connection,
    repository: &Repository,
    number: u64,
) -> DbResult<IssueRelationships> {
    Ok(
        read_items::<IssueDetailRecord>(connection, repository, &[number])?
            .pop()
            .map_or_else(IssueRelationships::default, |record| record.relationships),
    )
}

pub(in crate::settings) fn issue_links(
    connection: &Connection,
    repository: &Repository,
    numbers: &[u64],
) -> DbResult<Vec<IssueLinkPatch>> {
    Ok(
        read_items::<IssueDetailRecord>(connection, repository, numbers)?
            .into_iter()
            .map(IssueDetailRecord::into_link_patch)
            .collect(),
    )
}

pub(in crate::settings) fn save_issue_details(
    connection: &mut Connection,
    repository: &Repository,
    number: u64,
    started_at: &str,
    update: IssueRelationships,
) -> DbResult<IssueRelationships> {
    let transaction = begin(connection)?;
    let mut record = read_items::<IssueDetailRecord>(&transaction, repository, &[number])?
        .pop()
        .unwrap_or_else(|| IssueDetailRecord::new(number));
    if record
        .relationships
        .checked_at
        .as_deref()
        .is_none_or(|previous| current_update(started_at, previous))
    {
        let cached = &mut record.relationships;
        cached.checked_at = Some(started_at.into());
        // Field permission failures preserve prior values, including the milestone.
        if !update.unavailable.contains(&Milestone) {
            cached.milestone = update.milestone;
        }
        if let Some(projects) = update.projects {
            cached.projects = Some(projects);
        }
        if let Some(related) = update.related_issues {
            cached.related_issues = Some(related);
        }
        if let Some(mentions) = update
            .mentioned_in
            .filter(|_| !update.unavailable.contains(&MentionedIn))
        {
            cached.mentioned_in = Some(mentions);
        }
        if let Some(reactions) = update.reactions {
            cached.reactions = Some(reactions);
        }
        let linked_unavailable = cached.unavailable.contains(&LinkedPullRequests);
        cached.unavailable = update
            .unavailable
            .into_iter()
            .filter(|section| *section != LinkedPullRequests)
            .collect();
        if linked_unavailable {
            cached.unavailable.push(LinkedPullRequests);
        }
        record.set_links(update.linked_pull_requests, started_at);
        upsert(
            &transaction,
            &repository.id.to_string(),
            std::slice::from_ref(&record),
        )?;
    }
    transaction.commit()?;
    Ok(record.relationships)
}

pub(in crate::settings) fn save_issue_links(
    connection: &mut Connection,
    repository: &Repository,
    numbers: &[u64],
    started_at: &str,
    mut updates: HashMap<u64, Vec<LinkedPullRequest>>,
) -> DbResult<Vec<IssueLinkPatch>> {
    let transaction = begin(connection)?;
    let mut records: HashMap<_, _> =
        read_items::<IssueDetailRecord>(&transaction, repository, numbers)?
            .into_iter()
            .map(|record| (record.number, record))
            .collect();
    let mut result = Vec::with_capacity(numbers.len());
    let id = repository.id.to_string();
    for &number in numbers {
        let mut record = records
            .remove(&number)
            .unwrap_or_else(|| IssueDetailRecord::new(number));
        record.set_links(updates.remove(&number), started_at);
        upsert(&transaction, &id, std::slice::from_ref(&record))?;
        result.push(record.into_link_patch());
    }
    transaction.commit()?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{CommentReaction, CommentReactionKind, IssueProject};

    #[test]
    fn legacy_issue_details_keep_optional_fields_missing() {
        let cached: IssueRelationships = serde_json::from_value(serde_json::json!({
            "relatedIssues": [{
                "kind": "subIssue", "number": 2, "repository": "acme/demo",
                "title": "Original sub-issue", "state": "open",
                "url": "https://github.com/acme/demo/issues/2"
            }],
            "checkedAt": "2026-03-08T10:00:00Z"
        }))
        .unwrap();
        assert!(cached.mentioned_in.is_none());
        assert!(cached.reactions.is_none());
        let serialized = serde_json::to_value(cached).unwrap();
        assert!(serialized.get("mentionedIn").is_none());
        assert!(serialized.get("reactions").is_none());
        assert!(serialized["relatedIssues"][0].get("updatedAt").is_none());
        assert!(serialized["relatedIssues"][0].get("private").is_none());
        assert!(serialized["relatedIssues"][0].get("pullRequests").is_none());
    }

    #[test]
    fn preserves_issue_reactions_until_a_current_summary_updates_or_clears_them() {
        let directory = tempfile::tempdir().unwrap();
        let mut connection = super::super::open(directory.path()).unwrap();
        let repository = Repository {
            id: 1,
            full_name: "acme/demo".into(),
            ..Default::default()
        };
        super::super::reset(&mut connection, &repository).unwrap();
        let mut save = |started_at, reactions| {
            save_issue_details(
                &mut connection,
                &repository,
                3,
                started_at,
                IssueRelationships {
                    reactions,
                    ..Default::default()
                },
            )
            .unwrap()
            .reactions
        };
        let thumbs_up = |count| {
            Some(vec![CommentReaction {
                kind: CommentReactionKind::ThumbsUp,
                count,
            }])
        };
        let current = "2026-03-08T10:00:00Z";
        assert_eq!(save(current, thumbs_up(1)), thumbs_up(1));
        assert_eq!(save("2026-03-08T09:00:00Z", Some(Vec::new())), thumbs_up(1));
        assert_eq!(save(current, None), thumbs_up(1));
        assert_eq!(save(current, thumbs_up(2)), thumbs_up(2));
        assert_eq!(save(current, Some(Vec::new())), Some(Vec::new()));
        assert_eq!(
            issue_details(&connection, &repository, 3)
                .unwrap()
                .reactions,
            Some(Vec::new())
        );
    }

    #[test]
    fn preserves_mentions_until_a_current_complete_result_clears_them() {
        use crate::models::{IssueMention, IssueMentionKind};

        let directory = tempfile::tempdir().unwrap();
        let mut connection = super::super::open(directory.path()).unwrap();
        let repository = Repository {
            id: 1,
            full_name: "acme/demo".into(),
            ..Default::default()
        };
        super::super::reset(&mut connection, &repository).unwrap();
        let mut update = |started_at, mentioned_in, unavailable| {
            save_issue_details(
                &mut connection,
                &repository,
                3,
                started_at,
                IssueRelationships {
                    mentioned_in,
                    unavailable,
                    ..Default::default()
                },
            )
            .unwrap()
        };
        let mention = IssueMention {
            kind: IssueMentionKind::Pull,
            repository: "acme/other".into(),
            number: 42,
            title: "Referenced change".into(),
            url: "https://github.com/acme/other/pull/42".into(),
            state: "open".into(),
            draft: true,
            private: true,
            referenced_at: "2026-03-08T10:00:00Z".into(),
        };
        update("2026-03-08T10:00:00Z", Some(vec![mention.clone()]), vec![]);
        for (started_at, unavailable) in [
            ("2026-03-08T09:00:00Z", vec![]),
            ("2026-03-08T11:00:00Z", vec![MentionedIn]),
        ] {
            let details = update(started_at, Some(Vec::new()), unavailable);
            assert_eq!(
                details.mentioned_in.as_deref(),
                Some(std::slice::from_ref(&mention))
            );
        }

        let details = update("2026-03-08T12:00:00Z", Some(Vec::new()), vec![]);
        assert_eq!(details.mentioned_in, Some(Vec::new()));
        assert!(!details.unavailable.contains(&MentionedIn));
        assert_eq!(
            issue_details(&connection, &repository, 3)
                .unwrap()
                .mentioned_in,
            Some(Vec::new())
        );
    }

    #[test]
    fn keeps_newer_links_and_cached_projects_when_a_details_query_is_partial() {
        let directory = tempfile::tempdir().unwrap();
        let mut connection = super::super::open(directory.path()).unwrap();
        let repository = Repository {
            id: 1,
            full_name: "acme/demo".into(),
            ..Default::default()
        };
        super::super::reset(&mut connection, &repository).unwrap();
        let link = LinkedPullRequest {
            number: 42,
            title: "Current pull request".into(),
            state: "open".into(),
            url: "https://github.com/acme/demo/pull/42".into(),
            repository: repository.full_name.clone(),
            draft: false,
        };
        save_issue_links(
            &mut connection,
            &repository,
            &[3],
            "2026-03-08T10:00:00Z",
            HashMap::from([(3, vec![link])]),
        )
        .unwrap();
        let project = IssueProject {
            title: "Backlog".into(),
            url: "https://github.com/orgs/acme/projects/2".into(),
            status: Some("In progress".into()),
        };
        let details = save_issue_details(
            &mut connection,
            &repository,
            3,
            "2026-03-08T09:00:00Z",
            IssueRelationships {
                linked_pull_requests: Some(Vec::new()),
                projects: Some(vec![project]),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(details.linked_pull_requests.unwrap()[0].number, 42);

        let details = save_issue_details(
            &mut connection,
            &repository,
            3,
            "2026-03-08T11:00:00Z",
            IssueRelationships {
                unavailable: vec![
                    IssueDetailSection::Projects,
                    IssueDetailSection::LinkedPullRequests,
                ],
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(details.projects.unwrap()[0].title, "Backlog");
        assert_eq!(details.linked_pull_requests.unwrap()[0].number, 42);
        assert!(details.unavailable.contains(&IssueDetailSection::Projects));
        assert!(details
            .unavailable
            .contains(&IssueDetailSection::LinkedPullRequests));
    }
}
