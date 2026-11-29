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

## Metrics

The eval scores each question separately (`runEval` in `lib/eval.ts`), then averages each metric over the questions it applies to (`summarize`). A metric is left out for a question it doesn't apply to, so each metric has its own **n**. The keys below are the field names in the run files.

Notation, for one question:

- **R**: the labelled right companies (`relevantIds`).
- **Ret**: the companies retrieval returned, in rank order: the top K by similarity, where K = `TOP_K` (40 before, 60 after).
- **O**: the companies offered to the answer model: Ret, plus "earlier" grid companies for follow-ups.
- **C**: the companies the answer cited, after `filterIds` drops any id that wasn't offered.

### What's being evaluated, and why in two stages

The chat is a **RAG** system (retrieval-augmented generation): the answer model may only use the companies a search hands it.

```
question → [retrieval: the top K companies by meaning] → [answer model: writes text, cites companies] → the grid
```

Each stage is scored separately. A missing company could be the search's fault (it never reached the model) or the model's (it saw the company but didn't cite it). The two need different fixes, so a single end-of-pipeline score would hide which one to work on.

### A worked example of every metric

One made-up list question, with K = 60:

- **R** = {A, B, C, D}: four right companies.
- Retrieval ranks **A 3rd, B 12th and C 45th**. **D isn't in the top 60.** So the model is shown A, B and C, but never D.
- The answer cites **C = {A, B, X}**, where X is a wrong company.
- The answer's text also mentions company **Y**, which the model was shown but didn't cite.

| Metric | Calculation | Value | Plain meaning |
|---|---|---|---|
| Recall@60 | {A, B, C} retrieved ÷ 4 right | 3 ÷ 4 = **0.75** | 75% of the right companies reached the model: the most it could possibly cite |
| Hit@10 | Is any right company in the top 10? A is 3rd | **1** | At least one good answer is near the top |
| Reciprocal rank | 1 ÷ rank of the first right company = 1 ÷ 3 | **0.33** | Rank 1 → 1, rank 2 → 0.5, rank 10 → 0.1, not found → 0 |
| MRR | The mean of the reciprocal ranks over all questions, e.g. (1 + 0.5 + 0.33) ÷ 3 | **0.61** | How high good answers rank, overall |
| Citation recall | Cited {A, B} ÷ shown-and-right {A, B, C} | 2 ÷ 3 = **0.67** | Blames only the model: it can't be expected to cite D, which it never saw |
| On the grid (end-to-end recall) | Cited {A, B} ÷ all right {A, B, C, D} | 2 ÷ 4 = **0.50** | What the user gets: half the right companies became cards. Roughly recall × citation recall: 0.75 × 0.67 ≈ 0.50 |
| Citation precision | Right among cited {A, B} ÷ cited {A, B, X} | 2 ÷ 3 = **0.67** | How trustworthy the cards are: 2 of 3 are right |
| Uncited mentions | The text names Y, which was shown but isn't cited | **counts** | The text and the cards disagree |
| Abstention (a different question: "Who sells canoes?", `expectEmpty`) | Cited nothing? | **1** if nothing cited | It says "nothing matches" when nothing does |
| Web routing (another question: "Latest funding?", `expectWeb`) | Did it ask for a web search? | **1** if yes | It searches the web when needed, and only then |

**The precision–recall tradeoff.** Citing more companies finds more of the right ones (higher recall), but also lets in more wrong ones (lower precision). Citing fewer does the opposite. Neither number alone tells you whether a change helped, which is why both are always reported. In #89, list recall on the grid rose from 0.63 to 0.73 while precision fell from 0.87 to 0.80.

**Why each metric has its own n.** A metric is averaged only over the questions it applies to: abstention over the 18 unanswerable questions, precision over the 26 with complete labels. So "abstention 0.94" means 17 of 18. Averaging over all 116 questions would mix in questions where the metric means nothing.

### Retrieval metrics

These are scored on every question with labelled right companies, except follow-ups, whose company comes from the session rather than the search (n = 81: 60 synthetic, 14 list, 3 date, 4 lookups).

| Metric (key) | What it measures | Formula | Before | After |
|---|---|---|---|---|
| **Recall@K** (`recall`) | Did the right companies reach the answer model at all? The model can't cite anything else, so this is the ceiling for everything after it. | \|R ∩ Ret\| / \|R\| | 0.924 (K = 40) | **0.969** (K = 60) |
| **Hit@10** (`hit10`) | Was at least one right company in the top 10? | 1 if R ∩ top 10 of Ret is non-empty, else 0 | 0.901 | 0.914 |
| **MRR**, mean reciprocal rank (`rr`, one question's reciprocal rank) | How high the *first* right company ranks: 1 at rank 1, 0.5 at rank 2, 0.25 at rank 4. Matters if fewer candidates are sent, or results are shown in rank order. | 1 / (rank of the first company of R in Ret), or 0 if none was retrieved; MRR is the mean | 0.705 | 0.724 |
| **Skipped per question** (`skippedPerQuestion`) | Companies in scope the search couldn't consider because they have no embedding yet. A count, not a share. | Number of in-scope companies with `embedding is null` | 0 | 0 |

### Answer metrics

| Metric (key) | What it measures | Formula | Scored on | Before | After |
|---|---|---|---|---|---|
| **Citation recall** (`citationRecall`) | Of the right companies the model was *shown*, the share it cited. This isolates the answer model from retrieval. | \|C ∩ R ∩ O\| / \|R ∩ O\|; undefined when no right company was offered | Questions with labelled right companies and at least one of them offered (before n = 85, after n = 86) | 0.961 | 0.966 |
| **Citation precision** (`citationPrecision`) | Of the companies cited, the share that are right. | \|C ∩ R\| / \|C\|; undefined when nothing was cited | Hand-labelled questions only (lists, dates, lookups, follow-ups; n = 26), because synthetic questions label only one right company and other good citations would count as wrong | 0.925 | **0.881** |
| **Uncited mentions** (`answersWithUncitedMentions`) | Answers that *name* an offered company in the text without citing it, so it never reaches the grid. | Share of answers whose text contains an offered company's name (whole word, case-insensitive, names of 3+ characters) that isn't in C | Every answered question (n = 116) | 0.009 (1 answer) | 0.009 (1 answer) |
| **Abstention** (`abstainedCorrectly`) | When no company fits, does the answer cite nothing? | 1 if (\|C\| = 0) matches `expectEmpty`, else 0 | Questions with `expectEmpty` (n = 18, all unanswerable) | 0.833 (15 / 18) | **0.944** (17 / 18) |
| **Web routing** (`webCorrect`) | Does the answer ask for a web search exactly when the question needs outside facts? | 1 if (`webQuery` is set) matches `expectWeb`, else 0 | Questions with `expectWeb` (n = 31: 11 should search, 20 shouldn't) | 0.968 (30 / 31) | **1.000** (31 / 31) |
| **Errors** (`errors`) | Questions where retrieval or the answer threw. The run records them and continues. | Errored questions / all questions | Every question (n = 116) | 0 | 0 |

### Derived metrics (computed from the run files, not in the summary)

| Metric | What it measures | Formula | Before | After |
|---|---|---|---|---|
| **On the grid**, end-to-end recall | Of the right companies, the share the user actually sees as cards. This is the headline number; it's roughly recall@K × citation recall. | \|C ∩ R\| / \|R\| | see the table below | see the table below |
| **Companies cited per answer** | How many cards an answer adds to the grid. More isn't better: it's the price of the "cite every match" rule. | \|C\| | 2.7 (synthetic) | 4.6 (synthetic) |

### Each metric by question type

| Question type | n | Recall@K | Hit@10 | MRR | Citation recall | On the grid | Precision | Cited per answer |
|---|---|---|---|---|---|---|---|---|
| Synthetic, before | 60 | 0.98 | 0.92 | 0.73 | 1.00 | 0.98 | – | 2.7 |
| Synthetic, after | 60 | 0.98 | 0.92 | 0.73 | 1.00 | 0.98 | – | 4.6 |
| List, before | 14 | 0.81 | 0.86 | 0.63 | 0.77 | 0.63 | 0.87 | 8.5 |
| List, after | 14 | **0.91** | 0.86 | 0.63 | 0.79 | **0.73** | 0.80 | 13.5 |
| Date, before | 3 | 0.17 | 0.67 | 0.22 | 0.96 | 0.17 | 0.96 | 5.3 |
| Date, after | 3 | **0.92** | 1.00 | 0.73 | 1.00 | **0.92** | 0.84 | 21.0 |
| Lookup, before and after | 4 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 | 1.0 |
| Follow-up, before and after | 6 | – | – | – | 1.00 | 1.00 | 1.00 | 1.0 |

Notes:
- Synthetic and lookup scores are the same before and after: nearly all their right companies already ranked inside the top 40, and they have no year ranges. One synthetic question misses its company in both runs; it's one of hundreds of B2B companies that fit its vague wording. What changed for synthetic questions is how many companies an answer cites.
- Date citation recall before has n = 2: in the accounting question, no right company was retrieved, so there was nothing to cite.
- In "after", one list question has no precision: "Spring 2026 … small businesses" cited nothing.

## Headline results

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

How these were measured cheaply: instead of retrieving 40, then 60, then 80 separately, each question's **whole scope** was ranked once (every company, best first). Recall at 40, 60 and 80 is then read off the same ranking, so the experiment cost only embeddings.

What each option is:

- **More candidates (K).** The simplest lever: send the model more companies. More right companies get in, but every candidate makes the prompt longer, so each answer costs more and takes longer.
- **Full-text (keyword) search.** Postgres's built-in word search, ranked by `ts_rank`. It added nothing because `websearch_to_tsquery` joins the question's words with AND. "Which Fall 2026 B2B companies sell to small businesses?" becomes *fall AND 2026 AND b2b AND compani AND sell AND small AND busi* (words are cut to their stems, and filler words like "which" and "to" are dropped). Almost no company description contains every one of those words, so it matched almost nothing.
- **Question rewriting (HyDE, "hypothetical document embeddings").** A model rewrites the question as a short made-up description of an ideal matching company, and that description is embedded instead of the question. Company descriptions resemble other descriptions more than they resemble questions, so this can rank better. Here it nudged the top 10 up, but lowered recall at 40 and 60, and it costs an extra model call on every question.
- **Merging two rankings (reciprocal rank fusion, RRF).** Each company gets **1 ÷ (60 + its rank)** points from each list, and the points are added up. A company ranked 1st by one list and 5th by the other scores 1/61 + 1/65 ≈ 0.0318. One ranked 1st by only one list scores 1/61 ≈ 0.0164. Companies both lists like rise to the top. The 60 is the standard smoothing constant for RRF (unrelated to K = 60): it stops the top few ranks from dominating. Merging with full-text search changed little because full-text barely matched; merging with the rewrite helped at 80 but hurt at 60.

60 was chosen over 80 because it covers the date question's 53 companies, and each extra candidate makes the prompt longer.

**Citation rule (#89),** with 60 candidates, on the 17 list and date questions:

| Wording | On the grid | Precision |
|---|---|---|
| No rule ("keep it short") | 0.71 | 0.81 |
| "Cite every match" | 0.78 | 0.79 |
| **"Cite every company whose customer, problem or description fits; a related area isn't enough" (kept)** | **0.77** | **0.81** |
| "Only if clearly matching; leave out guesses" (6 questions only) | 0.47 | 0.85 |

This is the precision–recall tradeoff, tuned with words instead of numbers. Looser wording cites more (higher recall, lower precision); stricter wording cites less. The kept wording gets nearly the recall of "cite every match" without its precision loss, because "a related area isn't enough" filters out companies that are merely in the same field.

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
