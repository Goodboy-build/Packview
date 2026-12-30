use super::*;

fn response(fields: Value, errors: Value) -> Response {
    let mut repository = fields;
    repository["databaseId"] = json!("4294967300");
    repository["nameWithOwner"] = json!("Acme/Demo");
    serde_json::from_value(json!({"data": {"repository": repository}, "errors": errors})).unwrap()
}

fn page(nodes: Value, total: usize, cursor: Option<&str>) -> Value {
    json!({
        "nodes": nodes,
        "totalCount": total,
        "pageInfo": {"hasNextPage": cursor.is_some(), "endCursor": cursor},
    })
}

fn pull(number: u64, state: &str) -> Value {
    json!({
        "number": number,
        "title": "Linked PR",
        "state": state,
        "isDraft": false,
        "repository": {"nameWithOwner": "Elsewhere/Tools"},
    })
}

fn reaction(content: &str, count: u64) -> Value {
    json!({"content": content, "reactors": {"totalCount": count}})
}

#[test]
fn batches_links_and_continues_only_the_pending_issue() {
    let fields = [Field::linked(4), Field::linked(8)];
    let mut calls = 0;
    let values = read_fields(&fields, |fields| {
        calls += 1;
        let (query, variables) = build_query("acme", "demo", fields);
        if calls == 1 {
            assert!(query.contains("p0: issue(number: 4)"));
            assert!(query.contains("p1: issue(number: 8)"));
            assert!(query.contains("includeClosedPrs: true"));
            assert!(!query.contains("after"));
            return Ok(response(
                json!({
                    "p0": {"number": 4, LINKED: page(json!([pull(9, "OPEN")]), 2, Some("next"))},
                    "p1": {"number": 8, LINKED: page(json!([]), 0, None)},
                }),
                json!([]),
            ));
        }
        assert_eq!(calls, 2);
        assert!(query.contains("p0: issue(number: 4)"));
        assert!(!query.contains("number: 8"));
        assert_eq!(variables["after0"], "next");
        Ok(response(
            json!({"p0": {"number": 4, LINKED: page(json!([pull(10, "MERGED")]), 2, None)}}),
            json!([]),
        ))
    })
    .unwrap();
    let links = map_nodes(values[0].clone(), PullNode::into_link).unwrap();
    assert_eq!(links[1].state, "merged");
    assert_eq!(links[1].url, "https://github.com/Elsewhere/Tools/pull/10");
    assert!(values[1].as_ref().unwrap().is_empty());
}

#[test]
fn isolates_projects_permission_errors_and_preserves_known_empty_sections() {
    let fields = [
        Field::linked(4),
        Field::scalar(4, "milestone", "title url state dueOn"),
        Field::scalar(4, "parent", RELATED_SELECTION),
        Field::related(4, "subIssues"),
        Field::related(4, "blocking"),
        Field::related(4, "blockedBy"),
        Field::mentions(4),
        Field::reactions(4, false),
        Field::projects(4),
    ];
    let values = read_fields(&fields, |pending| {
        let (query, _) = build_query("acme", "demo", pending);
        let sub_issues = query.split_once("subIssues(").unwrap().1;
        assert!(sub_issues
            .contains("closedByPullRequestsReferences(first: 100, includeClosedPrs: true)"));
        assert_eq!(sub_issues.matches(LINKED).count(), 1);
        Ok(response(
            json!({
                "p0": {"number": 4, LINKED: page(json!([]), 0, None)},
                "p1": {"number": 4, "milestone": null},
                "p2": {"number": 4, "parent": {
                    "number": 1, "title": "Parent", "state": "OPEN",
                    "repository": {"nameWithOwner": "Elsewhere/Tools"}
                }},
                "p3": {"number": 4, "subIssues": page(json!([]), 0, None)},
                "p4": {"number": 4, "blocking": page(json!([]), 0, None)},
                "p5": {"number": 4, "blockedBy": page(json!([]), 0, None)},
                "p6": {"number": 4, "timelineItems": page(json!([]), 0, None)},
                "p7": {"number": 4, REACTIONS: [reaction("THUMBS_UP", 1)]},
                "p8": {"number": 4, PROJECTS: null},
            }),
            json!([{"path": ["repository", "p8", PROJECTS]}]),
        ))
    })
    .unwrap();
    let details = issue_details(values, "acme/demo", 4);
    assert!(details.linked_pull_requests.unwrap().is_empty());
    assert_eq!(details.unavailable, [IssueDetailSection::Projects]);
    assert_eq!(
        details.reactions,
        Some(vec![CommentReaction {
            kind: CommentReactionKind::ThumbsUp,
            count: 1,
        }])
    );
    assert!(details.milestone.is_none());
    assert_eq!(
        details.related_issues.unwrap()[0].url,
        "https://github.com/Elsewhere/Tools/issues/1"
    );
}

