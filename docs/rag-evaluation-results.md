# RAG evaluation results

The final evaluation of Whatstir's question answering: retrieval (pgvector), the answer model and its citations. It was run on 2026-11-29, before and after the changes in #88 (year filter), #89 (list recall) and #90 (eval coverage), on the same 116 questions. How the evaluation works is in `technical-design-document.md` → *RAG evaluation*; the decisions behind each change are 97–101 in `decision.md`.

## Verdict

Whatstir is **reliable at what it says, and now much better at finding what it should**. When it cites a company, that company is usually right. It answers lookups and follow-ups correctly, says "nothing matches" when nothing does, and asks for a web search exactly when it should. Date questions went from badly incomplete to nearly complete. The remaining weakness is **"which companies…" list questions**: about a quarter of the right companies still don't reach the grid.

| Use it for | Be careful with |
|---|---|
| Asking about a named company | Expecting a *complete* list from "which companies…" questions: it's a strong sample (about 3 in 4), not the full set |
| Following up on companies already discussed | List questions over large scopes (more than 60 matching companies) |
| Date-filtered questions ("since 2022", "before 2015") | Precision on lists: about 1 in 5 cited companies is a stretch |
| Knowing when the answer needs the web | |

## Setup

| | |
|---|---|
| Date | 2026-11-29 |
| Data | Production database: 6,408 live companies, all with embeddings |
| Search model | `openai/text-embedding-3-small` (1536 dimensions) |
| Answer model | `openai/gpt-6.1-sol` |
| Before | The system as of #87: 40 candidates, no year filter, "keep it short" citation rule |
| After | #88–#90: batch-year filter, 60 candidates, cite every fitting company on list questions |
| Run files | `eval/runs/2026-11-29T07-34-09-940Z.json` (before), `eval/runs/2026-11-29T07-46-52-094Z.json` (after); gitignored, kept locally |

### The 116 questions (`eval/gold.jsonl`)

| Kind | Count | Where the right answers come from |
|---|---|---|
| Synthetic topic questions | 60 | Written from one company's problem card without naming it; that company is the one labelled answer |
| Lookups by name | 4 | Real questions from the chat history ("What does AccessOwl do?") |
| List questions | 14 | Every company in the scope (47–175 companies) judged by a model, then reviewed by hand, with a keyword search for misses |
| Date questions | 3 | As lists, plus a year range ("since 2022", "since 2025") |
| Follow-ups | 7 | Real sessions, replayed with their chat history and the companies already on the grid |
| Should search the web | 11 | Funding and news questions (20 more are checked *not* to search) |
| Unanswerable | 18 | Checked by keyword search to have no matching company in their sector |

Some questions count in two rows (a follow-up can also be a web question). List and date labels were drafted by `openai/gpt-6-luna` and corrected by hand; from now on the judge is Claude Sonnet 5.5 (decision 101).

## How to read the metrics

- **Retrieved:** of the right companies, the share that reached the answer model's candidate list. The model can't cite anything else, so this is a ceiling.
- **On the grid:** of the right companies, the share the answer actually cited. This is what the user sees: end-to-end recall.
- **Precision:** of the cited companies, the share that are right. Only measured where the labels are complete, so not for synthetic questions.
- **Abstention:** for unanswerable questions, the share where the answer cited nothing.
- **Web routing:** the share of questions where the answer correctly asked for a web search, or correctly didn't.
- **Uncited mentions:** answers that name a candidate company without citing it, so it never reaches the grid.

## Results

