# Changelog

All notable changes to Whatstir are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed
- **More complete answers to "which companies…" questions.** Each question now considers 60 candidate companies instead of 40, and the answer cites every candidate that fits, not just a few (#89).
- Expand or collapse a problem-theme history by clicking anywhere in its Explorer row; comparison checkboxes remain independent.
- Simplify sector selection: Select sectors, a count, primary Research companies, and Compare sectors plus View theme trends inside More analyses. Name the grouped analysis Problem themes, Shared problem themes and Problem themes over time (#82).

### Added
- **A digging-deeper slide deck.** `docs/diagrams/whatstir-digging-deeper.excalidraw` has seven Excalidraw slides on the features the how-it-works deck doesn't cover: researching several sectors, problem themes, comparing sectors, themes over time, repeat founders and the answer-quality work (#100).
- **Year filter.** Questions that name batch years ("since 2022", "before 2015", "between 2019 and 2021", "last 3 years") search only companies from those YC batches, so date questions find the matching companies instead of a sample (#88).
- **RAG evaluation.** It also replays follow-up questions with their chat history, drafts labels for new list questions with Claude Sonnet 5.5 (`npm run eval -- label`), and its latest results, with every metric's definition and value, are in `docs/rag-evaluation-results.md` (#90, #96). `npm run eval` measures retrieval (recall@40, hit@10, MRR) and answers (citations, abstention, web-search routing) against a committed gold set of synthetic and hand-written questions, and saves each run for comparison (#86).
- Rebuild problem themes over time as a Trend Explorer with real-data summary cards, search, historical sparklines, single-row expansion, comparison of up to five themes and a Heatmap with frozen theme/change columns. Preserve cohort calculations and spell out percentage points.
- Explore problem themes over YC batch periods, with cohort shares, Rising/Fading sorting, sector/batch filters and company drilldowns (#70).

- Make all six sector-comparison panels independently collapsible and closed by default (#71).
- Cross-sector problem themes, with a searchable sidebar explorer, sector charts and tables, and theme-scoped company research. View all companies opens the full Companies basket; Results grows from answer citations. Generate themes manually from Admin or `npm run themes` (#69).
- Research multiple sectors together, with combined company baskets, sector-labelled groups and persistent sessions per sector set (#68).
- **A demo video in the README.** A five-minute tour of Whatstir, now covering several sectors at once, sector comparison, problem themes, theme trends and repeat founders, is linked from the top of the README and plays on the project site (#63, #84).
- **Repeat founders.** A new Founders page lists people who founded more than one YC company, matched by LinkedIn, with their companies in order and whether they stayed in one sector. Search by founder or company name, and compare a founder's companies side by side. Admin has a switch to turn founder fetching on and an Extract founders button to fill it in (#67).
- **A how-it-works slide deck.** `docs/diagrams/` has an eight-slide Excalidraw deck covering the refresh, enrichment, exploring, the company card and asking a question, plus a GIF of the company card scrolling (#65).

- Compare 2-4 sectors using editable sector chips, an overview table, a batch-year line chart, searchable shared-problem heatmap and aligned theme/group/tag panels based on the supplied SVG designs (#71).

### Fixed
- Make sector comparison text readable on wide screens, cap content width and prevent stretched or overlapping batch-chart labels (#71).
- Keep Combine sectors beside the batch filter on the left of the home page (#74).
- Update Next.js and its ESLint configuration to 16.4.6, with compatible lint-tool dependency fixes for the release security audit.
- **Pages no longer hang on Supabase's transaction pooler.** Loading several companies at once (Compare) could wait forever, because queries were pipelined on one connection. Each connection now runs one query at a time (#67).

## [2.2.0] - 2026-11-03

### Added
- **Collapse the company list.** On desktop, the first column of a sector folds into a slim rail on the left, giving the grid and chat more room. The choice is remembered, and opening a profile brings it back (#58). The collapse control is a labelled pill, and the rail's arrow sits in a dark circle, so both are easy to spot (#60).

### Changed
- **Suggested questions show only in an empty conversation.** The row of suggestion chips above Ask / Explore / Challenge no longer appears once you've asked something (#56).

## [2.1.0] - 2026-11-03

### Added
- **Companies a web answer names now join the grid.** After a web search, companies from the current sector that the web text discusses are confirmed by a quick model check, added to the grid and ringed. The web block says how many were added (#54).

### Changed
- The e2e test servers never receive a real `OPENROUTER_API_KEY`, even when one is in the local `.env` (#54).

## [2.0.0] - 2026-11-03

### Added
- **Follow-ups keep their companies for the whole session.** Every company already in the grid stays available to later questions, and the model sees the whole conversation (up to 40 messages), so "Tell me more about this company" works (#52).
- **Web search in the chat.** When a question needs facts that aren't in the dataset, the answer adds a labelled "From the web" part with source links, searched through OpenRouter. It never mixes into the cited companies or the grid. `WEB_SEARCH=off` disables it (#53).

### Changed
- **Breaking: OpenRouter is the only AI provider.** Answers, writing, embeddings and Jev group assignment all go through [OpenRouter](https://openrouter.ai) with one key, `OPENROUTER_API_KEY` (#50).
- The defaults are the same GPT models through OpenRouter (`openai/gpt-6.1-sol`, `openai/gpt-6-luna`, `openai/text-embedding-3-small`) and Jev's `jev-latest`, so existing data needs no re-embedding.
- `/admin` shows OpenRouter, the models, and a warning when the key is missing.
- Vercel no longer posts deployment links on pull requests (`github.silent` in `vercel.json`), and the repository links to no live deployment.

### Removed
- `AI_PROVIDER`, `OPENAI_API_KEY` and `TYPESAFE_API_KEY`, and the direct OpenAI (Responses API) code path (#50).

### Upgrading from 1.x
1. Create a key at [openrouter.ai/keys](https://openrouter.ai/keys) and add credit.
2. Set `OPENROUTER_API_KEY` in your deployment (on Vercel: Settings → Environment Variables) **before** deploying 2.0.0.
3. Remove `AI_PROVIDER`, `OPENAI_API_KEY` and `TYPESAFE_API_KEY`. They're ignored now.

## [1.0.0] - 2026-11-03

The first public release.

### Added
- **Choose your AI provider and models:** `AI_PROVIDER=openrouter` routes answers, writing and embeddings through [OpenRouter](https://openrouter.ai), one key for models from many vendors. `AI_MODEL_ANSWER`, `AI_MODEL_WRITE`, `AI_MODEL_EMBED` and `JEV_MODEL` override the defaults, and `/admin` shows what's in use (#48).
- **Open-source essentials:** the MIT licence, a contributing guide, a code of conduct, a security policy, issue forms, a pull request template and this changelog (#46).
- **README** with screenshots, how it works, and a step-by-step guide to running and deploying your own copy with your own keys. `.env.example` lists every variable, with placeholders only (#45).
- **Themed tooltips** replace the browser's native ones across the app (#43).
- **Batch filter** on the home treemap ("Fall 2026", …), carried into the sector's basket, group counts and questions (#37).
- **Markdown answers:** bold, lists and tables are rendered safely in chat (#32).
- **Suggested questions** in the chat, matched to the action and scope (#30).
- **Daily refresh** through Vercel Cron, plus an `/admin` page with run history, pause/resume, manual refresh and the Jev confidence threshold (#28).
- **Selection and compare:** pick up to 20 tiles, compare 2–3 side by side, or ask about just the selection. **Explore** and **Challenge** actions join **Ask** (#27).
- **Notes** on companies or general notes, with a `/notes` page (#26).
- **Chat, results grid and the basket-to-grid flight:** every cited company flies into one grid that grows over the session (#25, #24).
- **Sector workspace:** subcategory filter, the company basket and profiles with problem cards (#23).
- **Sector treemap** landing page (#22).
- **Password gate** for every page and API route (#21).
- **Data pipeline:** yc-oss ingestion, embeddings, Jev subcategory assignment, problem cards (checked against the company's own text), subcategory generation and the backfill scripts (#17–#20).
- **Deploy tooling:** the Supabase Data API lockdown migration, the Vercel region setting and a read-only smoke suite for live deployments (#33).

### Changed
- **Design:** the sage "specimen" style is the default. It's light only, with Inter, Newsreader and Fragment Mono self-hosted, 1 px rings instead of shadows, and a stored hero photo. Dark mode was removed (#43).
- **The founder fetch is off by default.** Set `FOUNDERS_FETCH=on` to opt in, because YC's terms of use forbid scraping (#46).
- Subcategories became a single dropdown. On desktop the workspace columns split 30 / 30 / 40 (#39).
- The basket-to-grid flight is slower, so it reads as a trip from left to right (#41).
- The workspace fills one screen on desktop, with a compact header (#35).
- `docs/intial_idea.md` was renamed `docs/initial_idea.md` (#46).

[Unreleased]: https://github.com/shivamshinde123/whatstir/compare/v2.2.0...HEAD
[2.2.0]: https://github.com/shivamshinde123/whatstir/releases/tag/v2.2.0
[2.1.0]: https://github.com/shivamshinde123/whatstir/releases/tag/v2.1.0
[2.0.0]: https://github.com/shivamshinde123/whatstir/releases/tag/v2.0.0
[1.0.0]: https://github.com/shivamshinde123/whatstir/releases/tag/v1.0.0
