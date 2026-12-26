# bookymarky

[![CI](https://github.com/juanbrujo/bookymarky/actions/workflows/ci.yml/badge.svg)](https://github.com/juanbrujo/bookymarky/actions/workflows/ci.yml)
[![Security](https://github.com/juanbrujo/bookymarky/actions/workflows/security.yml/badge.svg)](https://github.com/juanbrujo/bookymarky/actions/workflows/security.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A small bookmark library for one person, on your own Cloudflare account. Paste a link and it fills in the title, the cover image and the tags.

- **Covers first.** A masonry of images, stored in your own bucket so they outlive the original site.
- **Suggested tags.** Workers AI picks from the tags you already use and proposes at most one new tag per link.
- **Search and filters.** Full-text search that ignores accents, plus one or several tags.
- **Save from anywhere.** A browser extension, a bookmarklet, and an installable PWA that appears in Android's Share menu.
- **Your data.** Imports from mymind, and a JSON backup you can restore.

It is one Worker with a D1 database, an R2 bucket and a static front end: no framework and no build step. For personal use it should fit in Cloudflare's free plan.

## Run it locally

You need Node.js 22 or later.

```bash
npm install
cp .dev.vars.example .dev.vars   # then fill it in
npm run dev                      # http://localhost:8787
```

For a first try, `SESSION_SECRET` and `APP_PASSWORD` are enough. Git ignores `.dev.vars`.

In this mode, tags are suggested only from the ones already in your library. `npm run dev:ai` uses Workers AI and needs `npx wrangler login`.

## Deploy

R2 must be enabled in your Cloudflare account.

```bash
npx wrangler login
npx wrangler d1 create bookymarky                 # no need to add it to wrangler.jsonc
npx wrangler r2 bucket create bookymarky-covers
npx wrangler secret put SESSION_SECRET            # openssl rand -hex 32
npx wrangler secret put GOOGLE_CLIENT_ID          # or only APP_PASSWORD, see below
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put ALLOWED_EMAILS
npm run deploy                                    # applies migrations and publishes
```

To use your own domain, which must be in the same Cloudflare account:

```bash
npm run deploy -- --domain bookmarks.example.com
```

To update later, pull the new version and run the same deploy command.

## Sign in

**With Google**

1. In [Google Cloud Console](https://console.cloud.google.com/auth/clients), create an OAuth client of type **Web application**.
2. Under **Authorized redirect URIs**, add `http://localhost:8787/api/auth/google/callback` and `https://YOUR-ADDRESS/api/auth/google/callback`. This list is separate from the JavaScript origins, which the app does not use.
3. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `ALLOWED_EMAILS` (the emails that may enter, separated by commas).

**With a password**

Set `APP_PASSWORD`, with 12 characters or more. It stops working once the three Google values are set.

## Browser extension

It works in Chrome and other Chromium browsers.

1. Download the extension from the [latest release](https://github.com/juanbrujo/bookymarky/releases/latest) and unzip it, or use the `extension/` folder of this repository.
2. Load that folder:
   - **Chrome, Edge or Brave:** open `chrome://extensions`, turn on **Developer mode** and choose **Load unpacked**.
   - **Ardia:** open **Settings → Extensions** and choose **Load Unpacked**.
3. Enter the address of your bookymarky in the page that opens. You can change it later in the extension's **Options**.
4. Pin the icon to the toolbar: browsers hide new extensions at first.

Keep the folder where it is, because the browser loads the extension from there. To update it, replace the files and press **Reload** on the extension.

The icon or `Alt+Shift+B` saves the current page. Right-click a link to save it without opening it.

The extension stores no passwords: it relies on the session in your browser. It reads a page only when you ask to save it.

## How it works

### Covers

The Worker looks for an image in this order: the one the page declares for sharing, other images on the page, a screenshot (Browser Run) and the site's icon. It stores the first one that works in R2.

Cloudflare's free plan limits how often and how long screenshots can run, so they go last and with a pause. Whatever is still pending continues the next time you open the app. Settings can retry the bookmarks without a cover.

Backups do not include the images: after an import they are looked up again.

### Tags

When you save, tags you already use are added and one click removes them. A new one is only added if you choose it.

Settings can shorten the list: it merges variants (`font` and `fonts`) and keeps the tags above a minimum number of uses. The rest are hidden, still work for searching and can be restored. Backups include them.

### Archive and delete

Archived bookmarks leave the library and its search, and wait under **Archive**. Deleting is permanent, so the button has to be held down for a moment. On a phone, both are in the bookmark's edit form.

### Duplicates

Each URL is saved once, archived ones included. Tracking parameters such as `utm_source` are removed first. `http` and `https`, or with and without `www.`, count as different links.

## Security

- **Sign-in:** Google (OpenID Connect with PKCE, `state` and `nonce`), only for the verified emails in `ALLOWED_EMAILS`. No Google token is stored.
- **Session:** a signed cookie (HMAC), `HttpOnly`, `Secure` and `SameSite=Lax`, valid for 90 days. Changing the allowed emails or the password ends every session.
- **HTTPS:** plain HTTP moves to HTTPS everywhere except on localhost.
- **Attempts:** 10 sign-ins per minute and IP. Cloudflare counts them per location, so the limit is approximate.
- **Requests:** every write must come from the same origin, and the Content Security Policy blocks external scripts.
- **External sites:** the Worker only visits public hosts and checks every redirect (SSRF). Covers and previews go through it, so the original site never sees your IP.
- **Images:** only PNG, JPEG, GIF, WebP and AVIF, recognized by their contents. SVG is rejected.
- **Links in transit:** the bookmarklet and the extension pass the link in the URL fragment, which never reaches the logs.
- **AI:** the title, URL, description and selected text are sent to Workers AI, inside your account.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Development

| Path          | Contents                                          |
| ------------- | ------------------------------------------------- |
| `src/`        | The Worker: API, sign-in, covers, tags and import |
| `public/app/` | The front end, as plain ES modules                |
| `extension/`  | The browser extension                             |
| `migrations/` | D1 schema                                         |
| `test/`       | Unit and API tests; browser tests in `test/e2e/`  |

```bash
npm run check       # lint, types, versions and tests
npx playwright install chromium   # once
npm run test:e2e    # the app in a real browser, desktop and phone
```

Functions are documented with JSDoc, and TypeScript checks those types in the browser code too. See [CONTRIBUTING.md](CONTRIBUTING.md) before sending a change, and [CHANGELOG.md](CHANGELOG.md) for what changed in each version.

`public/ds/` and `extension/ds/` are generated copies of the georg-ds design system, its fonts and [Motion](https://motion.dev). Do not edit them by hand. They are already included, so you never need to regenerate them; `npm run sync-ds` does it for maintainers who have georg-ds in `../georg-ds`.

## License

[MIT](LICENSE). Third-party components keep their own licenses, listed in [CREDITS.md](CREDITS.md).
