# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## What this is

SolidGround AI: a relationship-compatibility web app (Next.js 16 App Router, React 19, strict TypeScript, Tailwind v4, Supabase, OpenAI). A user answers an 88-question assessment to get a **Compatibility Blueprint**. Two users' Blueprints are paired into an **Alignment Match** with a comparison report, which in turn feeds the Journey (topics, goals, agreements, reflections). An AI coach and AI insights sit on top.

A separate React Native app, not in this repo, shares the same Supabase database and calls this app's API routes.

## Commands

Bun is the package manager and test runner.

```bash
bun install
cp .env.local.example .env.local     # also add OPENAI_API_KEY (not in the example), or set NEXT_PUBLIC_AI_MODE=mock
bun dev
bun run build
bun run lint
bunx tsc --noEmit
bun test                                              # full suite
bun test src/lib/scoring/__tests__/engine.test.ts     # one file
bun test -t "selects MockProvider"                    # by test name
bun run migrate                      # apply supabase/migrations; needs DATABASE_URL or SUPABASE_DB_URL
bun run seed-demo                    # demo personas; needs SEED_DEMO_PASSWORD, refuses databases with real accounts
bun run validate-env                 # strict env check run in CI
```

CI (`.github/workflows/ci.yml`) runs validate-env, lint, tsc, test and build. Lint is `continue-on-error` because of pre-existing react-compiler rule errors; the rest must pass. Every push to `main` that passes CI deploys to Vercel production.

`bun run go-live` is broken: `go-live.sh` does not exist.

### Tests

- Tests import from `vitest`, but `bun test` runs them through Bun's compatibility layer. API route tests and `push.test.ts` also use `mock.module` from `bun:test`, so `bun run test:watch` (Vitest) cannot run those files.
- For server actions, import `src/lib/__tests__/helpers/supabaseMock.ts` **before** the module under test. It replaces `@/lib/supabase/server` and `@/lib/email/send` with a shared in-memory fake. The fake does not enforce RLS, and both clients are the same object. Test policies and triggers in `test/rls/` instead, which runs the real migrations in an in-memory Postgres.
- `NEXT_PUBLIC_AI_MODE` must be set before dynamically importing `providerFactory.ts`, which picks its provider at module load.

## Architecture

### Two entry points, one data model

- **Web**: server components and `"use server"` actions in `src/lib/<domain>/actions.ts`, authenticated by cookie through `createClient()`. Actions return result objects (`{ success | ok, error }`) rather than throwing DB errors to the client.
- **Mobile**: most routes in `src/app/api/**` take a Supabase bearer token and use `authenticateRequest`, `json` and `optionsResponse` (CORS) from `src/lib/pairings/mobile-api.ts`, despite that file's name. `blueprint/results` has its own copy of this logic. `api/reports/*` are cookie-authenticated PDF downloads for the web.

Accepting an invite, removing a match, sending and answering connection requests, and computing a match each have one implementation shared by the web action and the mobile route (`pairings/accept.ts`, `pairings/remove.ts`, `connections/requests.ts`, `pairings/match.ts`); notify other users with `notifyUser` (`notifications/notify.ts`), which also sends the push. Other mobile routes still reimplement a server action's steps (for example `pairings/refresh` and `refreshReport`), so a behavior change there has to be made in both. Route request and response shapes are contracts with the shipped mobile app; change them additively. Several modules (journey sync, coach suggestions, trust) deliberately mirror mobile code.

### Supabase access and RLS

`src/lib/supabase/server.ts` exports two clients:

- `createClient()`: the user's session, RLS applies.
- `createServiceClient()`: service role, **bypasses RLS**. It is needed for cross-user work, such as reading a pending pairing by invite code, reading the partner's results, deleting pairings, and cross-user notifications.

Code using the service client must do its own authorization: take the user id from `auth.getUser()` (or `authenticateRequest`), never from arguments or `auth.getSession()`, whose user comes unverified from the cookie; check participation; and enforce blocking with `pairingIsBlocked` or `usersAreBlocked` (`src/lib/pairings/blocked.ts`). These throw on error so callers fail closed. Before an invite is accepted use `usersAreBlocked`: a pending pairing has no invitee, so `pairingIsBlocked` never matches it.

Sanitize any user input interpolated into a PostgREST `.or()` filter.

