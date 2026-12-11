# Critical App Safeguards

To ensure the application remains functional and maintains its layout across builds and remixes, the following rules MUST be strictly followed:

## 1. Tailwind CSS v4 Configuration
- **Package**: `@tailwindcss/vite` MUST be present in `package.json` devDependencies.
- **Vite Config**: `vite.config.ts` MUST import and use the `tailwindcss()` plugin from `@tailwindcss/vite`.
- **Remixing Rule**: When remixing an app, MUST ensure all files are copied correctly and no empty files are introduced. This is a primary rule to maintain app integrity.
- **CSS Import**: `index.tsx` MUST import `./index.css`. This is the ONLY way Tailwind v4 styles are applied to the React app.
- **No CDN**: DO NOT add `<script src="https://cdn.tailwindcss.com"></script>` to `index.html`. It is redundant and can cause conflicts with the Vite-processed styles.

## 2. Build Verification
- After ANY change to dependencies or configuration files (`package.json`, `vite.config.ts`, `index.tsx`, `index.css`), you MUST run:
  1. `lint_applet`
  2. `compile_applet`
- If the build fails, investigate missing dependencies or incorrect imports immediately.

## 3. Preservation of Core Layout
- The `index.css` file contains critical theme variables and Tailwind directives. DO NOT modify or delete these unless explicitly requested.
- The `index.tsx` file's import of `index.css` is MANDATORY.

## 4. Environment Variables and Secrets
- `GEMINI_API_KEY` is SERVER-ONLY. It is read in `server.ts` via `process.env`. NEVER add it to `vite.config.ts` (`define` or otherwise), to any `VITE_*` variable, or to any client file: anything in the client bundle is public.
- Never commit `.env`, cookie jars (`cookies.txt`), service-account JSON or log files.

## 5. Security Model (do not weaken)
- Admin access = Firebase Auth custom claim `admin: true`, set only by the server or `scripts/admin-claims.mjs`. Never grant or check admin from the `role` field in Firestore, and never write `role: 'admin'` from the client.
- `firestore.rules` is the source of truth for data access. Clients may write only their own `users/{uid}` tree, and may not change `role`.
- Gamecast viewers mount `GameStateProvider` with `readOnly`; read-only mode must never write to Firestore.
- `/api/gemini/generate` only accepts the app's own models and config shapes. Add new AI features by extending the server allow-list, not by passing raw config through.

## 6. Responsive Layout Standard (required for all UI work)
- Every screen, window and component MUST adapt to phones, tablets and laptops. The full rules, breakpoints and test matrix are in `RESPONSIVE.md`: read it before any UI change.
- Build mobile-first: unprefixed classes are the phone layout; add `sm:`/`md:`/`lg:`/`xl:` for larger screens.
- Use Flexbox/Grid with `gap`, and `%`/`fr`/`minmax()`/`max-w-*` widths. NEVER give containers fixed pixel widths or heights (`w-[600px]`, `h-[480px]`, `100vh`); use `dvh`, `aspect-ratio`, and container queries.
- Text in `rem` (minimum 0.75rem; form fields 1rem on phones). Images and SVGs never overflow their container. Tap targets are at least 44 × 44 px.
- A UI change is done only after it passes the viewport matrix in `RESPONSIVE.md` (360 to 1920 px wide, plus 200% text zoom): no horizontal page scroll, no overlap or clipping, nothing hidden under fixed bars.

Failure to follow these rules will result in a broken layout or application failure.
