import type { Sql } from "postgres";
import { SECTOR_NAMES } from "./sector";
import { embed } from "./ai";
import type { Candidate } from "./answer";

/** 60, not 40: list questions' right companies often rank 40–60 (issue #89; eval list recall 0.81 → 0.91). */
export const TOP_K = 60;
export const MAX_SELECTED = 20;

export interface Scope {
  sectorId: string;
  themeId?: number;
  subcategoryId?: number | null;
  /** A YC batch ("Fall 2026") to narrow to. Ignored for an explicit selection. */
  batch?: string | null;
  /** When set, the scope is exactly these companies (no vector search). */
  selectedIds?: number[];
}

export interface Retrieved {
  candidates: Candidate[];
  /** Companies in scope that have no embedding yet, so the search couldn't consider them. */
  skipped: number;
  /** The batch years the question asked for, applied before the search (issue #88). */
  years?: YearRange | null;
}

/** Inclusive YC batch years; a missing end is open. */
export interface YearRange {
  from?: number;
  to?: number;
}

/** The first YC batch. Earlier years in a question aren't batch years. */
const FIRST_BATCH_YEAR = 2005;
const WORD_NUMBERS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
// "20" + two digits, so prices and counts ("1500 customers") never read as years.
const Y = "(20\\d\\d)";
/** Not the start of "2019–2021": the range pattern reads those. */
const NOT_RANGE = "(?!\\s*(?:-|–|—|to|and|through)\\s*20\\d\\d)";

/**
 * The batch years a question explicitly asks for: "since 2022", "after 2021", "before 2015",
 * "between 2019 and 2021", "2019–2021", "founded in 2023", "2023 companies", "last 3 years",
 * "this year". Vague words ("recent", "new") give null: they often mean news, not batches.
 * A bare "in 2023" doesn't count either ("raised money in 2023" isn't about the batch).
 */
export function parseYearRange(question: string, now = new Date()): YearRange | null {
  const q = question.toLowerCase();
  const current = now.getUTCFullYear();
  const valid = (y: number) => y >= FIRST_BATCH_YEAR && y <= current + 1;
  const froms: number[] = [];
  const tos: number[] = [];
  const add = (from?: number, to?: number) => {
    if (from !== undefined) froms.push(from);
    if (to !== undefined) tos.push(to);
  };
  const each = (re: string, fn: (m: RegExpMatchArray) => void) => {
    for (const m of q.matchAll(new RegExp(re, "g"))) fn(m);
  };

  each(`\\b(?:between\\s+)?${Y}\\s*(?:-|–|—|to|and|through)\\s*${Y}\\b`, (m) => {
    const [a, b] = [Number(m[1]), Number(m[2])].sort((x, y) => x - y);
    if (valid(a) && valid(b)) add(a, b);
  });
  each(`\\b(since|from|starting(?: in)?|after)\\s+${Y}\\b${NOT_RANGE}`, (m) => {
    const y = Number(m[2]);
    if (valid(y)) add(m[1] === "after" ? y + 1 : y);
  });
  each(`\\b(before|until|through|up to)\\s+${Y}\\b`, (m) => {
    const y = Number(m[2]);
    if (valid(y)) add(undefined, m[1] === "before" ? y - 1 : y);
  });
  each(`\\b(?:founded|launched|started|joined|batch(?:es)?)\\s+(?:in\\s+)?${Y}\\b${NOT_RANGE}`, (m) => {
    const y = Number(m[1]);
    if (valid(y)) add(y, y);
  });
  each(`\\b${Y}\\s+(?:companies|startups|batch(?:es)?|cohorts?)\\b`, (m) => {
    const y = Number(m[1]);
    if (valid(y)) add(y, y);
  });
  each(`\\b(?:last|past)\\s+(\\d+|${Object.keys(WORD_NUMBERS).join("|")})\\s+years?\\b`, (m) => {
    const n = WORD_NUMBERS[m[1]] ?? Number(m[1]);
    // Generous: "the last 2 years" in 2026 reaches back to 2024 batches.
    if (n > 0 && n <= 30) add(Math.max(FIRST_BATCH_YEAR, current - n));
  });
  if (/\bthis year\b/.test(q)) add(current, current);
  if (/\blast year\b/.test(q)) add(current - 1, current - 1);

  if (!froms.length && !tos.length) return null;
  const range: YearRange = {};
  if (froms.length) range.from = Math.max(...froms);
  if (tos.length) range.to = Math.min(...tos);
  // Contradictory phrases ("after 2022 … before 2020"): apply nothing rather than return no companies.
  if (range.from !== undefined && range.to !== undefined && range.from > range.to) return null;
  return range;
}

