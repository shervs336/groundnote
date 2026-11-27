import type { Metadata } from "next";
import { Footer, Header } from "@/components/chrome";
import results from "../../../data/eval-results.json";
import history from "../../../data/eval-history.json";
import questionsFile from "../../../evals/questions.json";

export const metadata: Metadata = {
  title: "Evaluation",
  description: "How well Groundnote retrieves, answers and declines, measured on 40 questions with an LLM judge and published per question.",
};

type Row = {
  id: string;
  question: string;
  unanswerable?: boolean;
  ranks?: Record<string, number | null> | null;
  abstained?: boolean;
  abstained_before_generation?: boolean;
  answer?: string | null;
  citations?: number;
  facts_stated?: number;
  facts_total?: number;
  unsupported_claims?: string[];
};

const CONFIGS = ["bm25", "vector", "hybrid", "hybrid + rerank"] as const;
const LABEL: Record<(typeof CONFIGS)[number], string> = {
  bm25: "Keywords (BM25)",
  vector: "Vectors",
  hybrid: "Hybrid (RRF)",
  "hybrid + rerank": "Hybrid + rerank",
};
const pct = (n: number | null | undefined) => (n == null ? "–" : `${Math.round(n * 100)}%`);

export default function EvalsPage() {
  const retrieval = results.retrieval as Partial<Record<(typeof CONFIGS)[number], { hit_at_1: number; recall_at_5: number; mrr_at_10: number }>>;
  const answers = results.answers as null | Record<string, number>;
  const rows = results.questions as Row[];
  const facts = new Map((questionsFile.questions as { id: string; facts?: string[] }[]).map((q) => [q.id, q.facts ?? []]));
  const configs = CONFIGS.filter((c) => retrieval[c]);

  return (
    <>
      <Header current="evals" />
      <main className="mx-auto max-w-5xl px-4 pt-12 sm:px-6">
        <p className="font-mono text-xs uppercase tracking-[0.14em] text-muted">Evaluation · run {new Date(results.run_at).toISOString().slice(0, 10)}</p>
        <h1 className="mt-3 font-serif text-5xl tracking-tight">How well does it work?</h1>
        <p className="mt-4 max-w-2xl text-[17px] leading-relaxed text-muted">
          {results.counts.answerable} questions written from the docs, each with the pages that answer it and the facts a correct answer must
          contain, plus {results.counts.unanswerable} questions the docs can&apos;t answer. Retrieval is scored automatically; answers are
          graded by a separate, stronger model ({results.models.judge}).
        </p>

        <section className="mt-12" aria-labelledby="retrieval">
          <h2 id="retrieval" className="font-serif text-3xl tracking-tight">
            Retrieval
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-muted">Does the right docs page come back, and how high? Higher is better.</p>
          <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
            {(["recall_at_5", "hit_at_1", "mrr_at_10"] as const).map((m) => (
              <figure key={m} className="rounded-2xl border border-line bg-surface p-5">
                <figcaption className="text-sm font-medium">{{ recall_at_5: "Right page in top 5", hit_at_1: "Right page first", mrr_at_10: "Mean reciprocal rank" }[m]}</figcaption>
                <ul className="mt-4 space-y-2.5">
                  {configs.map((c) => {
                    const v = retrieval[c]![m];
                    const best = Math.max(...configs.map((x) => retrieval[x]![m]));
                    return (
                      <li key={c}>
                        <div className="flex justify-between text-xs">
                          <span className={v === best ? "font-medium" : "text-muted"}>{LABEL[c]}</span>
                          <span className="font-mono tabular">{m === "mrr_at_10" ? v.toFixed(2) : pct(v)}</span>
                        </div>
                        <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                          <div className="h-full rounded-full" style={{ width: `${v * 100}%`, background: v === best ? "var(--accent)" : "var(--line-strong)" }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </figure>
            ))}
          </div>
        </section>

        {answers && (
          <section className="mt-14" aria-labelledby="answers">
            <h2 id="answers" className="font-serif text-3xl tracking-tight">
              Answers
            </h2>
            <p className="mt-2 max-w-2xl text-sm text-muted">The full pipeline: hybrid search, reranking, then {results.models.answer} answering from the top passages.</p>
            <dl className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line bg-line md:grid-cols-4">
              {[
                ["Facts stated", answers.fact_recall, "of the expected facts appear in answers"],
                ["Faithful", answers.faithful_rate, "of answers have no claim the sources don't support"],
                ["Cited", answers.cited_rate, "of answers cite at least one source"],
                ["Declined correctly", answers.correct_abstention_rate, "of out-of-scope questions"],
                ["Fully correct", answers.fully_correct_rate, "of answerable questions, every fact stated"],
                ["Answered", answers.answered_rate, "of answerable questions got an answer"],
                ["Declined wrongly", answers.false_abstention_rate, "of answerable questions (lower is better)"],
                ["Broken citations", answers.invalid_citations, "citations to a source that wasn't given"],
              ].map(([label, v, note]) => (
                <div key={label as string} className="bg-surface p-5">
                  <dt className="text-xs text-muted">{label as string}</dt>
                  <dd className="mt-1 font-serif text-4xl leading-none">{label === "Broken citations" ? String(v) : pct(v as number)}</dd>
                  <dd className="mt-2 text-xs leading-snug text-muted">{note as string}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        <section className="mt-14" aria-labelledby="history">
          <h2 id="history" className="font-serif text-3xl tracking-tight">
            What changed between runs
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-muted">The eval exists to catch problems like this one. Full pipeline, same 40 questions.</p>
          <div className="mt-6 overflow-x-auto rounded-2xl border border-line bg-surface">
            <table className="w-full min-w-[680px] text-sm">
              <thead className="border-b border-line text-left text-xs text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Run</th>
                  <th className="px-2 py-2.5 font-medium">Change</th>
                  <th className="px-2 py-2.5 text-right font-medium">First hit</th>
                  <th className="px-2 py-2.5 text-right font-medium">MRR</th>
                  <th className="px-2 py-2.5 text-right font-medium">Facts stated</th>
                  <th className="px-4 py-2.5 text-right font-medium">Fully correct</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.version} className="border-b border-line/70 align-top last:border-0">
                    <td className="px-4 py-2.5 font-mono text-xs">{h.version}</td>
                    <td className="max-w-md px-2 py-2.5 text-xs leading-relaxed text-muted">{h.change}</td>
                    <td className="px-2 py-2.5 text-right font-mono text-xs tabular">{pct(h.metrics.hit_at_1)}</td>
                    <td className="px-2 py-2.5 text-right font-mono text-xs tabular">{h.metrics.mrr_at_10.toFixed(2)}</td>
                    <td className="px-2 py-2.5 text-right font-mono text-xs tabular">{pct(h.metrics.fact_recall)}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs tabular">{pct(h.metrics.fully_correct_rate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="mt-14 [content-visibility:auto] [contain-intrinsic-size:auto_2400px]" aria-labelledby="per-question">
          <h2 id="per-question" className="font-serif text-3xl tracking-tight">
            Every question
          </h2>
          <p className="mt-2 text-sm text-muted">Rank of the first right page per configuration (– = not in the top 10), and how the answer was graded.</p>
          <div className="mt-6 overflow-x-auto rounded-2xl border border-line bg-surface">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="border-b border-line text-left text-xs text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Question</th>
                  {configs.map((c) => (
                    <th key={c} className="px-2 py-2.5 text-center font-medium">
                      {LABEL[c].replace(" (BM25)", "").replace(" (RRF)", "")}
                    </th>
                  ))}
                  <th className="px-4 py-2.5 font-medium">Answer</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-line/70 align-top last:border-0">
                    <td className="px-4 py-2.5">
                      <details>
                        <summary className="cursor-pointer">
                          {r.unanswerable && <span className="mr-1.5 rounded bg-surface-2 px-1.5 py-0.5 text-[10px] text-muted">out of scope</span>}
                          {r.question}
                        </summary>
                        <div className="mt-2 space-y-2 text-xs text-muted">
                          {(facts.get(r.id) ?? []).length > 0 && (
                            <p>
                              <span className="font-medium text-ink">Expected:</span> {(facts.get(r.id) ?? []).join(" · ")}
                            </p>
                          )}
                          {r.answer && <p className="whitespace-pre-wrap rounded-lg bg-surface-2 p-2 text-ink">{r.answer}</p>}
                          {r.unsupported_claims && r.unsupported_claims.length > 0 && (
                            <p className="text-bad">
                              <span className="font-medium">Unsupported:</span> {r.unsupported_claims.join(" · ")}
                            </p>
                          )}
                        </div>
                      </details>
                    </td>
                    {configs.map((c) => {
                      const v = r.ranks?.[c];
                      return (
                        <td key={c} className="px-2 py-2.5 text-center font-mono text-xs tabular">
                          {r.unanswerable ? "" : v == null ? <span className="text-bad">–</span> : <span className={v === 1 ? "text-ok" : ""}>{v}</span>}
                        </td>
                      );
                    })}
                    <td className="px-4 py-2.5 text-xs">
                      <Outcome r={r} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="mt-14 max-w-3xl" aria-labelledby="method">
          <h2 id="method" className="font-serif text-3xl tracking-tight">
            Method and caveats
          </h2>
          <ul className="mt-4 list-disc space-y-2 pl-5 text-sm leading-relaxed text-muted">
            <li>
              Embeddings: {results.models.embedding} (int8), run locally. Reranker and answers: {results.models.answer}. Judge: {results.models.judge}, at
              temperature 0, with the expected facts and the exact sources the answer saw.
            </li>
            <li>A retrieval hit means any chunk from an expected page. For the reranked list, only passages graded at least 1 of 3 count.</li>
            <li>
              Forty questions is a small set: one question moves a percentage by 2.5–3.3 points. The questions and every graded answer are in the
              repository, so the numbers can be checked and re-run with <code className="font-mono text-[0.9em]">npm run eval</code>.
            </li>
            <li>An LLM judge can be wrong. The per-question table shows its verdicts so they can be checked by hand.</li>
            <li>
              The judge is a different model from the one that answers, but not a bigger one: the free tier allows only 20 requests a day for
              the larger Flash models, and a full run needs 30. The reranker on its own ranks slightly below plain hybrid search (90% vs 93%
              in the top 5); what it adds is the signal that nothing relevant was found, which is why every out-of-scope question is declined.
            </li>
          </ul>
        </section>
      </main>
      <Footer />
    </>
  );
}

function Outcome({ r }: { r: Row }) {
  if (r.unanswerable) return r.abstained ? <Pill tone="ok">declined ✓</Pill> : <Pill tone="bad">answered ✗</Pill>;
  if (r.abstained === undefined) return <span className="text-muted">–</span>;
  if (r.abstained) return <Pill tone="bad">declined ✗</Pill>;
  const full = r.facts_stated === r.facts_total;
  const faithful = (r.unsupported_claims ?? []).length === 0;
  return (
    <span className="flex flex-wrap gap-1">
      <Pill tone={full ? "ok" : "note"}>
        {r.facts_stated}/{r.facts_total} facts
      </Pill>
      <Pill tone={faithful ? "ok" : "bad"}>{faithful ? "faithful" : "unsupported claim"}</Pill>
    </span>
  );
}

function Pill({ tone, children }: { tone: "ok" | "bad" | "note"; children: React.ReactNode }) {
  const cls = tone === "ok" ? "bg-ok-soft text-ok" : tone === "bad" ? "bg-bad-soft text-bad" : "bg-note-soft text-note";
  return <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${cls}`}>{children}</span>;
}
