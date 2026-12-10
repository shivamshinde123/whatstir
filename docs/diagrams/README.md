# How Whatstir works

[`whatstir-how-it-works.excalidraw`](whatstir-how-it-works.excalidraw) is an eight-slide deck that tells the project's story, from the big picture down to each stage. Every slide is a 16:9 Excalidraw frame. Open the file at [excalidraw.com](https://excalidraw.com) (Menu → Open), or with the Excalidraw extension in VS Code or Obsidian. Logos and screenshots are embedded, so it works offline.

| # | Slide | What it explains |
|---|---|---|
| 1 | What is Whatstir? | The product in three steps (browse, ask, collect), next to the home screen. |
| 2 | Six pieces, one doorway | You, the app on Vercel, Supabase Postgres, the yc-oss feed, OpenRouter and the daily cron, and how they connect. |
| 3 | Collecting the data | The daily refresh: start, lock, fetch, check, compare, save in one transaction. |
| 4 | Making sense of each company | Enrichment: embed, assign a problem group with Jev, write a problem card. Plus why only stale steps rerun. |
| 5 | From the whole directory to one company | The real screens, annotated: treemap → workspace (basket, grid, chat) → profile. |
| 6 | One company, up close | The company card, top and scrolled: who it is, its own words, links, the AI problem card, groups, founders and notes. Links to the scrolling GIF. |
| 7 | Asking a question | The answer loop: fingerprint the question, narrow to 60 candidates, answer, guardrail, optional web search, into the grid. |
| 8 | Trust, and keeping it running | Four promises the app keeps, the admin page, and how a change ships. |

The numbers on the slides come from the code: 60 candidates (`lib/retrieval.ts`), a 90% source check and two retries (`lib/refresh.ts`), batches of 50 with 4 at a time and a 240 s budget (`lib/enrich.ts`), the 11:00 UTC cron (`vercel.json`), the default models (`lib/ai.ts`) and Jev's 0.5 threshold (`db/migrations/001_init.sql`). If any of these change, update the slide.

Tool logos come from [Simple Icons](https://simpleicons.org) (CC0). The company logos in the grids on slides 1 and 7 are real YC Healthcare companies whose one-liners are about billing and payments, taken from the YC directory: Candid Health, Apero Health, CombineHealth, Syntra, Collectly, Aegis, Clearest Health, Toothy AI and Taiga. Each one takes the place of one tile color, so a company sits in the same spot on both slides. Brand names and logos belong to their owners. Screenshots are from `docs/images/`. [`company-card-scroll.gif`](../images/company-card-scroll.gif) shows Collectly's card scrolling; slide 6 shows two stills from it, because Excalidraw doesn't play GIFs. The company in slide 4 ("Acme Claims") is made up.

![The company card, scrolling](../images/company-card-scroll.gif)

# Digging deeper

[`digging-deeper/`](digging-deeper/) holds seven slides, one Excalidraw file each, in the same style, on the features the how-it-works deck doesn't cover. They stand on their own, so they can be shown first or second, and each file carries only its own screenshot. New features get a new deck rather than more slides in an old one; an old deck is only corrected when a feature makes a slide wrong.

| # | Slide | What it explains |
|---|---|---|
| 1 | [Six ways to dig deeper](digging-deeper/1-digging-deeper.excalidraw) | The six features, one card each, with their PRs. |
| 2 | [Research several sectors at once](digging-deeper/2-research-several-sectors.excalidraw) | Select sectors → Research companies → one workspace over the union. Four rules: the union everywhere, groups keep their sector, one session per set, no reserved retrieval slots. |
| 3 | [Problem themes across sectors](digging-deeper/3-problem-themes.excalidraw) | Clustering the stored embeddings into themes (spherical k-means), naming them, and swapping them in at once. Screenshot of the themes page. |
| 4 | [Compare sectors side by side](digging-deeper/4-compare-sectors.excalidraw) | The four kinds of panel, and how a share is counted, worked through on Healthcare. |
| 5 | [Problem themes over time](digging-deeper/5-problem-themes-over-time.excalidraw) | A theme's share of a period, and Rising/Fading as the percentage-point change from the earlier three years to the recent three, on a timeline of periods. |
| 6 | [Repeat founders](digging-deeper/6-repeat-founders.excalidraw) | Opt-in founder fetching, LinkedIn URLs reduced to one handle, grouping, and why names aren't matched. |
| 7 | [Sharper answers, measured](digging-deeper/7-sharper-answers-measured.excalidraw) | The year filter, 60 candidates and the citation rule, with before/after eval results on the same 116 questions. |

The numbers come from the code and docs: `TOP_K` 60 (`lib/retrieval.ts`), seed 69 and at most 40 themes (`lib/theme-clustering.ts`), 2–4 sectors (`lib/sector-comparison.ts`), the 2005–2010 period and three-year windows (`lib/theme-trends.ts`), the founder counts from the repeat-founders page, and the eval results in [`rag-evaluation-results.md`](../rag-evaluation-results.md). The Healthcare shares on slide 4 and the theme example on slide 5 are read off the screenshots, which are from `docs/images/`. The LinkedIn handle on slide 6 ("jdoe") is made up.

# Single-slide copies

[`slide-1-what-is-whatstir.excalidraw`](slide-1-what-is-whatstir.excalidraw) and [`slide-7-asking-a-question.excalidraw`](slide-7-asking-a-question.excalidraw) are single-slide copies of those two slides. They don't update when the deck changes.
