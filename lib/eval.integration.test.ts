// @vitest-environment node
import type { Sql } from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, insertCompany } from "@/test/db";
import { companyText, fakeEmbedding } from "./ai";
import { generateSyntheticGold, labelScope, runEval, summarize, type GoldItem } from "./eval";

let sql: Sql;
let drop: () => Promise<void>;
beforeAll(async () => {
  ({ sql, drop } = await createTestDb());
  const add = async (id: number, sector: string, { card = true, embedded = true } = {}) => {
    await insertCompany(sql, { id, sector_id: sector });
    await sql`update companies set one_liner = ${`Thing ${id}`} where id = ${id}`;
    if (embedded) {
      const v = fakeEmbedding(companyText({ name: `Company ${id}`, one_liner: `Thing ${id}`, long_description: null, tags: [] }));
      await sql`update companies set embedding = ${`[${v.join(",")}]`}::vector where id = ${id}`;
    }
    if (card) {
      await sql`insert into problem_cards (company_id, customer, problem, model, source_hash)
        values (${id}, 'clinics', ${`problem ${id}`}, 'fake', 'h')`;
    }
  };
  for (const id of [1, 2, 3]) await add(id, "healthcare");
  await add(4, "healthcare", { card: false }); // no card: not sampled, still retrievable
  await add(5, "healthcare", { embedded: false }); // not searchable: not sampled
  await add(6, "fintech");
});
afterAll(() => drop?.());

describe("generateSyntheticGold", () => {
  it("writes one question per company with a card and an embedding, scoped to its sector", async () => {
    const gold = await generateSyntheticGold(sql, 10);
    expect(gold.map((g) => g.relevantIds![0]).sort()).toEqual([1, 2, 3, 6]);
    for (const g of gold) {
      expect(g.source).toBe("synthetic");
      expect(g.scope.sectorId).toBe(g.relevantIds![0] === 6 ? "fintech" : "healthcare");
    }
    expect(await generateSyntheticGold(sql, 2)).toHaveLength(2);
  });
});

describe("runEval", () => {
  it("retrieval-only: finds each synthetic company first and never calls the answer model", async () => {
    const results = await runEval(sql, await generateSyntheticGold(sql, 10), { retrievalOnly: true });
    expect(results.every((r) => r.citedIds === undefined)).toBe(true);
    const s = summarize(results);
    expect(s.recall).toEqual({ mean: 1, n: 4 });
    expect(s.rr).toEqual({ mean: 1, n: 4 });
    expect(s.hit10).toEqual({ mean: 1, n: 4 });
    expect(s.skippedPerQuestion.mean).toBe(0.75); // company 5, for the 3 healthcare questions
  });

  it("scores citations, abstention and web routing from the answers", async () => {
    const scope = { sectorId: "healthcare" };
    const gold: GoldItem[] = [
      { question: "clinics [ids:1,2]", scope, relevantIds: [1, 3], expectWeb: false, source: "manual" },
      { question: "nothing fits [ids:]", scope, expectEmpty: true, source: "manual" },
      { question: "latest funding [web] [ids:1]", scope, expectWeb: true, expectEmpty: true, source: "manual" },
      { question: "[fail]", scope, source: "manual" },
    ];
    const [cites, empty, web, failed] = await runEval(sql, gold);
    expect(cites).toMatchObject({ citedIds: [1, 2], citationRecall: 0.5, citationPrecision: 0.5, uncitedMentions: [], webCorrect: 1 });
    expect(empty).toMatchObject({ citedIds: [], abstainedCorrectly: 1 });
    expect(web).toMatchObject({ webCorrect: 1, abstainedCorrectly: 0 });
    expect(failed.error).toContain("fake model failure");
    expect(summarize([cites, empty, web, failed]).errors).toEqual({ mean: 0.25, n: 4 });
  });

  it("replays a follow-up: cites an earlier grid company the search didn't return, with the history sent (#90)", async () => {
    // Company 5 has no embedding, so only the session's grid can offer it. "[fail-once]" passes only if history is sent.
    const q = "tell me more about it [fail-once] [ids:5]";
    const [r] = await runEval(sql, [{
      question: q,
      scope: { sectorId: "healthcare" },
      relevantIds: [5],
      earlierIds: [5],
      history: [{ role: "user", content: q }, { role: "assistant", content: "Company 5 does problem 5." }],
      source: "manual",
    }]);
    expect(r.error).toBeUndefined();
    expect(r.retrievedIds).not.toContain(5);
    expect(r).toMatchObject({ citedIds: [5], citationRecall: 1, citationPrecision: 1 });
    expect(r.recall).toBeUndefined(); // a follow-up's company comes from the session, not the search
  });

  it("doesn't score precision for synthetic items, whose labels are partial", async () => {
    const [r] = await runEval(sql, [{ question: "x [ids:1,2]", scope: { sectorId: "healthcare" }, relevantIds: [1], source: "synthetic" }]);
    expect(r.citationRecall).toBe(1);
    expect(r.citationPrecision).toBeUndefined();
  });
});

describe("labelScope (#90)", () => {
  it("asks the judge about every searchable company in scope and returns its matches", async () => {
    // Fake judge: a match when the company's facts contain the criterion text.
    const r = await labelScope(sql, { question: "Which clinics tools?", scope: { sectorId: "healthcare" }, criterion: "problem 2" });
    expect(r.total).toBe(4); // 1–4; company 5 has no embedding, company 6 is fintech
    expect(r.matches).toEqual([{ id: 2, name: "Company 2", oneLiner: "Thing 2", customer: "clinics" }]);
  });

  it("uses retrieval's scope, including the question's year range", async () => {
    // None of these companies has a batch, so a year range leaves nothing to label.
    const r = await labelScope(sql, { question: "Which companies since 2022?", scope: { sectorId: "healthcare" }, criterion: "clinics" });
    expect(r.total).toBe(0);
  });
});
