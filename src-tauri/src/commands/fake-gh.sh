#!/bin/sh
discussion_reaction_count() {
    if [ -f "$PATH/discussion-reaction-count" ]; then
        /bin/cat "$PATH/discussion-reaction-count"
    else
        printf '%s' "$1"
    fi
}

if [ "$1" = "--version" ]; then
    echo 'gh version 2.0.0'
    exit
fi
for endpoint; do :; done
case "$endpoint" in
    user)
        case " $* " in
            *" --hostname github.com "*" --method GET -- user ") ;;
            *) exit 1 ;;
        esac
        if [ -f "$PATH/login-offline" ]; then
            echo 'gh: network is unreachable' >&2
            exit 1
        fi
        if [ -f "$PATH/account-switched" ]; then
            echo '{"login":"Second-Account"}'
        else
            echo '{"login":"First-Account","email":"unused@example.test"}'
        fi
        ;;
    graphql)
        input=$(/bin/cat)
        id=1
        if [ -f "$PATH/replaced" ]; then
            id=2
        fi
        empty='{"totalCount":0,"nodes":[],"pageInfo":{"hasNextPage":false,"endCursor":null}}'
        pins='{"totalCount":1,"nodes":[{"issue":{"number":3}}],"pageInfo":{"hasNextPage":false,"endCursor":null}}'
        if [ -f "$PATH/unpinned" ]; then
            pins="$empty"
        fi
        linked='{"totalCount":1,"nodes":[{"number":5,"title":"Patch","state":"OPEN","isDraft":false,"repository":{"nameWithOwner":"acme/demo"}}],"pageInfo":{"hasNextPage":false,"endCursor":null}}'
        case "$input" in
            *databaseId:*reviewRequests*assignees*)
                printf '%s\n' "$input" >> "$PATH/participant-requests"
                echo '{"data":{"repository":{"databaseId":"1","nameWithOwner":"acme/demo","p0":{"number":5,"assignees":{"totalCount":1,"nodes":[{"login":"Second-Account"}],"pageInfo":{"hasNextPage":false,"endCursor":null}}},"p1":{"number":5,"reviewRequests":{"totalCount":1,"nodes":[{"requestedReviewer":{"__typename":"User","login":"Second-Account"}}],"pageInfo":{"hasNextPage":false,"endCursor":null}}},"p2":{"number":3,"assignees":{"totalCount":1,"nodes":[{"login":"Second-Account"}],"pageInfo":{"hasNextPage":false,"endCursor":null}}}}}}'
                exit
                ;;
            *isMinimized*)
                printf '%s\n' "$input" >> "$PATH/discussion-marker-requests"
                [ ! -f "$PATH/markers-offline" ] || exit 1
                comments='{"totalCount":1,"nodes":[{"databaseId":"31","isMinimized":true,"minimizedReason":"off-topic"}],"pageInfo":{"hasNextPage":false,"endCursor":null}}'
                reviews='{"totalCount":1,"nodes":[{"databaseId":"31","isMinimized":true,"minimizedReason":null}],"pageInfo":{"hasNextPage":false,"endCursor":null}}'
                threads='{"totalCount":1,"nodes":[{"id":"thread-example","isResolved":true,"isOutdated":false,"isCollapsed":true,"comments":{"totalCount":1,"nodes":[{"databaseId":"31","isMinimized":false,"minimizedReason":null}],"pageInfo":{"hasNextPage":false,"endCursor":null}}}],"pageInfo":{"hasNextPage":false,"endCursor":null}}'
                if [ -f "$PATH/markers-empty" ]; then
                    comments="$empty"
                    reviews="$empty"
                    threads="$empty"
                fi
                errors=''
                if [ -f "$PATH/markers-partial" ]; then
                    errors=',"errors":[{"path":["repository","subject","comments"]}]'
                fi
                case "$input" in
                    *pullRequest*)
                        printf '{"data":{"repository":{"databaseId":"%s","nameWithOwner":"acme/demo","subject":{"number":5,"comments":%s,"reviews":%s,"reviewThreads":%s}}}%s}\n' "$id" "$comments" "$reviews" "$threads" "$errors"
                        ;;
                    *)
                        printf '{"data":{"repository":{"databaseId":"%s","nameWithOwner":"acme/demo","subject":{"number":3,"comments":%s}}}%s}\n' "$id" "$comments" "$errors"
                        ;;
                esac
                [ -z "$errors" ]
                exit
                ;;
            *closingIssuesReferences*)
                printf '%s\n' "$input" >> "$PATH/closing-issues-requests"
                [ ! -f "$PATH/closing-issues-offline" ] || exit 1
                case "$input" in
                    *'head: headRefName base: baseRefName'*) ;;
                    *) exit 1 ;;
                esac
                closing='{"totalCount":1,"nodes":[{"number":27,"title":"Fix the service","state":"OPEN","repository":{"nameWithOwner":"acme/service"}}],"pageInfo":{"hasNextPage":false,"endCursor":null}}'
                branches='{"number":5,"head":"fix/service","base":"main"}'
                errors=''
                if [ -f "$PATH/closing-issues-empty" ]; then
                    closing="$empty"
                fi
                if [ -f "$PATH/closing-issues-unavailable" ]; then
                    closing='null'
                    branches='{"number":5,"head":"fix/service","base":"release/2"}'
                    errors=',"errors":[{"path":["repository","p0","closingIssuesReferences"]}]'
                elif [ -f "$PATH/branches-unavailable" ]; then
                    branches='null'
                    errors=',"errors":[{"path":["repository","p1","head"]}]'
                fi
                printf '{"data":{"repository":{"databaseId":"%s","nameWithOwner":"acme/demo","p0":{"number":5,"closingIssuesReferences":%s},"p1":%s,"p2":{"number":5,"reactionGroups":[{"content":"ROCKET","reactors":{"totalCount":2}}]}}}%s}\n' "$id" "$closing" "$branches" "$errors"
                [ -z "$errors" ]
                exit
                ;;
            *projectItems*closedByPullRequestsReferences*|*closedByPullRequestsReferences*projectItems*)
                printf '%s\n' "$input" >> "$PATH/issue-details-requests"
                [ ! -f "$PATH/details-offline" ] || exit 1
                projects='{"totalCount":1,"nodes":[{"project":{"title":"Roadmap","url":"https://github.com/orgs/acme/projects/1"},"status":{"name":"In Progress"}}],"pageInfo":{"hasNextPage":false,"endCursor":null}}'
                milestone='{"title":"Next","url":"https://github.com/acme/demo/milestone/1","state":"OPEN","dueOn":null}'
                mentions='{"totalCount":1,"nodes":[{"__typename":"CrossReferencedEvent","referencedAt":"2026-03-08T10:00:00Z","source":{"__typename":"PullRequest","number":17,"title":"Mentions this issue","state":"OPEN","isDraft":true,"repository":{"nameWithOwner":"acme/other","isPrivate":true}},"target":{"__typename":"Issue","number":3,"repository":{"nameWithOwner":"acme/demo"}}}],"pageInfo":{"hasNextPage":false,"endCursor":null}}'
                errors=''
                if [ -f "$PATH/no-project-access" ]; then
                    projects='null'
                    milestone='{"title":"Later","url":"https://github.com/acme/demo/milestone/2","state":"OPEN","dueOn":null}'
                    errors=',"errors":[{"path":["repository","p8","projectItems"],"type":"FORBIDDEN"}]'
                elif [ -f "$PATH/no-mentions-access" ]; then
                    mentions='null'
                    errors=',"errors":[{"path":["repository","p6","timelineItems"],"type":"FORBIDDEN"}]'
                elif [ -f "$PATH/no-mentions" ]; then
                    mentions="$empty"
                fi
                child_links='{"totalCount":1,"nodes":[{"number":42,"title":"Fix the service","state":"MERGED","isDraft":false,"repository":{"nameWithOwner":"acme/service"}}]}'
                if [ -f "$PATH/child-links-unavailable" ]; then
                    child_links='null'
                    errors=',"errors":[{"path":["repository","p3","subIssues","nodes",0,"closedByPullRequestsReferences"]}]'
                elif [ -f "$PATH/no-child-links" ]; then
                    child_links="$empty"
                fi
                children=$(printf '{"totalCount":1,"nodes":[{"number":4,"title":"Child","state":"OPEN","repository":{"nameWithOwner":"acme/demo"},"closedByPullRequestsReferences":%s}],"pageInfo":{"hasNextPage":false,"endCursor":null}}' "$child_links")
                parent='{"number":25,"title":"Parent","state":"OPEN","updatedAt":"2026-03-07T10:00:00Z","repository":{"nameWithOwner":"acme/other","isPrivate":true}}'
                printf '{"data":{"repository":{"databaseId":"%s","nameWithOwner":"acme/demo","p0":{"number":3,"closedByPullRequestsReferences":%s},"p1":{"number":3,"milestone":%s},"p2":{"number":3,"parent":%s},"p3":{"number":3,"subIssues":%s},"p4":{"number":3,"blocking":%s},"p5":{"number":3,"blockedBy":%s},"p6":{"number":3,"timelineItems":%s},"p7":{"number":3,"reactionGroups":[{"content":"THUMBS_UP","reactors":{"totalCount":1}}]},"p8":{"number":3,"projectItems":%s}}}%s}\n' "$id" "$linked" "$milestone" "$parent" "$children" "$empty" "$empty" "$mentions" "$projects" "$errors"
                if [ -n "$errors" ]; then
                    exit 1
                fi
                exit
                ;;
            *databaseId:*closedByPullRequestsReferences*)
                printf '%s\n' "$input" >> "$PATH/issue-links-requests"
                case "$input" in
                    *'p0: issue(number: 3)'*'p1: issue(number: 4)'*)
                        printf '{"data":{"repository":{"databaseId":"%s","nameWithOwner":"acme/demo","p0":{"number":3,"closedByPullRequestsReferences":%s},"p1":{"number":4,"closedByPullRequestsReferences":%s}}}}\n' "$id" "$linked" "$empty"
                        ;;
                    *) exit 1 ;;
                esac
                exit
                ;;
            *databaseId:*pinnedIssues*)
                printf '%s\n' "$input" >> "$PATH/pin-requests"
                [ ! -f "$PATH/fail-pins" ] || exit 1
                if [ -f "$PATH/incomplete-pin-probe" ]; then
                    case "$input" in
                        *'"after0":"pin-next"'*)
                            [ ! -f "$PATH/fail-pin-page" ] || exit 1
                            pins='{"totalCount":2,"nodes":[{"issue":{"number":4}}],"pageInfo":{"hasNextPage":false,"endCursor":null}}'
                            ;;
                        *)
                            pins='{"totalCount":2,"nodes":[{"issue":{"number":3}}],"pageInfo":{"hasNextPage":true,"endCursor":"pin-next"}}'
                            ;;
                    esac
                fi
                printf '{"data":{"repository":{"databaseId":"%s","nameWithOwner":"acme/demo","owner":{"__typename":"Organization"},"p0":%s}}}\n' "$id" "$pins"
                exit
                ;;
            *fullDatabaseId*totalCount*)
                printf '%s\n' "$input" >> "$PATH/preflight-requests"
                if [ -f "$PATH/fail-preflight" ]; then
                    echo 'gh: upstream error (HTTP 500)' >&2
                    exit 1
                fi
                id=1
                if [ -f "$PATH/replaced" ]; then
                    id=2
                fi
                activity='{"totalCount":1,"nodes":[{"updatedAt":"2026-01-01T00:00:00Z"}]}'
                if [ -f "$PATH/missing-activity" ]; then
                    activity='null'
                elif [ -f "$PATH/changed-count" ]; then
                    activity='{"totalCount":2,"nodes":[{"updatedAt":"2026-01-01T00:00:00Z"}]}'
                elif [ -f "$PATH/recent-activity" ]; then
                    activity='{"totalCount":1,"nodes":[{"updatedAt":"2099-01-01T00:00:00Z"}]}'
                fi
                case "$input" in
                    *'"name1":"other"'*) other=',"r1":{"fullDatabaseId":"7","nameWithOwner":"acme/other","issues":{"totalCount":0,"nodes":[]},"pullRequests":{"totalCount":0,"nodes":[]}}' ;;
                    *) other='' ;;
                esac
                if [ -f "$PATH/incomplete-pin-probe" ]; then
                    pins='{"totalCount":2,"nodes":[{"issue":{"number":3}}],"pageInfo":{"hasNextPage":true}}'
                fi
                printf '{"data":{"r0":{"fullDatabaseId":"%s","nameWithOwner":"acme/demo","owner":{"__typename":"Organization"},"pinnedIssues":%s,"issues":%s,"pullRequests":%s}%s}}\n' "$id" "$pins" "$activity" "$activity" "$other"
                exit
                ;;
        esac
        echo 'query' >> "$PATH/ci-requests"
        if [ -f "$PATH/fail-ci" ]; then
            echo 'gh: upstream error (HTTP 500)' >&2
            exit 1
        fi
        id=1
        if [ -f "$PATH/replaced" ]; then
            id=2
        fi
        contexts='{"nodes":[{"__typename":"CheckRun","id":"unit-check","name":"unit","status":"COMPLETED","conclusion":"SUCCESS","checkSuite":{"workflowRun":{"workflow":{"name":"CI"}}}}],"pageInfo":{"hasNextPage":false,"endCursor":null}}'
        if [ "$id" = 2 ]; then
            contexts='{"nodes":[],"pageInfo":{"hasNextPage":false,"endCursor":null}}'
        fi
        if [ -f "$PATH/no-checks" ]; then
            contexts='{"nodes":[],"pageInfo":{"hasNextPage":false,"endCursor":null}}'
        fi
        echo "{\"data\":{\"repository\":{\"databaseId\":$id,\"nameWithOwner\":\"acme/demo\",\"pr5\":{\"number\":5,\"headRefOid\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"commits\":{\"nodes\":[{\"commit\":{\"oid\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"statusCheckRollup\":{\"contexts\":$contexts}}}]}}}}}"
        ;;
    repos/acme/demo)
        echo "$endpoint" >> "$PATH/identity-requests"
        id=1
        if [ -f "$PATH/replaced" ]; then
            id=2
        fi
        echo "{\"id\":$id,\"full_name\":\"acme/demo\",\"owner\":{\"type\":\"Organization\"},\"description\":null,\"html_url\":\"https://github.com/acme/demo\",\"private\":false}"
        ;;
    repos/acme/demo/issues\?*since=*)
        echo "$*" >> "$PATH/issue-delta-requests"
        if [ ! -f "$PATH/changed" ]; then
            case "$*" in
                *'If-None-Match: "issues-v1"'*)
                    printf 'HTTP/2.0 304 Not Modified\r\n\r\n'
                    exit 1
                    ;;
            esac
        fi
        printf 'HTTP/2.0 200 OK\r\nETag: "issues-v1"\r\n\r\n'
        if [ -f "$PATH/changed" ]; then
            echo '[{"number":3,"title":"Bug","state":"closed","html_url":"https://github.com/acme/demo/issues/3","labels":[],"created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-02T00:00:00Z","closed_at":"2026-01-02T00:00:00Z"},{"number":5,"title":"Patch","state":"closed","html_url":"https://github.com/acme/demo/pull/5","labels":[],"created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-02T00:00:00Z","closed_at":"2026-01-02T00:00:00Z","draft":false,"pull_request":{"merged_at":"2026-01-02T00:00:00Z"}}]'
        else
            echo '[]'
        fi
        ;;
    repos/acme/demo/issues\?*)
        echo "$endpoint" >> "$PATH/issue-baseline-requests"
        if [ -f "$PATH/deleted" ]; then
            echo '[]'
        else
            echo '[{"number":3,"title":"Bug","body":null,"state":"open","html_url":"https://github.com/acme/demo/issues/3","user":null,"labels":[],"created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z","closed_at":null}]'
        fi
        ;;
    repos/acme/demo/issues/5/comments\?*)
        echo "$endpoint" >> "$PATH/discussion-comments"
        if [ -f "$PATH/discussion-comments-fail" ]; then
            echo 'gh: upstream error (HTTP 500)' >&2
            exit 1
        fi
        if [ -f "$PATH/discussion-comments-empty" ]; then
            echo '[]'
            exit
        fi
        body='Latest conversation comment'
        updated='2026-03-01T10:00:00Z'
        if [ -f "$PATH/discussion-older" ]; then
            body='Old conversation comment'
            updated='2026-02-28T10:00:00Z'
        fi
        printf '[{"id":31,"issue_url":"https://api.github.com/repos/acme/demo/issues/5","html_url":"https://github.com/acme/demo/pull/5#issuecomment-31","body":"%s","created_at":"2026-02-28T09:00:00Z","updated_at":"%s","reactions":{"+1":%s,"-1":0}}]\n' "$body" "$updated" "$(discussion_reaction_count 1)"
        ;;
    repos/acme/demo/pulls/5/reviews\?*)
        echo "$endpoint" >> "$PATH/discussion-reviews"
        body='Initial submitted review'
        if [ -f "$PATH/discussion-review-changed" ]; then
            body='Updated submitted review'
        fi
        printf '[{"id":31,"body":"%s","state":"COMMENTED","submitted_at":"2026-03-01T08:30:00Z","html_url":"https://github.com/acme/demo/pull/5#pullrequestreview-31","pull_request_url":"https://api.github.com/repos/acme/demo/pulls/5"}]\n' "$body"
        ;;
    repos/acme/demo/pulls/5/comments\?*)
        echo "$endpoint" >> "$PATH/discussion-line-comments"
        if [ -f "$PATH/discussion-line-fail" ]; then
            echo 'gh: upstream error (HTTP 500)' >&2
            exit 1
        fi
        printf '[{"id":31,"body":"Inline feedback","path":"src/main.rs","line":2,"pull_request_review_id":31,"created_at":"2026-03-01T08:00:00Z","updated_at":"2026-03-01T08:10:00Z","html_url":"https://github.com/acme/demo/pull/5#discussion_r31","pull_request_url":"https://api.github.com/repos/acme/demo/pulls/5","reactions":{"heart":%s}}]\n' "$(discussion_reaction_count 2)"
        ;;
    repos/acme/demo/issues/3/comments)
        input=$(/bin/cat)
        [ "$input" = '{"body":"Great catch"}' ] || exit 1
        comment='{"id":10,"issue_url":"https://api.github.com/repos/acme/demo/issues/3","html_url":"https://github.com/acme/demo/issues/3#issuecomment-10","body":"Great catch","user":null,"created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z"}'
        echo "$comment" > "$PATH/comment.json"
        echo "$comment"
        ;;
    repos/acme/demo/issues/comments\?*)
        if [ -f "$PATH/fail-comments" ]; then
            echo 'gh: Bad credentials (HTTP 401)' >&2
            exit 1
        fi
        echo "$*" >> "$PATH/comment-requests"
        if [ ! -f "$PATH/changed" ]; then
            case "$*" in
                *'If-None-Match: "comments-v1"'*)
                    printf 'HTTP/2.0 304 Not Modified\r\n\r\n'
                    exit 1
                    ;;
            esac
        fi
        printf 'HTTP/2.0 200 OK\r\nETag: "comments-v1"\r\n\r\n'
        case "$endpoint" in
            *since=*)
                if [ -f "$PATH/changed" ]; then
                    echo '[{"id":10,"issue_url":"https://api.github.com/repos/acme/demo/issues/3","html_url":"https://github.com/acme/demo/issues/3#issuecomment-10","body":"Edited comment","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-02T00:00:00Z"}]'
                else
                    echo '[]'
                fi
                ;;
            *)
                if [ -f "$PATH/comment.json" ]; then
                    echo "[$(/bin/cat "$PATH/comment.json")]"
                else
                    echo '[]'
                fi
                ;;
        esac
        ;;
    repos/acme/demo/dependabot/alerts\?*)
        echo "$*" >> "$PATH/alert-requests"
        if [ -f "$PATH/fail-alerts" ]; then
            printf 'HTTP/2.0 500 Internal Server Error\r\n\r\n{}'
            echo 'gh: Internal Server Error (HTTP 500)' >&2
            exit 1
        fi
        if [ -f "$PATH/disabled-alerts" ]; then
            printf 'HTTP/2.0 403 Forbidden\r\n\r\n{"message":"Dependabot alerts are disabled for this repository."}'
            echo 'gh: Dependabot alerts are disabled for this repository. (HTTP 403)' >&2
            exit 1
        fi
        if [ -f "$PATH/inaccessible-alerts" ]; then
            printf 'HTTP/2.0 403 Forbidden\r\n\r\n{"message":"Resource not accessible by integration"}'
            echo 'gh: Resource not accessible by integration (HTTP 403)' >&2
            exit 1
        fi
        if [ -f "$PATH/changed" ]; then
            printf 'HTTP/2.0 200 OK\r\nETag: "alerts-v2"\r\n\r\n[]'
        else
            case "$*" in
                *'If-None-Match: "alerts-v1"'*)
                    printf 'HTTP/2.0 304 Not Modified\r\n\r\n'
                    exit 1
                    ;;
            esac
            printf 'HTTP/2.0 200 OK\r\nETag: "alerts-v1"\r\n\r\n'
            echo "$endpoint" >> "$PATH/alert-bodies"
            echo '[{"number":1,"state":"open","html_url":"https://github.com/acme/demo/security/dependabot/1","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z","dependency":{"package":{"name":"demo-lib","ecosystem":"npm"},"manifest_path":"package-lock.json"},"security_advisory":{"summary":"Needs update","description":"## Advisory","cve_id":null},"security_vulnerability":{"severity":"high","vulnerable_version_range":"< 2","first_patched_version":null}}]'
        fi
        ;;
    repos/acme/demo/pulls\?*)
        echo "$endpoint" >> "$PATH/pull-baseline-requests"
        echo '[{"number":5,"title":"Patch","state":"open","html_url":"https://github.com/acme/demo/pull/5","labels":[],"created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z","draft":false}]'
        ;;
    repos/acme/demo/releases\?*)
        echo "$*" >> "$PATH/release-requests"
        case "$*" in
            *'If-None-Match: "releases-v1"'*)
                if [ ! -f "$PATH/changed" ]; then
                    printf 'HTTP/2.0 304 Not Modified\r\n\r\n'
                    exit 1
                fi
                ;;
        esac
        if [ -f "$PATH/changed" ]; then
            printf 'HTTP/2.0 200 OK\r\nETag: "releases-v2"\r\n\r\n[]'
        else
            printf 'HTTP/2.0 200 OK\r\nETag: "releases-v1"\r\n\r\n'
            echo '[{"id":20,"tag_name":"v1","name":"First","html_url":"https://github.com/acme/demo/releases/tag/v1","created_at":"2026-01-01T00:00:00Z","draft":false,"prerelease":false}]'
        fi
        ;;
    *)
        exit 1
        ;;
esac
