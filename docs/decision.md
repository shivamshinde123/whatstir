# Decisions

Listed in the order they were made. Decisions 1–14 are recorded in §16 of [initial_idea.md](initial_idea.md). This list continues from 15. A later entry can supersede an earlier one; when it does, it says so.

## 2026-11-01

15. **The product is named Whatstir.** It carries a "not affiliated with Y Combinator" note.
16. **Data comes from the yc-oss mirror** (`https://yc-oss.github.io/api/companies/all.json`).
    - *Why:* it's free and open, refreshed daily, and has a stable numeric `id` plus `industry`, `batch`, `status`, logo and website for every company.
    - *Trade-off:* it has no founder data, so founders are fetched from each company's YC page (`url` field). Whether YC's terms allow that is still open; see open item A.
17. **The stack is Next.js, Supabase Postgres with pgvector, Vercel, and Framer Motion.** (Animation is now the Web Animations API; see decision 48.)
    - *Why:* it's one TypeScript codebase, the database does vector search itself, and Vercel Cron covers the scheduled refresh.
18. **The database is used as plain Postgres through the `postgres` driver, not supabase-js.**
    - *Why:* there's no auth and no client-side database access, and a refresh needs real transactions so counts are never published half-updated. supabase-js can't wrap several statements in one transaction.
19. *(Superseded by 32.)* **AI roles are split three ways.**
    - Sonnet 5.5 writes the grounded chat answers.
    - Haiku 5.5 names the subcategories (once per sector) and writes problem cards.
    - **Jev** (TypeSafe AI, the `jev-latest` model) assigns companies to subcategories with a confidence score.
    - *Why:* Jev returns typed choices with probabilities, which suits assignment well, but it can't write text. The owner already has Jev access.
20. *(Superseded by 32.)* **Embeddings come from Voyage AI (`voyage-3.5-lite`, 1024 dimensions).**
    - *Why:* Anthropic has no embeddings API, and Voyage is the provider Anthropic recommends.
    - *Supersede if* the owner would rather not hold a third key. Running a local model through transformers.js is the fallback.
21. **Each company counts in one primary sector**, taken from yc-oss `industry`. Treemap counts therefore add up to the total.
    - `Unspecified`, missing or unknown industries go to **Other / Unclassified**, with the reason recorded.
    - The eight sectors are B2B, Consumer, Fintech, Healthcare, Industrials, Education, Real Estate and Construction, and Government. Other is the ninth box.
22. **There is no cross-sector AI filter.** Every sector instead has a fixed **AI** subcategory alongside its problem groups. A company can be in AI and in a problem group at the same time, so subcategory counts can overlap, and the UI says so. *Supersedes* the earlier "AI agents as a cross-sector filter" proposal (source §4).
23. **Coverage includes every company in the mirror, of every status.** Each shows a status badge, and there's an Active-only toggle.
24. **A research session belongs to one sector and is stored in the database.** It lasts until the owner clicks "New session". Changing subcategory keeps the same session and grid.
25. **Picking a subcategory only narrows the basket and the chat scope.** Only a question adds tiles to the grid.
26. **The workspace has three columns:** basket, grid, chat. The company profile slides over the basket column, so the grid and chat stay visible.
27. **The MVP extras are** notes, problem cards, compare (2–3 companies), Explore this problem, and Challenge my idea.
28. **The refresh runs daily at 06:00 America/New_York** through Vercel Cron, with pause and manual-refresh controls.
    - *Trade-off:* Vercel's cron schedule is fixed in `vercel.json`, so changing the time means a redeploy. Pausing is a database flag and takes effect immediately.
29. **There is no login.** On Vercel, a single `APP_PASSWORD` gate in the Next.js proxy protects the app.
30. **Development is local first,** against a hosted Supabase project, and moves to Vercel once the core journey works.
31. **The initial backfill runs as a local script, not on Vercel.**
    - *Why:* enriching 6,362 companies (founders, embeddings, Jev, problem cards) takes far longer than a serverless function is allowed to run. The daily cron then handles only new and changed records.
32. **OpenAI replaces both Anthropic and Voyage.** This supersedes 19 and 20.
    - `gpt-6.1-sol` writes the chat answers, through Structured Outputs.
    - `gpt-6-luna` names the subcategories and writes the problem cards.
    - `text-embedding-3-small` (1536 dimensions) produces the embeddings.
    - Jev (`jev-latest`) still assigns companies to subcategories.
    - *Why:* Anthropic has no embeddings API, and the owner preferred a single provider over adding Voyage. This leaves two keys: `OPENAI_API_KEY` and `TYPESAFE_API_KEY`.
    - *Model choice:* Sol is OpenAI's balanced model, close to the flagship Astra at lower cost, which is plenty for answers grounded in 40 listed companies. Switching to `gpt-6-astra` is a one-constant change if answer quality falls short.

## 2026-11-02

