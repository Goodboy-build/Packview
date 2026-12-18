# Packview

Packview is a macOS Tauri app that uses GitHub CLI to retrieve and cache repository activity. Run commands from the repository root.

## Development

Use Git, Node.js 24, pnpm 12.15.0, rustup, Xcode command line tools, and an authenticated GitHub CLI session.

```sh
pnpm install --frozen-lockfile
pnpm tauri dev
```

## Working in the repository

- Keep interface logic in `src/` and native commands, GitHub CLI calls, and cache writes in `src-tauri/src/`. Reuse the shared UI components and the `@/` alias.
- Keep project site changes in `website/`. Use `pnpm dev:website` and `pnpm build:website` to preview and build the site.
- Update the registered Tauri command and the corresponding TypeScript call together. Run `pnpm bindings` after editing a shared model.
- Keep cached data readable offline and preserve previous data when a refresh fails. Keep posting an issue comment an explicit online action.
- Match the existing naming and formatting. Run the relevant [local checks](DEVELOPMENT.md#local-checks) and [desktop smoke checks](DEVELOPMENT.md#desktop-smoke-checks). Update [usage](docs/usage.md) for user-facing changes.
