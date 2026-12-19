use super::*;
use crate::{models::PullRequest, settings::SyncReplacements};
use serde_json::{json, Value};

const FIRST: &str = "2026-01-02T03:04:05Z";
const SECOND: &str = "2026-01-02T04:05:06Z";

fn repository() -> Repository {
    Repository {
        id: 64,
        full_name: "owner/name".into(),
        ..Default::default()
    }
}

fn add_row(connection: &Connection, number: u64, pull: bool, state: &str, updated: &str) {
    let payload = json!({
        "number": number,
        "title": "Keep title",
        "url": "",
        "labels": ["keep-label"],
        "state": state,
        "createdAt": FIRST,
        "updatedAt": updated,
        "draft": false,
        "headSha": "keep-head",
        "experimentalField": "also preserve"
    });
    let kind = if pull { 2 } else { 1 };
    connection.execute(
        "INSERT INTO activity (repository_id, kind, item_key, updated_at, payload) VALUES ('64', ?1, ?2, ?3, ?4)",
        params![kind, number.to_string(), updated, payload.to_string()],
    ).unwrap();
}

fn pull_payload(connection: &Connection, number: u64) -> String {
    connection.query_row(
        "SELECT payload FROM activity WHERE repository_id = '64' AND kind = 2 AND item_key = ?1",
        [number.to_string()],
        |row| row.get::<_, String>(0),
    ).unwrap()
}

fn patch(number: u64, updated_at: &str) -> ParticipantPatch {
    ParticipantPatch {
        number,
        pull: true,
        updated_at: updated_at.into(),
        assignees: None,
        requested_reviewers: Some(vec!["octocat".into()]),
    }
}

#[test]
fn upgrades_v1_without_rewriting_activity_and_prioritizes_open_work() {
    let directory = tempfile::tempdir().unwrap();
    let repo = repository();
    let mut connection = Connection::open(directory.path().join("cache.sqlite3")).unwrap();
    super::super::initialize(&mut connection).unwrap();
    super::super::reset(&mut connection, &repo).unwrap();
    add_row(&connection, 1, true, "closed", SECOND);
    add_row(&connection, 2, false, "open", SECOND);
    add_row(&connection, 3, true, "open", FIRST);
    let unchanged = pull_payload(&connection, 3);
    drop(connection);

    let mut connection = super::super::open(directory.path()).unwrap();
    assert_eq!(
        connection
            .pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))
            .unwrap(),
        2
    );
    assert_eq!(pull_payload(&connection, 3), unchanged);
    assert_eq!(
        super::super::conversation_counts(&connection, &repo).unwrap(),
        (1, 2)
    );
    let first = claim(&mut connection, &repo, 1, 100).unwrap();
    assert_eq!(first[0].number, 3);
    assert!(first[0].assignees && first[0].review_requests);
    let next = claim(&mut connection, &repo, 2, 100).unwrap();
    assert_eq!(
        next.iter()
            .map(|candidate| candidate.number)
            .collect::<Vec<_>>(),
        [2, 1]
    );
    assert!(next
        .iter()
        .all(|candidate| candidate.assignees && !candidate.review_requests));
    assert!(claim(&mut connection, &repo, 3, 399).unwrap().is_empty());
    assert_eq!(claim(&mut connection, &repo, 3, 400).unwrap().len(), 3);
}

#[test]
fn applies_only_pending_fields_for_the_exact_revision_and_preserves_cache_fields() {
    let directory = tempfile::tempdir().unwrap();
    let repo = repository();
    let mut connection = super::super::open(directory.path()).unwrap();
    super::super::reset(&mut connection, &repo).unwrap();
    add_row(&connection, 3, true, "open", FIRST);
    assert!(has_pending_participants(&connection, &repo).unwrap());

    assert!(
        save_participants(&mut connection, &repo, &[patch(3, SECOND)])
            .unwrap()
            .is_empty()
    );
    let wrong = Repository {
        full_name: "owner/other".into(),
        ..repo.clone()
    };
    assert!(
        save_participants(&mut connection, &wrong, &[patch(3, FIRST)])
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        save_participants(&mut connection, &repo, &[patch(3, FIRST)])
            .unwrap()
            .len(),
        1
    );
    let partial = claim(&mut connection, &repo, 1, 100).unwrap();
    assert!(partial[0].assignees && !partial[0].review_requests);

    let mut finish = patch(3, FIRST);
    finish.assignees = Some(Vec::new());
    finish.requested_reviewers = Some(vec!["ignore-already-confirmed".into()]);
    let saved = save_participants(&mut connection, &repo, &[finish]).unwrap();
    assert_eq!(saved[0].assignees, Some(Vec::new()));
    assert_eq!(saved[0].requested_reviewers, None);
    assert!(!has_pending_participants(&connection, &repo).unwrap());
    let payload: Value = serde_json::from_str(&pull_payload(&connection, 3)).unwrap();
    assert_eq!(payload["title"], "Keep title");
    assert_eq!(payload["headSha"], "keep-head");
    assert_eq!(payload["labels"], json!(["keep-label"]));
    assert_eq!(payload["experimentalField"], "also preserve");
    assert_eq!(payload["requestedReviewers"], json!(["octocat"]));
    assert_eq!(payload["reviewersVersion"], FIRST);
    assert_eq!(payload["assignees"], json!([]));
}

#[test]
fn changed_open_pull_enqueues_reviews_and_removed_repository_cascades_work() {
    let directory = tempfile::tempdir().unwrap();
    let repo = repository();
    let mut connection = super::super::open(directory.path()).unwrap();
    super::super::reset(&mut connection, &repo).unwrap();
    add_row(&connection, 3, true, "open", FIRST);
    save_participants(&mut connection, &repo, &[patch(3, FIRST)]).unwrap();
    let previous: PullRequest = serde_json::from_str(&pull_payload(&connection, 3)).unwrap();
    let mut cache = super::super::empty_cache(&repo);
    cache.snapshot.pull_requests.push(PullRequest {
        updated_at: SECOND.into(),
        assignees: Some(vec!["assignee".into()]),
        ..previous
    });
    let delta =
        super::super::save_sync(&mut connection, &cache, SyncReplacements::default()).unwrap();
    assert_eq!(delta.snapshot.participants_pending, Some(true));

    let work = claim(&mut connection, &repo, 1, 100).unwrap();
    assert_eq!(work[0].updated_at, SECOND);
    assert!(!work[0].assignees && work[0].review_requests);
    assert!(
        save_participants(&mut connection, &repo, &[patch(3, FIRST)])
            .unwrap()
            .is_empty()
    );
    let snapshot = super::super::snapshot(&mut connection, &repo).unwrap();
    assert_eq!(
        snapshot.pull_requests[0].requested_reviewers,
        Some(vec!["octocat".into()])
    );
    super::super::remove(&connection, &repo).unwrap();
    assert!(!has_pending_participants(&connection, &repo).unwrap());
}
