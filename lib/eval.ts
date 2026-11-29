import type { Sql } from "postgres";
import { companyText, isFake, structured } from "./ai";
import { answer, filterIds, type Action, type HistoryTurn } from "./answer";
import { loadCompanies, retrieve, searchScope, TOP_K, type Scope } from "./retrieval";
import { SECTOR_NAMES } from "./sector";

/**
 * Offline evaluation of the RAG pipeline (issue #86). Runs by hand (`npm run eval`), never in CI:
 * it uses the real models and costs money. Retrieval and answers are scored separately, because
 * the answer model can only cite what retrieval found.
 */

/** One labelled question. `relevantIds` may be partial (synthetic items know one company). */
export interface GoldItem {
  question: string;
  scope: Scope;
  action?: Action;
  relevantIds?: number[];
  /** No listed company answers it: the model should cite nothing. */
  expectEmpty?: boolean;
  /** Needs facts outside the database: the model should ask for a web search (or, if false, not). */
  expectWeb?: boolean;
  /** "synthetic" items label only the company they were written from, so precision isn't scored. */
  source: "synthetic" | "manual";
  /** Earlier turns of the session, for follow-ups ("tell me more about this company"), issue #90. */
  history?: HistoryTurn[];
  /** Companies already on the session's grid, sent as "discussed earlier" like chat does (decision 76). */
  earlierIds?: number[];
}

export interface ItemResult {
  question: string;
  source: GoldItem["source"];
  retrievedIds: number[];
  skipped: number;
  /** Shares in [0, 1]; undefined when the item has no label for that metric. */
  recall?: number;
  hit10?: number;
  rr?: number;
  citedIds?: number[];
  citationRecall?: number;
  citationPrecision?: number;
  /** Companies named in the answer text but not cited. */
  uncitedMentions?: string[];
  abstainedCorrectly?: number;
  webCorrect?: number;
  error?: string;
}

export type Summary = Record<string, { mean: number; n: number }>;

// ---- metrics (pure) ----

export function recallAtK(retrieved: number[], relevant: number[], k = retrieved.length): number | undefined {
  if (!relevant.length) return undefined;
  const top = new Set(retrieved.slice(0, k));
  return relevant.filter((id) => top.has(id)).length / relevant.length;
}

/** 1 / rank of the first relevant id; 0 when none was retrieved. */
export function reciprocalRank(retrieved: number[], relevant: number[]): number | undefined {
  if (!relevant.length) return undefined;
  const rank = retrieved.findIndex((id) => relevant.includes(id));
  return rank < 0 ? 0 : 1 / (rank + 1);
}

export function precision(cited: number[], relevant: number[]): number | undefined {
  if (!cited.length) return undefined;
  return cited.filter((id) => relevant.includes(id)).length / cited.length;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Names of `companies` that appear in `text` as whole words. Names under 3 characters are ignored (too ambiguous). */
export function mentionedNames(text: string, companies: { id: number; name: string }[]): { id: number; name: string }[] {
  return companies.filter(
    (c) => c.name.length >= 3 && new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(c.name)}($|[^\\p{L}\\p{N}])`, "iu").test(text),
  );
}

/** Mean of each numeric metric over the items that have it. */
export function summarize(results: ItemResult[]): Summary {
  const keys = ["recall", "hit10", "rr", "citationRecall", "citationPrecision", "abstainedCorrectly", "webCorrect"] as const;
  const out: Summary = {};
  for (const k of keys) {
    const vals = results.map((r) => r[k]).filter((v): v is number => typeof v === "number");
    if (vals.length) out[k] = { mean: vals.reduce((a, b) => a + b, 0) / vals.length, n: vals.length };
  }
  const answered = results.filter((r) => r.uncitedMentions);
  if (answered.length) {
    out.answersWithUncitedMentions = {
      mean: answered.filter((r) => r.uncitedMentions!.length).length / answered.length,
      n: answered.length,
    };
  }
  // A count, not a share: in-scope companies the search couldn't consider (no embedding yet).
  const ok = results.filter((r) => !r.error);
  if (ok.length) out.skippedPerQuestion = { mean: ok.reduce((a, r) => a + r.skipped, 0) / ok.length, n: ok.length };
  const errors = results.filter((r) => r.error).length;
  if (errors) out.errors = { mean: errors / results.length, n: results.length };
  return out;
}

// ---- gold file ----

/** Parses JSON Lines; blank lines and `//` comments are skipped. Throws with the line number on a bad line. */
export function parseGold(text: string): GoldItem[] {
  const items: GoldItem[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const t = line.trim();
    if (!t || t.startsWith("//")) return;
    let item: GoldItem;
    try {
      item = JSON.parse(t);
    } catch {
      throw new Error(`gold line ${i + 1}: not valid JSON`);
    }
    if (typeof item.question !== "string" || !item.question.trim()) throw new Error(`gold line ${i + 1}: missing question`);
    if (typeof item.scope?.sectorId !== "string") throw new Error(`gold line ${i + 1}: missing scope.sectorId`);
    if (item.relevantIds && !item.relevantIds.every(Number.isInteger)) throw new Error(`gold line ${i + 1}: relevantIds must be integers`);
    if (item.earlierIds && !(Array.isArray(item.earlierIds) && item.earlierIds.every(Number.isInteger))) {
      throw new Error(`gold line ${i + 1}: earlierIds must be integers`);
    }
    const turnOk = (t: HistoryTurn) => (t?.role === "user" || t?.role === "assistant") && typeof t.content === "string";
    if (item.history && !(Array.isArray(item.history) && item.history.every(turnOk))) {
      throw new Error(`gold line ${i + 1}: history must be a list of { role: "user" | "assistant", content }`);
    }
    items.push({ ...item, source: item.source === "synthetic" ? "synthetic" : "manual" });
  });
  return items;
}

// ---- synthetic gold ----

type CardRow = {
  id: number;
  name: string;
  sector_id: string;
  one_liner: string | null;
  long_description: string | null;
  tags: string[];
  customer: string | null;
  problem: string | null;
  workaround: string | null;
};

const QUESTION_INSTRUCTIONS = `You write evaluation questions for a tool that searches Y Combinator startups by the customer problem they solve.
Given one company's description, write the question a founder exploring the space might type to find companies like it.
Describe the customer and their problem in your own words. Never use the company's name, product name or distinctive brand terms.
One sentence, under 25 words.`;

const QUESTION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["question"],
  properties: { question: { type: "string" } },
};

