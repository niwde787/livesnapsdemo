# LiveSnaps — Wave 3: health, speed and remaining security

Base: Wave 2 (with its review fixes). Version: **LiveSnaps Core 2.92**. No features changed. Fixes, cleanup and two repaired features (PDF export, app icons).

## What changed

| Finding | Problem | Fix |
| --- | --- | --- |
| SEC-06 | A custom icon sheet (SVG) was put into the page as raw HTML: stored script injection. | Sanitized when saved and when shown (SVG only; no scripts, handlers, foreignObject or links). Every icon in the default sheet is kept (tested). |
| SEC-08 | Player photos were stored full size with EXIF/GPS (phone photos of children) and copied into every week doc (1 MiB doc limit). | Photos are redrawn to 256 px JPEG and PNG logos to 384 px before saving, which strips metadata. SVG logos stay vector (sanitized). |
| SEC-10 | The server bundle and its source map were served publicly; a missing NODE_ENV ran the dev server in production. | The server is built to `build/server.cjs`, outside the public folder, with no source map. Server files and .map files also return 404; dev mode only runs from server.ts. CI checks no server file is in the site. |
| SEC-13 | No lockfile; an unofficial fork overrode a dependency; CI fell back to `npm install`. | `package-lock.json` added (every package from registry.npmjs.org with integrity hashes). The override is removed, so the official `node-domexception` is used. CI uses `npm ci` only. |
| SEC-16 | AI text allowed links, images and styles. | Limited to bold, italics, lists and paragraphs. |
| SEC-17 | Imports had no size or type checks. | .xlsx/.xls/.csv only, 5 MB max, 2,000 rows per sheet. |
| PDF export | Both PDF exports failed: the game report read a global that was never loaded, and the leaderboard used an autotable API removed in v5. | Shared loader (logic/pdf.ts) loads jsPDF and the table plugin on demand. A test makes a real PDF. |
| HLT-01 | The Tailwind CLI step rebuilt an unused 109 kB CSS file. | Step and file removed. |
| HLT-03 | 2.26 MB main script. | Modals and big views are separate files, all preloaded in the background right after start-up (so they still open offline and after a deploy); unused Firebase Functions/Storage SDKs removed. Main script is now **1.60 MB** (gzip 611 → 416 kB). |
| HLT-07 | Admin/leaderboard data loaded one week after another. | Weeks load in parallel. |
| HLT-08 | The 192 px app icon was a saved "404" text file and the 512 px icon was missing; the manifest wasn't deployed. | Real icons rendered from the app logo (192, 512, maskable 512); manifest in public/ with relative paths. |
| HLT-09, HLT-11 | Deploys ran with no checks. | Workflow runs type-check and all tests first (and on pull requests), then builds and deploys. |
| HLT-13 | The footer showed "9.05" or "8.56" in production. | Version built in from metadata.json ("LiveSnaps Core 2.92"). |
| HLT-14, HLT-10, HLT-17 | Leftover debug logs, unused type package, AI Studio README, four copies of the same fetch code. | Removed or replaced; README rewritten; one `apiFetch` helper. |
| HLT-15 | Firestore always forced long-polling (an AI Studio preview workaround). | Forced only inside an iframe; otherwise the SDK auto-detects. |
| HLT-16 | Icon-only buttons had no accessible name. | Buttons with a `title` now also have an `aria-label` (8 buttons). |

## Review fixes (fresh reviewer, 16-wave3-review.md: one Blocker, two Majors, all fixed)

- **W3-R-01 (Blocker):** A window whose code can't load (offline, or an old tab after a deploy) used to blank the whole app. Now:
  - All split-out code is preloaded right after start-up.
  - Each window and view has an error boundary that shows "This window couldn't open" with a Reload button.
  - The server returns 404 for missing `/assets/*` files instead of the app page.
- **W3-R-02:** The server bundle could still be fetched with encoded paths (`/%73erver.cjs`). It is now built outside the public folder, to `build/server.cjs`.
- **W3-R-03:** SVG logos stay SVG (sanitized) instead of becoming small blurry PNGs.
- **Minors:**
  - Settings no longer reports "not a valid icon sheet" when the sheet wasn't changed.
  - Smaller photo, logo and icon-sheet sizes.
  - Leaderboard PDF errors show a message.
  - Image errors appear in the form, the same file can be picked again, and HEIC files with no type are accepted.
  - The icon sanitizer keeps internal references (`<use href="#id">`, `url(#grad)`) and removes external ones.
  - A spreadsheet over 2,000 rows gives a clear message instead of being cut off silently.

Second review round (two new Majors from the fixes, both fixed):
- **W3-R-11:** The "couldn't open" message now has **Close** (closes that window the normal way) and **Try again**. On the Insights and Leaderboard tabs it shows in the page, so the nav bar stays usable. A chunk that failed to load is retried on Try again, on Close, and when the connection comes back. The roster import in the depth chart has the same boundary. Coaches no longer preload the viewer and admin code.
- **W3-R-12:** SVG logos have their own sanitizer that keeps styles and embedded PNG/JPEG images (Illustrator and Canva exports), because a logo is only ever shown through `<img>`, where an SVG can't run scripts. Scripts, handlers and outside links are still removed.
- CSV imports over 2,000 rows now get the same message as Excel files.
- Third round: **ship**. A too-large SVG logo now suggests exporting it as PNG. One manual check is worth doing on iPad Safari: turn on airplane mode right after the app opens, open a player, turn airplane mode off, and tap Try again. If Safari keeps the failed load, Close still works and a reload recovers.
- Known and accepted: two CSS tricks can still get past the icon-sheet filter. Only the owner's own browser shows the sheet, so the risk is low.

## Not done in this wave (and why)

- **HLT-04, splitting the 3,000-line game context:** the biggest remaining performance item (the whole app re-renders once a second while the clock runs). It is a large refactor of the most fragile file; it should be its own change, measured before and after.
- **HLT-02, TypeScript strict mode:** needs file-by-file work and would touch most of the app.
- **Service worker** for offline use and "Check for updates" (decision 7) and the **deploy target** (decision 2): owner decisions.
- **SEC-03** (team data readable by any signed-in user), **SEC-12** (privacy/consent), **SEC-14** (the "admin" login alias), **SEC-18** (sign-up settings in the Firebase console): owner decisions or console settings.
- The `xlsx` package is still the `@e965/xlsx` mirror. The official SheetJS build is only published on their own CDN, which this build environment could not reach. Switch to `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz` when convenient.

## Deploy notes

- `npm ci` now installs exactly what package-lock.json pins.
- `npm run build` no longer runs the Tailwind CLI. It writes the client to `dist/` and the server to `build/server.cjs`.
- **`npm start` now runs `node build/server.cjs`.** If your host runs `npm start` (Cloud Run / AI Studio), nothing else changes. If a deploy config runs `node dist/server.cjs` directly, change it to `build/server.cjs`.

## Tests

`npm test`: 92 unit tests and 30 server tests. Also verified: a clean `npm ci`, type-check, build and test run from the lockfile.
