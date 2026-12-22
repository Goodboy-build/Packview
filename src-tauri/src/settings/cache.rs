mod discussion;
mod discussion_markers;
mod issue_details;
mod pull_development;

use std::{fs, path::Path, time::Duration};

use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{de::DeserializeOwned, Serialize};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};

use crate::models::{
    Alert, Issue, IssueComment, PageValidator, PullRequest, Release, Repository, RepositoryDelta,
    RepositorySnapshot,
};

use super::{RepositoryCache, SyncReplacements};

mod participants;
pub(super) use participants::{
    has_pending_participants, participant_candidates, save_participants,
};

pub(in crate::settings) use discussion::{
    discussion_comments, discussion_reviews, save_discussion,
};
pub(in crate::settings) use discussion_markers::{discussion_markers, save_discussion_markers};
pub(in crate::settings) use issue_details::{
    issue_details, issue_links, save_issue_details, save_issue_links,
};
pub(in crate::settings) use pull_development::{pull_development, save_pull_development};

type DbResult<T> = Result<T, Box<dyn std::error::Error>>;

#[derive(Clone, Copy)]
enum Kind {
    Issue = 1,
    PullRequest,
    Comment,
    Release,
    Alert,
    PullReviews,
    IssueDetails,
    PullDevelopment,
    DiscussionMarkers,
}

trait Activity: DeserializeOwned + Serialize + Clone {
    const KIND: Kind;
    fn key(&self) -> u64;
    fn updated_at(&self) -> Option<&str> {
        None
    }
}

macro_rules! activity {
    ($model:ty, $kind:ident, $key:ident $(, $updated:ident)?) => {
        impl Activity for $model {
            const KIND: Kind = Kind::$kind;
            fn key(&self) -> u64 {
                self.$key
            }
            $(fn updated_at(&self) -> Option<&str> {
                Some(&self.$updated)
            })?
        }
    };
}

activity!(Issue, Issue, number, updated_at);
activity!(PullRequest, PullRequest, number, updated_at);
activity!(IssueComment, Comment, id, updated_at);
activity!(Release, Release, id);
activity!(Alert, Alert, number);

pub(super) fn open(directory: &Path) -> DbResult<Connection> {
    fs::create_dir_all(directory)?;
    let path = directory.join("cache.sqlite3");
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    if let Err(error) = options.open(&path) {
        if error.kind() != std::io::ErrorKind::AlreadyExists {
            return Err(error.into());
        }
    }

    let mut connection = Connection::open(path)?;
    connection.busy_timeout(Duration::from_secs(5))?;
    connection.pragma_update(None, "foreign_keys", true)?;
    let version =
        connection.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))?;
    match version {
        0 => {
            initialize(&mut connection)?;
            participants::initialize(&mut connection)?;
        }
        1 => participants::initialize(&mut connection)?,
        2 => {}
        _ => return Err(format!("Unsupported activity database version {version}.").into()),
    }
    Ok(connection)
}

fn initialize(connection: &mut Connection) -> rusqlite::Result<()> {
    let transaction = begin(connection)?;
    let version =
        transaction.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))?;
    if version != 0 {
        return Ok(());
    }
    transaction.execute_batch(
        "CREATE TABLE IF NOT EXISTS repositories (
            id TEXT PRIMARY KEY NOT NULL,
            name TEXT NOT NULL COLLATE NOCASE,
            metadata TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS activity (
            repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
            kind INTEGER NOT NULL,
            item_key TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            payload TEXT NOT NULL,
            UNIQUE (repository_id, kind, item_key)
        );
        CREATE TABLE IF NOT EXISTS conversation_counts (
            repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
            kind INTEGER NOT NULL,
            count INTEGER NOT NULL,
            PRIMARY KEY (repository_id, kind)
        ) WITHOUT ROWID;
        INSERT OR REPLACE INTO conversation_counts
            SELECT repository_id, kind, COUNT(*) FROM activity WHERE kind IN (1, 2)
            GROUP BY repository_id, kind;
        CREATE TRIGGER IF NOT EXISTS count_conversation_insert AFTER INSERT ON activity
        WHEN NEW.kind IN (1, 2)
        BEGIN
            INSERT INTO conversation_counts VALUES (NEW.repository_id, NEW.kind, 1)
            ON CONFLICT(repository_id, kind) DO UPDATE SET count = count + 1;
        END;
        CREATE TRIGGER IF NOT EXISTS count_conversation_delete AFTER DELETE ON activity
        WHEN OLD.kind IN (1, 2)
        BEGIN
            UPDATE conversation_counts SET count = count - 1
            WHERE repository_id = OLD.repository_id AND kind = OLD.kind;
        END;
        PRAGMA user_version = 1;",
    )?;
    transaction.commit()
}

