use std::collections::HashMap;

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use crate::{
    models::{IssueComment, PullDiscussion, PullReviewEntry, Repository},
    settings::DiscussionUpdate,
};

use super::{begin, current_update, read_items, upsert, Activity, DbResult, Kind};

#[derive(Clone, Default, Deserialize, Serialize)]
struct ReviewCollections {
    number: u64,
    comments_started_at: Option<String>,
    reviews: ReviewCollection,
    line_comments: ReviewCollection,
}

#[derive(Clone, Default, Deserialize, Serialize)]
struct ReviewCollection {
    started_at: Option<String>,
    entries: Vec<PullReviewEntry>,
}

impl ReviewCollections {
    fn entries(self) -> Vec<PullReviewEntry> {
        self.reviews
            .entries
            .into_iter()
            .chain(self.line_comments.entries)
            .collect()
    }
}

impl ReviewCollection {
    fn replace(&mut self, entries: Option<Vec<PullReviewEntry>>, started_at: &str) -> bool {
        if let Some(entries) = entries {
            if self
                .started_at
                .as_deref()
                .is_none_or(|previous| current_update(started_at, previous))
            {
                self.entries = entries;
                self.started_at = Some(started_at.into());
                return true;
            }
        }
        false
    }
}

impl Activity for ReviewCollections {
    const KIND: Kind = Kind::PullReviews;
    fn key(&self) -> u64 {
        self.number
    }
}

pub(in crate::settings) fn discussion_comments(
    connection: &Connection,
    repository: &Repository,
    number: u64,
    keys: &[u64],
) -> DbResult<Vec<IssueComment>> {
    let mut comments = read_items::<IssueComment>(connection, repository, keys)?;
    comments.retain(|comment| comment.issue_number == number);
    Ok(comments)
}

pub(in crate::settings) fn discussion_reviews(
    connection: &Connection,
    repository: &Repository,
    number: u64,
) -> DbResult<Vec<PullReviewEntry>> {
    Ok(
        read_items::<ReviewCollections>(connection, repository, &[number])?
            .pop()
            .map_or_else(Vec::new, ReviewCollections::entries),
    )
}

pub(in crate::settings) fn save_discussion(
    connection: &mut Connection,
    repository: &Repository,
    number: u64,
    update: DiscussionUpdate,
) -> DbResult<PullDiscussion> {
    let transaction = begin(connection)?;
    let id = repository.id.to_string();
    let mut collections = read_items::<ReviewCollections>(&transaction, repository, &[number])?
        .pop()
        .unwrap_or_else(|| ReviewCollections {
            number,
            ..Default::default()
        });
    let accepted_comments = update.comments.filter(|_| {
        collections
            .comments_started_at
            .as_deref()
            .is_none_or(|previous| current_update(&update.started_at, previous))
    });
    let comments_updated = accepted_comments.is_some();
    let (comments, removed_comment_ids) = if let Some(incoming) = accepted_comments {
        let changes = reconcile_comments(
            &transaction,
            repository,
            number,
            incoming,
            update.known_comments,
        )?;
        collections.comments_started_at = Some(update.started_at.clone());
        changes
    } else {
        (Vec::new(), Vec::new())
    };
    let updated_reviews = collections
        .reviews
        .replace(update.reviews, &update.started_at);
    let updated_line_comments = collections
        .line_comments
        .replace(update.line_comments, &update.started_at);
    if comments_updated || updated_reviews || updated_line_comments {
        upsert(&transaction, &id, std::slice::from_ref(&collections))?;
    }
    transaction.commit()?;
    Ok(PullDiscussion {
        comments,
        removed_comment_ids,
        reviews: collections.entries(),
        errors: Vec::new(),
    })
}

fn reconcile_comments(
    connection: &Connection,
    repository: &Repository,
    number: u64,
    incoming: Vec<IssueComment>,
    known: Vec<IssueComment>,
) -> DbResult<(Vec<IssueComment>, Vec<u64>)> {
    if incoming
        .iter()
        .any(|comment| comment.issue_number != number)
    {
        return Err("GitHub returned a comment for a different discussion.".into());
    }
    let id = repository.id.to_string();
    upsert(connection, &id, &incoming)?;
    // Read only fetched IDs so an older API payload cannot replace a newer
    // comment in the response or require loading the entire repository cache.
    let mut keys: Vec<_> = incoming.iter().map(|comment| comment.id).collect();
    keys.sort_unstable();
    keys.dedup();
    let comments = read_items::<IssueComment>(connection, repository, &keys)?;
    if comments
        .iter()
        .any(|comment| comment.issue_number != number)
    {
        return Err("The cached comment belongs to a different discussion.".into());
    }

    let missing: HashMap<_, _> = known
        .into_iter()
        .filter(|comment| {
            comment.issue_number == number && keys.binary_search(&comment.id).is_err()
        })
        .map(|comment| (comment.id, comment))
        .collect();
    let missing_keys: Vec<_> = missing.keys().copied().collect();
    let mut removed = Vec::new();
    if !missing_keys.is_empty() {
        let current = discussion_comments(connection, repository, number, &missing_keys)?;
        let mut delete = connection.prepare_cached(
            "DELETE FROM activity WHERE repository_id = ?1 AND kind = ?2 AND item_key = ?3",
        )?;
        for comment in current {
            if missing.get(&comment.id) == Some(&comment) {
                delete.execute(params![id, Kind::Comment as i64, comment.id.to_string()])?;
                removed.push(comment.id);
            }
        }
        removed.sort_unstable();
    }
    Ok((comments, removed))
}
