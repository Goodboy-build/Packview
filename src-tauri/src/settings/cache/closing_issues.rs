use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::models::{ClosingIssue, Repository};

use super::{begin, read_items, upsert, Activity, DbResult, Kind};

#[derive(Clone, Deserialize, Serialize)]
struct ClosingIssuesRecord {
    number: u64,
    started_at: String,
    issues: Vec<ClosingIssue>,
}

impl Activity for ClosingIssuesRecord {
    const KIND: Kind = Kind::PullClosingIssues;

    fn key(&self) -> u64 {
        self.number
    }

    fn updated_at(&self) -> Option<&str> {
        Some(&self.started_at)
    }
}

pub(in crate::settings) fn closing_issues(
    connection: &Connection,
    repository: &Repository,
    number: u64,
) -> DbResult<Option<Vec<ClosingIssue>>> {
    Ok(
        read_items::<ClosingIssuesRecord>(connection, repository, &[number])?
            .pop()
            .map(|record| record.issues),
    )
}

pub(in crate::settings) fn save_closing_issues(
    connection: &mut Connection,
    repository: &Repository,
    number: u64,
    started_at: String,
    issues: Vec<ClosingIssue>,
) -> DbResult<Vec<ClosingIssue>> {
    let transaction = begin(connection)?;
    let record = ClosingIssuesRecord {
        number,
        started_at,
        issues,
    };
    upsert(&transaction, &repository.id.to_string(), &[record])?;
    // Return the committed value, even if a newer request already won.
    let issues = closing_issues(&transaction, repository, number)?
        .ok_or("Could not read the cached closing issues.")?;
    transaction.commit()?;
    Ok(issues)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn caches_empty_results_and_rejects_stale_completions_per_pull_request() {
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
        assert_eq!(closing_issues(&connection, &repository, 5).unwrap(), None);
        save_closing_issues(
            &mut connection,
            &repository,
            5,
            "2026-03-08T10:00:00Z".into(),
            vec![issue.clone()],
        )
        .unwrap();
        assert_eq!(closing_issues(&connection, &repository, 9).unwrap(), None);

        save_closing_issues(
            &mut connection,
            &repository,
            5,
            "2026-03-08T12:00:00Z".into(),
            Vec::new(),
        )
        .unwrap();
        let stale = save_closing_issues(
            &mut connection,
            &repository,
            5,
            "2026-03-08T11:00:00Z".into(),
            vec![issue],
        )
        .unwrap();
        assert!(stale.is_empty());
        assert_eq!(
            closing_issues(&connection, &repository, 5).unwrap(),
            Some(Vec::new())
        );

        super::super::remove(&connection, &repository).unwrap();
        assert_eq!(closing_issues(&connection, &repository, 5).unwrap(), None);
    }
}
