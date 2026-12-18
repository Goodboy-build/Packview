# Packview website

Run these commands from the repository root with Node.js 24 and pnpm 12.15.0.

```sh
pnpm install --frozen-lockfile
pnpm dev:website
```

Vite prints the local URL. Run `pnpm build:website` to build the static site into `website/dist/`. Preview it with `pnpm exec vite preview website` or publish that directory to a static host. The site uses relative asset paths and also works under a subdirectory.

[Vercel](../vercel.json) builds from the repository root. The root `dist/` directory belongs to the desktop app.

- `public/packview.png` links to the dashboard screenshot with sample repository data in `.github/screenshots/`, and `public/social.png` links to the social card in `.github/banner/`. Build from a checkout that preserves symlinks. Vite copies both images into the output.
- The logo, branches, browser icons, social card, and hero illustrations come from the goodboy.build brand asset library. Packview’s `moonlit-pack.webp` supplies the sky, moon, and dogs. The site layers in mountains and forest from Barktail’s `night-watch.webp`. The animated branches are inline SVG. Keep the hero text live in HTML and use the social card for link previews.
- Geist Latin is distributed with its [SIL Open Font License](public/fonts/geist-license.txt).
- After updating the site, check that **View dashboard** opens the preview dialog, the screenshot below opens at full size, and **Copy commands** copies the setup commands. Clipboard access requires a secure context, such as HTTPS or localhost.
