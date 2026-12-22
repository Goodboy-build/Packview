# Packview

Packview is a macOS Tauri app that syncs GitHub activity through `gh` and reads cached data offline. Run commands from the repository root. Authenticate `gh` for live GitHub operations. [macOS setup](README.md#run-from-source-on-macos)

## Working in the repository

- Keep React and TypeScript interface logic in `src/`. Use the `@/` alias, shared UI components, and `react-hotkeys-hook` for app shortcuts.
- Keep native commands, GitHub CLI calls, and SQLite writes in `src-tauri/src/`. Keep Tauri command registration, serialized fields, and TypeScript callers aligned. Run `pnpm bindings` to regenerate `src/lib/bindings.ts` when shared Rust types change.
- Keep project site changes in `website/`. [Website preview and build instructions](website/README.md)

## Refresh and cache behavior

- Treat repository snapshots as immutable and preserve references to unchanged snapshots so feed rows can be reused. Route visible pull request check refreshes through the existing scheduler.
- Fetch sync data before taking the repository cache-write lock. Recheck repository identity under the lock before saving. Use indexed keys for cache membership checks.
- Keep cached data readable offline and retain cached sections when refreshes fail. Keep posting an issue comment an explicit online action.

## Verification

- Match the existing naming and formatting. Run the relevant [local checks](DEVELOPMENT.md#local-checks) and [desktop smoke checks](DEVELOPMENT.md#desktop-smoke-checks). Update [usage](docs/usage.md) for user-facing changes.
