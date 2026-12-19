use super::*;

fn page(nodes: Vec<Value>, total: usize, cursor: Option<&str>) -> Value {
    json!({
        "nodes": nodes,
        "totalCount": total,
        "pageInfo": {"hasNextPage": cursor.is_some(), "endCursor": cursor},
    })
}

fn comment(id: u64, minimized: bool, reason: Option<&str>) -> Value {
    json!({
        "databaseId": id.to_string(),
        "isMinimized": minimized,
        "minimizedReason": reason,
    })
}

fn verified(mut fields: Value) -> Value {
    fields["number"] = json!(5);
    json!({"repository": {
        "databaseId": "4500000000",
        "nameWithOwner": "Acme/Demo",
        "subject": fields
    }})
}

#[test]
fn paginates_issue_comments_with_large_numeric_ids_and_sparse_minimization() {
    let start = 5_000_000_000;
    let mut calls = 0;
    let markers = read_markers("acme/demo", 4_500_000_000, 5, false, |query, variables| {
        calls += 1;
        assert!(query.contains("subject: issue(number: 5)"));
        assert!(!query.contains("reviewThreads"));
        if calls == 1 {
            assert!(variables.get("after0").is_none());
            return Ok(verified(json!({
                "comments": page((start..start + 100).map(|id| comment(id, false, None)).collect(), 165, Some("next")),
            })));
        }
        assert_eq!(calls, 2);
        assert_eq!(variables["after0"], "next");
        Ok(verified(json!({
            "comments": page((start + 100..start + 165).map(|id| comment(id, id == start + 164, None)).collect(), 165, None),
        })))
    })
    .unwrap();
    assert_eq!(markers.len(), 1);
    assert_eq!(markers[0].id, "comment:5000000164");
    assert_eq!(markers[0].minimized_reason.as_deref(), Some("minimized"));
    assert_eq!(markers[0].is_resolved, None);
}

#[test]
fn propagates_thread_flags_to_each_reply_but_keeps_individual_minimization() {
    let mut calls = 0;
    let markers = read_markers("acme/demo", 4_500_000_000, 5, true, |query, variables| {
        calls += 1;
        let thread = |comments: Value| {
            json!({
                "id": "T_fixture", "isResolved": true, "isOutdated": false, "isCollapsed": true,
                "comments": comments,
                "pullRequest": {"number": 5, "repository": {"databaseId": 4_500_000_000u64, "nameWithOwner": "acme/demo"}}
            })
        };
        if calls == 1 {
            assert!(query.contains("subject: pullRequest(number: 5)"));
            assert!(query.contains("comments(first: 20)"));
            assert!(!query.contains("body"));
            return Ok(verified(json!({
                "comments": page(vec![comment(10, false, None)], 1, None),
                "reviews": page(vec![comment(10, true, Some("spam"))], 1, None),
                "reviewThreads": page(vec![thread(page(vec![comment(10, false, None)], 2, Some("opaque")))], 1, None),
            })));
        }
        assert_eq!(calls, 2);
        assert!(query.contains("node(id: $id0)"));
        assert_eq!(variables["id0"], "T_fixture");
        assert_eq!(variables["after0"], "opaque");
        Ok(json!({
            "thread0": thread(page(vec![comment(11, true, Some("off-topic"))], 2, None)),
        }))
    })
    .unwrap();
    assert_eq!(markers.len(), 3);
    let marker = |id| markers.iter().find(|marker| marker.id == id).unwrap();
    assert_eq!(
        marker("review:10").minimized_reason.as_deref(),
        Some("spam")
    );
    assert_eq!(marker("review-comment:10").is_resolved, Some(true));
    assert_eq!(marker("review-comment:10").minimized_reason, None);
    assert_eq!(marker("review-comment:11").is_collapsed, Some(true));
    assert_eq!(
        marker("review-comment:11").minimized_reason.as_deref(),
        Some("off-topic")
    );
}

#[test]
fn rejects_partial_invalid_and_wrong_repository_results() {
    assert!(read_markers("acme/demo", 42, 5, false, |_, _| {
        Ok(verified(json!({"comments": page(Vec::new(), 0, None)})))
    })
    .is_err());

    assert!(read_markers("acme/demo", 4_500_000_000, 5, false, |_, _| {
        Ok(verified(
            json!({"comments": page(vec![comment(1, true, None)], 2, None)}),
        ))
    })
    .is_err());

    let partial = serde_json::from_value::<Response>(json!({
        "data": {"repository": {}}, "errors": [{"message": "Unavailable"}]
    }))
    .unwrap();
    assert!(partial.into_data().is_err());

    assert!(read_markers("acme/demo", 4_500_000_000, 5, true, |_, _| {
        Ok(verified(json!({
            "comments": page(Vec::new(), 0, None),
            "reviews": page(Vec::new(), 0, None),
            "reviewThreads": page(vec![Value::Null], 1, None)
        })))
    })
    .is_err());
}

#[test]
fn completes_a_valid_discussion_with_more_than_ten_pages() {
    let mut calls = 0;
    let markers = read_markers("acme/demo", 4_500_000_000, 5, false, |_, variables| {
        let start = calls * 100 + 1;
        if calls > 0 {
            assert_eq!(variables["after0"], calls.to_string());
        }
        calls += 1;
        let next = (calls < 11).then(|| calls.to_string());
        let nodes = (start..start + 100)
            .map(|id| comment(id, id == 1100, Some("spam")))
            .collect();
        Ok(verified(json!({
            "comments": page(nodes, 1100, next.as_deref()),
        })))
    })
    .unwrap();
    assert_eq!(calls, 11);
    assert_eq!(markers.len(), 1);
    assert_eq!(markers[0].id, "comment:1100");
}
