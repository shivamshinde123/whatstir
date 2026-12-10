// @vitest-environment node
import type { Sql } from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb, insertCompany, resetData } from "@/test/db";
import { fakeEmbedding } from "./ai";
import { answer as realAnswer, type AnswerRequest } from "./answer";
import { research, resolveScope, type ResearchScope, type ResearchTarget, type ScopeInput } from "./research";

let sql: Sql;
let drop: () => Promise<void>;
beforeAll(async () => {
  ({ sql, drop } = await createTestDb());
});
afterAll(() => drop?.());

const [A, B, C, D, F] = [1, 2, 3, 4, 9];
let sub: number;
let theme: number;
beforeEach(async () => {
  await resetData(sql);
  for (const id of [A, B, C, D]) {
    await insertCompany(sql, { id, sector_id: "healthcare" });
    await sql`update companies set embedding = ${`[${fakeEmbedding(`c${id}`).join(",")}]`}::vector where id = ${id}`;
  }
  await insertCompany(sql, { id: F, sector_id: "fintech" });
  await sql`update companies set embedding = ${`[${fakeEmbedding("c9").join(",")}]`}::vector where id = ${F}`;
  await sql`update companies set batch = case id when ${A} then 'Fall 2026' when ${B} then 'Fall 2026' when ${C} then 'Spring 2025' else 'Winter 2012' end`;
  [{ id: sub }] = (await sql`insert into subcategories (sector_id, slug, name, kind)
    values ('healthcare', 'scheduling', 'Scheduling', 'problem') returning id`).map((r) => ({ id: Number(r.id) }));
  await sql`insert into company_subcategories (company_id, subcategory_id, assigned_by) values (${C}, ${sub}, 'jev'), (${D}, ${sub}, 'jev')`;
  [{ id: theme }] = (await sql`insert into themes (name, description, model) values ('Clinic ops', 'A problem', 'fake') returning id`).map(
    (r) => ({ id: Number(r.id) }),
  );
  await sql`insert into company_themes (company_id, theme_id) values (${A}, ${theme}), (${C}, ${theme}), (${F}, ${theme})`;
});

const HEALTHCARE: ResearchTarget = { sectorIds: ["healthcare"] };
const scopeInput = (extra: Partial<ScopeInput> = {}): ScopeInput => ({ subcategoryId: null, batch: null, selectedCompanyIds: [], ...extra });

async function scopeFor(target: ResearchTarget, extra: Partial<ScopeInput> = {}): Promise<ResearchScope> {
  const r = await resolveScope(sql, target, scopeInput(extra));
  if (!r.ok) throw new Error(r.error);
  return r.scope;
}

const browserTables = async () =>
  (await sql<{ n: number }[]>`select ((select count(*) from sessions) + (select count(*) from messages)
    + (select count(*) from session_tiles))::int as n`)[0].n;

describe("resolveScope", () => {
  it("labels a sector, a group, a batch and a group in a batch", async () => {
    expect((await scopeFor(HEALTHCARE)).label).toBe("Healthcare");
    expect((await scopeFor(HEALTHCARE, { subcategoryId: sub })).label).toBe("Healthcare › Scheduling");
    expect((await scopeFor(HEALTHCARE, { batch: "Fall 2026" })).label).toBe("Healthcare · Fall 2026");
    expect((await scopeFor(HEALTHCARE, { subcategoryId: sub, batch: "Spring 2025" })).label).toBe("Healthcare › Scheduling · Spring 2025");
  });

  it("canonicalises a sector set and qualifies its group names", async () => {
    const scope = await scopeFor({ sectorIds: ["healthcare", "fintech"] }, { subcategoryId: sub });
    expect(scope).toMatchObject({ sectorIds: ["fintech", "healthcare"], sectorId: "fintech+healthcare", sectorName: "Fintech + Healthcare" });
    expect(scope.label).toBe("Fintech + Healthcare › Healthcare · Scheduling");
  });

  it("makes an explicit selection exactly those companies, without a batch", async () => {
    const scope = await scopeFor(HEALTHCARE, { selectedCompanyIds: [C, D], batch: "Fall 2026", subcategoryId: sub });
    expect(scope).toMatchObject({ label: "2 selected companies", batch: null, selectedCompanyIds: [C, D] });
    expect((await scopeFor(HEALTHCARE, { selectedCompanyIds: [C] })).label).toBe("1 selected company");
  });

  it("names a theme scope and keeps selections inside the theme", async () => {
    const target = { sectorIds: ["fintech", "healthcare"], themeId: theme, themeName: "Clinic ops" };
    expect(await scopeFor(target)).toMatchObject({ label: "Clinic ops", sectorName: "Clinic ops", themeId: theme });
    expect((await scopeFor(target, { selectedCompanyIds: [A, F] })).label).toBe("2 selected companies in Clinic ops");
    expect(await resolveScope(sql, target, scopeInput({ selectedCompanyIds: [A, B] }))).toEqual({
      ok: false,
      error: "Select companies from this theme only.",
    });
  });

  it("rejects a group from another sector and an unknown sector", async () => {
    const other = Number((await sql`insert into subcategories (sector_id, slug, name, kind)
      values ('fintech', 'x', 'X', 'problem') returning id`)[0].id);
    expect(await resolveScope(sql, HEALTHCARE, scopeInput({ subcategoryId: other }))).toEqual({
      ok: false,
      error: "That subcategory isn't in this sector.",
    });
    expect(await resolveScope(sql, { sectorIds: ["nope"] }, scopeInput())).toEqual({ ok: false, error: "Unknown sector." });
    expect(await resolveScope(sql, { sectorIds: [] }, scopeInput())).toEqual({ ok: false, error: "Unknown sector." });
  });
});

