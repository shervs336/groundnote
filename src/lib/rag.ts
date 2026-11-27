import { google } from "@ai-sdk/google";
import { generateText, Output, streamText } from "ai";
import { z } from "zod";
import { retrieve, type Candidate, type Mode } from "./search";
import { embedTexts } from "./embedder";

export const ANSWER_MODEL = process.env.GROUNDNOTE_MODEL || "gemini-3.5-flash-lite";
export const RERANK_MODEL = process.env.GROUNDNOTE_RERANK_MODEL || "gemini-3.5-flash-lite";

/** Characters of each passage the reranker sees. 700 cut off tables near the end of a chunk (eval v1). */
const RERANK_PREVIEW = 1400;

/** How many sources the answer sees. */
const CONTEXT = 6;

export async function embedQuery(q: string): Promise<number[]> {
  return (await embedTexts([q], "query"))[0]!;
}

const RerankSchema = z.object({
  judgments: z
    .array(z.object({ id: z.number().int(), relevance: z.number().int().min(0).max(3) }))
    .describe("One entry per passage that is at least somewhat relevant."),
});

export interface Ranked extends Candidate {
  /** 0 = unrelated … 3 = directly answers the question. Absent when reranking is off. */
  relevance?: number;
}

/**
 * Listwise reranking: one call grades every candidate 0–3 for the question. Cheaper than a
 * call per passage, and it lets the model compare passages with each other.
 */
export async function rerank(question: string, candidates: Candidate[], signal?: AbortSignal): Promise<Ranked[]> {
  const list = candidates.slice(0, 15);
  const passages = list.map((c, i) => `[${i}] ${c.chunk.heading}\n${c.chunk.text.slice(0, RERANK_PREVIEW)}`).join("\n\n---\n\n");
  const { output } = await generateText({
    model: google(RERANK_MODEL),
    output: Output.object({ schema: RerankSchema }),
    temperature: 0,
    abortSignal: signal,
    system:
      "You grade documentation passages for a search engine. For the question, grade each passage: 3 = directly answers it, 2 = contains part of the answer, 1 = same topic but doesn't answer, 0 = unrelated. Judge only what the passage says. Omit passages graded 0.",
    prompt: `Question: ${question}\n\nPassages:\n\n${passages}`,
  });
  const grade = new Map(output.judgments.map((j) => [j.id, j.relevance]));
  return list
    .map((c, i) => ({ ...c, relevance: grade.get(i) ?? 0 }))
    .sort((a, b) => b.relevance - a.relevance || b.fused - a.fused);
}

export interface Retrieval {
  sources: Ranked[];
  /** Why the assistant won't answer, when the sources don't support one. */
  abstain: string | null;
  timings: { embed: number; search: number; rerank: number };
}

export const NOT_FOUND =
  "I couldn't find this in the Next.js App Router docs, so I won't guess. Try rephrasing with the feature's name, or check the docs search.";

export async function findSources(question: string, { mode = "hybrid" as Mode, useRerank = true, signal }: { mode?: Mode; useRerank?: boolean; signal?: AbortSignal } = {}): Promise<Retrieval> {
  let t = performance.now();
  // If the embedding model can't load (a cold start without network, say), keep working on keywords.
  let vector: number[] | null = null;
  if (mode !== "bm25") {
    try {
      vector = await embedQuery(question);
    } catch (e) {
      console.log(JSON.stringify({ level: "warn", where: "embed", error: String(e).slice(0, 200) }));
      mode = "bm25";
    }
  }
  const embedMs = performance.now() - t;
  t = performance.now();
  const candidates = retrieve(question, vector, { mode });
  const searchMs = performance.now() - t;
  t = performance.now();
  let sources: Ranked[] = candidates;
  let abstain: string | null = candidates.length ? null : NOT_FOUND;
  if (useRerank && candidates.length) {
    sources = await rerank(question, candidates, signal);
    // Guardrail: if nothing even partly answers the question, don't ask the model to try.
    if (!sources.some((s) => (s.relevance ?? 0) >= 2)) abstain = NOT_FOUND;
    sources = sources.filter((s) => (s.relevance ?? 0) >= 1);
  }
  return { sources: sources.slice(0, CONTEXT), abstain, timings: { embed: embedMs, search: searchMs, rerank: performance.now() - t } };
}

export function systemPrompt() {
  return `You answer questions about the Next.js App Router (version 16) using only the numbered documentation sources provided.

Rules:
- Use only facts stated in the sources. Don't add knowledge of your own, even if you're confident.
- Cite every factual sentence with the source numbers in square brackets, like [1] or [2][3]. Only cite sources that support the sentence.
- If the sources don't contain the answer, reply with exactly: NOT_IN_DOCS
- If they answer only part of the question, answer that part and say what the docs don't cover.
- Be concise: lead with the direct answer in one or two sentences, then details. Use short code examples only when they appear in or follow directly from the sources, and keep their file names.
- Write in plain Markdown. No preamble like "According to the sources".`;
}

export function sourcesBlock(sources: Ranked[]) {
  return sources.map((s, i) => `[${i + 1}] ${s.chunk.heading} (${s.chunk.url})\n${s.chunk.text}`).join("\n\n=====\n\n");
}

export function answerStream(question: string, sources: Ranked[], signal?: AbortSignal) {
  return streamText({
    model: google(ANSWER_MODEL),
    system: systemPrompt(),
    prompt: `Sources:\n\n${sourcesBlock(sources)}\n\n=====\n\nQuestion: ${question}`,
    temperature: 0.1,
    abortSignal: signal,
  });
}

/** Citation numbers in an answer, and any that point at a source that wasn't provided. */
export function citations(answer: string, sourceCount: number) {
  const used = [...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
  const valid = [...new Set(used.filter((n) => n >= 1 && n <= sourceCount))].sort((a, b) => a - b);
  const invalid = [...new Set(used.filter((n) => n < 1 || n > sourceCount))];
  return { valid, invalid };
}

/** Removes citations to sources that don't exist, so a link never points nowhere. */
export const stripInvalid = (answer: string, sourceCount: number) =>
  answer.replace(/\[(\d+)\]/g, (m, n) => (Number(n) >= 1 && Number(n) <= sourceCount ? m : ""));

export const isAbstention = (answer: string) => answer.trim().startsWith("NOT_IN_DOCS");
