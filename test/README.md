# LiveSnaps Core 2.92

Live youth-football play tracker. Coaches log every snap (formation, players, result) on a sideline tablet; the app tracks score, clock, downs, field position, play counts and stats, and makes reports and AI summaries. Gamecast viewers follow a team's game live with AI narration.

Originally built in Google AI Studio: https://ai.studio/apps/c1e15d85-c9a4-4727-90df-8295bd247f0e

## Stack

React 19 + TypeScript + Vite 6 + Tailwind v4 · Firebase Auth and Firestore (compat SDK) · Express 5 server for the AI and admin APIs · Gemini via `@google/genai` (server only).

## Run locally

Prerequisites: Node.js 24.

1. `npm ci`
2. Create `.env` with `GEMINI_API_KEY=...`. The server also needs Firebase Admin credentials (`GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json`) for sign-in checks, admin and AI.
3. `npm run dev`, then open http://localhost:3000

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Express + Vite dev server from source |
| `npm run build` | Client build to `dist/` (public) and server bundle to `build/server.cjs` (not public) |
| `npm start` | Production server (`node build/server.cjs`) |
| `npm test` | Unit tests (vitest) and server tests |
| `npm run test:rules` | Firestore rules tests in the emulator (needs Java) |
| `npm run admin:claims -- list \| grant <email> \| revoke <email>` | Manage admin access |

## Security model (do not weaken)

- **Admin** = Firebase Auth custom claim `admin: true`, set by the server or `scripts/admin-claims.mjs`, never by the `role` field.
- **`firestore.rules`** decide data access: users write only their own `users/{uid}` tree, and `role` can be set once (coach or viewer).
- **Gamecast viewers** mount the game state read-only and never write.
- **AI:** the browser sends a named operation and game data (`shared/aiOperations.ts`). The server builds the prompt; the Gemini key never reaches the client.

## Where things are

- `contexts/GameStateContext.tsx`: game state, sync and handlers
- `logic/`: pure, unit-tested game logic (field position, downs, stats, leaderboard, week ids, autosave signature) plus image, import and PDF helpers
- `shared/aiOperations.ts`: AI operations, validation and prompts (server side)
- `server.ts`: Express API (auth, admin, AI)
- `tests/unit`, `tests/server`, `tests/rules.test.mjs`: tests
- `WAVE0.md` to `WAVE3.md`: change notes for each fix wave
