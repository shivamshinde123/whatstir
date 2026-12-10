import type { Sql } from "postgres";
import type { WebResult } from "./ai";
import { HISTORY_TURNS, type Action, type HistoryTurn } from "./answer";
import { research, resolveScope, type ResearchDeps } from "./research";
import { loadCompanies, MAX_SELECTED } from "./retrieval";
import { webCompanies as defaultWebCompanies } from "./web-companies";
import { appendTiles, listTiles, toMessage, type Message, type Tile } from "./session";

export const MAX_QUESTION_CHARS = 2000;
/** Ask answers a question; Explore and Challenge use their own prompt rules (see instructionsFor). */
export const ACTIONS: readonly Action[] = ["ask", "explore", "challenge"];

export interface MessageInput {
  text: string;
  action: Action;
  subcategoryId: number | null;
  /** A YC batch to narrow to ("Fall 2026"), carried over from the home page's filter. */
  batch: string | null;
  selectedCompanyIds: number[];
}

export const MAX_BATCH_CHARS = 40;

const isId = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

/** Validates a POST body; returns the cleaned input or a message for a 400. */
export function parseMessageInput(body: unknown): { ok: true; value: MessageInput } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Send JSON: { text, action?, subcategoryId?, batch?, selectedCompanyIds? }" };
  const b = body as Record<string, unknown>;
  const text = typeof b.text === "string" ? b.text.trim() : "";
  if (!text) return { ok: false, error: "Type a question first." };
  if (text.length > MAX_QUESTION_CHARS) return { ok: false, error: `Keep questions under ${MAX_QUESTION_CHARS} characters.` };
  const action = b.action ?? "ask";
  if (!ACTIONS.includes(action as Action)) return { ok: false, error: `Unknown action: ${String(action)}` };
  const subcategoryId = b.subcategoryId ?? null;
  if (subcategoryId !== null && !isId(subcategoryId)) return { ok: false, error: "subcategoryId must be a positive integer." };
  const rawBatch = b.batch ?? null;
  if (rawBatch !== null && (typeof rawBatch !== "string" || !rawBatch.trim() || rawBatch.length > MAX_BATCH_CHARS)) {
    return { ok: false, error: "batch must be a batch name such as \"Fall 2026\"." };
  }
  const batch = rawBatch === null ? null : rawBatch.trim();
  const selected = b.selectedCompanyIds ?? [];
  if (!Array.isArray(selected) || !selected.every(isId)) {
    return { ok: false, error: "selectedCompanyIds must be a list of company ids." };
  }
  if (selected.length > MAX_SELECTED) return { ok: false, error: `Select at most ${MAX_SELECTED} companies.` };
  return { ok: true, value: { text, action: action as Action, subcategoryId, batch, selectedCompanyIds: [...new Set(selected)] } };
}

export type PostResult =
  | { status: 200; body: { userMessage: Message; message: Message; newTileIds: number[]; tiles: Tile[]; skipped: number } }
  | { status: 400 | 404 | 409; body: { error: string } }
  | { status: 502; body: { error: string; retryable: true; userMessage: Message; message: Message } };

export interface ChatDeps extends ResearchDeps {
  webCompanies: typeof defaultWebCompanies;
}

/** How many of the session's most recently added grid companies stay in context (decision 76). */
// ponytail: a fixed cap keeps the prompt bounded; summarise older companies if sessions grow huge.
export const SESSION_CONTEXT_MAX = 100;

const RETURNING = "id, role, action, content, scope, company_ids, web, status, created_at";

/**
 * One question → one grounded answer, in a browser session. The research itself is shared
 * (lib/research.ts); this adds the session: its history and grid as context, the saved messages
 * and tiles, retries and web-to-grid matching. The user's message is always saved first, so a
 * failed answer can be retried without retyping. research returns only catalogue citations; this
 * adapter can append catalogue companies the web answer mentions, once webCompanies confirms them
 * separately (decision 78). Nothing else reaches the grid.
 */