describe("research", () => {
  it("answers from catalogue data alone, without reading or writing browser sessions, messages or tiles", async () => {
    const scope = await scopeFor(HEALTHCARE);
    const r = await research(sql, { scope, action: "ask", question: `Who helps clinics? [ids:${B},${A}]` });
    expect(r).toMatchObject({ companyIds: [B, A], web: null, skipped: 0 });
    expect(r.text).toMatch(/^\(ask\) In Healthcare: Company [12], Company [12]\.$/);
    expect(r.companies.map((c) => [c.id, c.name])).toEqual([[B, `Company ${B}`], [A, `Company ${A}`]]);
    expect(await browserTables()).toBe(0);
  });

  it("cites only companies it retrieved: invented and out-of-scope ids are dropped", async () => {
    const r = await research(sql, { scope: await scopeFor(HEALTHCARE), action: "ask", question: `[ids:${A},999,${F},${A}]` });
    expect(r.companyIds).toEqual([A]);
  });

  it.each([
    ["sector", {}, [A, B, C, D]],
    ["group", { subcategoryId: 0 }, [C, D]],
    ["batch", { batch: "Fall 2026" }, [A, B]],
    ["selection", { selectedCompanyIds: [D, A] }, [D, A]],
  ] as const)("retrieves within a %s scope", async (_, extra, expected) => {
    const spy = vi.fn(realAnswer);
    const resolved = "subcategoryId" in extra ? { subcategoryId: sub } : extra;
    await research(sql, { scope: await scopeFor(HEALTHCARE, resolved), action: "explore", question: "q" }, { answer: spy });
    const req = spy.mock.calls[0][0] as AnswerRequest;
    const ids = req.candidates.map((c) => c.id);
    expect("selectedCompanyIds" in extra ? ids : [...ids].sort()).toEqual(expected);
    expect(req.action).toBe("explore");
  });

  it("keeps a theme scope inside its membership, even when an injected retrieval returns outsiders", async () => {
    const scope = await scopeFor({ sectorIds: ["fintech", "healthcare"], themeId: theme, themeName: "Clinic ops" });
    const outsiders = vi.fn(async () => ({
      candidates: [B, A].map((id) => ({ id, name: `Company ${id}`, oneLiner: null, batch: null, status: null, launchedAt: null, card: null })),
      skipped: 0,
    }));
    const spy = vi.fn(realAnswer);
    const r = await research(sql, { scope, action: "ask", question: `[ids:${A},${B}]`, earlierIds: [D, C] }, { retrieve: outsiders, answer: spy });
    const req = spy.mock.calls[0][0] as AnswerRequest;
    expect(req.candidates.map((c) => c.id)).toEqual([A]);
    expect(req.earlier!.map((c) => c.id)).toEqual([C]); // D isn't in the theme
    expect(r.companyIds).toEqual([A]);
  });

  it("carries earlier companies a caller passes in, and drops them for an explicit selection", async () => {
    const none = vi.fn(async () => ({ candidates: [], skipped: 0 }));
    const carried = await research(
      sql,
      { scope: await scopeFor(HEALTHCARE), action: "ask", question: `and it? [ids:${A}]`, earlierIds: [A] },
      { retrieve: none },
    );
    expect(carried.companyIds).toEqual([A]);

    const spy = vi.fn(realAnswer);
    const selected = await research(
      sql,
      { scope: await scopeFor(HEALTHCARE, { selectedCompanyIds: [C] }), action: "ask", question: `[ids:${A},${C}]`, earlierIds: [A] },
      { answer: spy },
    );
    expect((spy.mock.calls[0][0] as AnswerRequest).earlier).toEqual([]);
    expect(selected.companyIds).toEqual([C]);
  });

  it("passes history and the count of unsearchable companies to the model", async () => {
    await insertCompany(sql, { id: 7, sector_id: "healthcare" }); // no embedding
    const spy = vi.fn(realAnswer);
    const history = [{ role: "user" as const, content: "before" }, { role: "assistant" as const, content: "reply" }];
    const r = await research(sql, { scope: await scopeFor(HEALTHCARE), action: "ask", question: "q", history }, { answer: spy });
    expect((spy.mock.calls[0][0] as AnswerRequest).history).toEqual(history);
    expect((spy.mock.calls[0][0] as AnswerRequest).skipped).toBe(1);
    expect(r.skipped).toBe(1);
  });

  it("says nothing matches without calling the model when the scope is empty", async () => {
    const spy = vi.fn(realAnswer);
    const r = await research(sql, { scope: await scopeFor(HEALTHCARE, { batch: "Summer 1999" }), action: "ask", question: "q" }, { answer: spy });
    expect(spy).not.toHaveBeenCalled();
    expect(r).toEqual({ text: "No companies in Healthcare · Summer 1999 match yet.", companyIds: [], companies: [], web: null, skipped: 0 });
  });

  it("lets retrieval and model failures reach the caller", async () => {
    const scope = await scopeFor(HEALTHCARE);
    await expect(research(sql, { scope, action: "ask", question: "[fail]" })).rejects.toThrow("fake model failure");
    const broken = vi.fn().mockRejectedValue(new Error("embeddings down"));
    await expect(research(sql, { scope, action: "ask", question: "q" }, { retrieve: broken })).rejects.toThrow("embeddings down");
  });
});

