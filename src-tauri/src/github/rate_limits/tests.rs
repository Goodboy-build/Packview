use super::*;
use serde_json::json;

#[test]
fn reads_only_the_core_and_graphql_budgets() {
    let payload = json!({
        "resources": {
            "core": { "limit": 5000, "remaining": 4871, "reset": 1700000000, "used": 129 },
            "graphql": { "limit": 5000, "remaining": 0, "reset": 1700000100, "used": 5000 },
            "search": { "limit": 30, "remaining": 27, "reset": 1700000020 }
        },
        "rate": { "limit": 5000, "remaining": 4000, "reset": 1700000000 }
    });

    let limits = RateLimits::from(serde_json::from_value::<RateLimitResponse>(payload).unwrap());
    assert_eq!(
        serde_json::to_value(limits).unwrap(),
        json!({
            "rest": { "limit": 5000, "remaining": 4871, "reset": 1700000000 },
            "graphql": { "limit": 5000, "remaining": 0, "reset": 1700000100 }
        })
    );
}

#[test]
fn rejects_missing_and_invalid_budgets() {
    let complete = json!({ "limit": 5000, "remaining": 10, "reset": 1700000000 });
    for payload in [
        json!({ "rate": complete }),
        json!({ "resources": { "core": complete } }),
        json!({ "resources": { "core": complete, "graphql": { "limit": 5000 } } }),
        json!({
            "resources": {
                "core": { "limit": 5000, "remaining": -1, "reset": 1700000000 },
                "graphql": complete
            }
        }),
        json!({
            "resources": {
                "core": complete,
                "graphql": { "limit": 5000, "remaining": 10, "reset": "1700000000" }
            }
        }),
    ] {
        assert!(serde_json::from_value::<RateLimitResponse>(payload).is_err());
    }
}
