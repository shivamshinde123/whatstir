import { describe, expect, it } from "vitest";
import { describeYears, parseYearRange } from "./retrieval";

const NOW = new Date("2026-11-29T12:00:00Z");
const p = (q: string) => parseYearRange(q, NOW);

describe("parseYearRange (issue #88)", () => {
  it.each([
    ["Which People and hiring companies launched since 2022?", { from: 2022 }],
    ["Companies from 2019", { from: 2019 }],
    ["startups starting in 2020", { from: 2020 }],
    ["Which ones came after 2021?", { from: 2022 }],
    ["Fintech companies before 2015", { to: 2014 }],
    ["companies up to 2012", { to: 2012 }],
    ["companies founded in 2023", { from: 2023, to: 2023 }],
    ["Which 2024 startups do payroll?", { from: 2024, to: 2024 }],
    ["between 2019 and 2021", { from: 2019, to: 2021 }],
    ["batches 2021–2019", { from: 2019, to: 2021 }],
    ["companies from 2018 to 2020", { from: 2018, to: 2020 }],
    ["in the last 3 years", { from: 2023 }],
    ["over the past two years", { from: 2024 }],
    ["startups that joined this year", { from: 2026, to: 2026 }],
    ["SINCE 2022", { from: 2022 }],
  ])("%s", (q, expected) => {
    expect(p(q)).toEqual(expected);
  });

  it("combines several phrases into the narrowest range", () => {
    expect(p("since 2018 and before 2021")).toEqual({ from: 2018, to: 2020 });
  });

  it("applies nothing for contradictory phrases", () => {
    expect(p("after 2022 but before 2020")).toBeNull();
  });

  it.each([
    "Which companies sell to small businesses?",
    "Which fintech startups raised funding recently?",
    "What are the newest companies?",
    "Which companies raised money in 2023?", // a bare "in" year isn't about the batch
    "since 1999", // before the first YC batch
    "since 2030", // more than a year ahead
    "companies with 2000 customers",
    "Which Fall 2026 B2B companies sell to small businesses?", // the batch filter handles this
  ])("no range: %s", (q) => {
    expect(p(q)).toBeNull();
  });
});

describe("describeYears", () => {
  it("reads naturally for each shape of range", () => {
    expect(describeYears({ from: 2022 })).toBe("2022 onward");
    expect(describeYears({ to: 2014 })).toBe("up to 2014");
    expect(describeYears({ from: 2019, to: 2021 })).toBe("2019–2021");
    expect(describeYears({ from: 2023, to: 2023 })).toBe("2023");
  });
});