export async function postMessage(
  sql: Sql,
  sessionId: string,
  input: MessageInput,
  deps: Partial<ChatDeps> = {},
): Promise<PostResult> {
  const webCompanies = deps.webCompanies ?? defaultWebCompanies;

  const [session] = await sql<{ id: string; sector_ids: string[]; ended_at: Date | null; theme_id: string | null; theme_name: string | null }[]>`
    select id, sector_ids, ended_at, theme_id, theme_name from sessions where id = ${sessionId}`;
  if (!session) return { status: 404, body: { error: "No such session." } };
  if (session.ended_at) return { status: 409, body: { error: "This session has ended. Reload to continue in the new one." } };

  const themeId = session.theme_id ? Number(session.theme_id) : undefined;
  const resolved = await resolveScope(sql, { sectorIds: session.sector_ids, themeId, themeName: session.theme_name }, input);
  if (!resolved.ok) return { status: 400, body: { error: resolved.error } };
  const { scope: researchScope } = resolved;
  const { sectorId } = researchScope;

  const scope = { subcategoryId: input.subcategoryId, batch: researchScope.batch, selectedCompanyIds: input.selectedCompanyIds, ...(themeId ? { themeId } : {}) };
  // The whole session's conversation (bounded), with what web searches added, so follow-ups keep context.
  const history: HistoryTurn[] = (
    await sql<{ role: HistoryTurn["role"]; content: string; web: WebResult | null }[]>`
      select role, content, web from messages where session_id = ${sessionId} and status = 'ok'
      order by id desc limit ${HISTORY_TURNS}`
  ).reverse()
    .map((m) => ({ role: m.role, content: m.web?.text ? `${m.content}\n\nFrom the web (${m.web.query}): ${m.web.text}` : m.content }));
  // Every company already in the grid stays citable until the session ends, unless the user picked
  // an explicit selection, which is exactly those companies.
  const earlierIds = input.selectedCompanyIds.length
    ? []
    : (
        await sql<{ company_id: number }[]>`select company_id from session_tiles where session_id = ${sessionId}
          order by position desc limit ${SESSION_CONTEXT_MAX}`
      ).map((r) => r.company_id);
  const [userRow] = await sql`insert into messages (session_id, role, action, content, scope)
    values (${sessionId}, 'user', ${input.action}, ${input.text}, ${sql.json(scope)})
    returning ${sql.unsafe(RETURNING)}`;
  const userMessage = toMessage(userRow as never);

  let text: string;
  let companyIds: number[];
  let web: WebResult | null;
  let skipped: number;
  try {
    ({ text, companyIds, web, skipped } = await research(
      sql,
      { scope: researchScope, action: input.action, question: input.text, history, earlierIds, logContext: `session ${sessionId}` },
      deps,
    ));
    // Dataset companies the web answer discusses join the grid too (decision 78).
    if (web?.text) {
      try {
        const matched = themeId ? await webCompanies(sql, sectorId, web.text, themeId) : await webCompanies(sql, sectorId, web.text);
        const found = themeId ? (await loadCompanies(sql, sectorId, matched, themeId)).map((c) => c.id) : matched;
        // Only the ones the database answer didn't already cite: what the web added.
        web.companyIds = found.filter((id) => !companyIds.includes(id));
        companyIds = [...companyIds, ...web.companyIds];
      } catch (e) {
        console.error(`matching web companies failed for session ${sessionId}`, e);
        web.companyIds = [];
      }
    }
  } catch (e) {
    console.error(`answer failed for session ${sessionId}`, e);
    const [errRow] = await sql`insert into messages (session_id, role, action, content, scope, status)
      values (${sessionId}, 'assistant', ${input.action}, 'Couldn''t answer that. Try again.', ${sql.json(scope)}, 'error')
      returning ${sql.unsafe(RETURNING)}`;
    return {
      status: 502,
      body: { error: "Couldn't answer that. Try again.", retryable: true, userMessage, message: toMessage(errRow as never) },
    };
  }

  const [row] = await sql`insert into messages (session_id, role, action, content, scope, company_ids, web)
    values (${sessionId}, 'assistant', ${input.action}, ${text}, ${sql.json(scope)}, ${companyIds}::int[], ${web ? sql.json(web) : null})
    returning ${sql.unsafe(RETURNING)}`;
  const message = toMessage(row as never);
  const newTileIds = await appendTiles(sql, sessionId, message.id, companyIds);
  return { status: 200, body: { userMessage, message, newTileIds, tiles: await listTiles(sql, sessionId), skipped } };
}
