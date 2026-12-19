use std::collections::{HashMap, HashSet};

use super::{
    cli::{Cli, IncludedPage, RequestError},
    pull_request_from_issue, repository_endpoint,
    response::{ApiAlert, ApiComment, ApiIssue, ApiRelease},
    updates_endpoint,
};
use crate::models::{Alert, Issue, IssueComment, PageValidator, PullRequest, Release};

pub(crate) fn releases(
    full_name: &str,
    repository_id: u64,
    validators: &[PageValidator],
) -> Result<(Vec<Release>, Vec<PageValidator>), String> {
    let route = Route::new(full_name, repository_id, "/releases", "per_page=100")?;
    let cli = Cli::find()?;
    refresh(
        &route,
        validators,
        Some(|release: &Release| release.id),
        |endpoint, etag| {
            cli.included_page::<ApiRelease>(endpoint, etag)
                .map(|page| page.map(Into::into))
                .map_err(RequestError::into_message)
        },
    )
}

#[derive(Debug)]
pub(crate) enum AlertsResult {
    Enabled {
        items: Vec<Alert>,
        validators: Vec<PageValidator>,
    },
    Disabled,
    Inaccessible,
}

pub(crate) fn alerts(
    full_name: &str,
    repository_id: u64,
    validators: &[PageValidator],
) -> Result<AlertsResult, String> {
    let route = Route::new(
        full_name,
        repository_id,
        "/dependabot/alerts",
        "state=open&per_page=100",
    )?;
    let cli = Cli::find()?;
    let result = refresh(
        &route,
        validators,
        Some(|alert: &Alert| alert.number),
        |endpoint, etag| {
            cli.included_page::<ApiAlert>(endpoint, etag)
                .map(|page| page.map(Into::into))
        },
    );
    // The list itself establishes availability when readable, including for
    // users whose credentials cannot read repository administration settings.
    match result {
        Ok((items, validators)) => Ok(AlertsResult::Enabled { items, validators }),
        Err(RequestError::AlertsDisabled) => Ok(AlertsResult::Disabled),
        Err(RequestError::Inaccessible(_)) => Ok(AlertsResult::Inaccessible),
        Err(error) => Err(error.into_message()),
    }
}

type ConversationChanges = (
    Vec<Issue>,
    Result<Vec<PullRequest>, String>,
    Vec<PageValidator>,
    bool,
);

pub(crate) fn conversations(
    full_name: &str,
    repository_id: u64,
    since: &str,
    validators: &[PageValidator],
    fetch_issues: bool,
    fetch_pulls: bool,
) -> Result<ConversationChanges, String> {
    let route = Route::updates(
        full_name,
        repository_id,
        "/issues",
        "state=all&per_page=100",
        Some(since),
    )?;
    let cli = Cli::find()?;
    let (entries, validators) = refresh(&route, validators, None, |endpoint, etag| {
        cli.included_page::<ApiIssue>(endpoint, etag)
            .map_err(RequestError::into_message)
    })?;
    let stable = entries.is_empty() || pagination_unchanged::<ApiIssue>(&cli, &validators);
    let (pull_entries, issue_entries): (Vec<_>, Vec<_>) = entries
        .into_iter()
        .partition(|issue| issue.pull_request.is_some());
    let issues = if fetch_issues {
        issue_entries.into_iter().map(Into::into).collect()
    } else {
        Vec::new()
    };
    let pulls = if fetch_pulls {
        pull_entries
            .into_iter()
            .map(|issue| pull_request_from_issue(&cli, full_name, issue))
            .collect()
    } else {
        Ok(Vec::new())
    };
    Ok((issues, pulls, validators, stable))
}

pub(crate) fn comments(
    full_name: &str,
    repository_id: u64,
    since: Option<&str>,
    validators: &[PageValidator],
) -> Result<CommentChanges, String> {
    let route = Route::updates(
        full_name,
        repository_id,
        "/issues/comments",
        "per_page=100",
        since,
    )?;
    let cli = Cli::find()?;
    let (updates, validators) = refresh(&route, validators, None, |endpoint, etag| {
        cli.included_page::<ApiComment>(endpoint, etag)
            .map_err(RequestError::into_message)
    })?;
    let stable = since.is_none()
        || updates.is_empty()
        || pagination_unchanged::<ApiComment>(&cli, &validators);
    let comments = updates
        .into_iter()
        .map(TryInto::try_into)
        .collect::<Result<_, _>>()?;
    Ok((comments, validators, stable))
}