#[test]
fn reads_pull_request_reactions_when_other_fields_are_unavailable() {
    use CommentReactionKind::*;

    let fields = [
        Field::closing(9),
        Field::branches(9),
        Field::reactions(9, true),
    ];
    let values = read_fields(&fields, |pending| {
        let (query, _) = build_query("acme", "demo", pending);
        assert!(query.contains(
            "p2: pullRequest(number: 9) { number reactionGroups { content reactors { totalCount } }"
        ));
        Ok(response(
            json!({"p2": {"number": 9, REACTIONS: [
                reaction("THUMBS_UP", 1), reaction("THUMBS_DOWN", 2),
                reaction("LAUGH", 3), reaction("HOORAY", 4), reaction("CONFUSED", 5),
                reaction("HEART", 6), reaction("ROCKET", 7), reaction("EYES", 8),
                reaction("UNKNOWN", 9),
            ]}}),
            json!([]),
        ))
    })
    .unwrap();
    let development = parse_pull_development(values).unwrap();
    assert!(development.issues.is_none() && development.branches.is_none());
    assert_eq!(
        development
            .reactions
            .unwrap()
            .into_iter()
            .map(|reaction| (reaction.kind, reaction.count))
            .collect::<Vec<_>>(),
        [
            (ThumbsUp, 1),
            (ThumbsDown, 2),
            (Laugh, 3),
            (Hooray, 4),
            (Confused, 5),
            (Heart, 6),
            (Rocket, 7),
            (Eyes, 8),
        ]
    );
}

#[test]
fn separates_unavailable_reactions_from_known_empty_counts_and_other_fields() {
    let fields = [
        Field::closing(9),
        Field::branches(9),
        Field::reactions(9, true),
    ];
    let no_errors = json!([]);
    for (field, errors, expected) in [
        (json!({"number": 9}), no_errors.clone(), None),
        (
            json!({"number": 9, REACTIONS: null}),
            no_errors.clone(),
            None,
        ),
        (
            json!({"number": 9, REACTIONS: [{"content": "ROCKET"}]}),
            no_errors.clone(),
            None,
        ),
        (
            json!({"number": 9, REACTIONS: []}),
            json!([{"path": ["repository", "p2", REACTIONS]}]),
            None,
        ),
        (
            json!({"number": 9, REACTIONS: []}),
            no_errors.clone(),
            Some(Vec::new()),
        ),
        (
            json!({"number": 9, REACTIONS: [reaction("ROCKET", 0)]}),
            no_errors,
            Some(Vec::new()),
        ),
    ] {
        let values = read_fields(&fields, |_| {
            Ok(response(
                json!({
                    "p0": {"number": 9, "closingIssuesReferences": page(json!([]), 0, None)},
                    "p1": {"number": 9, "head": "feature", "base": "main"},
                    "p2": field,
                }),
                errors.clone(),
            ))
        })
        .unwrap();
        let development = parse_pull_development(values).unwrap();
        assert_eq!(development.reactions, expected);
        assert_eq!(development.issues, Some(Vec::new()));
        assert_eq!(development.branches.unwrap().head, "feature");
        assert!(!development.links_stale);
    }
}

#[test]
fn does_not_publish_partial_connections_with_repeated_cursors() {
    let fields = [Field::linked(4)];
    let mut calls = 0;
    assert!(read_fields(&fields, |_| {
        calls += 1;
        Ok(response(
            json!({"p0": {"number": 4, LINKED: page(json!([pull(9, "OPEN")]), 3, Some("same"))}}),
            json!([]),
        ))
    })
    .is_err());
    assert_eq!(calls, 2);
}

#[test]
fn checks_repository_identity_even_when_id_is_a_graphql_string() {
    let response = response(json!({}), json!([]));
    assert!(response.verify("acme/demo", 4294967300).is_ok());
    assert!(response.verify("elsewhere/demo", 4294967300).is_err());
    assert!(response.verify("acme/demo", 9).is_err());
}

#[test]
fn pins_query_requests_numbers_without_issue_content() {
    let output = read_fields(&[Field::pins()], |fields| {
        let (query, _) = build_query("acme", "demo", fields);
        assert!(query.contains("p0: pinnedIssues("));
        assert!(query.contains("nodes { issue { number } }"));
        assert!(!query.contains("title"));
        Ok(response(
            json!({"p0": page(json!([{"issue": {"number": 8}}, {"issue": {"number": 4}}]), 2, None)}),
            json!([]),
        ))
    })
    .unwrap();
    let result = output[0].as_ref().unwrap();
    assert_eq!(result[0]["issue"]["number"], 8);
    assert_eq!(result[1]["issue"]["number"], 4);
}

