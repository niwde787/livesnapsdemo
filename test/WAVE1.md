# LiveSnaps — Wave 1: stop data loss, close the AI proxy

Base: 2.91c (Wave 0). No features changed; these are bug and security fixes.

## What changed

| Finding | What the coach saw | Fix | Files |
| --- | --- | --- | --- |
| LOG-01 | Undo after switching weeks deleted the first play of the new week | Undo/redo history is cleared whenever the week changes | GameStateContext.tsx |
| LOG-02 | Every new tablet or browser (and every Gamecast viewer) wiped all player positions | The broken "one-time" migration is removed | GameStateContext.tsx |
| LOG-03 | Adding an event after a delete reused an id and overwrote an existing game | New ids use the highest number ever used, checked again against the database before saving | logic/gameLogic.ts, AddEventModal.tsx, GameStateContext.tsx, firebase.ts |
| LOG-04 | Nothing was saved while the game clock ran; edits were lost if the tablet slept; a week switch dropped the last 3.5 s of edits | Clock ticks no longer restart the save timer; changes save 3.5 s later with the live game time; pending changes are written at once on week switch, sign-out, or when the app is hidden | GameStateContext.tsx |
| LOG-06 | Deleted games kept counting in the season record; their plays came back later; demo load/unload left orphaned plays | Week deletes remove the plays too; the week's schedule entries are truly removed | firebase.ts, GameStateContext.tsx |
| LOG-08 | A penalty on 4th down was saved as Turnover on Downs | Only ordinary plays convert; penalties and manual adjustments never do | logic/gameLogic.ts, GameStateContext.tsx |
| LOG-10 | Any unexpected error wiped the app under a red banner; failed role/team saves hung | One safe, dismissible error panel; failures on role choice, team creation, undo/redo and walkthrough show a message instead | index.html, index.tsx, App.tsx, GameStateContext.tsx |
| SEC-05 | Any account could use the Gemini key as a general AI | The browser now sends an operation name plus game data; the server validates the data and builds the prompt. Prompts are byte-for-byte the same as before (tested) | shared/aiOperations.ts, server.ts, InsightsView, QuarterSummaryModal, PlayerStatusModal, ViewerExperience |
| SEC-11 (rest) | Admin errors leaked internal messages | Safe messages; 404 for unknown users; 503 when server sign-in checks are not configured | server.ts |

## Review fixes (fresh reviewer, 12-wave1-review.md)

- W1-R-01 (Major): a change undone within the 3.5 s save window could still be written later by a flush. Now the queued save is dropped. Regression test added.
- W1-R-02: a queued save can no longer recreate a week that was just deleted.
- W1-R-03: Player analysis no longer fails for a player with a blank jersey number.
- W1-R-04/05: new-event id check probes only the candidate id (no full download), also detects leftover plays, and falls back to the local check offline instead of failing.
- W1-R-06: the season record counts only games still on the schedule (results left by older deletes are ignored).
- W1-R-08: sign-out waits up to 3 s for the last save.
- W1-R-09: "synced" shows only when nothing newer is waiting.
- Tracked for Wave 2: viewer clock between saves (W1-R-07 / W0-R-12); faster demo load/unload (W1-R-10); remaining admin API atomicity (W1-R-11); inline error on team creation (W1-R-12); Reset Week not resetting the screen (pre-existing, LOG-16).

## Tests

- `npm test` runs everything below.
- `npm run test:unit` (vitest, 22 tests): game-logic helpers; prompt byte-equality against the 2.91b templates; GameStateProvider behaviour with Firebase stubbed (autosave while the clock runs, flush on week switch, undo scoped to the week, read-only viewers never write). The LOG-01 and LOG-04 tests fail on the Wave 0 code and pass now.
- `npm run test:server` (28 tests): auth, admin API, AI operations, rate limits, error messages.
- `npm run test:rules` (Firestore emulator; needs Java): unchanged from Wave 0.

## Deploy notes

- Deploy server and client together. A browser tab left open from the old version gets "Unknown AI request" on AI features until it is reloaded.
- No Firestore rules change in this wave.

## Still open

- SEC-03 (decision 3): team data readable by any signed-in user.
- Wave 2: field position (LOG-05), penalties (LOG-07), clock based on real time (LOG-11), stats and rules-table fixes. The Quarter Summary prompt still says "Cheshire" for every team (kept identical on purpose in this wave).
