use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::models::{DiscussionMarker, Repository};

use super::{begin, read_items, upsert, Activity, DbResult, Kind};

#[derive(Clone, Deserialize, Serialize)]
struct DiscussionMarkersRecord {
    number: u64,
    pull: bool,
    started_at: String,
    markers: Vec<DiscussionMarker>,
}

impl Activity for DiscussionMarkersRecord {
    const KIND: Kind = Kind::DiscussionMarkers;

    fn key(&self) -> u64 {
        // GitHub issues and pull requests share one number sequence per repo.
        self.number
    }

    fn updated_at(&self) -> Option<&str> {
        Some(&self.started_at)
    }
}

pub(in crate::settings) fn discussion_markers(
    connection: &Connection,
    repository: &Repository,
    number: u64,
    pull: bool,
) -> DbResult<Option<Vec<DiscussionMarker>>> {
    Ok(
        read_items::<DiscussionMarkersRecord>(connection, repository, &[number])?
            .pop()
            .filter(|record| record.pull == pull)
            .map(|record| record.markers),
    )
}

pub(in crate::settings) fn save_discussion_markers(
    connection: &mut Connection,
    repository: &Repository,
    number: u64,
    pull: bool,
    started_at: String,
    markers: Vec<DiscussionMarker>,
) -> DbResult<Vec<DiscussionMarker>> {
    let transaction = begin(connection)?;
    let record = DiscussionMarkersRecord {
        number,
        pull,
        started_at,
        markers,
    };
    upsert(&transaction, &repository.id.to_string(), &[record])?;
    // Return the committed state if a later request has already succeeded.
    let markers = discussion_markers(&transaction, repository, number, pull)?
        .ok_or("Could not read the cached discussion markers.")?;
    transaction.commit()?;
    Ok(markers)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_complete_empty_results_and_ignores_stale_markers() {
        let directory = tempfile::tempdir().unwrap();
        let mut connection = super::super::open(directory.path()).unwrap();
        let repository = Repository {
            id: 1,
            full_name: "acme/demo".into(),
            ..Default::default()
        };
        super::super::reset(&mut connection, &repository).unwrap();
        assert_eq!(
            discussion_markers(&connection, &repository, 5, true).unwrap(),
            None
        );

        let marker = DiscussionMarker {
            id: "review-comment:42".into(),
            is_resolved: Some(true),
            is_outdated: Some(false),
            is_collapsed: None,
            minimized_reason: None,
        };
        save_discussion_markers(
            &mut connection,
            &repository,
            5,
            true,
            "2026-03-08T10:00:00Z".into(),
            vec![marker.clone()],
        )
        .unwrap();
        assert_eq!(
            discussion_markers(&connection, &repository, 5, false).unwrap(),
            None
        );
        save_discussion_markers(
            &mut connection,
            &repository,
            5,
            true,
            "2026-03-08T12:00:00Z".into(),
            Vec::new(),
        )
        .unwrap();

        let stale = save_discussion_markers(
            &mut connection,
            &repository,
            5,
            true,
            "2026-03-08T11:00:00Z".into(),
            vec![marker],
        )
        .unwrap();
        assert!(stale.is_empty());
        assert_eq!(
            discussion_markers(&connection, &repository, 5, true).unwrap(),
            Some(Vec::new())
        );
        super::super::remove(&connection, &repository).unwrap();
        assert_eq!(
            discussion_markers(&connection, &repository, 5, true).unwrap(),
            None
        );
    }
}
