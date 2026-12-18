use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension};

use crate::models::{ParticipantCandidate, ParticipantPatch, Repository};

use super::{begin, DbResult, Kind};

// Claim failed or incomplete lookups for a while to let later items make progress.
const RETRY_DELAY_SECONDS: i64 = 5 * 60;

pub(super) fn initialize(connection: &mut Connection) -> rusqlite::Result<()> {
    let transaction = begin(connection)?;
    let version =
        transaction.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))?;
    if version == 2 {
        return Ok(());
    }

    transaction.execute_batch(
        "CREATE TABLE participant_work (
            repository_id TEXT NOT NULL,
            kind INTEGER NOT NULL,
            item_key TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            priority INTEGER NOT NULL,
            assignees INTEGER NOT NULL,
            review_requests INTEGER NOT NULL,
            eligible_at INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (repository_id, kind, item_key),
            FOREIGN KEY (repository_id, kind, item_key)
                REFERENCES activity(repository_id, kind, item_key) ON DELETE CASCADE
        ) WITHOUT ROWID;
        CREATE INDEX participant_work_schedule
            ON participant_work(repository_id, priority, eligible_at, updated_at DESC);
        CREATE VIEW participant_work_needed AS
            SELECT repository_id, kind, item_key, updated_at,
                CASE WHEN json_extract(valid_payload, '$.state') = 'open' THEN
                    CASE WHEN kind = 2 THEN 0 ELSE 1 END
                ELSE 2 END AS priority,
                json_type(valid_payload, '$.assignees') IS NOT 'array' AS assignees,
                kind = 2 AND json_extract(valid_payload, '$.state') IS 'open' AND (
                    json_type(valid_payload, '$.requestedReviewers') IS NOT 'array'
                    OR json_extract(valid_payload, '$.reviewersVersion') IS NOT updated_at
                ) AS review_requests
            FROM (
                SELECT repository_id, kind, item_key, updated_at,
                    CASE WHEN json_valid(payload) THEN payload END AS valid_payload
                FROM activity WHERE kind IN (1, 2)
            )
            WHERE valid_payload IS NOT NULL AND (assignees OR review_requests);
        INSERT INTO participant_work
            (repository_id, kind, item_key, updated_at, priority, assignees, review_requests)
            SELECT repository_id, kind, item_key, updated_at, priority, assignees, review_requests
            FROM participant_work_needed;
        CREATE TRIGGER participant_work_insert AFTER INSERT ON activity
        WHEN NEW.kind IN (1, 2)
        BEGIN
            INSERT INTO participant_work
                (repository_id, kind, item_key, updated_at, priority, assignees, review_requests)
                SELECT repository_id, kind, item_key, updated_at, priority, assignees, review_requests
                FROM participant_work_needed
                WHERE repository_id = NEW.repository_id AND kind = NEW.kind AND item_key = NEW.item_key;
        END;
        CREATE TRIGGER participant_work_update AFTER UPDATE OF payload, updated_at ON activity
        WHEN NEW.kind IN (1, 2)
        BEGIN
            DELETE FROM participant_work
                WHERE repository_id = NEW.repository_id AND kind = NEW.kind AND item_key = NEW.item_key
                AND NOT EXISTS (
                    SELECT 1 FROM participant_work_needed
                    WHERE repository_id = NEW.repository_id AND kind = NEW.kind AND item_key = NEW.item_key
                );
            INSERT INTO participant_work
                (repository_id, kind, item_key, updated_at, priority, assignees, review_requests)
                SELECT repository_id, kind, item_key, updated_at, priority, assignees, review_requests
                FROM participant_work_needed
                WHERE repository_id = NEW.repository_id AND kind = NEW.kind AND item_key = NEW.item_key
                ON CONFLICT(repository_id, kind, item_key) DO UPDATE SET
                    eligible_at = CASE WHEN participant_work.updated_at = excluded.updated_at
                                       THEN participant_work.eligible_at ELSE 0 END,
                    updated_at = excluded.updated_at,
                    priority = excluded.priority,
                    assignees = excluded.assignees,
                    review_requests = excluded.review_requests
                WHERE participant_work.updated_at != excluded.updated_at
                    OR participant_work.priority != excluded.priority
                    OR participant_work.assignees != excluded.assignees
                    OR participant_work.review_requests != excluded.review_requests;
        END;
        PRAGMA user_version = 2;",
    )?;
    transaction.commit()
}

pub(in crate::settings) fn has_pending_participants(
    connection: &Connection,
    repository: &Repository,
) -> DbResult<bool> {
    Ok(connection.query_row(
        "SELECT EXISTS(
             SELECT 1 FROM participant_work AS work
             WHERE work.repository_id = ?1 AND EXISTS (
                 SELECT 1 FROM repositories WHERE id = work.repository_id AND name = ?2
             )
         )",
        params![repository.id.to_string(), repository.full_name],
        |row| row.get(0),
    )?)
}