type CommentChanges = (Vec<IssueComment>, Vec<PageValidator>, bool);

fn pagination_unchanged<Item: serde::de::DeserializeOwned + Send + 'static>(
    cli: &Cli,
    pages: &[PageValidator],
) -> bool {
    outgoing_pages_unchanged(pages, |endpoint, etag| {
        cli.included_page::<Item>(endpoint, Some(etag))
            .is_ok_and(|page| page.items.is_none())
    })
}

fn outgoing_pages_unchanged(
    pages: &[PageValidator],
    mut revalidate: impl FnMut(&str, &str) -> bool,
) -> bool {
    // Movement before any page boundary can shift a row past an offset we've
    // already read. Keep the old cutoff if we can't confirm those boundaries.
    pages
        .iter()
        .filter(|page| page.next_endpoint.is_some())
        .all(|page| {
            page.etag
                .as_deref()
                .is_some_and(|etag| revalidate(&page.endpoint, etag))
        })
}

struct Route {
    path: String,
    numeric_path: String,
    query: String,
}

impl Route {
    fn new(full_name: &str, repository_id: u64, suffix: &str, query: &str) -> Result<Self, String> {
        Ok(Self {
            path: repository_endpoint(full_name, suffix)?,
            numeric_path: format!("repositories/{repository_id}{suffix}"),
            query: query.to_owned(),
        })
    }

    fn updates(
        full_name: &str,
        repository_id: u64,
        path: &str,
        query: &str,
        since: Option<&str>,
    ) -> Result<Self, String> {
        let endpoint = updates_endpoint(full_name, &format!("{path}?{query}"), since)?;
        let (_, query) = endpoint.split_once('?').ok_or_else(invalid_pagination)?;
        Self::new(full_name, repository_id, path, query)
    }

    fn first(&self) -> String {
        format!("{}?{}", self.path, self.query)
    }

    fn next_from_links(&self, links: &[String]) -> Result<Option<String>, String> {
        for entry in links.iter().flat_map(|link| link.split(',')) {
            if let Some((url, attributes)) = entry.trim().split_once('>') {
                if attributes
                    .split(';')
                    .any(|attribute| attribute.trim() == "rel=\"next\"")
                {
                    let endpoint = url
                        .strip_prefix("<https://api.github.com/")
                        .and_then(|endpoint| self.normalize_next(endpoint))
                        .ok_or_else(invalid_pagination)?;
                    return Ok(Some(endpoint));
                }
            }
        }
        Ok(None)
    }

    fn normalize_next(&self, endpoint: &str) -> Option<String> {
        let (path, query) = endpoint.split_once('?')?;
        if !path.eq_ignore_ascii_case(&self.path) && path != self.numeric_path {
            return None;
        }
        let mut next = None;
        for param in query.split('&') {
            let (key, value) = param.split_once('=')?;
            match key {
                _ if self
                    .query
                    .split('&')
                    .any(|expected| equivalent_param(expected, param)) => {}
                "after" if self.query.starts_with("state=open&") && valid_cursor(value) => {
                    if next.replace(param).is_some() {
                        return None;
                    }
                }
                "page"
                    if value.parse::<u32>().is_ok_and(|page| page > 1)
                        && value.bytes().all(|byte| byte.is_ascii_digit()) =>
                {
                    if next.replace(param).is_some() {
                        return None;
                    }
                }
                _ => return None,
            }
        }
        Some(format!("{}&{}", self.first(), next?))
    }
}

fn equivalent_param(expected: &str, actual: &str) -> bool {
    expected == actual
        || (expected.starts_with("since=")
            && expected == actual.replace("%3a", "%3A").replace(':', "%3A"))
}

fn valid_cursor(value: &str) -> bool {
    if value.is_empty() || value.len() > 1024 {
        return false;
    }
    let mut bytes = value.bytes();
    while let Some(mut byte) = bytes.next() {
        if byte == b'%' {
            let Some(high) = bytes.next().and_then(|byte| (byte as char).to_digit(16)) else {
                return false;
            };
            let Some(low) = bytes.next().and_then(|byte| (byte as char).to_digit(16)) else {
                return false;
            };
            byte = (high * 16 + low) as u8;
        }
        if !byte.is_ascii_alphanumeric() && !b"-_.~+/=".contains(&byte) {
            return false;
        }
    }
    true
}

