/**
 * Records a few answers through the real pipeline into public/samples.json, so the sample
 * questions play back instantly and cost nothing.  npm run record
 */
import { writeFileSync } from "node:fs";
import type { AskEvent } from "../src/app/api/ask/route";
import { answerStream, citations, findSources, isAbstention, NOT_FOUND, stripInvalid } from "../src/lib/rag";

try {
  process.loadEnvFile(".env.local");
} catch {}

const QUESTIONS = [
  "What's the difference between updateTag and revalidateTag?",
  "How do I build a small self-contained server for a Docker image?",
  "What happened to Middleware in Next.js 16?",
  "How can I show a loading hint on a link while its navigation is in progress?",
  "How much does a Vercel Pro plan cost per month?",
];

const out: { question: string; events: AskEvent[] }[] = [];
for (const question of QUESTIONS) {
  for (let attempt = 0; ; attempt++) {
    try {
      const t = performance.now();
      const found = await findSources(question);
      const events: AskEvent[] = [
        {
          type: "sources",
          sources: found.sources.map((s, i) => ({
            n: i + 1,
            heading: s.chunk.heading,
            url: s.chunk.url,
            text: s.chunk.text,
            relevance: s.relevance,
            bm25Rank: s.bm25Rank,
            vectorRank: s.vectorRank,
            fused: Math.round(s.fused * 10000) / 10000,
          })),
          abstain: !!found.abstain,
          timings: Object.fromEntries(Object.entries(found.timings).map(([k, v]) => [k, Math.round(v)])),
          reranked: true,
          answers: true,
        },
      ];
      if (found.abstain) events.push({ type: "done", answer: NOT_FOUND, abstained: true, citations: [], invalid: 0, ms: Math.round(performance.now() - t) });
      else {
        const text = (await answerStream(question, found.sources).text).trim();
        const abstained = isAbstention(text);
        const c = citations(text, found.sources.length);
        events.push({ type: "done", answer: abstained ? NOT_FOUND : stripInvalid(text, found.sources.length), abstained, citations: c.valid, invalid: c.invalid.length, ms: Math.round(performance.now() - t) });
      }
      out.push({ question, events });
      console.log(`✓ ${question}`);
      break;
    } catch (e) {
      if (attempt >= 5) throw e;
      console.log(`  retrying (${String((e as Error).message).slice(0, 80)})`);
      await new Promise((r) => setTimeout(r, 20_000 * (attempt + 1)));
    }
  }
}
writeFileSync("src/samples.json", JSON.stringify(out, null, 2) + "\n");
console.log("Wrote src/samples.json");