#[test]
fn closing_issues_follow_pages_and_keep_cross_repository_targets() {
    let fields = [Field::closing(9)];
    let mut calls = 0;
    let values = read_fields(&fields, |pending| {
        calls += 1;
        let (query, vars) = build_query("acme", "demo", pending);
        assert!(query.contains("p0: pullRequest(number: 9)"));
        assert!(query.contains("closingIssuesReferences(first: 100, excludeUserLinked: false"));
        assert!(!query.contains("body"));
        let (repository, number, cursor) = if calls == 1 {
            ("Acme/Demo", 4, Some("next"))
        } else {
            assert_eq!(calls, 2);
            assert_eq!(vars["after0"], "next");
            assert!(query.contains("after: $after0"));
            ("Elsewhere/Tools", 20, None)
        };
        let node = json!({
            "number": number,
            "title": "Linked issue",
            "state": "CLOSED",
            "repository": {"nameWithOwner": repository},
        });
        Ok(response(
            json!({"p0": {"number": 9, "closingIssuesReferences": page(json!([node]), 2, cursor)}}),
            json!([]),
        ))
    })
    .unwrap();
    let items = map_nodes(
        values.into_iter().next().flatten(),
        RelatedNode::into_closing_issue,
    )
    .unwrap();
    assert_eq!(calls, 2);
    assert_eq!(items[1].repository, "Elsewhere/Tools");
    assert_eq!(items[1].state, "closed");
    assert_eq!(items[1].url, "https://github.com/Elsewhere/Tools/issues/20");
}

#[test]
fn closing_issues_separate_complete_empty_and_unavailable_results() {
    let fields = [Field::closing(9)];
    let empty = read_fields(&fields, |_| {
        Ok(response(
            json!({"p0": {"number": 9, "closingIssuesReferences": page(json!([]), 0, None)}}),
            json!([]),
        ))
    })
    .unwrap();
    assert!(map_nodes(
        empty.into_iter().next().flatten(),
        RelatedNode::into_closing_issue,
    )
    .unwrap()
    .is_empty());
    assert!(read_fields(&fields, |_| {
        Ok(response(
            json!({"p0": {"number": 9, "closingIssuesReferences": null}}),
            json!([]),
        ))
    })
    .is_err());
    let malformed = Some(vec![
        json!({"number": 20, "state": "CLOSED", "title": "Missing repository"}),
    ]);
    assert!(map_nodes(malformed, RelatedNode::into_closing_issue).is_none());
}

#[test]
fn mentions_follow_pages_and_deduplicate_incoming_references_newest_first() {
    fn source(kind: &str, repository: &str, number: u64) -> Value {
        json!({
            "__typename": kind, "repository": {"nameWithOwner": repository, "isPrivate": true},
            "number": number, "title": "Source", "state": "OPEN", "isDraft": true,
        })
    }

    fn event(source: Value, target: u64, date: &str) -> Value {
        json!({
            "referencedAt": date,
            "source": source,
            "target": {"__typename": "Issue", "number": target, "repository": {"nameWithOwner": "Acme/Demo"}},
        })
    }

    let mut calls = 0;
    let values = read_fields(&[Field::mentions(4)], |pending| {
        calls += 1;
        let (query, vars) = build_query("acme", "demo", pending);
        assert!(query.contains("itemTypes: [CROSS_REFERENCED_EVENT]"));
        assert!(query.contains("totalCount"));
        assert!(!query.contains("filteredCount"));
        let (nodes, cursor) = if calls == 1 {
            (
                json!([
                    event(
                        source("PullRequest", "Elsewhere/Tools", 20),
                        4,
                        "2026-01-01T10:00:00Z"
                    ),
                    event(source("Issue", "Acme/Demo", 4), 4, "2026-01-01T12:00:00Z"),
                ]),
                Some("next"),
            )
        } else {
            assert_eq!(calls, 2);
            assert_eq!(vars["after0"], "next");
            (
                json!([
                    event(source("Issue", "Acme/Demo", 6), 4, "2026-01-01T14:00:00Z"),
                    event(
                        source("PullRequest", "elsewhere/TOOLS", 20),
                        4,
                        "2026-01-01T11:00:00-05:00"
                    ),
                    event(source("Issue", "Acme/Demo", 7), 99, "2026-01-01T20:00:00Z")
                ]),
                None,
            )
        };
        Ok(response(
            json!({"p0": {"number": 4, "timelineItems": page(nodes, 5, cursor)}}),
            json!([]),
        ))
    })
    .unwrap();
    let items = mention_nodes(values.into_iter().next().flatten(), "acme/demo", 4).unwrap();
    assert_eq!(items.len(), 2);
    assert_eq!(items[0].number, 20);
    assert_eq!(items[0].url, "https://github.com/elsewhere/TOOLS/pull/20");
    assert_eq!(items[0].referenced_at, "2026-01-01T11:00:00-05:00");
    assert!(items[0].draft && items[0].private);
    assert_eq!(items[1].number, 6);
    assert!(!items[1].draft);
}