describe("research web search (decision 77)", () => {
  it("adds a web part with the cited companies as context", async () => {
    const searchWeb = vi.fn(async () => ({ text: "found", sources: [{ url: "https://example.com", title: "Example" }] }));
    const r = await research(sql, { scope: await scopeFor(HEALTHCARE), action: "ask", question: `news? [ids:${A}] [web]` }, { searchWeb });
    expect(searchWeb).toHaveBeenCalledWith(`Company ${A} latest news`, `news? [ids:${A}] [web]`, `Companies in the conversation: Company ${A}.`);
    expect(r.web).toEqual({ query: `Company ${A} latest news`, text: "found", sources: [{ url: "https://example.com", title: "Example" }] });
    expect(r.companyIds).toEqual([A]);
  });

  it("keeps the catalogue answer when the web search fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await research(sql, { scope: await scopeFor(HEALTHCARE), action: "ask", question: `news? [ids:${A},${B}] [web-fail]` });
    expect(r.text).toMatch(/^\(ask\) In Healthcare: Company [12], Company [12]\.$/);
    expect(r.companyIds).toEqual([A, B]);
    expect(r.web).toEqual({ query: `Company ${A} latest news`, text: null, sources: [], failed: true });
    expect(await browserTables()).toBe(0);
  });

  it("skips the search when the caller turns it off or WEB_SEARCH=off", async () => {
    const searchWeb = vi.fn();
    const scope = await scopeFor(HEALTHCARE);
    const off = await research(sql, { scope, action: "ask", question: `news? [ids:${A}] [web]`, web: false }, { searchWeb });
    expect(off.web).toBeNull();
    vi.stubEnv("WEB_SEARCH", "off");
    const disabled = await research(sql, { scope, action: "ask", question: `news? [ids:${A}] [web]` }, { searchWeb });
    vi.unstubAllEnvs();
    expect(disabled.web).toBeNull();
    expect(searchWeb).not.toHaveBeenCalled();
  });
});
