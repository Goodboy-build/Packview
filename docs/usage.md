# Using Packview

## Connect and add repositories

Install the [GitHub CLI](https://cli.github.com/) and run `gh auth login --hostname github.com`. Packview works with GitHub.com and uses the active `gh` identity for online requests and comments.

Packview probes for `gh` at launch when it has no saved version. It remembers a successful version check in `~/.packview/config.json`. If detection fails, install `gh` and click **Check GitHub CLI** on the setup screen or reopen Packview. Use `gh auth status --hostname github.com` to check your sign-in separately.

Click **Add repository**, beside the Git icon in the sidebar, to browse the repositories available through your current `gh` session. The picker shows the first page as soon as it arrives and loads more while it is open. Repositories are grouped by their GitHub owner. Click an owner to expand or collapse its group, or search across all owners. You can also enter `owner/repo` or paste a GitHub.com repository URL while the list loads. The picker stays open as you add repositories. Click **Done** when you’re finished. Reopening the picker reuses the list for up to five minutes. Use **Refresh available repositories** to reload it after switching GitHub accounts.

## Browse activity

In the sidebar, select **Dashboard**, an owner, or a single repository. A divider separates owner groups, each showing its three most recently active repositories. Selecting an owner opens all its tracked repositories. Use **Show N more** to expand the list or **Show less** to shorten it. Expanded lists reset when Packview reopens. Owner icons distinguish organizations and personal accounts. Repository icons are teal for cached GitHub activity in the past 24 hours, blue for activity in the past week, and muted for older or unknown activity. A refresh icon takes their place while a repository syncs.

When you hover over a repository row or focus it with the keyboard, the **…** menu replaces the Dependabot count badge. From there you can sync the repository, open it in GitHub, or remove it.

Choose **Exclude from Dashboard** in the repository’s **…** menu to hide it from the combined dashboard, feed, and search. Packview keeps syncing it, and you can still find it in its owner’s view or select it directly. Choose **Include in Dashboard** to restore it to the combined view.

In **Dashboard**, **Repository health** summarizes open issues, open pull requests, published releases, and open Dependabot alerts across included repositories. The metric mini charts show 30 days of daily counts for issues and pull requests created, releases and prereleases published, and alerts created that are still open. Sort **Repository comparison** with the menu or select **Open issues**, **Open PRs**, or **Top alerts** in the table header. Select the same header again to reverse the order. The sort menu stays in sync. Each repository’s 30-day sparkline counts new issues, pull requests, and known open alerts, plus published releases. Select a repository in the comparison to narrow **Recent activity**, then choose **Clear scope** to see all included repositories again.

Owner and repository views keep their own summaries and 30-day trends on the **All** tab.

The **All** tab’s activity feed and search include open issues, open pull requests including drafts, releases, and open Dependabot alerts. For closed issues and closed or merged pull requests, use the state filter in the **Issues** or **Pull requests** tab. Both tabs default to **Open**. Search includes cached item details and issue comments. Issue and pull request labels use a soft tint from their GitHub color, with text adjusted for contrast and a neutral style when no color is available.

The personal filter beside search defaults to **Everyone**. Choose **My work** to show issues assigned to you and pull requests you authored, including drafts. Use the state filter on **Issues** or **Pull requests** to see closed or merged items. On **Dashboard**, **My work** filters activity while totals stay the same. Choose **Everyone** to clear the filter. Packview checks your GitHub CLI identity on launch and when you manually sync or refresh the repository picker. It uses the last known identity offline and fills in missing assignment information as needed.

When a pull request row comes into view, Packview uses `gh` to fetch its CI checks. The passed/total count appears next to **Pull request** when checks are available. While checks load, a placeholder appears if there’s no cached result. The total includes skipped and neutral jobs, and only successful jobs count as passed. Hover over the count or focus the pull request row with the keyboard to see individual jobs and their status. Manual and automatic sync refresh checks only for visible rows in the repositories being synced. If an update fails, the tooltip identifies cached checks as **Showing last known results**.

Open a row to read its details. Hover over the issue or pull request number, or tab to the copy button, to copy a reference such as `#1884`. An issue’s description appears above its chronological discussion. Pull requests show a read-only conversation with reviews and inline review comments. Packview opens any cached conversation immediately and refreshes only the selected pull request, keeping the cached conversation if the refresh fails. Packview caches GitHub author avatars under `~/.packview/avatars/` for offline use and shows initials when an avatar is unavailable. Use the **Open in GitHub** icon to open the item in your browser. Dependabot alert details show the vulnerable package, affected versions, first patched version, and advisory description when GitHub provides them.

Descriptions, comments, release notes, and advisories use GitHub-flavored Markdown. Markdown links display their authored text. Hover over an active link to see its destination, or activate it to open the HTTPS destination in your system browser. Plain HTTP, non-web URLs, and URLs with embedded credentials stay inactive. The **Open in GitHub** icon still opens the item on GitHub.com. Visible standalone GitHub attachment links and attachments embedded in Markdown can preview supported images and videos through your GitHub CLI session. Use the player controls to start a video. Packview stores previews for offline use under `~/.packview/attachments/`, with a 32 MiB limit per attachment and 128 MiB per repository. It removes the oldest saved previews first when a repository reaches its limit. If a preview is unavailable, open the attachment in your browser. Other Markdown images show their alt text, and raw HTML is skipped. Press **⌘F** to focus search or **Esc** to close item details.

Packview saves its last regular window size and position in `~/.packview/window-size.json`. If your display setup changes, Packview fits the window to a connected display when it reopens. On every Dashboard tab, details open in a drawer that dims and disables the background. Click outside the drawer, press **Esc**, or use **×** to close it and return to the same Dashboard state. Owner and repository views use a split pane on wide windows. Drag the divider to resize the drawer or pane. You can also focus the divider and press the left or right arrow key to resize, or **Home** and **End** to go to the minimum or maximum width. Double-click the divider to reset it. Packview remembers the width when reopened. On narrow windows, owner and repository details open over the activity list.

Scrollbar thumbs fade in when you hover over a scrollable area and fade out when you leave, with instant transitions under Reduce Motion and no layout shift.

## Sync

Packview restores your local workspace at launch, then checks GitHub in the background as each repository comes due. Adding a repository downloads its initial activity. Subsequent syncs fetch changes, including issue closures and pull request merges. Deleted issues, pull requests, or comments can remain in the cache.

While Packview is open, it checks the repository you’re viewing every 2 minutes. Other tracked repositories sync every 5 minutes if they were active in the last 7 days, every 60 minutes after 30 days of inactivity, and every 15 minutes otherwise, including repositories with no recorded activity. Use the sync button to check the selected scope on demand.

Hover over or focus **GitHub API rate limits** beside **GitHub CLI** to see how much REST and GraphQL capacity remains and when each limit resets. If the values can’t be refreshed, the tooltip labels them as last known.

Sync covers open and closed issues and pull requests, releases, issue comments, and open Dependabot alerts. Packview quietly skips repositories with Dependabot alerts confirmed disabled. When GitHub denies access and Packview cannot verify the setting, the **Dependabot** view shows that alerts are unavailable. If a sync request fails for another reason, Packview reports the error and keeps the last cached results.

## Post an issue comment

Open an issue, enter text under **Add a comment**, and click **Post comment**. Posting requires an internet connection and permission to comment. If Packview can't confirm delivery, check the issue on GitHub before posting again to avoid a duplicate.

## Manage local data

Packview uses one workspace per macOS user. It saves workspace settings, including repository exclusions and detail pane width, in `~/.packview/config.json`. It stores repository data in `~/.packview/cache.sqlite3` for offline use. Switching GitHub CLI accounts leaves the existing workspace and its cached data, including any previously synced private repository content, available on that Mac.

To stop tracking a repository and delete its local cache, choose **Remove…** from its sidebar **…** menu and confirm. If a repository is renamed or transferred, remove the old entry and add it using its new address.