fn begin(connection: &mut Connection) -> rusqlite::Result<Transaction<'_>> {
    connection.transaction_with_behavior(TransactionBehavior::Immediate)
}

pub(super) fn empty_cache(repository: &Repository) -> RepositoryCache {
    RepositoryCache {
        snapshot: RepositorySnapshot {
            repository: repository.clone(),
            ..Default::default()
        },
        ..Default::default()
    }
}

pub(super) fn metadata(
    connection: &Connection,
    repository: &Repository,
) -> DbResult<Option<RepositoryCache>> {
    let saved = connection
        .query_row(
            "SELECT name, metadata FROM repositories WHERE id = ?1",
            [repository.id.to_string()],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
        )
        .optional()?;
    saved
        .map(|(name, data)| {
            if !name.eq_ignore_ascii_case(&repository.full_name) {
                return Err("The activity cache belongs to a different repository name.".into());
            }
            let mut cache: RepositoryCache = serde_json::from_str(&data)?;
            cache.snapshot.repository = repository.clone();
            Ok(cache)
        })
        .transpose()
}

fn write_metadata(connection: &Connection, cache: &RepositoryCache) -> DbResult<()> {
    let snapshot = &cache.snapshot;
    let metadata = RepositoryCache {
        snapshot: snapshot_metadata(snapshot),
        sync: cache.sync.clone(),
    };
    connection.execute(
        "INSERT INTO repositories (id, name, metadata) VALUES (?1, ?2, ?3)
         ON CONFLICT(id) DO UPDATE SET metadata = excluded.metadata
         WHERE repositories.name = excluded.name AND repositories.metadata != excluded.metadata",
        params![
            snapshot.repository.id.to_string(),
            snapshot.repository.full_name,
            serde_json::to_string(&metadata)?
        ],
    )?;
    Ok(())
}

pub(super) fn snapshot_metadata(snapshot: &RepositorySnapshot) -> RepositorySnapshot {
    RepositorySnapshot {
        repository: snapshot.repository.clone(),
        issues_status: snapshot.issues_status.clone(),
        pull_requests_status: snapshot.pull_requests_status.clone(),
        comments_status: snapshot.comments_status.clone(),
        releases_status: snapshot.releases_status.clone(),
        alerts_status: snapshot.alerts_status.clone(),
        alerts_availability: snapshot.alerts_availability.clone(),
        pinned_issue_numbers: snapshot.pinned_issue_numbers.clone(),
        ..Default::default()
    }
}

pub(super) fn reset(connection: &mut Connection, repository: &Repository) -> DbResult<()> {
    let transaction = begin(connection)?;
    transaction.execute(
        "DELETE FROM repositories WHERE id = ?1",
        [repository.id.to_string()],
    )?;
    write_metadata(&transaction, &empty_cache(repository))?;
    transaction.commit()?;
    Ok(())
}

pub(super) fn remove(connection: &Connection, repository: &Repository) -> DbResult<()> {
    connection.execute(
        "DELETE FROM repositories WHERE id = ?1 AND name = ?2",
        params![repository.id.to_string(), repository.full_name],
    )?;
    Ok(())
}

pub(super) fn snapshot(
    connection: &mut Connection,
    repository: &Repository,
) -> DbResult<RepositorySnapshot> {
    let transaction = connection.transaction()?;
    let Some(cache) = metadata(&transaction, repository)? else {
        return Ok(empty_cache(repository).snapshot);
    };
    let mut snapshot = cache.snapshot;
    let id = repository.id.to_string();
    snapshot.issues = read_section(&transaction, &id)?;
    snapshot.pull_requests = read_section(&transaction, &id)?;
    snapshot.comments = read_section(&transaction, &id)?;
    snapshot.releases = read_section(&transaction, &id)?;
    snapshot.alerts = read_section(&transaction, &id)?;
    snapshot.participants_pending = Some(has_pending_participants(&transaction, repository)?);
    Ok(snapshot)
}

fn read_section<T: Activity>(connection: &Connection, id: &str) -> DbResult<Vec<T>> {
    let mut statement = connection.prepare_cached(
        "SELECT payload FROM activity WHERE repository_id = ?1 AND kind = ?2 ORDER BY rowid",
    )?;
    let items = statement.query_map(params![id, T::KIND as i64], |row| row.get::<_, String>(0))?;
    items
        .map(|item| Ok(serde_json::from_str(&item?)?))
        .collect()
}

