import type { Sql } from "postgres";
import { searchWeb as defaultSearchWeb, webSearchEnabled, type WebResult } from "./ai";
import { answer as defaultAnswer, filterIds, type Action, type Candidate, type HistoryTurn } from "./answer";
import { loadCompanies, retrieve as defaultRetrieve } from "./retrieval";
import { parseSectorSet, sectorSetName } from "./sector-set";

/**
 * The grounded research pipeline, independent of HTTP and of browser sessions: resolve a scope,
 * retrieve catalogue companies, answer from them, keep only citations it retrieved, and optionally
 * add a web part. Callers own persistence; the browser's chat (lib/chat.ts) stores the result.
 */

/** Which catalogue a question is about: a sector set, optionally narrowed to one theme's members. */
export interface ResearchTarget {
  /** Sector ids, e.g. ["b2b", "fintech"]; canonicalised (sorted, deduped) by resolveScope. */
  sectorIds: string[];
  themeId?: number;
  /** A theme's display name; the scope is named after the sector set without it. */
  themeName?: string | null;
}

/**
 * The narrowing a question asks for within its target. resolveScope checks the sectors, the group
 * when there's no explicit selection, and theme membership of selected ids. It doesn't check the
 * batch: the browser's parseMessageInput checks its format, and retrieval applies the filter.
 */
export interface ScopeInput {
  subcategoryId: number | null;
  /** A YC batch ("Fall 2026"), applied by retrieval. Ignored for an explicit selection. */
  batch: string | null;
  /**
   * When non-empty, only these companies are candidates. Batch and earlier-company carry-over are
   * ignored, but each id must still match the sector set, the theme and any group given.
   */
  selectedCompanyIds: number[];
}

export interface ResearchScope extends ScopeInput {
  sectorIds: string[];
  /** The sector set as one id, "b2b+fintech". */
  sectorId: string;
  sectorName: string;
  themeId?: number;
  /** "Healthcare", "Healthcare › Scheduling · Fall 2026", "3 selected companies". */
  label: string;
}

export type ScopeResult = { ok: true; scope: ResearchScope } | { ok: false; error: string };

/** Validates the narrowing against the target and names the scope. Errors are for the user to fix. */
export async function resolveScope(sql: Sql, target: ResearchTarget, input: ScopeInput): Promise<ScopeResult> {
  const sectorIds = target.sectorIds.length ? parseSectorSet(target.sectorIds) : null;
  if (!sectorIds) return { ok: false, error: "Unknown sector." };
  const sectorId = sectorIds.join("+");
  const themeId = target.themeId;
  const sectorName = target.themeName ?? sectorSetName(sectorIds);
  const selected = input.selectedCompanyIds;

  if (themeId && selected.length) {
    const members = await loadCompanies(sql, sectorId, selected, themeId);
    if (members.length !== selected.length) return { ok: false, error: "Select companies from this theme only." };
  }
  let label = sectorName;
  if (selected.length) {
    label = `${selected.length} selected ${selected.length === 1 ? "company" : "companies"}${themeId ? ` in ${sectorName}` : ""}`;
  } else if (input.subcategoryId) {
    const [sub] = await sql<{ name: string }[]>`
      select case when ${sectorIds.length} > 1 then
        (select name from sectors where id = subcategories.sector_id) || ' · ' || name else name end as name
      from subcategories where id = ${input.subcategoryId} and sector_id = any(${sectorIds}::text[])`;
    if (!sub) return { ok: false, error: "That subcategory isn't in this sector." };
    label = `${sectorName} › ${sub.name}`;
  }
  // An explicit selection is exactly those companies; otherwise a batch narrows the sector or group.
  const batch = selected.length ? null : input.batch;
  if (batch) label += ` · ${batch}`;

  return {
    ok: true,
    scope: { sectorIds, sectorId, sectorName, ...(themeId ? { themeId } : {}), subcategoryId: input.subcategoryId, batch, selectedCompanyIds: selected, label },
  };
}

