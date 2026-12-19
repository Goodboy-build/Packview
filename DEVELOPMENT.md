# Packview development

## Run on macOS

Follow the [source setup in the README](README.md#run-from-source-on-macos) and run commands from the repository root. Rustup reads the compiler version from `rust-toolchain.toml`.

Use `pnpm tauri dev` to exercise the app and native commands. `pnpm dev` starts the Vite frontend server.

## Work on the website

Run `pnpm dev:website` to preview the site locally and `pnpm build:website` to build it. See the [website README](website/README.md) for site-specific details.

## Project structure

- `src/` contains the React and TypeScript interface. Vite builds it with Tailwind and shared Base UI components. The `@/` alias resolves to `src/`.
- `src-tauri/src/` contains the Rust Tauri commands, GitHub CLI integration, local storage, and shared data models.
- `website/` contains the project website.
- `scripts/plan-release.mjs` plans releases from Conventional Commits. The [release workflow](.github/workflows/release.yml) is triggered manually on `main`.

When changing a Tauri command, keep the Rust signature, serialized field names, and TypeScript call in agreement. Register new commands in the Tauri handler. Update the shared bindings when changing a data model.

```sh
pnpm bindings
```

## Local checks

The [test workflow](.github/workflows/pull-requests.yml) runs lint, tests, and build checks on Ubuntu and builds the app on macOS.

```sh
pnpm lint
pnpm build
pnpm build:website
pnpm test
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --workspace --all-targets -- -D warnings
cargo test --locked --manifest-path src-tauri/Cargo.toml --workspace
node --test scripts/*.test.mjs
```

## Desktop smoke checks

1. Launch Packview with an authenticated GitHub CLI session. Add multiple test repositories, including one with an issue and a release. Verify that the picker stays open after each add and closes with **Done**.
2. In **Dashboard**, check **Repository health** totals for included repositories. Check that the 30-day mini charts count creation and publication events, with alerts limited to those still open. Sort **Repository comparison** by its metric headers, select an active header again to reverse the order, and check that the sort menu follows. With enough repositories to overflow, scroll the comparison rows with a trackpad. Confirm that the column headings stay fixed and no row text shows above them. Resize to a narrow window and scroll horizontally to check that the headings stay aligned with the columns. Verify the per-repository sparklines and select and clear a repository scope in **Recent activity**. Verify that **My work** filters activity while the totals stay the same, and that owner and repository views retain their summaries. Verify that the activity feed shows open issues, open pull requests including drafts, releases, and open Dependabot alerts. Check for closed or merged items in the dedicated tabs. Open details from multiple Dashboard tabs and check that the drawer dims the background and blocks interaction with it. Resize the drawer and verify that closing it with an outside click, **Esc**, or **×** preserves the Dashboard state. Check that owner and repository views still use a split on wide windows.
3. Post a comment to a test issue and confirm it appears on GitHub and in Packview.
4. Reopen Packview offline and verify that the selected repository and its last synced data are available. Reconnect and use manual sync to confirm a new comment and a closed issue or merged pull request appear in the appropriate views.
5. Where you can read Dependabot alerts, confirm they appear in the overview. Check that confirmed disabled alerts stay quiet and denied access is shown in the Dependabot view.
6. With more than three repositories under one owner, verify that the sidebar shows the three most recently active first. Check the activity colors, owner icons, the refresh icon during sync, **Show N more**, **Show less**, and that clicking the owner opens all its repositories. Exclude a test repository from **Dashboard**, then check the combined dashboard and search, its owner’s view, and the repository view. Move and resize the window, resize the details pane, then reopen Packview. Confirm the sidebar expansion resets and the exclusion, window placement, and pane width are restored. With the previous display disconnected, check that the window fits a connected display.
7. Open the **Pull requests** tab in a test repository with CI checks. Verify that visible rows without cached checks show a placeholder while loading, and that manual and automatic sync refresh checks only for visible rows. Compare a row’s passed/total count and tooltip jobs with GitHub. Try hovering over the count and focusing the pull request row with the keyboard, then reopen offline to check the cached status.
8. After syncing, open the rate-limit tooltip beside **GitHub CLI** and check the remaining REST and GraphQL limits and reset times.
9. With a Markdown fixture, verify that an external HTTPS link keeps its authored text, shows its destination on hover, and opens in the system browser when activated. Check that plain HTTP, non-web URLs, and HTTPS URLs with embedded credentials remain inactive. Scroll a GitHub image and MP4 attachment into view to check previews, verify the video waits for play, and reopen offline to check the cache and browser fallback.
10. With a test account, verify that the personal filter defaults to **Everyone**. Check that **My work** shows assigned issues and authored pull requests, including drafts under **Open** and historical work under the appropriate state filter. Choose **Everyone** to reset it. Reopen offline and verify the last known account is available, then use the detail header’s copy button and check that it copies a reference like `#1884`.
11. Open a test pull request with active comments, approvals, change requests, resolved and outdated threads with replies, and dismissed or minimized entries. Check the reasons, independent expansion, and chronological order. Check minimized issue comments too. Reopen offline and verify that the discussion and its markers are cached.
12. Check that GitHub-pinned issue cards appear above the first page of **All** and **Issues**, respect scope, search, and filters, scroll horizontally when they overflow, and open details without duplicating feed rows. Verify that loading indicators leave cached values visible and that those details remain available if another section fails.
13. Check the issue byline with one, multiple, and zero linked PRs. Verify that Project, **Parent**, **Blocked by**, and milestone chips appear before labels. Check that blocking issues use full-width links above the description at narrow and wide sizes, and that issues without blocking links leave no empty box. Verify the three-link preview and **Show N more** and **Show less** controls for both blocking issues and PR closing issues. Hover over and focus clipped detail chips and reference links to check for full-title tooltips. Widen the pane until the text fits and confirm those tooltips no longer appear. Check that closing issues refresh when a PR opens.
14. Check that **Sub-issues** and **Mentioned in** remain separate collapsible lists above comments. In a narrow pane, verify that each mention keeps its title, number, time, and any private lock on one line, and that only clipped titles show full-title tooltips. Try the linked PR icon, including closed or merged links, and Markdown references. Check that tracked items open in a drawer and reuse it when already open. Untracked destinations open in the browser. Confirm each drawer dismissal returns to the underlying view. In issue and pull request details, confirm that newly loaded content and comments fade or slide in, and that expanding lists moves smoothly without changing focus. Enable reduced motion and repeat to check that content appears without animation.
15. In a Markdown fixture, test a disclosure with and without the `open` attribute. Verify the initial state and keyboard toggling. Copy fenced and indented code, including from inside a disclosure, and check the clipboard text. Verify that an inline GitHub-hosted HTML screenshot uses the same offline preview cache. Remove a test repository using the sidebar menu and confirm removal.