| Question type | Before | After |
|---|---|---|
| **Date** (3): right companies on the grid | 0.17 | **0.92** |
| **List** (14): right companies on the grid | 0.63 | **0.73** |
| List: right companies retrieved | 0.81 | 0.91 |
| Date: right companies retrieved | 0.17 | 0.92 |
| Lookups (4): on the grid | 1.00 | 1.00 |
| Follow-ups (6 labelled): on the grid | 1.00 | 1.00 |
| Synthetic (60): on the grid | 0.98 | 0.98 |
| Synthetic: hit@10 / MRR | 0.92 / 0.73 | 0.92 / 0.73 |
| **List precision** | 0.87 | 0.80 |
| **Date precision** | 0.96 | 0.84 |
| Lookup and follow-up precision | 1.00 | 1.00 |
| **Abstention** (18) | 0.83 | **0.94** |
| **Web routing** (31) | 0.97 | 1.00 |
| Answers with uncited mentions | ≈ 1% | ≈ 1% |
| Companies cited per synthetic answer | 2.7 | 4.6 |

A single run varies by a few points, most on the list questions: read 0.73 as roughly 0.70–0.77.

### Each list and date question

Each cell is retrieved / on the grid / precision.

| Question | Right companies | Before | After |
|---|---|---|---|
| Which Fall 2026 B2B companies sell to small businesses? | 8 | 0.88 / 0.88 / 1.00 | 1.00 / 0.88 / 1.00 |
| Which Summer 2026 B2B companies sell to small businesses? | 11 | 0.73 / 0.27 / 1.00 | 0.91 / 0.36 / 1.00 |
| Which Spring 2026 B2B companies sell to small businesses? | 5 | 0.80 / 0.60 / 0.75 | 0.80 / **0.00** / – |
| Which Summer 2026 AI companies sell to small businesses? | 11 | 0.82 / 0.18 / 1.00 | 1.00 / 0.82 / 0.90 |
| Which Legal and compliance companies sell to small businesses? | 14 | 0.86 / 0.64 / 1.00 | 0.93 / 0.86 / 1.00 |
| how about using ai do help manufacting industry? (challenge) | 4 | 0.75 / 0.75 / 1.00 | 1.00 / 0.75 / 0.60 |
| Which People and hiring companies launched since 2022, and what do they do? | 53 | 0.26 / 0.25 / 0.93 | 1.00 / 1.00 / 1.00 |
| Which education companies serve K-12 schools or teachers? | 24 | 0.88 / 0.75 / 0.90 | 0.88 / 0.75 / 0.82 |
| Which real estate and construction companies help contractors or builders run their work? | 42 | 0.71 / 0.31 / 1.00 | 0.86 / 0.86 / 0.86 |
| Which government companies sell to the military or defense agencies? | 3 | 1.00 / 1.00 / 0.60 | 1.00 / 1.00 / 1.00 |
| Which Fall 2026 industrials companies build robots? | 7 | 1.00 / 0.86 / 0.60 | 1.00 / 0.86 / 0.60 |
| Which Summer 2026 industrials companies serve manufacturers? | 7 | 1.00 / 1.00 / 0.70 | 1.00 / 1.00 / 0.58 |
| Which Winter 2026 B2B companies sell to sales teams? | 3 | 1.00 / 1.00 / 0.75 | 1.00 / 1.00 / 0.38 |
| Which Winter 2026 B2B companies make tools for software engineers? | 23 | 0.39 / 0.39 / 0.82 | 0.57 / 0.57 / 0.68 |
| Which fintech companies since 2025 help businesses with accounting or bookkeeping? | 2 | 0.00 / 0.00 / – | 1.00 / 1.00 / 0.67 |
| Which healthcare companies since 2025 sell to hospitals or health systems? | 8 | 0.25 / 0.25 / 1.00 | 0.75 / 0.75 / 0.86 |
| Which People and hiring companies help recruiters source or screen candidates? | 72 | 0.53 / 0.25 / 1.00 | 0.76 / 0.47 / 0.97 |

### Unanswerable questions the answer still cited something for

| Question | Before | After |
|---|---|---|
| Which companies sell handmade wooden canoes through their own retail showrooms? (Fintech) | Canopy, a checkout startup | Correctly nothing |
| Which companies operate commercial fishing fleets? (Healthcare) | A plant-based seafood company | Correctly nothing |
| Which companies breed and sell tropical aquarium fish? (B2B) | Aquarium Learning, an ML data tool | **Still Aquarium Learning** |