pub(in crate::settings) fn participant_candidates(
    connection: &mut Connection,
    repository: &Repository,
    limit: usize,
) -> DbResult<Vec<ParticipantCandidate>> {
    let now = i64::try_from(SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs())?;
    claim(connection, repository, limit, now)
}

fn claim(
    connection: &mut Connection,
    repository: &Repository,
    limit: usize,
    now: i64,
) -> DbResult<Vec<ParticipantCandidate>> {
    let transaction = begin(connection)?;
    let id = repository.id.to_string();
    let mut candidates = Vec::new();
    {
        let mut select = transaction.prepare_cached(
            "SELECT kind, item_key, updated_at, assignees, review_requests
             FROM participant_work AS work
             WHERE work.repository_id = ?1 AND priority = ?2 AND eligible_at <= ?3
                 AND EXISTS (
                     SELECT 1 FROM repositories WHERE id = work.repository_id AND name = ?4
                 )
             ORDER BY eligible_at, updated_at DESC
             LIMIT ?5",
        )?;
        let mut reserve = transaction.prepare_cached(
            "UPDATE participant_work SET eligible_at = ?4
             WHERE repository_id = ?1 AND kind = ?2 AND item_key = ?3",
        )?;
        for priority in 0..=2 {
            let remaining = i64::try_from(limit - candidates.len())?;
            if remaining == 0 {
                break;
            }
            let items = select
                .query_map(
                    params![id, priority, now, repository.full_name, remaining],
                    |row| {
                        Ok((
                            row.get::<_, i64>(0)?,
                            row.get::<_, String>(1)?,
                            row.get(2)?,
                            row.get(3)?,
                            row.get(4)?,
                        ))
                    },
                )?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            for (kind, key, updated_at, assignees, review_requests) in items {
                candidates.push(ParticipantCandidate {
                    number: key.parse()?,
                    pull: kind == Kind::PullRequest as i64,
                    updated_at,
                    assignees,
                    review_requests,
                });
                reserve.execute(params![id, kind, key, now + RETRY_DELAY_SECONDS])?;
            }
        }
    }
    transaction.commit()?;
    Ok(candidates)
}

pub(in crate::settings) fn save_participants(
    connection: &mut Connection,
    repository: &Repository,
    patches: &[ParticipantPatch],
) -> DbResult<Vec<ParticipantPatch>> {
    let transaction = begin(connection)?;
    let id = repository.id.to_string();
    let mut updates = Vec::new();
    {
        let mut find = transaction.prepare_cached(
            "SELECT assignees, review_requests FROM participant_work AS work
             WHERE repository_id = ?1 AND kind = ?2 AND item_key = ?3 AND updated_at = ?4
                 AND EXISTS (
                     SELECT 1 FROM repositories WHERE id = work.repository_id AND name = ?5
                 )",
        )?;
        let mut write = transaction.prepare_cached(
            "UPDATE activity
             SET payload = json_patch(payload, ?5)
             WHERE repository_id = ?1 AND kind = ?2 AND item_key = ?3 AND updated_at = ?4",
        )?;
        for patch in patches {
            let kind = if patch.pull {
                Kind::PullRequest
            } else {
                Kind::Issue
            } as i64;
            let number = patch.number.to_string();
            let pending = find
                .query_row(
                    params![id, kind, number, patch.updated_at, repository.full_name],
                    |row| Ok((row.get::<_, bool>(0)?, row.get::<_, bool>(1)?)),
                )
                .optional()?;
            let Some((assignees, reviews)) = pending else {
                continue;
            };
            let mut fields = serde_json::Map::new();
            if let Some(assignees) = patch.assignees.as_ref().filter(|_| assignees) {
                fields.insert("assignees".into(), serde_json::to_value(assignees)?);
            }
            if let Some(reviewers) = patch.requested_reviewers.as_ref().filter(|_| reviews) {
                fields.insert(
                    "requestedReviewers".into(),
                    serde_json::to_value(reviewers)?,
                );
                fields.insert(
                    "reviewersVersion".into(),
                    serde_json::to_value(&patch.updated_at)?,
                );
            }
            if fields.is_empty() {
                continue;
            }
            write.execute(params![
                id,
                kind,
                number,
                patch.updated_at,
                serde_json::to_string(&fields)?
            ])?;
            updates.push(ParticipantPatch {
                number: patch.number,
                pull: patch.pull,
                updated_at: patch.updated_at.clone(),
                assignees: patch.assignees.clone().filter(|_| assignees),
                requested_reviewers: patch.requested_reviewers.clone().filter(|_| reviews),
            });
        }
    }
    transaction.commit()?;
    Ok(updates)
}

#[cfg(test)]
mod tests;
