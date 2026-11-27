/**
 * Evaluation: retrieval for four configurations, then the full pipeline's answers.
 *   npm run eval              (needs GOOGLE_GENERATIVE_AI_API_KEY in .env.local)
 *   npm run eval -- --retrieval-only
 * Writes data/eval-results.json, which the /evals page renders.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { google } from "@ai-sdk/google";
import { generateText, Output } from "ai";
import { z } from "zod";
import questionsFile from "../evals/questions.json" with { type: "json" };
import { ANSWER_MODEL, answerStream, citations, embedQuery, isAbstention, NOT_FOUND, rerank, RERANK_MODEL, type Ranked } from "../src/lib/rag";
import { retrieve, type Candidate } from "../src/lib/search";
import { EMBED_MODEL } from "../src/lib/vectors";

try {
  process.loadEnvFile(".env.local");
} catch {}

const JUDGE_MODEL = process.env.GROUNDNOTE_JUDGE_MODEL || "gemini-3.1-flash-lite";
const retrievalOnly = process.argv.includes("--retrieval-only");

interface Q {
  id: string;
  q: string;
  pages?: string[];
  facts?: string[];
  unanswerable?: boolean;
}
const questions = questionsFile.questions as Q[];
const answerable = questions.filter((q) => !q.unanswerable);

/** Retries rate-limited calls, waiting as long as the API asks (up to two minutes). */
async function withRetry<T>(fn: () => Promise<T>, label: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const msg = String((e as Error).message ?? e);
      const retryable = /429|quota|rate|503|overloaded|UNAVAILABLE|high demand|Failed after/i.test(msg);
      if (!retryable || attempt >= 6) throw e;
      const asked = Number(msg.match(/retry in ([\d.]+)s/i)?.[1] ?? msg.match(/"retryDelay":\s*"(\d+)s"/)?.[1] ?? 0);
      const wait = Math.min(120, Math.max(asked, 10 * (attempt + 1)));
      console.log(`    ${label}: rate limited, waiting ${wait}s`);
      await new Promise((r) => setTimeout(r, wait * 1000));
    }
  }
}

// Model calls are cached by input, so an interrupted run resumes where it stopped.
const CACHE = ".cache/eval-calls.json";
const callCache: Record<string, unknown> = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, "utf8")) : {};
async function cached<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const k = createHash("sha256").update(key).digest("hex").slice(0, 24);
  if (k in callCache) return callCache[k] as T;
  const v = await fn();
  callCache[k] = v;
  mkdirSync(".cache", { recursive: true });
  writeFileSync(CACHE, JSON.stringify(callCache));
  return v;
}

const pageOf = (url: string) => url.replace("https://nextjs.org/docs/", "").split("#")[0]!;
const firstHit = (list: Candidate[], pages: string[]) => {
  const i = list.findIndex((c) => pages.includes(pageOf(c.chunk.url)));
  return i === -1 ? null : i + 1;
};

// ---------- Retrieval ----------
const configs = ["bm25", "vector", "hybrid", "hybrid + rerank"] as const;
type Config = (typeof configs)[number];
const ranks: Record<string, Partial<Record<Config, number | null>>> = {};
const reranked = new Map<string, Ranked[]>();
const vectors = new Map<string, number[]>();

console.log(`Retrieval: ${answerable.length} answerable questions`);
for (const q of questions) vectors.set(q.id, await embedQuery(q.q));
for (const q of answerable) {
  const v = vectors.get(q.id)!;
  ranks[q.id] = {
    bm25: firstHit(retrieve(q.q, null, { mode: "bm25", k: 10 }), q.pages!),
    vector: firstHit(retrieve(q.q, v, { mode: "vector", k: 10 }), q.pages!),
    hybrid: firstHit(retrieve(q.q, v, { mode: "hybrid", k: 10 }), q.pages!),
  };
}
if (!retrievalOnly) {
  for (const q of questions) {
    const candidates = retrieve(q.q, vectors.get(q.id)!, { mode: "hybrid" });
    const grades = await cached(`rerank-v2|${RERANK_MODEL}|${q.q}|${candidates.map((c) => c.chunk.id).join(",")}`, async () =>
      (await withRetry(() => rerank(q.q, candidates), `rerank ${q.id}`)).map((c) => [c.chunk.id, c.relevance ?? 0] as const),
    );
    const byId = new Map(candidates.map((c) => [c.chunk.id, c]));
    const list: Ranked[] = grades.map(([id, relevance]) => ({ ...byId.get(id)!, relevance }));
    reranked.set(q.id, list);
    if (!q.unanswerable) ranks[q.id]!["hybrid + rerank"] = firstHit(list.filter((c) => (c.relevance ?? 0) >= 1), q.pages!);
    process.stdout.write(".");
  }
  console.log();
}