RLS constraints that shape the code:
- `relationship_topics`: never upsert. The INSERT policy requires `created_by = auth.uid()`, so an upsert fails with 42501; `planTopicSync` (`src/lib/journey/sync.ts`) inserts new rows and updates existing ones by id, which also preserves "discussed" status.
- `create_notification_for_user` RPC is service-role only (migration 036).
- A non-pending pairing with a null `invitee_user_id` means the partner deleted their account (`pairingDeleted.ts`), not an active match.
- `profiles.role` cannot be changed by user clients (migration 039).
- User clients can only create pending pairings, and cannot change a pairing's participants, sessions, status or invite code, nor a connection request's participants (migration 041). Those changes need the service client.

### Migrations

`supabase/migrations/NNN_name.sql` is the source of truth. The runner applies files in filename order, one transaction each, and records them in `_migrations`. Add a new numbered file rather than editing an old one. `supabase/init.sql` and `run-me-in-sql-editor.sql` are outdated snapshots.

### Scoring and alignment

Deterministic, with no AI involved; see `src/lib/scoring/README.md`. The web shows the version 2 Blueprint, rebuilt from answers on each view (`scoring/profile.ts`, `load-profile.ts`): only the 12 relationship skills are scored, preferences are a profile, and children/values/family answers are must-haves. Never present a preference as better or worse. The version 1 engine (`scoring/compute.ts` → `engine.ts` → `blueprint_results`) still runs because the mobile app reads its scores; the web must not show them.

Matches (version 3, `src/lib/pairings/README.md`) compare raw `assessment_answers`, not Blueprint scores: `pairings/match.ts` (the one path for web and mobile) → `pairings/alignment.ts` → `pairings.alignment_results` + `comparison_reports` → Journey topics. `findMatchSession` picks each person's newest assessment with enough answers. `overallAlignment` is null when there are too few shared answers, and then there is no report row. Matches without `version` predate version 2 and change only on Refresh. Each person may mark up to 3 topics very important (`match_priorities`, owner-only RLS); `computeMatch` reads both people's picks with the service client, and the picks must never be stored in or inferable from match output. Match output must never reveal which person gave which answer, and the web must not show a partner's category scores (`inviterScore`/`inviteeScore` are kept only for the mobile app).

The 12 category ids in `CATEGORY_ORDER` key the weights, the conflict map and the prompt bank, and question ids key `scoring-config.ts` and `pairings/matching-config.ts`; keep these in sync when editing the question bank. `SCORE_BANDS` holds the shared score thresholds.

### AI

- **Insights** (`src/lib/ai/service.ts`) use the `aiProvider` singleton (OpenAI or Mock). They are built from the version 2 Blueprint and cached per session in `ai_insights`, upserted in place (migration 042 added the owner UPDATE policy). Cached insights without `relationshipReadiness.version === INSIGHTS_VERSION` are regenerated, and so are cached fallbacks, detected by the phrase "temporarily unavailable", so keep that phrase.
- **Coach** (`src/lib/ai/coach-reply.ts`) is shared by the web actions and `api/coach/chat`. It uses the mock if the mode is `mock` **or** `OPENAI_API_KEY` is missing; insights only check the mode. Do not statically import `service.ts` here.
- The mobile coach route is stateless, receives only a compact blueprint context, and must not log conversation content. Safety rules live in `coach-prompt.ts`, and the mock must follow them too.

### Romantic and platonic modes

Sessions and pairings carry `romantic` or `platonic`. User-facing copy and AI text must follow the mode; use the helpers in `src/lib/mode.ts` instead of hardcoding "partner".

### Access control and integrations

- `src/middleware.ts` guards `/dashboard` and `/admin` only. Admin actions must also call `requireAdmin()` (ranks: admin > moderator > support > user). Only `ADMIN_BOOTSTRAP_EMAIL` can claim the first admin role at `/admin/setup`.
- Billing gates exist (`src/lib/billing`), but every plan is currently unlimited and Stripe is not integrated.
- `createNotification()` writes the in-app notification and fires a best-effort Expo push, which is skipped without `EXPO_ACCESS_TOKEN`.
- Write audit rows with `auditLog` (`src/lib/audit.ts`; mobile routes use the one in `mobile-api.ts`). Supabase returns errors rather than throwing, so a bare insert fails silently.
- Sentry is a stub: if `SENTRY_DSN` is set, `captureError` currently drops errors silently.

### Documentation that is out of date

`SITE.md` describes an unrelated TanStack Start template; ignore its layout and go-live sections. `README.md`'s migration count is stale. `design-spec.md` covers the landing page; Tailwind theme tokens live in `src/app/globals.css` (there is no Tailwind config file).