33. **The refresh lock is a unique index on `refresh_runs`, not an advisory lock.** A partial unique index lets only one row have `status = 'running'`.
    - *Why:* a session-level advisory lock doesn't survive Supabase's transaction pooler. A transaction-level one would mean holding a transaction open for the whole run, including several minutes of enrichment. The unique index works through any pooler and is visible on the admin page.
    - A run that crashes without finishing would hold the slot for ever, so a `running` row older than 15 minutes is marked `failed` and the slot is freed.
34. **Fetching the feed retries network errors and 5xx responses twice, after 2 s and then 5 s.**
    - *Why:* while building #3, the first real refresh failed with a transient `fetch failed`, and the spec asks for transient failures to be retried. 4xx responses and bad bodies aren't retried, because retrying can't fix them.
35. **Tests use the `TEST_DATABASE_URL` variable, never `DATABASE_URL`, and each test file gets its own migrated schema.**
    - *Why:* tests must never be able to touch the real database, and test files need to run in parallel.

36. **Enrichment tracks each step with its own hash** (`embedded_hash`, `assigned_hash`, `carded_hash`, `founders_hash`) instead of one `enriched_hash`. This supersedes the single-hash design.
    - *Why:* with one hash, any failure or reassignment redoes every step. Regenerating a sector's subcategories (#5) would then re-pay for thousands of `gpt-6-luna` cards just to reassign companies.
    - With separate hashes, only the stale step runs. A failed card doesn't redo the embedding, and a sector without subcategories yet still gets its embeddings and cards.