const metrics = (cfg: Config) => {
  const rs = answerable.map((q) => ranks[q.id]![cfg]).filter((r) => r !== undefined);
  if (!rs.length) return null;
  return {
    hit_at_1: rs.filter((r) => r === 1).length / rs.length,
    recall_at_5: rs.filter((r) => r != null && r <= 5).length / rs.length,
    mrr_at_10: rs.reduce<number>((s, r) => s + (r != null && r <= 10 ? 1 / r : 0), 0) / rs.length,
  };
};
const retrieval = Object.fromEntries(configs.map((c) => [c, metrics(c)]).filter(([, m]) => m));
console.table(retrieval);

// ---------- Answers ----------
const Judge = z.object({
  facts: z.array(z.object({ fact: z.string(), stated: z.boolean().describe("Does the ANSWER state this fact (in any wording)?") })),
  unsupported_claims: z.array(z.string()).describe("Sentences or claims in the ANSWER that the SOURCES don't support. Empty if all are supported."),
});

const perQuestion: Record<string, unknown>[] = [];
if (!retrievalOnly) {
  console.log("Answers");
  for (const q of questions) {
    const list = reranked.get(q.id)!;
    const abstainEarly = !list.some((c) => (c.relevance ?? 0) >= 2);
    const sources = list.filter((c) => (c.relevance ?? 0) >= 1).slice(0, 6);
    let answer = NOT_FOUND;
    let abstained = true;
    if (!abstainEarly) {
      answer = await cached(`answer|${ANSWER_MODEL}|${q.q}|${sources.map((x) => x.chunk.id).join(",")}`, () =>
        withRetry(async () => (await answerStream(q.q, sources).text).trim(), `answer ${q.id}`),
      );
      abstained = isAbstention(answer);
    }
    const cites = citations(answer, sources.length);
    const row: Record<string, unknown> = {
      id: q.id,
      question: q.q,
      unanswerable: !!q.unanswerable,
      ranks: ranks[q.id] ?? null,
      abstained,
      abstained_before_generation: abstainEarly,
      answer: abstained ? null : answer,
      citations: cites.valid.length,
      invalid_citations: cites.invalid.length,
      sources: sources.map((s) => s.chunk.heading),
    };
    if (!q.unanswerable && !abstained) {
      const output = await cached(`judge|${JUDGE_MODEL}|${q.q}|${answer}`, async () => (await withRetry(
        () =>
          generateText({
            model: google(JUDGE_MODEL),
            output: Output.object({ schema: Judge }),
            temperature: 0,
            system:
              "You are a strict evaluator of a documentation assistant. Check (1) which expected facts the ANSWER states, and (2) which claims in the ANSWER are not supported by the SOURCES. Ignore citation markers like [1]. Code examples count as supported if the sources show the same API usage.",
            prompt: `QUESTION: ${q.q}\n\nEXPECTED FACTS:\n${q.facts!.map((f) => `- ${f}`).join("\n")}\n\nANSWER:\n${answer}\n\nSOURCES:\n${sources.map((s, i) => `[${i + 1}] ${s.chunk.heading}\n${s.chunk.text}`).join("\n\n")}`,
          }),
        `judge ${q.id}`,
      )).output);
      row.facts_stated = output.facts.filter((f) => f.stated).length;
      row.facts_total = q.facts!.length;
      row.unsupported_claims = output.unsupported_claims;
    }
    perQuestion.push(row);
    process.stdout.write(abstained ? (q.unanswerable ? "✓" : "∅") : q.unanswerable ? "✗" : ".");
  }
  console.log();
}

const answered = perQuestion.filter((r) => !r.unanswerable && !r.abstained);
const unans = perQuestion.filter((r) => r.unanswerable);
const answers = retrievalOnly
  ? null
  : {
      answered_rate: answered.length / answerable.length,
      fact_recall: answered.reduce((s, r) => s + (r.facts_stated as number), 0) / Math.max(1, answered.reduce((s, r) => s + (r.facts_total as number), 0)),
      fully_correct_rate: answered.filter((r) => r.facts_stated === r.facts_total).length / answerable.length,
      faithful_rate: answered.filter((r) => (r.unsupported_claims as string[]).length === 0).length / Math.max(1, answered.length),
      cited_rate: answered.filter((r) => (r.citations as number) > 0).length / Math.max(1, answered.length),
      invalid_citations: perQuestion.reduce((s, r) => s + (r.invalid_citations as number), 0),
      correct_abstention_rate: unans.filter((r) => r.abstained).length / unans.length,
      false_abstention_rate: perQuestion.filter((r) => !r.unanswerable && r.abstained).length / answerable.length,
    };
if (answers) console.table(answers);

writeFileSync(
  "data/eval-results.json",
  JSON.stringify(
    {
      run_at: new Date().toISOString(),
      corpus: "Next.js v16.4.6 App Router docs",
      models: { embedding: EMBED_MODEL, rerank: RERANK_MODEL, answer: ANSWER_MODEL, judge: JUDGE_MODEL },
      counts: { answerable: answerable.length, unanswerable: questions.length - answerable.length },
      retrieval,
      answers,
      questions: perQuestion.length ? perQuestion : answerable.map((q) => ({ id: q.id, question: q.q, ranks: ranks[q.id] })),
    },
    null,
    2,
  ) + "\n",
);
console.log("Wrote data/eval-results.json");