fn refresh<Item, Error: From<String>>(
    route: &Route,
    validators: &[PageValidator],
    identify: Option<fn(&Item) -> u64>,
    mut fetch: impl FnMut(&str, Option<&str>) -> Result<IncludedPage<Item>, Error>,
) -> Result<(Vec<Item>, Vec<PageValidator>), Error> {
    let prior: HashMap<_, _> = validators
        .iter()
        .filter(|page| identify.is_none() || page.item_count == page.item_ids.len())
        .map(|page| (page.endpoint.as_str(), page))
        .collect();
    let mut endpoint = route.first();
    let mut visited = HashSet::new();
    let mut items = Vec::new();
    let mut pages = Vec::new();
    loop {
        if !visited.insert(endpoint.clone()) {
            return Err(invalid_pagination().into());
        }
        let previous = prior.get(endpoint.as_str());
        // A full final page can acquire a next link without changing its body.
        // GitHub may omit Link on a 304, so fetch that page unconditionally.
        let validator = previous
            .filter(|page| page.item_count < 100 || page.next_endpoint.is_some())
            .and_then(|page| page.etag.as_deref());
        let response = fetch(&endpoint, validator)?;
        let next = route.next_from_links(&response.links)?;
        let (etag, next_endpoint, item_count, item_ids) = match response.items {
            Some(page) => {
                let item_count = page.len();
                let item_ids = identify
                    .map(|identify| page.iter().map(identify).collect())
                    .unwrap_or_default();
                items.extend(page);
                (response.etag, next, item_count, item_ids)
            }
            None => {
                let previous = previous.ok_or_else(invalid_pagination)?;
                let next = if response.links.is_empty() {
                    previous
                        .next_endpoint
                        .as_deref()
                        .map(|endpoint| {
                            route
                                .normalize_next(endpoint)
                                .ok_or_else(invalid_pagination)
                        })
                        .transpose()?
                } else {
                    next
                };
                (
                    response.etag.or_else(|| previous.etag.clone()),
                    next,
                    previous.item_count,
                    previous.item_ids.clone(),
                )
            }
        };
        pages.push(PageValidator {
            endpoint,
            etag,
            item_count,
            item_ids,
            next_endpoint: next_endpoint.clone(),
        });
        let Some(next) = next_endpoint else {
            return Ok((items, pages));
        };
        endpoint = next;
    }
}

