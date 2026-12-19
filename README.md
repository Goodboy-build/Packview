# Packview

![Packview. The multi-repo dashboard for GitHub. Three dogs stand together on a ridge.](.github/banner/packview.png)

Packview is a multi-repo dashboard for GitHub.com on macOS. See open issues and pull requests, recent activity and releases, and Dependabot severity across the repositories you choose. Search the activity feed and read previously synced issue conversations offline. Packview uses your GitHub CLI session to sync repository data and post issue comments.

![Packview showing activity across selected GitHub repositories.](.github/screenshots/packview.png)

## Run from source on macOS

Install Git, Node.js 24, pnpm 12.15.0, rustup, the Xcode command line tools (`xcode-select --install`), and the [GitHub CLI](https://cli.github.com/).

```sh
gh auth login --hostname github.com
git clone https://github.com/Goodboy-build/Packview.git
cd Packview
pnpm install --frozen-lockfile
pnpm tauri dev
```

If you already use `gh`, check your session with `gh auth status --hostname github.com`.

## Build the macOS app

```sh
pnpm tauri build --bundles app -- --locked
open src-tauri/target/release/bundle/macos/Packview.app
```

## Documentation

- [Usage](docs/usage.md) covers repository selection, refresh, and local data.
- [Website](website/README.md) covers the project site.
- [Development](DEVELOPMENT.md) covers the project structure and local checks.
- [Contributing](CONTRIBUTING.md) covers bug reports and pull requests.
- [Security](SECURITY.md) explains how to report vulnerabilities privately.

## License

Packview’s source code is available under the [MIT License](LICENSE). The desktop project setup and shared tooling were adapted from [Barktail](https://github.com/TriPSs/Barktail).

Packview branding and artwork come from goodboy.build. The website’s Geist font is distributed under the SIL Open Font License.
