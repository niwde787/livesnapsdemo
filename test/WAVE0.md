# LiveSnaps — Wave 0 security fixes

Base: LiveSnaps Core 2.91b. No features changed except one approved change: admins can no longer sign themselves up.

## What changed

| Finding | Fix | Files |
| --- | --- | --- |
| SEC-01 Self-signup as admin | Admin = Firebase custom claim `admin: true`, set only by the server or `scripts/admin-claims.mjs`. The Admin Portal has no sign-up toggle and never writes `role: 'admin'`. | App.tsx, LoginScreen.tsx, server.ts, firestore.rules |
| SEC-02 Self-promotion later | Rules: `role` can be set once (coach/viewer) and never changed from the browser. The server no longer trusts `role` for admin. | firestore.rules, server.ts |
| SEC-04 Viewers writing into coach data | Gamecast mounts the game state with `readOnly`: no migrations, autosave or clock in viewer browsers. Rules: only the owner writes their own data. | GameStateContext.tsx, ViewerContainer.tsx, firebase.ts, firestore.rules |
| SEC-05 Open Gemini proxy (partly closed) | Only the app's two models and config shapes are allowed. Text only, with size caps (200k chars for prompts, 2k for narration). Text analysis is for coaches only. Per-user and per-instance rate limits. | server.ts |
| SEC-07 Open /api/log-error | Removed (nothing called it). | server.ts |
| SEC-09 Secrets hygiene | cookies.txt and dist_deployed.html deleted; .env*, cookie jars, logs and service-account JSON ignored; AGENTS.md now says the Gemini key is server-only. | .gitignore, AGENTS.md |
| AI-01 AI text features always empty | Server sends `text` explicitly. Insights, Quarter Summary and Player Status work again. | server.ts |
| Extras touched while there | 401/403 status codes, revoked tokens checked, admin user list paginated (no 1,000 cap), admin input validated, no self-delete or self-demote, auth listener can't hang on errors. | server.ts, App.tsx |

## Deploy order (do these in order)

1. **Save your current production rules** (Firebase console > Firestore > Rules: copy them somewhere) so you can roll back.
2. **Test the rules locally**: `npm install`, then `npm run test:rules` (needs Java). All tests should pass.
3. **Audit and grant admins** (needs a service account for the live-snaps project):
   ```
   export GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json
   npm run admin:claims -- list                     # real admins vs. docs that only claim admin
   npm run admin:claims -- grant livesnaps.admin@gmail.com
   ```
   Review every account `list` shows under "role 'admin' but NO admin claim". Those may be self-registered admins (SEC-01). Delete or demote them from the Admin Portal after step 4.
4. **Deploy the server and client** (your Cloud Run / AI Studio deploy). The admin signs out and back in once.
5. **Deploy the rules**: `npx firebase deploy --only firestore:rules,storage --project live-snaps`
6. **Smoke test**: coach sign-up and log a play; a Gamecast viewer sees it live; Insights / Quarter Summary produce text; Admin Portal lists users.

## Outside the code (please do)

- Gemini key: set a quota or budget cap in Google Cloud. Set Cloud Run **max instances** (the AI rate limits are per instance).
- Rotate or sign out the AI Studio preview session that was in cookies.txt, and check git history for it.

## Still open (later waves)

- **SEC-03 (decision 3):** any signed-in user can still read team docs, including rosters, because Gamecast search needs it. Fix = a public team summary plus a viewer-safe roster.
- **SEC-05 (rest):** move to named server-side AI operations (summary, quarter, player, narrate) so no free-form prompts are accepted.
- Wave 1: data-loss bugs (LOG-01 to LOG-10).

## Tests

- `npm run test:server`: 24 endpoint tests with Firebase Admin and Gemini stubbed.
- `npm run test:rules`: Firestore rules tests in the emulator. These could not run in the build sandbox (emulator download blocked), so run them before step 5.
