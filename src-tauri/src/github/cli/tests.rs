#![cfg(unix)]

use super::*;
use std::os::unix::fs::PermissionsExt;

fn fake_cli(script: &str) -> (tempfile::TempDir, Cli) {
    let dir = tempfile::tempdir().unwrap();
    let program = dir.path().join("gh");
    fs::write(&program, format!("#!/bin/sh\nset -eu\n{script}")).unwrap();
    fs::set_permissions(&program, fs::Permissions::from_mode(0o700)).unwrap();
    let cli = Cli {
        program,
        timeout: Duration::from_secs(2),
    };
    (dir, cli)
}

#[test]
fn consumes_every_page_with_fixed_host_and_arguments() {
    let (_dir, cli) = fake_cli(
        r#"
[ "$1 $2 $3" = "api --hostname github.com" ]
[ "${8} ${9} ${10} ${11} ${12}" = "--method GET --paginate -- user/repos?per_page=100" ]
[ "$GH_PROMPT_DISABLED" = 1 ]
printf '[1,2][3]'
"#,
    );
    let pages: Vec<u64> = cli.pages("user/repos?per_page=100").unwrap();
    assert_eq!(pages, [1, 2, 3]);
}

#[test]
fn sends_large_untrusted_text_as_json_over_stdin() {
    let (_dir, cli) = fake_cli(
        r#"
[ "$#" = 13 ]
[ "${8} ${9} ${10} ${11} ${12} ${13}" = "--method POST --input - -- repos/acme/test/issues/1/comments" ]
exec cat
"#,
    );
    let body = "@file `command` $(command) --hostname example.com\n\"😺\"".repeat(9000);
    let json = serde_json::json!({ "body": body });
    let echoed: serde_json::Value = cli
        .post(
            "repos/acme/test/issues/1/comments",
            serde_json::to_vec(&json).unwrap(),
        )
        .unwrap();
    assert_eq!(echoed, json);
}

#[test]
fn classifies_http_failures_without_exposing_stderr() {
    let (_dir, cli) = fake_cli("printf 'gh: secret message (HTTP 403)' >&2\nexit 1");
    let error = cli.get::<serde_json::Value>("user/repos").unwrap_err();
    assert!(error.contains("denied access"));
    assert!(!error.contains("secret"));
}

#[test]
fn times_out_unresponsive_processes() {
    let (_dir, mut cli) = fake_cli("exec sleep 5");
    cli.timeout = Duration::from_millis(50);
    let error = cli.get::<serde_json::Value>("user/repos").unwrap_err();
    assert!(error.contains("timed out"));
}

#[test]
fn explains_authentication_and_network_failures() {
    let error = request_error(b"gh: Bad credentials (HTTP 401)");
    assert!(error.contains("gh auth login --hostname github.com"));
    let error = request_error(b"error connecting to api.github.com");
    assert!(error.contains("Check your network connection"));
}

#[test]
fn comment_errors_distinguish_rejection_from_ambiguous_submission() {
    for script in [
        "printf 'gh: connection reset by peer' >&2\nexit 1",
        "printf 'gh: server error (HTTP 500)' >&2\nexit 1",
        "printf '{bad response'",
        "exec sleep 5",
    ] {
        let (_dir, mut cli) = fake_cli(script);
        cli.timeout = Duration::from_millis(100);
        let error = cli
            .post::<serde_json::Value>("repos/acme/demo/issues/3/comments", b"{}".to_vec())
            .unwrap_err();
        assert!(
            error.contains("Check the issue thread before retrying."),
            "{error}"
        );
    }

    let (_dir, cli) = fake_cli("printf 'gh: Forbidden (HTTP 403)' >&2\nexit 1");
    let error = cli
        .post::<serde_json::Value>("repos/acme/demo/issues/3/comments", b"{}".to_vec())
        .unwrap_err();
    assert!(error.contains("denied access"));
    assert!(!error.contains("may have received"));
}

#[test]
fn included_get_accepts_a_conditional_304_from_gh() {
    let (_dir, cli) = fake_cli(
        r#"
[ "${8} ${9} ${10} ${11} ${12}" = '--method GET --include --header If-None-Match: W/"cached"' ]
printf 'HTTP/2.0 304 Not Modified\r\nETag: W/"cached"\r\n\r\n'
printf 'gh: HTTP 304\n' >&2
exit 1
"#,
    );
    let page = cli
        .included_page::<u64>("repos/acme/demo/releases", Some("W/\"cached\""))
        .unwrap();
    assert!(page.items.is_none());
    assert_eq!(page.etag.as_deref(), Some("W/\"cached\""));
}

