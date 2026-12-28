use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::models::{PullRequestDevelopment, Repository};

use super::{begin, read_items, upsert, Activity, DbResult, Kind};

#[derive(Clone, Deserialize, Serialize)]
struct PullDevelopmentRecord {
    number: u64,
    started_at: String,
    #[serde(flatten)]
    development: PullRequestDevelopment,
}

impl Activity for PullDevelopmentRecord {
    const KIND: Kind = Kind::PullDevelopment;

    fn key(&self) -> u64 {
        self.number
    }

    fn updated_at(&self) -> Option<&str> {
        Some(&self.started_at)
    }
}

pub(in crate::settings) fn pull_development(
    connection: &Connection,
    repository: &Repository,
    number: u64,
) -> DbResult<Option<PullRequestDevelopment>> {
    Ok(
        read_items::<PullDevelopmentRecord>(connection, repository, &[number])?
            .pop()
            .map(|record| record.development),
    )
}

pub(in crate::settings) fn save_pull_development(
    connection: &mut Connection,
    repository: &Repository,
    number: u64,
    started_at: String,
    mut development: PullRequestDevelopment,
) -> DbResult<PullRequestDevelopment> {
    let transaction = begin(connection)?;
    if let Some(previous) = pull_development(&transaction, repository, number)? {
        development.branches = development.branches.or(previous.branches);
        development.issues = development.issues.or(previous.issues);
        development.reactions = development.reactions.or(previous.reactions);
    }
    let record = PullDevelopmentRecord {
        number,
        started_at,
        development,
    };
    upsert(&transaction, &repository.id.to_string(), &[record])?;
    // Return the committed value, even if a newer request already won.
    let development = pull_development(&transaction, repository, number)?
        .ok_or("Could not read the cached pull request development details.")?;
    transaction.commit()?;
    Ok(development)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{ClosingIssue, CommentReaction, CommentReactionKind, PullRequestBranches};
    use rusqlite::params;

    #[test]
    fn reads_old_links_and_rejects_stale_completions_per_pull_request() {
        let directory = tempfile::tempdir().unwrap();
        let mut connection = super::super::open(directory.path()).unwrap();
        let repository = Repository {
            id: 1,
            full_name: "acme/demo".into(),
            ..Default::default()
        };
        super::super::reset(&mut connection, &repository).unwrap();
        let issue = ClosingIssue {
            repository: "acme/service".into(),
            number: 9,
            title: "Closing issue".into(),
            state: "open".into(),
            url: "https://github.com/acme/service/issues/9".into(),
        };
        assert_eq!(pull_development(&connection, &repository, 5).unwrap(), None);
        const LEGACY_CLOSING_ISSUES_KIND: i64 = 8;
        let started_at = "2026-03-08T10:00:00Z";
        let payload =
            serde_json::json!({"number": 5, "started_at": started_at, "issues": [&issue]});
        connection
            .execute(
                "INSERT INTO activity (repository_id, kind, item_key, updated_at, payload)
                 VALUES ('1', ?1, '5', ?2, ?3)",
                params![LEGACY_CLOSING_ISSUES_KIND, started_at, payload.to_string()],
            )
            .unwrap();
        let legacy = pull_development(&connection, &repository, 5)
            .unwrap()
            .unwrap();
        assert_eq!(legacy.issues, Some(vec![issue]));
        assert!(legacy.branches.is_none());
        assert!(legacy.reactions.is_none());
        assert_eq!(pull_development(&connection, &repository, 9).unwrap(), None);

        let current = PullRequestDevelopment {
            branches: Some(PullRequestBranches {
                head: "fix/service".into(),
                base: "main".into(),
            }),
            issues: Some(Vec::new()),
            links_stale: false,
            reactions: Some(vec![CommentReaction {
                kind: CommentReactionKind::Rocket,
                count: 2,
            }]),
        };
        save_pull_development(
            &mut connection,
            &repository,
            5,
            "2026-03-08T12:00:00Z".into(),
            current.clone(),
        )
        .unwrap();
        let stale = save_pull_development(
            &mut connection,
            &repository,
            5,
            "2026-03-08T11:00:00Z".into(),
            legacy,
        )
        .unwrap();
        assert_eq!(stale, current);
        assert_eq!(
            pull_development(&connection, &repository, 5).unwrap(),
            Some(current.clone())
        );
        let missing = save_pull_development(
            &mut connection,
            &repository,
            5,
            "2026-03-08T12:00:00Z".into(),
            PullRequestDevelopment::default(),
        )
        .unwrap();
        assert_eq!(missing, current);
        let cleared = save_pull_development(
            &mut connection,
            &repository,
            5,
            "2026-03-08T12:00:00Z".into(),
            PullRequestDevelopment {
                reactions: Some(Vec::new()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(cleared.reactions, Some(Vec::new()));
        assert_eq!(cleared.branches, current.branches);
        assert_eq!(cleared.issues, current.issues);
        assert_eq!(
            pull_development(&connection, &repository, 5).unwrap(),
            Some(cleared)
        );

        super::super::remove(&connection, &repository).unwrap();
        assert_eq!(pull_development(&connection, &repository, 5).unwrap(), None);
    }
}