/**
 * Writes one question per sampled company (with a problem card and an embedding), each labelled
 * with that company. The sample is a stable pseudo-random order (md5 of the id), so reruns overlap.
 */
export async function generateSyntheticGold(sql: Sql, n: number, concurrency = 8): Promise<GoldItem[]> {
  const rows = await sql<CardRow[]>`select c.id, c.name, c.sector_id, c.one_liner, c.long_description, c.tags,
      p.customer, p.problem, p.workaround
    from companies c join problem_cards p on p.company_id = c.id
    where c.missing_since is null and c.embedding is not null and p.problem is not null
    order by md5(c.id::text) limit ${n}`;
  const out: GoldItem[] = [];
  for (let i = 0; i < rows.length; i += concurrency) {
    const batch = await Promise.all(rows.slice(i, i + concurrency).map(writeQuestion));
    out.push(...batch);
  }
  return out;
}

async function writeQuestion(r: CardRow): Promise<GoldItem> {
  // Fake: the company's own text, whose fake embedding equals its stored vector (rank 1).
  const question = isFake()
    ? companyText(r)
    : (
        await structured<{ question: string }>(
          judgeModel(),
          QUESTION_INSTRUCTIONS,
          [
            `Sector: ${SECTOR_NAMES[r.sector_id] ?? r.sector_id}`,
            r.one_liner && `One-liner: ${r.one_liner}`,
            r.customer && `Customer: ${r.customer}`,
            `Problem: ${r.problem}`,
            r.workaround && `Current workaround: ${r.workaround}`,
          ]
            .filter(Boolean)
            .join("\n"),
          "eval_question",
          QUESTION_SCHEMA,
        )
      ).question.trim();
  return { question, scope: { sectorId: r.sector_id }, relevantIds: [r.id], source: "synthetic" };
}

// ---- labelling (judge) ----

/**
 * The eval's judge: writes synthetic questions and drafts list-question labels (#90). It's from a
 * different vendor than the answer model being graded (gpt-6.1-sol), so labels don't lean toward
 * that model's reading; gpt-6-luna proved unreliable here (missiles as "robots", missed teacher tools).
 * EVAL_JUDGE_MODEL overrides it with any OpenRouter model id.
 */
export const JUDGE_MODEL = "anthropic/claude-sonnet-5.5";
export const judgeModel = () => process.env.EVAL_JUDGE_MODEL?.trim() || JUDGE_MODEL;

export interface LabelRequest {
  question: string;
  scope: Scope;
  /** What a matching company must satisfy, e.g. "Its customers are hospitals or health systems." */
  criterion: string;
}

export interface LabelMatch {
  id: number;
  name: string;
  oneLiner: string | null;
  customer: string | null;
}

type ScopeRow = LabelMatch & { description: string | null; problem: string | null; solution: string | null };

const LABEL_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["match"],
  properties: { match: { type: "boolean" } },
};

/**
 * Asks the judge, for every searchable company in the question's scope (the same scope and year
 * range retrieval uses), whether it meets the criterion. Returns the matches, to be reviewed by hand
 * before they become `relevantIds`: the judge drafts labels, it doesn't decide them.
 */