pub(super) fn pulls(
    connection: &Connection,
    repository: &Repository,
    keys: &[u64],
) -> DbResult<Vec<PullRequest>> {
    read_items(connection, repository, keys)
}

pub(super) fn issues(
    connection: &Connection,
    repository: &Repository,
    keys: &[u64],
) -> DbResult<Vec<Issue>> {
    read_items(connection, repository, keys)
}

fn read_items<T: Activity>(
    connection: &Connection,
    repository: &Repository,
    keys: &[u64],
) -> DbResult<Vec<T>> {
    let mut statement = connection.prepare_cached(
        "SELECT payload FROM activity WHERE repository_id = ?1 AND kind = ?2 AND item_key = ?3",
    )?;
    let id = repository.id.to_string();
    let mut items = Vec::new();
    for key in keys {
        if let Some(payload) = statement
            .query_row(params![id, T::KIND as i64, key.to_string()], |row| {
                row.get::<_, String>(0)
            })
            .optional()?
        {
            items.push(serde_json::from_str(&payload)?);
        }
    }
    Ok(items)
}

const ISSUE_MEMBERSHIP_QUERY: &str =
    "SELECT 1 FROM activity WHERE repository_id = ?1 AND kind = ?2 AND item_key = ?3";

pub(super) fn issue_exists(
    connection: &Connection,
    repository: &Repository,
    key: u64,
) -> DbResult<bool> {
    let mut statement = connection.prepare_cached(ISSUE_MEMBERSHIP_QUERY)?;
    Ok(statement.exists(params![
        repository.id.to_string(),
        Kind::Issue as i64,
        key.to_string()
    ])?)
}

pub(super) fn existing_issue_numbers(
    connection: &Connection,
    repository: &Repository,
    numbers: &[u64],
) -> DbResult<Vec<u64>> {
    let mut statement = connection.prepare_cached(ISSUE_MEMBERSHIP_QUERY)?;
    let id = repository.id.to_string();
    let mut existing = Vec::new();
    for &number in numbers {
        if statement.exists(params![id, Kind::Issue as i64, number.to_string()])? {
            existing.push(number);
        }
    }
    Ok(existing)
}

pub(super) fn conversation_counts(
    connection: &Connection,
    repository: &Repository,
) -> DbResult<(u64, u64)> {
    let id = repository.id.to_string();
    let mut statement = connection.prepare_cached(
        "SELECT count FROM conversation_counts WHERE repository_id = ?1 AND kind = ?2",
    )?;
    let mut count = |kind: Kind| -> DbResult<u64> {
        let count = statement
            .query_row(params![id, kind as i64], |row| row.get::<_, i64>(0))
            .optional()?
            .unwrap_or(0);
        Ok(u64::try_from(count)?)
    };
    Ok((count(Kind::Issue)?, count(Kind::PullRequest)?))
}

pub(super) fn save_pulls(
    connection: &mut Connection,
    repository: &Repository,
    items: &[PullRequest],
) -> DbResult<()> {
    let transaction = begin(connection)?;
    upsert(&transaction, &repository.id.to_string(), items)?;
    transaction.commit()?;
    Ok(())
}

pub(super) fn save_comment(
    connection: &mut Connection,
    repository: &Repository,
    item: &IssueComment,
) -> DbResult<()> {
    let transaction = begin(connection)?;
    upsert(
        &transaction,
        &repository.id.to_string(),
        std::slice::from_ref(item),
    )?;
    transaction.commit()?;
    Ok(())
}

