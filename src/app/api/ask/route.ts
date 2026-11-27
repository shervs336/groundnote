import { z } from "zod";
import { citations, findSources, answerStream, isAbstention, NOT_FOUND, stripInvalid, type Ranked } from "@/lib/rag";
import { retrieve } from "@/lib/search";
import { embedQuery } from "@/lib/rag";
import { allow } from "@/lib/limits";

export const maxDuration = 60;

const Body = z.object({
  question: z.string().trim().min(8, "Ask a slightly longer question.").max(300, "Keep it under 300 characters."),
  mode: z.enum(["hybrid", "bm25", "vector"]).default("hybrid"),
  rerank: z.boolean().default(true),
});

export type AskEvent =
  | { type: "sources"; sources: SourceOut[]; abstain: boolean; timings: Record<string, number>; reranked: boolean; answers: boolean }
  | { type: "delta"; text: string }
  | { type: "done"; answer: string; abstained: boolean; citations: number[]; invalid: number; ms: number }
  | { type: "error"; message: string };

export interface SourceOut {
  n: number;
  heading: string;
  url: string;
  text: string;
  relevance?: number;
  bm25Rank?: number;
  vectorRank?: number;
  fused: number;
}

const out = (s: Ranked, i: number): SourceOut => ({
  n: i + 1,
  heading: s.chunk.heading,
  url: s.chunk.url,
  text: s.chunk.text,
  relevance: s.relevance,
  bm25Rank: s.bm25Rank,
  vectorRank: s.vectorRank,
  fused: Math.round(s.fused * 10000) / 10000,
});

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid request." }, { status: 400 });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const gate = allow(ip);
  if (!gate.ok) return Response.json({ error: gate.message }, { status: 429, headers: { "Retry-After": String(gate.retryAfter) } });

  const { question, mode, rerank } = parsed.data;
  const answers = !!process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  const started = performance.now();
  const enc = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (e: AskEvent) => controller.enqueue(enc.encode(`${JSON.stringify(e)}\n`));
      try {
        // Without an API key there's no reranker or generator: still show the best sources.
        let found;
        if (answers) found = await findSources(question, { mode, useRerank: rerank, signal: req.signal });
        else {
          const t = performance.now();
          const vector = mode === "bm25" ? null : await embedQuery(question);
          const sources = retrieve(question, vector, { mode }).slice(0, 6);
          found = { sources, abstain: null, timings: { embed: performance.now() - t, search: 0, rerank: 0 } };
        }
        const timings = Object.fromEntries(Object.entries(found.timings).map(([k, v]) => [k, Math.round(v)]));
        send({ type: "sources", sources: found.sources.map(out), abstain: !!found.abstain, timings, reranked: answers && rerank, answers });
        if (!answers) {
          send({ type: "done", answer: "", abstained: false, citations: [], invalid: 0, ms: Math.round(performance.now() - started) });
          return controller.close();
        }
        if (found.abstain) {
          send({ type: "done", answer: NOT_FOUND, abstained: true, citations: [], invalid: 0, ms: Math.round(performance.now() - started) });
          return controller.close();
        }
        const result = answerStream(question, found.sources, req.signal);
        let text = "";
        let held = "";
        for await (const delta of result.textStream) {
          text += delta;
          // Hold back the start until it can't be the NOT_IN_DOCS sentinel, so it's never shown.
          if (text.length < 12) {
            held += delta;
            continue;
          }
          if (isAbstention(text)) continue;
          send({ type: "delta", text: held + delta });
          held = "";
        }
        if (held && !isAbstention(text)) send({ type: "delta", text: held });
        const abstained = isAbstention(text);
        const final = abstained ? NOT_FOUND : stripInvalid(text.trim(), found.sources.length);
        const c = citations(text, found.sources.length);
        send({ type: "done", answer: final, abstained, citations: c.valid, invalid: c.invalid.length, ms: Math.round(performance.now() - started) });
      } catch (e) {
        const msg = String((e as Error)?.message ?? e);
        console.log(JSON.stringify({ level: "error", route: "ask", error: msg.slice(0, 300) }));
        send({ type: "error", message: /429|quota|rate/i.test(msg) ? "The free AI quota is used up for now. Try a sample question, or come back later." : "Something went wrong answering that. Try again." });
      }
      controller.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
}
