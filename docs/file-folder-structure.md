# File and folder structure

## Sector comparison, issue #71

lib/sector-comparison.ts validates the selected sector set and queries/computes comparison data. app/api/compare/route.ts serves it; app/compare/page.tsx renders components/SectorComparisonView.tsx. e2e/sector-comparison.spec.ts runs serially with theme-state tests.

```
Whatstir/
├─ app/
│  ├─ page.tsx                     treemap
│  ├─ sector/[id]/page.tsx         workspace
│  ├─ admin/page.tsx               refresh controls
│  ├─ login/page.tsx
│  ├─ notes/page.tsx               every note (NotesView)
│  ├─ founders/page.tsx            repeat founders (FoundersView)
│  ├─ layout.tsx, globals.css
│  └─ api/
│     ├─ sectors/route.ts
│     ├─ sectors/[id]/route.ts
│     ├─ sectors/[id]/session/route.ts
│     ├─ sectors/[id]/session/reset/route.ts
│     ├─ sessions/[id]/messages/route.ts
│     ├─ companies/[id]/route.ts
│     ├─ notes/route.ts, notes/[id]/route.ts
│     ├─ admin/refresh/route.ts, admin/settings/route.ts, admin/founders/route.ts
│     ├─ founders/route.ts
│     ├─ cron/refresh/route.ts
│     └─ login/route.ts, logout/route.ts
├─ components/                     UI components (see component-map.md)
├─ lib/                            server-only modules plus *.test.ts beside them
├─ db/migrations/                  001_init.sql, …
├─ scripts/                        migrate.mts, refresh.mts, generate-subcategories.mts, backfill.mts, eval.mts
├─ eval/                           gold.jsonl (RAG evaluation questions); runs/ holds results and is gitignored
├─ README.md                       overview, screenshots, run-your-own setup and deploy guide
├─ docs/                           this documentation; initial_idea.md is the requirements source
│  ├─ rag-evaluation-results.md     the latest RAG evaluation results (#90)
│  ├─ prompts-and-calculations.md   every AI prompt and calculation, with its file
│  └─ images/                      README screenshots
├─ public/                         static files served as-is (landscape-hills.jpg, the home hero photo)
├─ e2e/                            Playwright specs (*.spec.ts), global-setup.ts (e2e DB + feed server), feed-server.ts, db-urls.ts
├─ test/                           shared test helpers, fixtures, harness checks
├─ .github/workflows/ci.yml        the required `ci` check (read-only token)
├─ .github/CODEOWNERS              the owner reviews everything
├─ .github/ISSUE_TEMPLATE/, pull_request_template.md  issue forms and the PR checklist
├─ LICENSE, CONTRIBUTING.md, CODE_OF_CONDUCT.md, SECURITY.md, CHANGELOG.md  open-source files
├─ proxy.ts                        password gate (Next 16 name for middleware)
├─ vercel.json                     cron schedule
├─ smoke/, playwright.smoke.config.ts  read-only checks against a deployment (npm run test:e2e:smoke)
├─ vitest.config.mts, vitest.setup.ts, playwright.config.ts
├─ CLAUDE.md, AGENTS.md            agent instructions (workflow, design, Next 16 notes)
├─ .env                            local secrets (gitignored)
├─ .env.example                    placeholders for every variable; copied to .env (lib/env-example.test.ts keeps it complete)
└─ package.json
```

## Rules
- Code in `lib/` runs only on the server. Never import it from a `"use client"` component. It doesn't use the `server-only` package, because scripts and Vitest import the same modules outside Next.js.
- Scripts are `.mts` files run with `tsx --env-file=.env`. The `.mts` extension makes them ES modules, so top-level `await` works.
- Each test sits next to the code it checks, as `*.test.ts(x)`. End-to-end tests live in `e2e/`, and shared fixtures live in `test/`.
- Database schema changes go in a new numbered migration. Never edit a migration that has already been applied.
- There is no `utils/` grab-bag folder. A helper lives in the module that uses it until a second module needs it too.

## Combined sector research, issue #68

`lib/sector-set.ts` validates workspace keys. `db/migrations/007_sector_sets.sql` migrates session ownership. `e2e/cross-sector.spec.ts` covers combined navigation, answers, reload and canonical redirects.

## Theme additions

- app/themes/page.tsx and components/ThemesView.tsx: themes screen.
- app/api/themes/route.ts and app/api/admin/themes/route.ts: read and generate APIs.
- lib/theme-clustering.ts, lib/theme-names.ts, lib/themes.ts: clustering, naming and storage/job services.
- scripts/generate-themes.mts: manual CLI entry point.
- db/migrations/008_problem_themes.sql: tables, RLS and job trigger.
- Adjacent unit/integration/component/API tests and e2e/themes.spec.ts verify the feature. Browser fixtures seed themes after enrichment.

Theme workspace additions: app/themes/[id]/page.tsx, app/api/themes/[id]/route.ts, its session/route.ts and session/reset/route.ts. Migration 009_theme_workspaces.sql adds session scope and indexes. lib/theme-workspace.integration.test.ts and app/api/themes/[id]/route.test.ts verify session isolation and API boundaries. Existing theme component and e2e tests now cover sidebar selection, server search, table view and question-driven Results.

## Batch trends, issue #70

lib/theme-trends.ts validates filters and aggregates cohorts. app/api/themes/trends/route.ts serves read-only data; app/themes/trends/page.tsx renders components/ThemeTrendsView.tsx. e2e/trends.spec.ts runs in the shared-state serial test project because theme generation in other specs replaces memberships.