export async function labelScope(sql: Sql, req: LabelRequest, concurrency = 8): Promise<{ total: number; matches: LabelMatch[] }> {
  const { where } = searchScope(sql, req.scope, req.question);
  const rows = await sql<ScopeRow[]>`select c.id, c.name, c.one_liner as "oneLiner", left(c.long_description, 1500) as description,
      p.customer, p.problem, p.solution
    from companies c left join problem_cards p on p.company_id = c.id
    where ${where} and c.embedding is not null order by c.id`;
  const matches: LabelMatch[] = [];
  for (let i = 0; i < rows.length; i += concurrency) {
    const verdicts = await Promise.all(rows.slice(i, i + concurrency).map((r) => judge(r, req.criterion)));
    rows.slice(i, i + concurrency).forEach((r, j) => {
      if (verdicts[j]) matches.push({ id: r.id, name: r.name, oneLiner: r.oneLiner, customer: r.customer });
    });
  }
  return { total: rows.length, matches };
}

async function judge(r: ScopeRow, criterion: string): Promise<boolean> {
  const facts = [
    `Company: ${r.name}`,
    `One-liner: ${r.oneLiner ?? ""}`,
    `Customer: ${r.customer ?? ""}`,
    `Problem: ${r.problem ?? ""}`,
    `Solution: ${r.solution ?? ""}`,
    `Description: ${r.description ?? ""}`,
  ].join("\n");
  // Fake: a match when the company's facts contain the criterion text, so tests can script labels.
  if (isFake()) return facts.toLowerCase().includes(criterion.toLowerCase());
  const res = await structured<{ match: boolean }>(
    judgeModel(),
    `You label data for a search evaluation. Decide strictly from the description whether the company meets the criterion. If the description doesn't support it, answer false.\nCriterion: ${criterion}`,
    facts,
    "label",
    LABEL_SCHEMA,
  );
  return res.match === true;
}

// ---- running ----

export interface RunOptions {
  retrievalOnly?: boolean;
  onItem?: (done: number, total: number) => void;
}

/** Scores every gold item. A failing item is recorded with its error; the run continues. */
export async function runEval(sql: Sql, items: GoldItem[], opts: RunOptions = {}): Promise<ItemResult[]> {
  const results: ItemResult[] = [];
  for (const item of items) {
    try {
      results.push(await evalItem(sql, item, opts.retrievalOnly ?? false));
    } catch (e) {
      results.push({ question: item.question, source: item.source, retrievedIds: [], skipped: 0, error: String(e) });
    }
    opts.onItem?.(results.length, items.length);
  }
  return results;
}

async function evalItem(sql: Sql, item: GoldItem, retrievalOnly: boolean): Promise<ItemResult> {
  const relevant = item.relevantIds ?? [];
  const { candidates, skipped, years } = await retrieve(sql, item.scope, item.question);
  const retrievedIds = candidates.map((c) => c.id);
  // A follow-up's company comes from the session, not the search, so retrieval isn't scored for it.
  const followUp = Boolean(item.earlierIds?.length);
  const scored = followUp ? [] : relevant;
  const res: ItemResult = {
    question: item.question,
    source: item.source,
    retrievedIds,
    skipped,
    recall: recallAtK(retrievedIds, scored, TOP_K),
    hit10: scored.length ? Number(retrievedIds.slice(0, 10).some((id) => scored.includes(id))) : undefined,
    rr: reciprocalRank(retrievedIds, scored),
  };
  if (retrievalOnly) return res;

  // As in chat: earlier grid companies the search didn't already return.
  const earlier = await loadCompanies(sql, item.scope.sectorId, (item.earlierIds ?? []).filter((id) => !retrievedIds.includes(id)));
  const offered = [...earlier, ...candidates];

  const sectorName = item.scope.sectorId.split("+").map((s) => SECTOR_NAMES[s] ?? s).join(" + ");
  const a = await answer({
    sectorName,
    scopeLabel: sectorName,
    action: item.action ?? "ask",
    question: item.question,
    candidates,
    earlier,
    skipped,
    years,
    history: item.history ?? [],
  });
  const cited = filterIds(a.companyIds, offered);
  res.citedIds = cited;
  // Only relevant companies the model was shown can be cited, so recall is measured against those.
  const citable = relevant.filter((id) => offered.some((c) => c.id === id));
  res.citationRecall = citable.length ? citable.filter((id) => cited.includes(id)).length / citable.length : undefined;
  if (item.source === "manual" && relevant.length) res.citationPrecision = precision(cited, relevant);
  res.uncitedMentions = mentionedNames(a.text, offered)
    .filter((c) => !cited.includes(c.id))
    .map((c) => c.name);
  if (item.expectEmpty !== undefined) res.abstainedCorrectly = Number((cited.length === 0) === item.expectEmpty);
  if (item.expectWeb !== undefined) res.webCorrect = Number((a.webQuery !== null) === item.expectWeb);
  return res;
}