fn invalid_pagination() -> String {
    "GitHub returned an unexpected pagination response.".into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn revalidation_checks_each_page_boundary_and_catches_middle_page_drift() {
        let pages: Vec<_> = (1..=4)
            .map(|page| PageValidator {
                endpoint: format!("issues?page={page}"),
                etag: Some(format!("tag-{page}")),
                item_count: 100,
                item_ids: vec![],
                next_endpoint: (page < 4).then(|| format!("issues?page={}", page + 1)),
            })
            .collect();

        let mut checked = Vec::new();
        assert!(!outgoing_pages_unchanged(&pages, |endpoint, etag| {
            checked.push(etag.to_owned());
            endpoint != "issues?page=2"
        }));
        assert_eq!(checked, ["tag-1", "tag-2"]);

        checked.clear();
        assert!(outgoing_pages_unchanged(&pages, |_, etag| {
            checked.push(etag.to_owned());
            true
        }));
        assert_eq!(checked, ["tag-1", "tag-2", "tag-3"]);
        assert!(outgoing_pages_unchanged(&pages[3..], |_, _| {
            panic!("a single page has no boundary to revalidate")
        }));
    }

    #[test]
    fn reuses_unchanged_page_and_drops_items_from_replaced_page() {
        let route = Route::new("acme/demo", 42, "/releases", "per_page=100").unwrap();
        let first = route.first();
        let second = format!("{first}&page=2");
        let third = format!("{first}&page=3");
        let validators = [
            PageValidator {
                endpoint: first.clone(),
                etag: Some("\"one\"".into()),
                item_count: 2,
                item_ids: vec![1, 2],
                next_endpoint: Some(second.clone()),
            },
            PageValidator {
                endpoint: second.clone(),
                etag: Some("\"two\"".into()),
                item_count: 2,
                item_ids: vec![3, 4],
                next_endpoint: Some(third.clone()),
            },
            PageValidator {
                endpoint: third,
                etag: Some("\"three\"".into()),
                item_count: 1,
                item_ids: vec![5],
                next_endpoint: None,
            },
        ];
        let (items, pages) =
            refresh::<u64, String>(&route, &validators, Some(|item| *item), |endpoint, etag| {
                match etag {
                    Some("\"one\"") => {
                        assert_eq!(endpoint, first);
                        Ok(IncludedPage {
                            items: None,
                            etag: None,
                            links: vec![],
                        })
                    }
                    Some("\"two\"") => {
                        assert_eq!(endpoint, second);
                        Ok(IncludedPage {
                            items: Some(vec![4]),
                            etag: None,
                            links: vec![],
                        })
                    }
                    _ => panic!("unexpected page request"),
                }
            })
            .unwrap();
        assert_eq!(items, [4]);
        assert_eq!(pages[0].item_ids, [1, 2]);
        assert_eq!(pages[1].item_ids, [4]);
        assert_eq!(pages.len(), 2);
        assert!(pages[1].next_endpoint.is_none());
    }

    #[test]
    fn legacy_membership_reseeds_validators_and_returns_later_page_errors() {
        let route = Route::new("acme/demo", 42, "/releases", "per_page=100").unwrap();
        let validators = [PageValidator {
            endpoint: route.first(),
            etag: Some("\"old\"".into()),
            item_count: 1,
            item_ids: vec![],
            next_endpoint: None,
        }];
        let result =
            refresh::<u64, String>(&route, &validators, Some(|item| *item), |endpoint, etag| {
                assert_eq!(etag, None);
                if endpoint == route.first() {
                    Ok(IncludedPage {
                        items: Some(vec![2]),
                        etag: Some("\"new\"".into()),
                        links: vec![
                        "<https://api.github.com/repositories/42/releases?page=2>; rel=\"next\""
                            .into(),
                    ],
                    })
                } else {
                    Err("GitHub request failed".into())
                }
            });
        assert_eq!(result.unwrap_err(), "GitHub request failed");
    }

    #[test]
    fn delta_reuses_only_exact_urls_and_only_returns_modified_rows() {
        let since = "2026-12-01T10:20:30Z";
        let route = Route::updates(
            "acme/demo",
            42,
            "/issues",
            "state=all&per_page=100",
            Some(since),
        )
        .unwrap();
        let other_route = Route::updates(
            "acme/demo",
            42,
            "/issues",
            "state=all&per_page=100",
            Some("2026-12-02T10:20:30Z"),
        )
        .unwrap();
        let prior = PageValidator {
            endpoint: route.first(),
            etag: Some("\"same\"".into()),
            item_count: 2,
            item_ids: vec![],
            next_endpoint: None,
        };
        let (items, validators) =
            refresh::<u64, String>(&route, std::slice::from_ref(&prior), None, |_, etag| {
                assert_eq!(etag, Some("\"same\""));
                Ok(IncludedPage {
                    items: None,
                    etag: None,
                    links: vec![],
                })
            })
            .unwrap();
        assert!(items.is_empty());
        assert_eq!(validators[0].item_count, 2);
        let (items, _) = refresh::<u64, String>(&other_route, &[prior], None, |_, etag| {
            assert_eq!(etag, None);
            Ok(IncludedPage {
                items: Some(vec![9]),
                etag: None,
                links: vec![],
            })
        })
        .unwrap();
        assert_eq!(items, [9]);
        let next = route.next_from_links(&[format!(
            "<https://api.github.com/repositories/42/issues?sort=updated&direction=desc&state=all&since={since}&per_page=100&page=2>; rel=\"next\""
        )]).unwrap();
        assert_eq!(next, Some(format!("{}&page=2", route.first())));
    }

    #[test]
    fn reconstructs_alert_cursor_and_rejects_other_routes_and_fields() {
        let route = Route::new(
            "acme/demo",
            42,
            "/dependabot/alerts",
            "state=open&per_page=100",
        )
        .unwrap();
        let link = |url| vec![format!("<{url}>; rel=\"next\"")];
        assert_eq!(
            route.next_from_links(&link(
                "https://api.github.com/repositories/42/dependabot/alerts?after=abc%3D&state=open&per_page=100",
            )).unwrap(),
            Some("repos/acme/demo/dependabot/alerts?state=open&per_page=100&after=abc%3D".into()),
        );
        for url in [
            "https://other.example/repositories/42/dependabot/alerts?after=abc",
            "https://api.github.com/repositories/43/dependabot/alerts?after=abc",
            "https://api.github.com/repositories/42/dependabot/alerts?after=abc%0D",
            "https://api.github.com/repositories/42/dependabot/alerts?after=abc&state=fixed",
        ] {
            assert!(route.next_from_links(&link(url)).is_err());
        }
    }
}
