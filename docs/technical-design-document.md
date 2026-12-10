# Technical design

## Sector comparison (#71)

Query present companies and their optional theme memberships, plus sector-local problem-group counts. Aggregate totals, status shares, unique tags and batch years in TypeScript; intersect complete theme lists before taking the top five per sector. Zero-company sectors use zero shares and empty charts. API validation constrains requests to 2-4 canonical known ids. Native bars carry actual text counts, and the shared table uses row/column headers.

## Retrieval and answer
- **Scope.** The query is always limited to `sector_id = :sector` and `missing_since IS NULL`.
  - If a subcategory is selected, an `EXISTS` subquery on `company_subcategories` narrows it further.
  - If companies are selected, it becomes `id = ANY(:ids)` and the vector search is skipped, because the selected companies are already the full scope.
- **Ranking.** Results are ordered by cosine distance (`embedding <=> :q`, with id as a tiebreak), and the top 60 go to `gpt-6.1-sol` (40 until #89). Companies with no embedding yet are left out and counted as `skipped`; the prompt tells the model how many there are. Selected companies keep the order they were selected in, and ids from another sector are ignored.
- **Year filter (#88).** `parseYearRange` reads an explicit range from the question: "since 2022", "after 2021", "before 2015", "between 2019 and 2021", "2019–2021", "founded in 2023", "2023 companies", "last 3 years", "this year". It's applied in SQL before the vector search on the **batch year** (`substring(batch from '20[0-9][0-9]')`), and `skipped` is counted within it. `launched_at` isn't used: it's YC's directory date, and every 2005–2010 batch shows 2012. Vague words ("recent", "new") and a bare "in 2023" apply nothing, because they often mean news or funding. The answer input states the range ("Batch years: 2022 onward …"). An explicit selection is never filtered.
- **Prompt.** The system prompt sets the rules:
  - Use only the listed companies.
  - Cite them by id. For a list question ("which companies…"), cite every listed company whose customer, problem or description fits, not just a few; being in a related area isn't enough (#89). The text names the clearest examples.
  - Mark inferences as inferences.
  - Say "not enough information" when the companies don't cover the question.
  - For time questions, use `batch` and `launched_at` and state the date range used.

  Each action adds its own instruction:
  - **explore:** describe one concrete scenario, labelled *Hypothetical*. Then compare how the cited companies approach the problem, and list directions worth investigating.
  - **challenge:** list the assumptions in the user's idea and the related companies. Then suggest customer-interview questions about the customer's past behaviour. Never give a success score.
- **Output.** Structured Outputs with a strict JSON schema, `{ text, companyIds: int[] }`, guarantees the shape with no text parsing. Any id that wasn't among the candidates is dropped.
- **Session context (decision 76).** Every company already in the session's grid (up to the 100 most recent) is sent again on each question, as "Companies discussed earlier in this session", alongside this question's top 60. They stay citable, even under a narrower group or batch, until the session ends; an explicit selection gets none. If neither list has companies, the model isn't called.
- **Web search (decision 77).** The answer schema includes `webQuery` (string or null). When it's set and `WEB_SEARCH` isn't `off`, `searchWeb` makes one Chat Completions call with OpenRouter's `web` plugin (`max_results: 5`) using the answer model, and keeps up to 8 http(s) `url_citation` sources. The result is stored in `messages.web`, shown as a separate "From the web" block, and appended to that turn in later history. The shared `research` function never adds web results to `companyIds`: it returns only catalogue citations. The browser adapter (`postMessage`) can then append catalogue companies the web text mentions, once `webCompanies` confirms them separately (decision 78).
- **Context.** The last 40 successful messages of the session (`status = 'ok'`, oldest first) go into the Chat Completions `messages` (after the system instructions) as role-tagged turns, before the turn with the companies and the question. Failed replies are left out.
- **Code:** `lib/answer.ts` holds `instructionsFor`, `buildAnswerInput` and `filterIds`, which are pure and unit-tested, and `answer()`. `lib/research.ts` holds `resolveScope` and `research`, the shared pipeline independent of Next.js and of browser sessions. `lib/chat.ts` holds `postMessage`, the browser flow around it (sessions, persistence, retries, web-to-grid matching), plus `parseMessageInput`. `lib/retrieval.ts` holds `retrieve`.
- **Fake mode** (`AI_FAKE=1`) can be scripted for tests: a question containing `[ids:1,2]` cites exactly those ids, which still go through `filterIds`; `[fail]` makes it throw; anything else cites the first 3 candidates.
- **JSON columns:** pass objects with `sql.json(value)`. `${JSON.stringify(x)}::jsonb` double-encodes with postgres.js v4 and stores a JSON string.

## RAG evaluation (#86)
An offline check of retrieval and answer quality, run by hand: `npm run eval`. It isn't part of CI, because it calls the real models on `DATABASE_URL` and costs money. Retrieval and answers are scored separately, because the answer model can only cite what retrieval found.
- **Gold set.** `eval/gold.jsonl`, one JSON object per line (`//` lines are comments): `{ question, scope, action?, relevantIds?, expectEmpty?, expectWeb?, source }`.
  - *Synthetic* items come from `npm run eval -- gold <n>`. For each sampled company (with a problem card and an embedding, in stable `md5(id)` order), the writing model writes a question from its card without naming it. That company is the only labelled relevant id, so labels are partial.
  - *Manual* items are hand-written edge cases: unanswerable questions (`expectEmpty`) and questions needing outside facts (`expectWeb`). Real questions from `messages`, with corrected `relevantIds`, belong here too.
- **Retrieval metrics** (`--retrieval-only` costs only embeddings): recall@40, hit@10, MRR (`rr`), and the mean number of in-scope companies skipped for having no embedding.
- **Answer metrics:** citation recall (of relevant companies that were retrieved, the share cited); citation precision (manual items only, since synthetic labels are partial); the share of answers naming a candidate without citing it (whole-word, case-insensitive, names of 3+ characters); correct abstention; correct web-search routing. The web search itself isn't run.
- **Output:** a summary table, and `eval/runs/<timestamp>.json` (gitignored) with the config (models, `TOP_K`), summary and per-question results, for comparing runs. A failing question is recorded with its error and the run continues.
- **Code:** `lib/eval.ts` (pure metrics, `parseGold`, `generateSyntheticGold`, `runEval`) and `scripts/eval.mts`. In fake mode a synthetic question is the company's own `companyText`, whose fake embedding equals its stored vector, which is how the integration test checks the scoring end to end.
- **Judge (#90, decision 101).** `anthropic/claude-sonnet-5.5` (`JUDGE_MODEL`, overridable with `EVAL_JUDGE_MODEL`) writes synthetic questions and drafts list labels. `npm run eval -- label --question … --criterion … --sector …` asks it about every searchable company in the question's scope (`searchScope`, shared with `retrieve`, so the year range applies too) and prints the matches and a gold line, for review before use. Fake mode matches when a company's facts contain the criterion text.
- **Results:** `rag-evaluation-results.md` records the final before/after run.
- **Follow-ups (#90).** An item may carry `history` (earlier turns) and `earlierIds` (companies already on the grid). The eval passes them to the answer as chat does: earlier companies the search didn't return are offered as "discussed earlier", and citations are checked against both lists. A follow-up's retrieval isn't scored, because its company comes from the session.
- **Gold set contents (116 items):** 60 synthetic; 4 lookups by name; 14 list and 3 date questions over scopes small enough that every company was judged (writing model, then reviewed by hand with a keyword search for misses); 7 follow-ups rebuilt from real sessions; funding questions that should search the web; 18 unanswerable questions, checked by keyword search. "Sells to small businesses" labels were corrected after reading model citations, so they may lean slightly toward the model's reading.
- **Before and after #88–#90 (2026-11-29, same 116 questions, `text-embedding-3-small`, `gpt-6.1-sol`):** right companies on the grid: dates 0.17 → 0.92, lists 0.63 → 0.73 (retrieved 0.81 → 0.91), lookups 1.00, follow-ups 1.00, synthetic 0.98. Precision: lists 0.87 → 0.80, dates 0.96 → 0.84. Abstention 0.83 → 0.94 (18), web routing 0.97 → 1.00 (31), uncited mentions about 1%. A single run varies by a few points, especially on the list questions.
- **Known limits:** list answers still miss about a quarter of the right companies, half of it retrieval (scopes larger than 60) and half the model citing selectively; precision on lists is about 0.8, partly because "fits" is a judgement call.

## Grid accumulation (the core rule)
`appendTiles` (`lib/session.ts`) does the following in one transaction:
1. It locks the session row (`SELECT … FOR UPDATE`) so that two answers landing at once can't pick the same positions.
2. It drops any cited ids that are already in the grid, and duplicates within the answer.
3. It inserts the rest at `max(position) + 1, + 2, …`, in the answer's order, with `added_by` set to the assistant message.

The returned ids are exactly the new tiles, the ones that should animate. The `(session_id, company_id)` primary key and the `(session_id, position)` unique constraint back this up in the database. If the answer cites no companies, nothing is inserted. Positions are consecutive and only ever grow, so existing tiles never move.

The checks live in `lib/session.test.ts` and `lib/chat.test.ts`:
- Answers citing [A, B] then [B, C] give the grid A, B, C, with C as the only new tile.
- A later answer citing [] or [A] changes nothing.
- Four answers appended at once still give 5 unique tiles at positions 0–4.

## Animation
`fly()` in `components/ResultsGrid.tsx` runs in a layout effect whenever an answer adds tiles (`newTileIds`), using the Web Animations API:
1. It scrolls the first new tile into view, then measures each new tile's logo.
2. The start point is that company's logo in the basket, if it's rendered and inside the basket's visible area. Otherwise (filtered out or scrolled away) it's the centre of the basket.
3. A clone of the logo is placed `position: fixed` on the tile and animated from the start point with `translate + scale`, using a critically damped spring (damping 1, response 0.8 s) sampled into a CSS `linear()` easing over 1.3 s. Tiles are staggered by 70 ms (capped at 12 steps). The slower timing is the owner's choice, so the trip from the basket on the left to the grid reads clearly (decision 71). The clone removes itself when it lands.
4. The tile's own logo stays transparent until the clone lands.

- The real tile is in place and clickable from the first frame, so it can be opened mid-flight. The clone has `pointer-events: none`.
- The clone lives outside the grid's scroll container, so the grid's `overflow` doesn't clip the flight.
- Reduced motion: no clone and no transform, just a 200 ms opacity fade on the new tiles.
- The basket keeps every company. The logos of companies already in the grid stay behind as faded ghosts (`data-collected`), still clickable.
- Restoring a session on load animates nothing.
- Tiles cited by the latest answer get an accent ring (`CITED_CLASS`). Selected tiles get an accent tint and a ticked checkbox (`SELECTED_CLASS`). The two looks are deliberately different, and a tile can have both.

## Selection, Compare and actions
- **Batch scope:** with a batch carried over from the home page, questions send `batch`, retrieval narrows to `c.batch = batch` (combined with any group), and the label reads "Sector › Group · Batch". An explicit selection ignores it.
- **Selection** lives in `Workspace` as an ordered list of ids (at most 20, the server's `MAX_SELECTED`). It isn't saved: a reload or New session clears it.
- **Ask about these** turns on selection scope: questions send `selectedCompanyIds` (and no subcategory), and the chip reads "N selected". The server then retrieves exactly those companies, so the answer can only cite them. Scope returns to the sector or group with the chip's ×, Clear, or unticking everything.
- **Compare** fetches each selected profile and shows a native modal `<dialog>`. Compare needs 2–3 companies; with any other count the button is disabled and says why.
- **Actions:** Ask, Explore and Challenge are a switch above the question box. The action is sent with the question, saved on both messages, and reused by Retry. Explore labels its scenario "Hypothetical:"; Challenge lists assumptions and past-behaviour interview questions and never gives a score or verdict.

## Basket at scale
B2B has about 3.2k companies. The basket is a scrolling wrap of 40 px logos styled with `content-visibility: auto`. Images use `loading="lazy"`, and a missing or broken logo falls back to the company's initials on a colour derived from its id. A filter box above the basket narrows it by name.

## Treemap
The home page is a static shell, and `HomeView` (a client component) fetches `/api/sectors` once.
- **States:** loading shows pulsing skeleton tiles (without the pulse for reduced motion); an error has a "Try again" button; an empty dataset shows "No companies loaded yet". Each has its own message.
- **Layout:** `layoutTreemap` (`lib/treemap.ts`) runs `d3-hierarchy`'s `treemap().tile(treemapSquarify)` with no inner padding, so each tile's area is exactly proportional to its count, which the unit tests check to within 1%. The spacing between tiles comes from CSS padding on each tile instead. The layout is recalculated when the always-mounted container resizes (`ResizeObserver`). A sector with 0 companies gets no tile, but still appears in the list view.
- **Tiles** are `<a href="/sector/:id">` links, because they navigate, inside a `<ul aria-label="Sectors sized by number of companies">`. Every tile has an `aria-label` and a tooltip of the form "B2B, 3,233 companies".
  - A tile under 110×72 px is "compact" and shows only its count; the name is in the label and tooltip.
  - A tile under 48×36 px is "tiny" and gets less padding and 11 px digits, so even Other's 18 still fits on a phone.
  - The count's colour is the sector's colour mixed 72 % toward the text colour. That makes it darker in light mode and lighter in dark mode, which meets the 3:1 contrast needed for large text on the tile's 14 % tint.
- **Controls:**
  - An "All companies / Active only" segmented control (`aria-pressed`) switches every count, using data already loaded.
  - "Show as list" swaps the map for a list of every sector, largest first, as an accessible alternative.
- **Coverage line:** "N companies from yc-oss · updated <date>". It never claims to cover "all YC companies".

## Workspace (#8)
- **Routing:** `/sector/[id]` prerenders the 9 known ids through `generateStaticParams`. Next 16 doesn't allow `dynamicParams` with `cacheComponents`, and with partial prerendering a `notFound()` in the page would arrive after a 200 has already started streaming. So `proxy.ts` rewrites any unknown sector id (matched with `Object.hasOwn`, so `constructor` doesn't count as a sector) to `/_not-found` with a real **404**, gate or no gate.
- **Layout:** on desktop (`lg`) a grid of `[320px | 1fr | 360px]` with a height of `100dvh − 15rem` and at least 520 px. On phones the columns stack, with the basket at 55 vh.
- **Basket at scale:** filtering by subcategory and by name happens in the browser on the slim list. Cells use `content-visibility: auto` with `contain-intrinsic-size: 76px 88px`. A 3,500-company payload renders in under 3 s, and a subcategory switch takes under 1 s (e2e checks both).
- **Profile panel:** it slides with a 300 ms ease (`cubic-bezier(.32,.72,0,1)`) and switches to a fade for users who prefer reduced motion. It enters and leaves along the same path. It stays mounted, made `inert` and `aria-hidden` while closed, so the exit can animate and nothing inside it can take focus.

## Database access in route handlers
With `cacheComponents` on, Next.js starts running GET handlers at build time. So every route handler that reads the database calls `await connection()` (from `next/server`) first, which keeps the query at request time and means the build never needs `DATABASE_URL`.

## Password gate
`proxy.ts` (Next 16's replacement for middleware, which runs on the Node.js runtime) does nothing unless `APP_PASSWORD` is set. When it is:
- **What's open:** `/login`, `/api/login` and `/api/cron/*` are always public, and so are static assets, which the matcher excludes so the login page can load its CSS and JS.
- **The check:** every other request needs the `whatstir_auth` cookie, whose value is `HMAC-SHA256(key = APP_PASSWORD, "whatstir")`. It's compared in constant time: both sides are hashed first, so their lengths always match. Changing the password therefore invalidates every cookie at once.
- **Without the cookie:** a page redirects (307) to `/login?next=<path+query>`, and an API call gets `401 { "error": "Unauthorized" }`.
- **After signing in**, the page sends you back to `safeNext(next)` (`lib/safe-next.ts`, which has no dependency on Node's crypto, so it runs in the browser). It accepts only a path on this site and refuses `//host`, backslashes, other schemes and `/login` itself, which rules out open redirects.
- **Wrong passwords** wait 500 ms before the answer (`FAILED_LOGIN_DELAY_MS`), to slow down guessing on the public URL.
- **There's no logout button yet.** `POST /api/logout` exists; the button arrives with the header in #7.

## Failure handling
- If the chat call fails, the user's message is saved, the reply is marked `status=error`, and a Retry button reposts the same text.
- If a refresh fails, the run is marked `failed` with the error and the old data stays live. The admin page shows the failure.
- If enrichment fails for one company, that company stays pending and the rest of the run continues.

## Combined sector research, issue #68

`lib/sector-set.ts` validates known ids, removes duplicates and sorts keys. `sessions.sector_ids` owns the session boundary; API string keys preserve existing callers. Retrieval supplies each candidate sector name to the answer model. Search still takes the best 40 matches across the union, without per-sector quotas.

Next.js 16.4 route params retain percent encoding for combined keys, so validation decodes URI components once before splitting. Page URL-data access is inside Suspense for partial prefetching. Canonical comparisons use the decoded key to avoid redirect loops.

## Theme implementation

See lib/theme-clustering.ts for seeded spherical k-means and lib/themes.ts for the build-and-swap transaction. Raw pgvector text is parsed and validated before clustering. Assignment records are inserted in chunks of 1,000. The primary key on company_themes.company_id prevents multiple themes per company. Before publishing an Admin/CLI job, lock its running refresh row and reject a superseded job. Count queries use current live companies; example queries use row_number partitioned by theme and sector, capped at three. Both reads share a repeatable-read snapshot. Theme labels have max lengths 120/800 and the writer cannot return company ids. Manual regeneration can change theme ids and memberships.

## Theme explorer and session isolation

A theme workspace uses its live sector union for existing sector metadata and an additional immutable-per-session theme membership constraint. Each session stores theme_id/name independently of sector-session uniqueness. The browser selects a theme-specific API base and uses the common message API. All members are basket candidates, not initial Results tiles. Existing appendTiles handles answer citations. Theme resets create empty Results, as sector resets do. Current membership filters restored tiles and prior-company context; crafted selected ids are checked before saving a message. Regeneration ends active theme sessions before ON DELETE SET NULL retires their theme ids.

Search uses case-insensitive strpos checks with an EXISTS query over full membership, preserving full counts. The client debounces requests and aborts stale searches. Sidebar selection updates the theme URL parameter; table display is a local accessible alternative to the coloured bar. Mobile uses a native select instead of compressing both panels.

## Cohort aggregation (#70)

Read live company identifiers, batch, sector and optional current theme membership, then aggregate deterministic period totals and per-theme shares in TypeScript. Time is injected into pure aggregation tests. A selected cell adds its member companies to the API response; other responses contain aggregate data only. Requests abort on filter changes to avoid stale results. No company mutation, new SDK or AI request occurs.


## Trend Explorer presentation (#80)

Keep all four supplied layouts on /themes/trends. Local state selects Explorer or Heatmap, one expanded theme id, up to five comparison ids and panel visibility. Filter changes abort the previous API request, clear expansion/selection and remove drilldown URL keys. View switches retain filters, search, sort, history, expansion and comparison. Search/direction can hide selected rows without removing them from comparison. Comparison removals close the panel below two themes; collapse returns focus to Compare themes.

Charts observe their container width and use a matching 280px-high SVG viewBox with uniform scaling. Adaptive ticks keep labels separated on phones; sparkline text remains HTML outside its stretched path. Bar links and the period statistics table both activate the existing company drilldown and focus its region. Line charts have exact comparison statistics and per-point titles. Heatmap columns use responsive fixed widths and sticky positions inside the table scroll container. Paint containment prevents focused offscreen table controls from expanding the page scroll area. Inline container sizing keeps expanded details within the visible table viewport, independently of the wide table width. No new storage, migration or data source is introduced.
