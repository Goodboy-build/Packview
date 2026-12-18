# Contributing to Packview

Search [existing issues](https://github.com/Goodboy-build/Packview/issues) before opening a report. Include your macOS version, Packview commit or release, and steps that show what happened. Use sample repositories and remove credentials and private data from screenshots and attachments. [Report vulnerabilities privately](SECURITY.md).

For code changes, fork the repository and create a branch from `main`. Follow the [development guide](DEVELOPMENT.md) to start the app and run the relevant checks. Update the [usage guide](docs/usage.md) when a change affects how people use Packview.

For website changes, use `pnpm dev:website` to preview the site and `pnpm build:website` to check the production build.

In your pull request, explain the behavior change and how a reviewer can verify it. Mention checks you could not run. Use [Conventional Commits](https://www.conventionalcommits.org/) for changes that should appear in release notes.