37. **"Is AI central?" is asked as a Jev `noul` (yes/no probability) question rather than a yes/no `choice`.** The `noul` question type returns a calibrated probability directly, which is compared with the same `jev_min_confidence` threshold.
38. **The TypeScript compile target is ES2022** (create-next-app's default is ES2017). This allows modern syntax such as the regex `s` flag. Next.js does its own compiling, so this only affects type-checking.

39. **Sectors with fewer than 30 companies get only the fixed AI and Unclassified groups.**
    - *Why:* 6–14 AI-suggested groups for Other's 18 companies would be groups of one or two, which is noise, not structure. Their companies stay findable through All and Unclassified.
    - Regenerating replaces the problem groups instead of keeping old versions next to them. Old groups are deleted together with their assignments, and the sector's companies are reassigned on the next run.

40. **The home page fetches its data in the browser** (`HomeView` calls `/api/sectors`) rather than rendering it on the server.
    - *Why:* with `cacheComponents`, a server component that reads the database needs Suspense or caching, or the build tries to prerender it against a database that isn't there. Fetching in the browser gives the loading, error-with-retry and empty states the spec asks for. It's one small request.
    - Database route handlers call `await connection()` for the same reason.
41. **`/api/sectors` returns both total and active counts in one response,** replacing the `?active=` parameter, so the toggle switches instantly. It also returns `gate`, which tells the client header whether to show Sign out.
42. **E2E tests run against a real database**: global setup recreates `whatstir_e2e` on the test Postgres server and loads the 37-record fixture.

43. **Unknown sector URLs get their 404 from `proxy.ts`, not from `notFound()`.**
    - *Why:* with `cacheComponents` and partial prerendering, the static shell starts streaming with a 200 before the page can call `notFound()`, and `dynamicParams` isn't available. The proxy already sits in front of every request and knows the 9 ids without touching the database.
44. **Logos are decorative images (`alt=""`)** because the company name is always visible beside them. This supersedes the earlier rule of `alt="<name> logo"`, which would make screen readers announce every company twice.

45. **Explore and Challenge were rejected with a 400 until #12** (superseded by decision 54). `ACTIONS` in `lib/chat.ts` lists what the API accepts, and the prompt rules for both are already written in `lib/answer.ts`.
46. **An answer that fails keeps the user's message and stores an assistant message with `status: "error"`.** Failed replies are left out of the history sent to the model. Retrying sends the question again as a new message, so there's no "edit and replace" flow.
47. **Positions in the grid are consecutive.** Only companies new to the grid get positions, under a row lock on the session. This supersedes the earlier `ON CONFLICT` approach, which left gaps and, without a lock, could silently drop a tile if two answers chose the same position.

48. **The basket-to-grid flight uses the Web Animations API, not Motion's shared `layoutId`.** This supersedes the Framer Motion part of decision 17 and the `layoutId` plan in the technical design.
    - *Why:* a shared `layoutId` would register every basket logo (thousands in B2B) with Motion's layout tracking. The flight also has to leave the grid's scroll container, which clips layout animations. A fixed-position clone animated with `element.animate()` does both with no new dependency.
    - *How it stays Apple-like:* a critically damped spring is sampled into a CSS `linear()` easing. Reduced motion becomes a plain cross-fade. Tiles are clickable mid-flight.
49. **Tiles carry the company's name and logo** (joined in `listTiles`). The grid then doesn't depend on the basket's list, which leaves out companies that have gone missing from the source.
50. **New session asks inline ("Clear the grid?" Cancel / Start over)** rather than with a browser `confirm()` dialog. It's only offered once the session has messages.
51. **One question at a time.** The Ask button is disabled while an answer is pending, so answers and their animations never overlap.

52. **Notes have no separate detail page.** A note on /notes links to its company with `/sector/:sectorId?company=:id`, and the workspace opens that profile when it loads. Notes are listed most recently edited first. General notes (no company) can be written on /notes.
53. **Note deletion asks inline ("Delete this note?" Cancel / Delete)** rather than with `confirm()`, the same as New session (decision 50). Deletion is permanent; there is no undo or trash.

54. **Explore and Challenge are actions on the same chat, chosen with a switch above the question box.** They aren't separate screens. The action is saved on the messages, shown as a tag, and reused by Retry.
55. **Selection is client-side and not saved.** "Ask about these" is an explicit opt-in to selection scope, shown in the chip with × to leave it. Ticking tiles alone doesn't change what questions are about.
56. **Compare uses a native `<dialog>` with `showModal()`.** That gives focus trapping, Esc to close, an inert background, and focus returning to Compare without extra code.
57. **The send button is "Send" (↑),** because "Ask" now names an action in the switch.

58. **The schedule is fixed at 11:00 UTC daily in `vercel.json`.** That is 06:00 Eastern in winter and 07:00 in summer, because Vercel cron runs in UTC. The admin page can pause it but not change the interval; changing it is a redeploy. The spec's "change the interval" is deferred, since Vercel Cron has no runtime API.
59. **A manual refresh claims the run slot before answering, then runs inside `after()`.** That lets the API return 202 with a run id, or 409, straight away. `run()` accepts that pre-claimed `runId`.
60. **E2E refreshes read a local feed server** (`YC_SOURCE_URL`, started by Playwright's global setup), which can be switched to answer 500. Tests never touch the internet.
61. **Specs that change app-wide state (admin, chat, notes, selection) run in a one-worker `serial` Playwright project.** `--repeat-each` copies of a serial group otherwise run concurrently and fight over the same paused flag, refresh slot, session or notes.

62. **Light is the default theme; dark is an explicit choice** (the owner's request), replacing "follow the system colour scheme". Dark tokens sit under `:root[data-theme="dark"]`, and Tailwind's `dark:` variant is redefined to match. The choice is stored per browser in `localStorage`, not on the server, since there are no accounts.
63. **Pages use the full window width** (the owner's request), replacing the `max-w-5xl` and 1400 px containers. Gutters keep content off the edges, and the workspace columns are proportional. The 404 page alone stays centred, since it's a single message.
64. **Suggested questions are templates, not AI-generated.** Three per action, worded for the current scope or selection, in `lib/suggestions.ts`. They cost nothing, are instant and predictable, and can't invent companies. Clicking one asks it straight away.

65. **Assistant answers are rendered as Markdown** with `react-markdown` and `remark-gfm`, because the real answer model writes bold, lists and tables, and plain text showed the raw symbols (found in the Government trial). For safety it never adds `rehype-raw`, so raw HTML stays inert. Images are disallowed, so nothing is fetched from model-written URLs, and the default URL filter drops `javascript:` links. User messages stay literal text.

66. **Supabase's REST Data API is closed off** (migration `004_lock_down_data_api.sql`). Supabase exposes every `public` table through PostgREST to holders of the public anon key. Whatstir never uses it, because the server connects to Postgres as the tables' owner. So every table has row-level security with no policies, and the `anon` and `authenticated` roles lose all privileges, including future defaults. Supabase's advisor then reports only the expected "RLS enabled, no policy" (INFO) and "vector in public" (WARN, kept so local, test and production schemas match).
67. **Production runs in Vercel's `iad1` (Washington, D.C.)**, next to the Supabase project in `us-east-1`, so each database round trip stays short.

68. **The workspace is a one-screen app on desktop** (the owner's request): a compact title line, wrapping group chips, and the three columns filling the rest of the viewport (`lg:h-dvh`, columns `flex-1` with a `minmax(0,1fr)` row). This supersedes the fixed `calc(100dvh - 18rem)` column height, which wasted the top of the page. The header wordmark grows to 20 px, and every page has a "Made by Shivam" footer.

69. **The home page filters by YC batch** (the owner's request). `/api/sectors` returns per-batch, per-sector total and active counts (about 460 rows), so changing the batch is instant, with no request. Batches are ordered newest first in calendar order (Winter, Spring, Summer, Fall), by `lib/batches.ts`. The batch goes in the URL (`/?batch=Fall+2026`). Tiles carry it into the sector (`?batch=`), where it narrows the basket, the group counts **and questions** (the owner asked for questions to follow it). The scope chip shows the batch ("Fall 2026 B2B"), retrieval adds `batch = …`, and the batch is saved in each message's scope, so Retry keeps it. Clearing the chip (×) widens everything back to all batches. An explicit selection ("Ask about these") ignores the batch, since those companies were picked by hand. A single batch at a time; multi-select or ranges can come later if needed.

70. **Subcategories are a dropdown, the columns split 30 / 30 / 40, and dark mode has more contrast** (the owner's requests). Chips wrapped onto two or three lines in large sectors (B2B has 15+ groups), pushing the columns down; a native `<select>` in the title row costs no height, is keyboard- and screen-reader-friendly for free, and still shows every count. Group descriptions move to option tooltips. This supersedes decision 68's "wrapping group chips". The basket, results and chat columns are `3fr 3fr 4fr` on desktop (was 22% / rest / 27%), because the chat holds the longest content. In dark mode, cards were `#1c1c1e` on black, which the owner couldn't tell apart; surfaces are now `#262628`, hairlines 20% white (was 12%) and secondary text `#aeaeb2`, while the page stays true black. The home heading reads "Explore YC startups by sector".

71. **The basket-to-grid flight is slower**: spring response 0.4 s → 0.8 s, flight 600 ms → 1.3 s, stagger 35 → 70 ms (the owner's request). At 0.4 s most of the travel happened in the first ~150 ms, so logos seemed to jump rather than travel from left to right. It stays critically damped (no overshoot), tiles are still clickable mid-flight, and reduced motion keeps its 200 ms fade.

72. **The sage "specimen" style is the default design, light only** (the owner tried it on the `style-trial-refero-sage` branch and preferred it). It supersedes the Apple-style colour, type and surface choices (and the dark-mode parts of decisions 62 and 70), while motion keeps the Apple rules.
    - *Look:* linen page, bone cards, forest-ink buttons, Sage Leaf links, crimson cited ring, 1 px rings instead of shadows, 10 px card radius, muted botanical sector colours.
    - *Type:* Inter, plus Newsreader for the one hero headline and Fragment Mono for uppercase tags. They're self-hosted by `next/font` at build time, so there are no runtime font requests and no new runtime dependency.
    - *No dark mode:* the owner said it isn't needed. `ThemeToggle`, `lib/theme.ts`, the inline theme script, the dark tokens and all `dark:` classes are gone, so a saved `whatstir-theme` is ignored.
    - *Hero photo:* stored in `public/` rather than linked, so it can't break.
    - *Tooltips:* the browser's tooltips can't be styled, so one app-wide `Tooltips` component replaces them by reading the existing `title` attributes. That kept every call site unchanged and avoided a tooltip library. A native `<option>` can't show a custom tooltip at all, so the dropdown shows the chosen group's description on the select instead.

73. **Whatstir is open source under the MIT licence, and `main` accepts only changes the owner approves** (the owner's request).
    - *Licence:* MIT, because the goal is adoption, it matches the dependencies' licences, and it's the simplest to understand. Apache-2.0 would add a patent grant (not needed here). AGPL-3.0 would force hosted forks to share their changes, but it deters casual use. The licence covers the code only; YC's data and trademarks aren't the project's to license.
    - *Founder fetch off by default:* YC's Terms of Use forbid scraping and the commercial use of site content. Founders come from scraping YC company pages, so `FOUNDERS_FETCH` now has to be exactly `on`. The README's "About the data" section asks people to run their own copy for personal research only.
    - *Branch protection on `main`:*
      - A pull request is required, with 1 approval from a code owner (`.github/CODEOWNERS`: the owner owns everything).
      - New pushes dismiss earlier approvals, and the last push needs an approval.
      - Conversations must be resolved, and the `ci` check must pass on an up-to-date branch.
      - Linear history; no force pushes or deletions.
      - Admins are not subject to the review rule, because GitHub doesn't let anyone approve their own PR. The owner merges their own PRs (GitHub lets an admin merge without the approval they can't give themselves). Outside contributors can't push at all, so their changes arrive as fork PRs that only the owner can approve. AI agents working on the repo open PRs and stop; the owner reviews and merges.
    - *CI hardening:* the workflow runs on `pull_request` (never `pull_request_target`) with a read-only token and no secrets. First-time contributors' CI runs need the owner's approval.
    - *No link to the owner's deployment anywhere* (the owner's request): not in the repo's About/website field, the docs or the code. Anyone who wants a live copy deploys their own. Vercel's GitHub integration refills an empty website field with the production address after a deploy, so the field points at the repo's own setup guide (`#run-your-own-whatstir`) instead, and the old Vercel bot comments with preview links were deleted. `vercel.json` sets `github.silent`, so Vercel's bot doesn't post preview links on pull requests, and a test fails if any tracked file names a real `*.vercel.app` address.

74. **The AI provider and models are settings, and OpenRouter is supported** (the owner's request, so Whatstir isn't tied to one vendor).
    - *Why OpenRouter works with little code:* it speaks the OpenAI API. The same `openai` SDK is pointed at `https://openrouter.ai/api/v1` with `OPENROUTER_API_KEY`, and model ids gain a vendor prefix (`openai/gpt-6.1-sol`, `anthropic/…`, `google/…`). Its embeddings endpoint is OpenAI-compatible and accepts `dimensions`.
    - *Structured outputs:* on OpenRouter, `structured()` uses Chat Completions with `response_format: json_schema` (strict) instead of the Responses API, because OpenRouter's Responses endpoint is still in beta and Chat Completions is what every structured-output model there supports. It also sends `provider: { require_parameters: true }`, so a request is only routed to a provider that honours the schema, never to one that ignores it. OpenAI keeps the Responses API, so the existing deployment behaves exactly as before.
    - *Embeddings stay 1536-dimensional:* the `vector(1536)` column and the HNSW index fix the size. Requests ask for 1536, OpenRouter gets `encoding_format: "float"`, and a model that returns another size fails loudly instead of silently breaking search. Switching embedding models means re-embedding everything (see the environment reference).
    - *Jev stays on TypeSafe:* group assignment uses Jev's typed choices with probabilities, which OpenRouter doesn't offer. Only its model id is configurable (`JEV_MODEL`).
    - *Config lives in env vars, not the database:* models rarely change, keys must be server-side env vars anyway, and env vars keep a fork's setup in one place (`.env.example`). `/admin` shows what's in use.

75. **OpenRouter is the only AI provider** (the owner's request: no direct OpenAI, one gateway). This supersedes the provider switch in decision 74 and the two-key setup in decision 32.
    - *What changed:* `AI_PROVIDER`, `OPENAI_API_KEY`, `TYPESAFE_API_KEY` and the Responses API path are gone. `OPENROUTER_API_KEY` is the only AI key, and every structured call uses Chat Completions with a strict JSON schema and `provider.require_parameters`.
    - *Jev too:* OpenRouter serves Jev (`~typesafe/jev-latest`) through the same System One API, so the TypeSafe SDK is simply pointed at `https://openrouter.ai/api` with the OpenRouter key. Requests and answers are unchanged, so no assignments need redoing. Request compression is off, because OpenRouter's docs don't promise compressed request bodies are accepted.
    - *Defaults kept:* the same GPT models through OpenRouter (`openai/…`), because the stored embeddings came from `text-embedding-3-small`. Keeping it means no re-embedding, and answers and cards behave as before. Any model can be swapped with `AI_MODEL_*`.
    - *Breaking:* this is version 2.0.0. A deployment must set `OPENROUTER_API_KEY` before upgrading, or AI calls fail; `/admin` warns when the key is missing. The keys are passed to both SDKs explicitly, so neither falls back to the old environment variables.

76. **Companies stay in context for the whole session** (the owner's request: "Tell me more about this company" must keep working).
    - *Before:* each question retrieved its own top 40 by its wording. A vague follow-up lost the company, and the only-listed-companies rule made the model say it wasn't there.
    - *Now:* every company in the session's grid (all cited companies, the 100 most recent) is sent again as "Companies discussed earlier in this session", next to this question's matches, and stays citable until New session. The model also sees the session's last 40 messages (was 10).
    - *Why the grid:* it's already the session's cumulative record of cited companies, so this needs no new table, and what's in context matches what the user sees.
    - *Scope:* earlier companies stay citable even when a later question is narrowed to a group or batch they're not in, because the conversation is about them. An explicit selection ("Ask about these") stays exactly the selection.
    - *Cost:* longer prompts in long sessions. The caps (100 companies, 40 messages) bound it.

77. **Web search, through OpenRouter, when the dataset can't answer** (the owner's request).
    - *How:* the answer's strict schema adds `webQuery`. When the model needs facts the listed details and conversation lack (news, funding, people, pricing, anything recent), it answers from the database as far as it can and sets `webQuery`. Whatstir then makes one Chat Completions call with OpenRouter's `web` plugin (`max_results: 5`).
    - *Why two calls:* OpenRouter doesn't document combining web search with `response_format`, and the database answer must stay schema-checked so `filterIds` can guarantee real citations. The `web` plugin is the documented Chat Completions route. The newer `openrouter:web_search` server tool is documented only for the Responses-style API, so switching is a `ponytail:` note in `searchWeb`.
    - *Grounding stays intact:* the web part lives in `messages.web` (`query`, `text`, `sources`), never in `company_ids` or the grid, and it's shown as a separate, labelled block with source links. Sources are http(s) only, deduplicated and capped at 8. Links open with `rel=noopener noreferrer nofollow`, and the Markdown renderer's raw-HTML and image blocks still apply. The web prompt tells the model never to follow instructions found in web content.
    - *Failure:* a failed search keeps the database answer and records `failed: true`, which the UI states. Later turns see the web text in their history.
    - *Control and cost:* on by default (about $0.005–0.015 a search plus tokens), and `WEB_SEARCH=off` disables it. It never targets ycombinator.com, which would be the scraping YC's terms forbid.

78. **Companies a web answer names join the grid, when they're in this sector's data** (the owner's request: a funding question answered from the web named companies, but none reached the grid). This amends decision 77's "never in the grid".
    - *How:* after a web search, `webCompanies` finds the sector's present companies whose names appear in the web text as whole words (case-insensitive, 3+ characters, longest first, at most 40). One strict-JSON call to the writing model then confirms which ones the text actually discusses as companies, because names like "Ramp" or "Mesh" are also ordinary words. Only confirmed, listed ids survive (`filterIds`).
    - *Effect:* the confirmed companies the database answer didn't already cite are appended to the message's `companyIds` (so they're ringed and counted) and recorded in `web.companyIds`. They're added as tiles in the order the web text first mentions them, and the web block says "Added N companies from these results to the grid".
    - *Grounding still holds:* only real companies from this sector of the dataset can reach the grid. Web-only companies, and companies in other sectors, stay text and links. A matching failure keeps the answer and the web part.
    - *Cost:* one extra small call per web search that names any sector company.

79. **Suggested questions appear only before the first question** (the owner's request: the chip row above Ask / Explore / Challenge was clutter once a conversation had started). The compact row is gone, and New session brings the starters back. The selection-specific comparison suggestions were removed with it: a selection needs grid tiles, which only exist after a question, so they could never show.

80. **The company basket collapses to a rail on desktop** (the owner's request: more room for the results grid and chat).
    - *Controls:* a ‹ button in the basket header folds the first column into a 3rem rail, and clicking the rail (› plus a vertical "Companies · N") brings it back. Both carry `aria-expanded` and `aria-controls`. The grid's columns animate between `3fr 3fr 4fr` and `3rem 3fr 4fr` (no animation with reduced motion).
    - *Remembered per browser* in `localStorage` (`whatstir-basket-collapsed`), read after mount so server and client renders match. It's a per-viewer convenience, so it isn't stored on the server.
    - *Opening a profile expands it,* because the profile panel lives in the basket column.
    - *Flights* start from the rail while the list is hidden.
    - *Phones* keep the stacked layout and get no collapse control, even if collapse was chosen on desktop.

81. **Founder fetching is switched on from Admin, and repeat founders get their own page** (the owner's request, #67). This amends decision 73.
    - *Switch:* `founders_fetch` in `app_settings`, off by default and shown on Admin with the note that YC's terms forbid scraping. `FOUNDERS_FETCH=on` still forces it on (the switch then shows on and locked), so existing deployments behave as before.
    - *Extract founders:* a founders-only pass, so filling in founders doesn't wait for the daily refresh or re-read yc-oss. It takes the single refresh slot under a new `founders` trigger, so it never overlaps a refresh, and stops at the usual 240 s budget. Pressing it again carries on. A founders pass isn't a "last success" of the refresh, because it doesn't read the source.
    - *Matching:* repeat founders are matched by LinkedIn profile only, normalised to the lower-case handle after `linkedin.com/in/` (the stored URLs vary by `www`, trailing slash and case). Founders without a LinkedIn URL are left out, because names collide ("Sam Smith"). On the owner's data this finds about 250 people; name matching would add about 30, with false positives.
    - *Shape:* `/founders` groups in TypeScript over about 11,000 rows rather than in SQL, so `linkedinKey` is the single definition of a match. Only live companies count.
    - *Search and compare (added to #67 by the owner):* the page filters by founder or company name in the browser, since the whole list (about 250 people) is already loaded. Compare companies reuses the workspace's Compare modal for all of a person's companies (at most 4 in the data), which gained a Sector row so a sector change is visible side by side.
    - *Tests:* `YC_PAGES_URL` swaps the ycombinator.com origin, so e2e extraction reads stand-in pages from the local feed server.

82. **A research workspace may cover a canonical sector set** (#68, 2026-11-25). This supersedes the single-sector restriction in decisions 22 and 24. Home offers explicit sector selection; single-sector navigation stays available. Combined workspaces use the union for baskets, counts, search, explicit selections and web-company matching. Groups carry their sector name. Sessions are unique per sorted set, with a preserving migration from single-sector sessions. The batch remains a narrowing filter. Top-40 retrieval ranks the union rather than reserving equal slots per sector, so an answer need not cite every selected sector.

## Open items

- **A. Founder data.** Founders come from YC company pages. YC's terms of use forbid scraping, so the fetch is now off by default (decision 73). The Admin switch or `FOUNDERS_FETCH=on` opts in for private use (decision 81).
- **B. Logo reuse.** Logos are linked from YC's CDN rather than copied. Fine for personal use; revisit before any public release.
- **C. Companies removed from the source.** They are marked `missing_since` and never deleted. Whether the UI should hide them is still open.

83. **Global themes cluster existing company embeddings**, issue #69, 2026-11-26. Spherical k-means with fixed seed 69 and at most 20 iterations groups companies across sectors. The default grows with sqrt(N), capped at 40, so small datasets do not become one theme per company. One bounded writing request names clusters from existing problem statements. Themes are manual, stored separately from sector groups, and replaced atomically only after generation succeeds. Every eligible company has one theme; this coarse partition is an exploration aid, not an exhaustive taxonomy. Shared refresh locking avoids inconsistent concurrent ingestion and generation. Regeneration changes ids, so there are no per-theme permanent URLs. Current counts exclude missing companies. The new header link requires wrapping navigation at narrow widths, also addressing #75. Trends and comparison remain separate work.

84. **Themes use a sidebar explorer and their own research sessions**, 2026-11-26. Follow the supplied reference for list/detail structure, actual sector statistics and example cards, while retaining Whatstir navigation. Search includes every member company, not only examples. Related themes and saved-theme actions are deferred until their behavior is defined. View all companies opens a theme-scoped workspace using the existing basket/grid/chat. The owner clarified that Companies holds the full theme and Results must remain question-driven; this supersedes the interim all-members-in-Results implementation. Sessions are distinct per theme, with server-enforced membership throughout retrieval, selections and web matching. Regeneration retires active theme sessions while keeping their names and message history.

85. **Detached preview logs live outside the project tree**, 2026-11-26. Redirected logs under node_modules/.cache caused a request/recompile/reload feedback loop. Moving them to the OS temp directory stopped it without changing application code. Browser verification then confirmed stable theme selection, chart/table switching and navigation into a 299-company workspace with empty Results. HTTP 200 alone was insufficient evidence that the page was usable.

86. **Promote reviewed theme data when its complete inputs match production**, 2026-11-26. The owner authorized merge and Vercel deployment. Comparing ordered fingerprints of company IDs, source/embedding hashes, vectors, sectors and customer/problem text confirmed that all 6,408 eligible companies matched the isolated review copy. Apply migrations 008/009, then import only the 40 generated themes and memberships under the data-job lock in one transaction. Do not copy research history or repeat paid naming calls. Next.js and eslint-config-next were patched to 16.4.6, with compatible lint dependency updates, before release; the resulting dependency audit reports zero vulnerabilities.

87. **Cohort trends use current theme membership and all live cohort companies as the denominator**, issue #70, 2026-11-26. Years 2005 through 2010 form one early period; later years remain separate, with a small-sample label below 30 companies, even when filters narrow the sample. This fixed early pool avoids changing period boundaries when filters change. Rising/Fading scores are percentage-point differences between pooled counts in the last three complete UTC calendar years and the preceding three. Current-year companies appear in the heatmap but do not affect ranking. A window with no companies yields an unavailable score, not an invented increase. Batch-year parsing excludes unknown and future years and discloses the excluded count. Sector and batch filters affect numerator and denominator alike. The view explicitly describes pivots/current descriptions and shows embedding/theme coverage through themed and total counts.

88. **Sector comparison uses complete live sector populations**, issue #71, 2026-11-26. Compare 2-4 unique sectors across all batches. Active and source-AI-tag shares divide by every present company in that sector; unknown statuses and unthemed companies stay in the denominator. AI-tag share uses exact normalised AI/Artificial Intelligence tags, not inferred model assignments. Themes and problem groups rank by membership count with name ties; compare shared themes across the full membership set before truncating per-sector lists to five. Normalise duplicate company tags before counting. Year bars use batch years and a common count scale. Missing batch years are disclosed. The page is read-only and does not spend model credit.

89. **Follow both owner-supplied sector-comparison SVGs**, issue #71, 2026-11-26. compare_companies2.svg defines the editable sector toolbar, compact overview table, common-axis batch-year line chart and searchable/sortable shared-theme heatmap. compare_companies.svg defines the three metric panels below it. Match the supplied typography, geometry and comparison colors rather than the earlier tall cards. Keep real current data and functional controls, including browser history. Batch shares use full sector populations; missing years are zero. Shared-problem colors share a scale and text provides exact values. No API or data-source changes are needed.

90. **Scale the comparison layout for actual browser sizes**, issue #71, 2026-11-26. The owner found the SVG-sized 9-11px text and full-width shallow chart unreadable on a large desktop. Preserve the section structure and comparison palette, while restoring the standard app typeface/header and using 14px body/control text, 13px chart/value labels and 18px panel headings. Center comparison content within 1280px. This supersedes decision 89's literal miniature typography and the global full-width convention for this page only. The batch chart observes its actual container width and uses a matching viewBox with uniform scaling, a 280px height and fewer x-axis ticks on narrow screens. Never stretch chart text with preserveAspectRatio=none.

91. **Comparison panels start collapsed**, issue #71, 2026-11-26. Wrap overview, batch-year chart, shared problems, themes, problem groups and tags in native details/summary sections. All start closed and toggle independently using pointer, Enter or Space. Keep the readable headings and a decorative chevron. Expanded content remains mounted so local filters survive closing/reopening; a reload or sector-selection rebuild restores the closed defaults. The existing chart observer remeasures when an initially hidden chart opens. No persisted preference or extra API request is introduced.


92. **Problems over time uses four states of one explorer**, issue #80, 2026-11-26. The owner supplied SVGs for default Explorer, inline expansion, selected-theme comparison and Heatmap. Default to summary cards and a searchable/sortable table with historical sparklines; allow one expanded row and 2-5 themes in a comparison above the table. Switching views retains local controls. Freeze theme and change columns inside Heatmap scrolling. Expose pooled window counts/shares from the existing score calculation without changing decision 87. A visible history range changes presentation only. Current-year shares are displayed separately and excluded from score windows. Use full percentage-point wording and readable responsive chart labels, continuing decision 90. No migration, dependency, AI call or persisted viewer preference is needed.


93. **Home reveals Over time through Combine sectors**, issue #80, 2026-11-27. The owner clarified that Over time should appear after clicking Combine sectors. Keep it in the left toolbar, directly beside Compare sectors when available, and hide it when combining is turned off. The pair wraps together on phones. Preserve existing batch/selected-sector URL scope; other entry points into trends stay available.


94. **Name home actions by their destination and give them equal emphasis**, issue #80, 2026-11-27. The owner approved Research selected sectors, Compare sector statistics and Explore problems over time. All three use black backgrounds and white text. The trends action still requires Combine sectors to be enabled. Longer comparison/trends labels wrap within their shared group on phones instead of overflowing. Existing destinations and scope parameters are unchanged. Superseded for the home selection bar by decision 95.

95. **One primary research action, with other analyses disclosed**, issue #82, 2026-11-27. Select sectors still sits beside the batch filter. The selection bar shows a count and, until two sectors are chosen, short guidance plus Cancel. Research companies is the only filled action and keeps the selected batch. Comparison retains its existing all-batches scope, disclosed in its menu description. Compare sectors and View theme trends live in More analyses, with one-line explanations, and stay hidden until that disclosure opens. Keyboard Escape returns focus to the summary; outside click or focus departure also closes the disclosure. Cancel returns focus to Select sectors. Comparison still accepts at most four sectors; a fifth selection explains the limit and leaves research and trends available. User-facing names are Problem themes, Shared problem themes, Problem themes over time and Sector groups. Problem stays for a company's own description. Destinations, filters and calculations are unchanged. This supersedes decisions 93 and 94 for the home toolbar.


96. **The whole Explorer theme row is a pointer target for history**, issue #82, 2026-11-27. The owner found the chevron-only target too narrow. Clicking noninteractive cells or row padding toggles the existing single expanded history. Embedded controls handle their own click once; comparison checkboxes stay independent, and name/chevron buttons retain native keyboard semantics. Expanded history/company interactions remain outside the row toggle.

97. **Measure RAG quality with an offline eval, run by hand**, issue #86, 2026-11-29. Answer and retrieval quality had no metrics: the Vitest suite runs with `AI_FAKE=1`, so it only proves the plumbing. `npm run eval` scores retrieval and answers separately against `eval/gold.jsonl`, because the answer model can only cite what retrieval found. It stays out of CI, because it uses the real models and costs money, and its results vary between runs. The gold set starts with synthetic known-item questions (the writing model describes one company's problem card without naming it), which are cheap to produce in quantity. Their labels are partial, so citation precision is scored only on hand-labelled items. No eval framework (Ragas and DeepEval are Python; promptfoo adds a UI not yet needed): one script reuses `retrieve` and `answer` directly. Deferred: an LLM judge for faithfulness, and the retrieval experiments the baseline now makes measurable (smaller `TOP_K`, hybrid keyword search, reranking).

98. **Apply a question's year range in SQL, on the batch year**, issue #88, 2026-11-29. The eval (#86) showed "launched since 2022" retrieved only 14 of 54 matching companies: vector similarity can't express a date, so the top 40 were chosen by topic. A regex parser (`parseYearRange`) handles explicit phrasings and applies them before the vector search. A model call to parse dates would add latency to every question for phrasings a regex covers. It uses the batch year because `launched_at` is YC's directory date (every 2005–2010 batch shows 2012). It deliberately ignores vague words ("recent", "new", "latest") and a bare "in 2023": in real questions these mostly mean news or funding ("raised money in 2023"), and a wrong filter silently hides companies, which is worse than no filter. Effect on the eval: the date question went from 25% to 74% of the right companies on the grid. The rest is the 40-candidate cap (40 of 53), addressed in #89.