#[test]
fn included_get_discards_unsafe_etags() {
    let (_dir, cli) = fake_cli(
        r#"
[ "${8} ${9} ${10} ${11}" = '--method GET --include --' ]
printf 'HTTP/2.0 200 OK\r\nETag: *\r\n\r\n[1]'
"#,
    );
    let page = cli
        .included_page::<u64>("repos/acme/demo/releases", Some("\"bad\r\nvalue\""))
        .unwrap();
    assert_eq!(page.items, Some(vec![1]));
    assert_eq!(page.etag, None);
}

#[test]
fn distinguishes_disabled_alerts_from_hidden_repositories_and_rate_limits() {
    let cases = [
        (
            "gh: Dependabot alerts are disabled for this repository. (HTTP 403)",
            RequestError::AlertsDisabled,
        ),
        (
            "gh: Resource not accessible by personal access token (HTTP 403)",
            RequestError::Inaccessible("GitHub denied access.".into()),
        ),
        (
            "gh: Not Found (HTTP 404)",
            RequestError::Inaccessible("GitHub could not find this resource".into()),
        ),
        (
            "gh: You have exceeded a secondary rate limit (HTTP 403)",
            RequestError::Other("The GitHub API rate limit was reached.".into()),
        ),
        (
            "gh: Bad credentials (HTTP 401)",
            RequestError::Other("GitHub authentication is required.".into()),
        ),
        (
            "gh: Internal Server Error (HTTP 500)",
            RequestError::Other("The GitHub CLI request failed.".into()),
        ),
    ];
    for (diagnostic, expected) in cases {
        let (_dir, cli) = fake_cli(&format!("printf '%s\\n' '{diagnostic}' >&2\nexit 1"));
        let error = cli
            .included_page::<u64>("repos/acme/demo/dependabot/alerts", None)
            .unwrap_err();
        assert_eq!(
            std::mem::discriminant(&error),
            std::mem::discriminant(&expected),
            "{diagnostic}"
        );
        assert!(
            error.into_message().starts_with(&expected.into_message()),
            "{diagnostic}"
        );
    }
}

#[test]
fn sends_graphql_reads_to_the_fixed_endpoint_with_json_stdin() {
    let (_dir, cli) = fake_cli(
        r#"
[ "$#" = 13 ]
[ "$1 $2 $3" = "api --hostname github.com" ]
[ "${8} ${9} ${10} ${11} ${12} ${13}" = "--method POST --input - -- graphql" ]
exec cat
"#,
    );
    let query = "query PullRequest($id: ID!) { node(id: $id) { id } }";
    let variables = serde_json::json!({ "id": "@file \"quoted\" --hostname elsewhere" });
    let echoed: serde_json::Value = cli.graphql(query, variables.clone()).unwrap();
    assert_eq!(
        echoed,
        serde_json::json!({ "query": query, "variables": variables })
    );
}

#[test]
fn graphql_read_failures_use_read_diagnostics() {
    for (script, message) in [
        (
            "printf 'gh: private response (HTTP 403)' >&2\nexit 1",
            "denied access",
        ),
        (
            "printf 'gh: API rate limit exceeded (HTTP 403)' >&2\nexit 1",
            "API rate limit",
        ),
        ("cat >/dev/null\nprintf '{invalid'", "unexpected response"),
        ("exec sleep 5", "timed out"),
    ] {
        let (_dir, mut cli) = fake_cli(script);
        if message == "timed out" {
            cli.timeout = Duration::from_millis(100);
        }
        let error = cli
            .graphql::<serde_json::Value>("query { viewer { login } }", serde_json::json!({}))
            .unwrap_err();
        assert!(
            error.contains(message),
            "expected {message:?}, got {error:?}"
        );
        assert!(!error.contains("comment"), "{error}");
        assert!(!error.contains("private response"), "{error}");
    }
}

#[test]
fn graphql_reads_keep_structured_partial_data() {
    let (_dir, cli) = fake_cli(
        r#"
/bin/cat >/dev/null
echo '{"data":{"repository":{"pr1":null,"pr2":{"number":2}}},"errors":[{"path":["repository","pr1"]}]}'
exit 1
"#,
    );
    let response: serde_json::Value = cli
        .graphql("query { viewer { login } }", serde_json::json!({}))
        .unwrap();
    assert_eq!(response["data"]["repository"]["pr2"]["number"], 2);
    assert_eq!(response["errors"][0]["path"][1], "pr1");
}
