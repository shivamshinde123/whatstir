// Usage (issue #86; real models, costs money, reads DATABASE_URL):
//   npm run eval                              score eval/gold.jsonl (retrieval + answers)
//   npm run eval -- --retrieval-only          retrieval only (embedding cost only)
//   npm run eval -- --gold path.jsonl --limit 20
//   npm run eval -- gold 50 [--out eval/gold.synthetic.jsonl]   write 50 synthetic questions
//   npm run eval -- label --question "Which ...?" --criterion "Its customers are ..." --sector b2b [--subcategory 8] [--batch "Fall 2026"]
//       the judge (Claude Sonnet 5.5) checks every company in scope; review its matches before adding them to the gold set
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { MODELS } from "../lib/ai";
import { db } from "../lib/db";
import { generateSyntheticGold, judgeModel, labelScope, parseGold, runEval, summarize } from "../lib/eval";
import { TOP_K } from "../lib/retrieval";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    gold: { type: "string", default: "eval/gold.jsonl" },
    out: { type: "string", default: "eval/gold.synthetic.jsonl" },
    limit: { type: "string" },
    "retrieval-only": { type: "boolean", default: false },
    question: { type: "string" },
    criterion: { type: "string" },
    sector: { type: "string" },
    subcategory: { type: "string" },
    batch: { type: "string" },
  },
});

const sql = db();
try {
  if (positionals[0] === "gold") {
    const n = Number(positionals[1] ?? 50);
    const items = await generateSyntheticGold(sql, n);
    writeFileSync(values.out, items.map((i) => JSON.stringify(i)).join("\n") + "\n");
    console.log(`Wrote ${items.length} synthetic questions to ${values.out}. Review them before relying on the scores.`);
  } else if (positionals[0] === "label") {
    const { question, criterion, sector } = values;
    if (!question || !criterion || !sector) throw new Error("label needs --question, --criterion and --sector.");
    const scope = { sectorId: sector, ...(values.subcategory ? { subcategoryId: Number(values.subcategory) } : {}), ...(values.batch ? { batch: values.batch } : {}) };
    const { total, matches } = await labelScope(sql, { question, scope, criterion });
    console.log(`${judgeModel()} matched ${matches.length} of ${total} companies. Review each, and search for ones it missed:`);
    for (const m of matches) console.log(`  ${m.id}\t${m.name}\t${m.oneLiner ?? ""}\t| ${m.customer ?? ""}`);
    console.log("\nGold line (after review):");
    console.log(JSON.stringify({ question, scope, relevantIds: matches.map((m) => m.id), source: "manual" }));
  } else {
    const gold = parseGold(readFileSync(values.gold, "utf8")).slice(0, values.limit ? Number(values.limit) : undefined);
    const retrievalOnly = values["retrieval-only"];
    const results = await runEval(sql, gold, {
      retrievalOnly,
      onItem: (d, t) => process.stdout.write(`\r${d}/${t}`),
    });
    process.stdout.write("\n");
    const summary = summarize(results);
    console.table(Object.fromEntries(Object.entries(summary).map(([k, v]) => [k, { mean: Number(v.mean.toFixed(3)), n: v.n }])));
    const misses = results.filter((r) => r.recall !== undefined && r.recall < 1);
    if (misses.length) console.log(`Retrieval missed a relevant company on ${misses.length} questions, e.g. "${misses[0].question}"`);

    mkdirSync("eval/runs", { recursive: true });
    const file = `eval/runs/${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
    const config = { gold: values.gold, retrievalOnly, topK: TOP_K, models: { embed: MODELS.embed, answer: retrievalOnly ? null : MODELS.answer, judge: judgeModel() } };
    writeFileSync(file, JSON.stringify({ config, summary, results }, null, 2));
    console.log(`Details: ${file}`);
    if (results.some((r) => r.error)) process.exitCode = 1;
  }
} finally {
  await sql.end();
}
