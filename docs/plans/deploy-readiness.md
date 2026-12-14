# Deploy readiness (issue #267)

## Goal
Make apps/web deployable to Vercel + hosted Supabase without touching any account. Out of scope: CSP, account creation, running any remote command.

## Checked and results
- Env audit: every `process.env` read in apps/web and packages/core is listed in `apps/web/.env.example` with required/optional and public/server-only notes. Only `SUPABASE_SERVICE_ROLE_KEY` is secret; it is read only in `src/platform/env/server.ts` (`import "server-only"`, boundary test exists). Missing required vars throw `Missing required environment variable(s): <names>`.
- Fixed: `features/identity/actions.ts` fell back to a hardcoded `http://localhost:3000` when `NEXT_PUBLIC_APP_URL` was unset; it now uses `getPublicEnv()` and fails naming the var. No other localhost or 54321 use in runtime code.
- Build: `npm run build -w apps/web` passes with placeholder env only; lint and typecheck pass.
- Headers added in `next.config.ts`: nosniff, Referrer-Policy strict-origin-when-cross-origin, X-Frame-Options DENY, Permissions-Policy (camera and microphone self for QR scanner and voice notes, geolocation none). No CSP.
- Vercel: Root Directory `apps/web`; Vercel detects the npm workspace lockfile at the repo root and installs from it, so default install and build commands work and `vercel.json` is unchanged.
- `scripts/seed-demo.mjs` already refuses non-local URLs unless `DEMO_SEED_ALLOW_REMOTE=1`; unchanged.
- Migrations create buckets `attachments`, `avatars` and the realtime publication entries; README checklist reflects this.

## Remains for the owner
The numbered checklist in README "Deploy to Vercel": Supabase project, link and push, Auth URL config, email templates with `{{ .Token }}` and SMTP, Vercel project and env vars, optional demo seed, smoke test. Production E2EE (#236) still needs the owner go. The Vercel install behaviour was reasoned from Vercel defaults, not run against Vercel.