All three misses share one pattern: a company whose name or topic matches the question on the surface.

## What was tried, and why the changes look the way they do

**Year filter (#88).** Vector search can't express a date, so the top candidates were chosen by topic alone. The filter parses explicit ranges from the question and applies them in SQL on the batch year. `launched_at` turned out to be YC's directory date: every 2005–2010 company shows 2012.

**Candidate count (#89).** These retrieval-only experiments ranked each question's whole scope:

| Option | List recall at 40 | at 60 | at 80 |
|---|---|---|---|
| Vector search (kept) | 0.78 | **0.93** | 0.95 |
| Question rewritten as a description of a matching company (an extra model call) | 0.73 | 0.90 | 0.96 |
| Vector search merged with Postgres full-text search | 0.78 | 0.93 | 0.95 |
| Vector search merged with the rewrite | 0.76 | 0.87 | 0.99 |

Full-text search added nothing, because `websearch_to_tsquery` needs every word of the question to match. 60 was chosen over 80 because it covers the date question's 53 companies, and each extra candidate makes the prompt longer.

**Citation rule (#89),** with 60 candidates, on the 17 list and date questions:

| Wording | On the grid | Precision |
|---|---|---|
| No rule ("keep it short") | 0.71 | 0.81 |
| "Cite every match" | 0.78 | 0.79 |
| **"Cite every company whose customer, problem or description fits; a related area isn't enough" (kept)** | **0.77** | **0.81** |
| "Only if clearly matching; leave out guesses" (6 questions only) | 0.47 | 0.85 |

## Known limits

- **Lists still miss about a quarter.** Roughly half the loss is retrieval: scopes with more than 60 matches (recruiting has 72), and developer tools, where the right companies' descriptions don't resemble the question (0.57 retrieved). The other half is the model citing selectively.
- **One list answer cited nothing.** "Which Spring 2026 B2B companies sell to small businesses?" had 4 of 5 right companies in front of the model and returned an empty answer. It cited 7 companies in an earlier run, so this is variance, but it shows the model can still under-cite.
- **Precision dropped from 0.87 to 0.80** on lists, and some short lists have low precision (sales teams 0.38). Part of this is label strictness: "fits" is a judgement call, and the "sells to small businesses" labels were corrected after reading model citations, so they may lean slightly toward the model's reading.
- **Few list questions.** 17 list and date questions make these numbers indicative, not precise.
- **Synthetic questions are easy.** Each paraphrases its company's own description, so 0.98 is a best case.
- **Cost.** Answers now send 60 candidates instead of 40, so each prompt is about 50% longer. A full 116-question run costs about $1.40.

## Reproduce

```sh
npm run eval                      # all 116 questions with the real models (costs money; reads DATABASE_URL)
npm run eval -- --retrieval-only  # retrieval metrics only (embedding cost only)
npm run eval -- label --question "Which ...?" --criterion "Its customers are ..." --sector b2b
                                  # draft labels for a new list question with the judge, then review them
```

To compare before and after on the same labels, run the eval twice with the current `lib/eval.ts` and swap `lib/retrieval.ts` and `lib/answer.ts` back to the earlier commit for the "before" run.

## Next steps

1. **Validate the new judge.** Claude Sonnet 5.5 hasn't yet been checked against the hand-reviewed labels. Run it on the 10 reviewed list questions and measure agreement (about $3) before trusting its drafts.
2. **More list questions.** Grow the 17 list and date questions to 40 or more, so a few points' difference can be told apart from noise.
3. **Large-scope lists.** For scopes with more than 60 matches, consider judging the whole scope at answer time, or paging through the candidates.
4. **Surface-match traps.** Add a prompt rule against citing a company only because its name echoes the question (Aquarium Learning).
