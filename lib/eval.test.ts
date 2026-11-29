import { afterEach, describe, expect, it, vi } from "vitest";
import { JUDGE_MODEL, judgeModel, mentionedNames, parseGold, precision, reciprocalRank, recallAtK, summarize, type ItemResult } from "./eval";

describe("retrieval metrics", () => {
  it("recall@k counts relevant ids within the first k", () => {
    expect(recallAtK([5, 1, 9, 2], [1, 2], 4)).toBe(1);
    expect(recallAtK([5, 1, 9, 2], [1, 2], 2)).toBe(0.5);
    expect(recallAtK([5, 9], [1, 2])).toBe(0);
    expect(recallAtK([5, 9], [])).toBeUndefined();
  });

  it("reciprocal rank uses the first relevant id, and 0 when none is found", () => {
    expect(reciprocalRank([7, 3, 1], [1, 3])).toBe(0.5);
    expect(reciprocalRank([1], [1])).toBe(1);
    expect(reciprocalRank([7, 8], [1])).toBe(0);
    expect(reciprocalRank([7], [])).toBeUndefined();
  });

  it("precision is the relevant share of cited ids, undefined when nothing is cited", () => {
    expect(precision([1, 2, 3, 4], [1, 3])).toBe(0.5);
    expect(precision([], [1])).toBeUndefined();
  });
});

describe("mentionedNames", () => {
  const cos = [
    { id: 1, name: "Acme" },
    { id: 2, name: "Company 1" },
    { id: 3, name: "Ox" }, // too short to match reliably
    { id: 4, name: "Rippling.ai" },
  ];

  it("matches whole names case-insensitively, with punctuation in names", () => {
    expect(mentionedNames("ACME and rippling.ai both do this.", cos).map((c) => c.id)).toEqual([1, 4]);
  });

  it("doesn't match inside longer words or numbers", () => {
    expect(mentionedNames("Acmes and Company 10 differ.", cos)).toEqual([]);
  });

  it("ignores names under 3 characters", () => {
    expect(mentionedNames("Ox is an ox.", cos)).toEqual([]);
  });
});

describe("summarize", () => {
  it("averages each metric over the items that have it, and reports errors", () => {
    const base = { question: "q", source: "synthetic" as const, retrievedIds: [], skipped: 2 };
    const results: ItemResult[] = [
      { ...base, recall: 1, rr: 1, uncitedMentions: ["Acme"] },
      { ...base, recall: 0, rr: 0.5, uncitedMentions: [] },
      { ...base, error: "boom" },
    ];
    const s = summarize(results);
    expect(s.recall).toEqual({ mean: 0.5, n: 2 });
    expect(s.rr).toEqual({ mean: 0.75, n: 2 });
    expect(s.citationRecall).toBeUndefined();
    expect(s.answersWithUncitedMentions).toEqual({ mean: 0.5, n: 2 });
    expect(s.skippedPerQuestion).toEqual({ mean: 2, n: 2 });
    expect(s.errors).toEqual({ mean: 1 / 3, n: 3 });
  });
});

describe("parseGold", () => {
  it("reads JSON lines, skipping blanks and comments, and defaults source to manual", () => {
    const items = parseGold(`// comment\n\n{"question":"q1","scope":{"sectorId":"b2b"},"relevantIds":[1]}\r\n{"question":"q2","scope":{"sectorId":"fintech"},"source":"synthetic"}\n`);
    expect(items.map((i) => [i.question, i.source])).toEqual([["q1", "manual"], ["q2", "synthetic"]]);
  });

  it("rejects malformed lines with their line number", () => {
    expect(() => parseGold(`{"question":"q","scope":{"sectorId":"b2b"}}\n{oops`)).toThrow("gold line 2: not valid JSON");
    expect(() => parseGold(`{"scope":{"sectorId":"b2b"}}`)).toThrow("gold line 1: missing question");
    expect(() => parseGold(`{"question":"q","scope":{}}`)).toThrow("gold line 1: missing scope.sectorId");
    expect(() => parseGold(`{"question":"q","scope":{"sectorId":"b2b"},"relevantIds":["1"]}`)).toThrow("relevantIds must be integers");
  });

  it("accepts follow-ups with history and earlier companies, and rejects malformed ones (#90)", () => {
    const [item] = parseGold(`{"question":"tell me more","scope":{"sectorId":"b2b"},"earlierIds":[7],"history":[{"role":"user","content":"AccessOwl"},{"role":"assistant","content":"AccessOwl does …"}]}`);
    expect(item.earlierIds).toEqual([7]);
    expect(item.history).toHaveLength(2);
    expect(() => parseGold(`{"question":"q","scope":{"sectorId":"b2b"},"earlierIds":"7"}`)).toThrow("gold line 1: earlierIds must be integers");
    expect(() => parseGold(`{"question":"q","scope":{"sectorId":"b2b"},"history":[{"role":"bot","content":"x"}]}`)).toThrow("history must be a list");
    expect(() => parseGold(`{"question":"q","scope":{"sectorId":"b2b"},"history":[{"role":"user"}]}`)).toThrow("history must be a list");
  });
});

describe("judgeModel", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is Claude Sonnet 5.5 unless EVAL_JUDGE_MODEL names another OpenRouter model", () => {
    vi.stubEnv("EVAL_JUDGE_MODEL", "");
    expect(judgeModel()).toBe(JUDGE_MODEL);
    expect(JUDGE_MODEL).toBe("anthropic/claude-sonnet-5.5");
    vi.stubEnv("EVAL_JUDGE_MODEL", " anthropic/claude-opus-5.5 ");
    expect(judgeModel()).toBe("anthropic/claude-opus-5.5");
  });
});