export interface ResearchRequest {
  scope: ResearchScope;
  action: Action;
  question: string;
  /** The conversation so far, oldest first. */
  history?: HistoryTurn[];
  /** Companies discussed earlier that stay citable (decision 76). Ignored for an explicit selection. */
  earlierIds?: number[];
  /** Allow a web search when the model asks for one (default true; WEB_SEARCH=off always wins). */
  web?: boolean;
  /** Names the caller in error logs, e.g. "session <id>". */
  logContext?: string;
}

export interface ResearchResult {
  text: string;
  /** Cited company ids, each one retrieved (or carried) for this question, in the model's order. */
  companyIds: number[];
  /** The cited companies' catalogue details, in the same order. */
  companies: Candidate[];
  web: WebResult | null;
  /** Companies in scope that couldn't be searched (no embedding yet). */
  skipped: number;
}

export interface ResearchDeps {
  answer: typeof defaultAnswer;
  retrieve: typeof defaultRetrieve;
  searchWeb: typeof defaultSearchWeb;
}

/**
 * One question → one grounded answer over the catalogue. Retrieval and model failures throw, so
 * the caller decides how to report them; a failed web search keeps the catalogue answer.
 */
export async function research(sql: Sql, req: ResearchRequest, deps: Partial<ResearchDeps> = {}): Promise<ResearchResult> {
  const answer = deps.answer ?? defaultAnswer;
  const retrieve = deps.retrieve ?? defaultRetrieve;
  const searchWeb = deps.searchWeb ?? defaultSearchWeb;
  const { scope } = req;
  const { sectorId, themeId } = scope;
  // An explicit selection is exactly those companies, so nothing is carried over.
  const earlierIds = scope.selectedCompanyIds.length ? [] : (req.earlierIds ?? []);

  const found = await retrieve(
    sql,
    { sectorId, subcategoryId: scope.subcategoryId, batch: scope.batch, selectedIds: scope.selectedCompanyIds, ...(themeId ? { themeId } : {}) },
    req.question,
  );
  const skipped = found.skipped;
  const matched = new Set(found.candidates.map((c) => c.id));
  // Recheck injected/model dependencies too: a theme scope never cites outside its membership.
  if (themeId) {
    const allowed = new Set((await loadCompanies(sql, sectorId, found.candidates.map((c) => c.id), themeId)).map((c) => c.id));
    found.candidates = found.candidates.filter((c) => allowed.has(c.id));
  }
  const earlier = await loadCompanies(sql, sectorId, earlierIds.filter((id) => !matched.has(id)), themeId);
  if (!found.candidates.length && !earlier.length) {
    return { text: `No companies in ${scope.label} match yet.`, companyIds: [], companies: [], web: null, skipped };
  }

  const a = await answer({
    sectorName: scope.sectorName,
    scopeLabel: scope.label,
    action: req.action,
    question: req.question,
    candidates: found.candidates,
    earlier,
    skipped,
    years: found.years,
    history: req.history ?? [],
  });
  const citable = [...earlier, ...found.candidates];
  const companyIds = filterIds(a.companyIds, citable);
  const byId = new Map(citable.map((c) => [c.id, c]));
  const companies = companyIds.map((id) => byId.get(id)!);

  let web: WebResult | null = null;
  if (a.webQuery && req.web !== false && webSearchEnabled()) {
    const names = citable.filter((c) => companyIds.includes(c.id)).map((c) => c.name);
    const context = names.length ? `Companies in the conversation: ${names.join(", ")}.` : "";
    try {
      web = { query: a.webQuery, ...(await searchWeb(a.webQuery, req.question, context)) };
    } catch (e) {
      // The catalogue answer still stands; say the web part failed.
      console.error(`web search failed${req.logContext ? ` for ${req.logContext}` : ""}`, e);
      web = { query: a.webQuery, text: null, sources: [], failed: true };
    }
  }

  return { text: a.text.trim() || "I couldn't find an answer among these companies.", companyIds, companies, web, skipped };
}