pub(super) fn save_sync(
    connection: &mut Connection,
    cache: &RepositoryCache,
    replace: SyncReplacements,
) -> DbResult<RepositoryDelta> {
    let transaction = begin(connection)?;
    let input = &cache.snapshot;
    let id = input.repository.id.to_string();
    if let Some(name) = transaction
        .query_row(
            "SELECT name FROM repositories WHERE id = ?1",
            [&id],
            |row| row.get::<_, String>(0),
        )
        .optional()?
    {
        if !name.eq_ignore_ascii_case(&input.repository.full_name) {
            return Err("The activity cache belongs to a different repository name.".into());
        }
    }
    write_metadata(&transaction, cache)?;
    let mut snapshot = snapshot_metadata(input);
    snapshot.issues = upsert(&transaction, &id, &input.issues)?;
    snapshot.pull_requests = upsert(&transaction, &id, &input.pull_requests)?;
    snapshot.comments = upsert(&transaction, &id, &input.comments)?;
    snapshot.releases = upsert(&transaction, &id, &input.releases)?;
    snapshot.alerts = upsert(&transaction, &id, &input.alerts)?;
    snapshot.participants_pending =
        Some(has_pending_participants(&transaction, &input.repository)?);
    let mut delta = RepositoryDelta {
        snapshot,
        removed_issue_numbers: Vec::new(),
        removed_pull_request_numbers: Vec::new(),
        removed_comment_ids: Vec::new(),
        removed_release_ids: Vec::new(),
        removed_alert_numbers: Vec::new(),
    };
    if replace.releases {
        delta.removed_release_ids = delete_missing(
            &transaction,
            &id,
            Kind::Release,
            page_ids(&cache.sync.release_pages)?,
        )?;
    }
    if replace.alerts {
        delta.removed_alert_numbers = delete_missing(
            &transaction,
            &id,
            Kind::Alert,
            page_ids(&cache.sync.alert_pages)?,
        )?;
    }
    transaction.commit()?;
    Ok(delta)
}

fn page_ids(pages: &[PageValidator]) -> DbResult<impl Iterator<Item = u64> + '_> {
    if pages
        .iter()
        .any(|page| page.item_ids.len() != page.item_count)
    {
        return Err("The refreshed page membership is incomplete.".into());
    }
    Ok(pages.iter().flat_map(|page| page.item_ids.iter().copied()))
}

fn upsert<T: Activity>(connection: &Connection, id: &str, items: &[T]) -> DbResult<Vec<T>> {
    let mut previous = connection.prepare_cached(
        "SELECT updated_at FROM activity WHERE repository_id = ?1 AND kind = ?2 AND item_key = ?3",
    )?;
    let mut write = connection.prepare_cached(
        "INSERT INTO activity (repository_id, kind, item_key, updated_at, payload) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(repository_id, kind, item_key) DO UPDATE SET
            updated_at = excluded.updated_at, payload = excluded.payload
         WHERE activity.payload != excluded.payload",
    )?;
    let kind = T::KIND as i64;
    let mut changed = Vec::new();
    for item in items {
        let key = item.key().to_string();
        let updated_at = item.updated_at();
        if let Some(updated_at) = updated_at {
            let existing = previous
                .query_row(params![id, kind, key], |row| row.get::<_, String>(0))
                .optional()?;
            if existing.is_some_and(|existing| !current_update(updated_at, &existing)) {
                continue;
            }
        }
        let count = write.execute(params![
            id,
            kind,
            key,
            updated_at.unwrap_or_default(),
            serde_json::to_string(item)?
        ])?;
        if count > 0 {
            changed.push(item.clone());
        }
    }
    Ok(changed)
}

fn current_update(incoming: &str, existing: &str) -> bool {
    match (
        OffsetDateTime::parse(incoming, &Rfc3339),
        OffsetDateTime::parse(existing, &Rfc3339),
    ) {
        (Ok(incoming), Ok(existing)) => incoming >= existing,
        (Ok(_), Err(_)) => true,
        (Err(_), Ok(_)) => false,
        (Err(_), Err(_)) => incoming >= existing,
    }
}

fn delete_missing(
    connection: &Connection,
    repository: &str,
    kind: Kind,
    keys: impl IntoIterator<Item = u64>,
) -> DbResult<Vec<u64>> {
    connection.execute_batch(
        "CREATE TEMP TABLE IF NOT EXISTS incoming_keys (item_key TEXT PRIMARY KEY) WITHOUT ROWID;
         DELETE FROM incoming_keys;",
    )?;
    let mut insert =
        connection.prepare_cached("INSERT OR IGNORE INTO incoming_keys VALUES (?1)")?;
    for key in keys {
        insert.execute([key.to_string()])?;
    }
    let mut delete = connection.prepare_cached(
        "DELETE FROM activity WHERE repository_id = ?1 AND kind = ?2
         AND NOT EXISTS (SELECT 1 FROM incoming_keys WHERE incoming_keys.item_key = activity.item_key)
         RETURNING item_key",
    )?;
    let keys = delete.query_map(params![repository, kind as i64], |row| {
        row.get::<_, String>(0)
    })?;
    let mut removed = keys
        .map(|key| Ok(key?.parse()?))
        .collect::<DbResult<Vec<_>>>()?;
    removed.sort_unstable();
    Ok(removed)
}