/** "2022 onward", "up to 2014", "2019–2021", "2023". */
export function describeYears(r: YearRange): string {
  if (r.from !== undefined && r.to !== undefined) return r.from === r.to ? `${r.from}` : `${r.from}–${r.to}`;
  return r.from !== undefined ? `${r.from} onward` : `up to ${r.to}`;
}

type Row = {
  id: number;
  name: string;
  sector_id: string;
  one_liner: string | null;
  batch: string | null;
  status: string | null;
  launched_at: Date | null;
  customer: string | null;
  problem: string | null;
  workaround: string | null;
  solution: string | null;
  has_card: boolean;
};

const toCandidate = (r: Row): Candidate => ({
  id: r.id,
  name: r.name,
  sectorName: SECTOR_NAMES[r.sector_id],
  oneLiner: r.one_liner,
  batch: r.batch,
  status: r.status,
  launchedAt: r.launched_at ? r.launched_at.toISOString() : null,
  card: r.has_card ? { customer: r.customer, problem: r.problem, workaround: r.workaround, solution: r.solution } : null,
});

const columns = (sql: Sql) => sql`c.id, c.name, c.sector_id, c.one_liner, c.batch, c.status, c.launched_at,
    p.customer, p.problem, p.workaround, p.solution, p.company_id is not null as has_card`;

/** These companies, in the given order, if they're in the sector and still in the source. */
export async function loadCompanies(sql: Sql, sectorId: string, ids: number[], themeId?: number): Promise<Candidate[]> {
  if (!ids.length) return [];
  const rows = await sql<Row[]>`select ${columns(sql)} from companies c
    left join problem_cards p on p.company_id = c.id
    where c.sector_id = any(${sectorId.split("+")}::text[]) and c.missing_since is null and c.id = any(${ids}::int[])
      ${themeId ? sql`and exists (select 1 from company_themes ct where ct.company_id = c.id and ct.theme_id = ${themeId})` : sql``}`;
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => (byId.has(id) ? [toCandidate(byId.get(id)!)] : []));
}

function inScopeSql(sql: Sql, scope: Scope) {
  return sql`c.sector_id = any(${scope.sectorId.split("+")}::text[]) and c.missing_since is null ${
    scope.subcategoryId
      ? sql`and exists (select 1 from company_subcategories cs
          where cs.company_id = c.id and cs.subcategory_id = ${scope.subcategoryId})`
      : sql``
  } ${scope.themeId ? sql`and exists (select 1 from company_themes ct where ct.company_id = c.id and ct.theme_id = ${scope.themeId})` : sql``}`;
}

/**
 * The companies a question searches (alias `c`): the scope, its batch, and any year range the
 * question asks for. Shared with the eval's labelling (#90), so labels cover exactly what's searched.
 */
export function searchScope(sql: Sql, scope: Scope, question: string) {
  // The batch year, not launched_at: that's YC's directory date (every 2005–2010 batch shows 2012).
  const years = parseYearRange(question);
  const batchYear = sql`substring(c.batch from '20[0-9][0-9]')::int`;
  const inScope = inScopeSql(sql, scope);
  const withBatch = scope.batch ? sql`${inScope} and c.batch = ${scope.batch}` : inScope;
  const where = years
    ? sql`${withBatch} ${years.from !== undefined ? sql`and ${batchYear} >= ${years.from}` : sql``}
        ${years.to !== undefined ? sql`and ${batchYear} <= ${years.to}` : sql``}`
    : withBatch;
  return { where, years };
}

/** Companies the model may cite for this question: the scope, ranked by similarity. */
export async function retrieve(sql: Sql, scope: Scope, question: string): Promise<Retrieved> {
  if (scope.selectedIds?.length) {
    const rows = await sql<Row[]>`select ${columns(sql)} from companies c
      left join problem_cards p on p.company_id = c.id
      where ${inScopeSql(sql, scope)} and c.id = any(${scope.selectedIds}::int[])`;
    // Keep the user's selection order.
    const byId = new Map(rows.map((r) => [r.id, r]));
    return {
      candidates: scope.selectedIds.flatMap((id) => (byId.has(id) ? [toCandidate(byId.get(id)!)] : [])),
      skipped: 0,
    };
  }

  const { where: searchable, years } = searchScope(sql, scope, question);
  const [{ skipped }] = await sql<{ skipped: number }[]>`
    select count(*)::int as skipped from companies c where ${searchable} and c.embedding is null`;
  const [vector] = await embed([question]);
  const rows = await sql<Row[]>`select ${columns(sql)} from companies c
    left join problem_cards p on p.company_id = c.id
    where ${searchable} and c.embedding is not null
    order by c.embedding <=> ${`[${vector.join(",")}]`}::vector, c.id
    limit ${TOP_K}`;
  return { candidates: rows.map(toCandidate), skipped, years };
}
