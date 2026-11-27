"use client";

import { useRef, useState } from "react";
import type { AskEvent, SourceOut } from "@/app/api/ask/route";
import sampleQuestions from "@/sample-questions.json";
import { Markdown } from "./markdown";

type Mode = "hybrid" | "bm25" | "vector";
interface Sample {
  question: string;
  events: AskEvent[];
}

interface State {
  question: string;
  sources: SourceOut[];
  answer: string;
  status: "idle" | "searching" | "answering" | "done" | "error";
  abstained: boolean;
  error: string | null;
  timings: Record<string, number> | null;
  ms: number | null;
  answers: boolean;
  reranked: boolean;
  sample: boolean;
}

// Recorded answers (with their full sources) load only when a sample is first used.
let samplesCache: Promise<Sample[]> | undefined;
const loadSamples = () => (samplesCache ??= fetch("/samples.json").then((r) => (r.ok ? (r.json() as Promise<Sample[]>) : [])).catch(() => []));

const EMPTY: State = { question: "", sources: [], answer: "", status: "idle", abstained: false, error: null, timings: null, ms: null, answers: true, reranked: true, sample: false };

export function Ask() {
  const [input, setInput] = useState("");
  const [s, setS] = useState<State>(EMPTY);
  const [mode, setMode] = useState<Mode>("hybrid");
  const [useRerank, setUseRerank] = useState(true);
  const [inspect, setInspect] = useState(false);
  const [active, setActive] = useState<number | null>(null);
  const abort = useRef<AbortController | null>(null);
  const sourceRefs = useRef<Record<number, HTMLLIElement | null>>({});

  const apply = (e: AskEvent, set: typeof setS) => {
    if (e.type === "sources") set((p) => ({ ...p, sources: e.sources, timings: e.timings, status: e.abstain || !e.answers ? p.status : "answering", answers: e.answers, reranked: e.reranked }));
    else if (e.type === "delta") set((p) => ({ ...p, answer: p.answer + e.text, status: "answering" }));
    else if (e.type === "done") set((p) => ({ ...p, answer: e.answer, abstained: e.abstained, status: "done", ms: e.ms }));
    else set((p) => ({ ...p, status: "error", error: e.message }));
  };

  async function ask(question: string) {
    const q = question.trim();
    if (q.length < 8) return;
    abort.current?.abort();
    setActive(null);
    const sample = sampleQuestions.includes(q) && mode === "hybrid" && useRerank ? (await loadSamples()).find((x) => x.question === q) : undefined;
    if (sample) {
      // Recorded answer: plays back instantly and costs nothing.
      setS({ ...EMPTY, question: q, status: "searching", sample: true });
      for (const e of sample.events) apply(e, setS);
      return;
    }
    const ctrl = new AbortController();
    abort.current = ctrl;
    setS({ ...EMPTY, question: q, status: "searching" });
    try {
      const res = await fetch("/api/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: q, mode, rerank: useRerank }), signal: ctrl.signal });
      if (!res.ok || !res.body) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        return setS((p) => ({ ...p, status: "error", error: body.error ?? `Request failed (${res.status}).` }));
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const l of lines) if (l.trim()) apply(JSON.parse(l) as AskEvent, setS);
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") setS((p) => ({ ...p, status: "error", error: "Couldn't reach the server. Check your connection." }));
    }
  }

  const cite = (n: number) => {
    setActive(n);
    sourceRefs.current[n]?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  const busy = s.status === "searching" || s.status === "answering";

  return (
    <div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void ask(input);
        }}
        className="rounded-2xl border border-line bg-surface p-2 shadow-[0_1px_2px_rgba(0,0,0,0.04)] focus-within:border-accent"
      >
        <label htmlFor="q" className="sr-only">
          Your question about Next.js
        </label>
        <div className="flex items-end gap-2">
          <textarea
            id="q"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void ask(input);
              }
            }}
            rows={2}
            maxLength={300}
            placeholder="e.g. How do I revalidate cached data after a form submission?"
            className="min-h-[3.25rem] flex-1 resize-none bg-transparent px-3 py-2 text-[15px] outline-none placeholder:text-muted/70"
          />
          <button type="submit" disabled={busy || input.trim().length < 8} className="mb-1 mr-1 rounded-xl bg-accent px-4 py-2 text-sm font-medium text-accent-ink transition hover:opacity-90 disabled:opacity-40">
            {busy ? "Thinking…" : "Ask"}
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-3 pb-1 pt-2 text-xs text-muted">
          <label className="flex items-center gap-1.5">
            Search
            <select value={mode} onChange={(e) => setMode(e.target.value as Mode)} className="rounded border border-line bg-bg px-1.5 py-0.5 text-xs text-ink">
              <option value="hybrid">Hybrid (BM25 + vectors)</option>
              <option value="bm25">Keywords only (BM25)</option>
              <option value="vector">Vectors only</option>
            </select>
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={useRerank} onChange={(e) => setUseRerank(e.target.checked)} className="accent-[var(--accent)]" />
            Rerank
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={inspect} onChange={(e) => setInspect(e.target.checked)} className="accent-[var(--accent)]" />
            Show retrieval details
          </label>
        </div>
      </form>

      <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Sample questions">
        {sampleQuestions.map((question) => (
          <button
            key={question}
            type="button"
            onClick={() => {
              setInput(question);
              void ask(question);
            }}
            className="rounded-full border border-line px-3 py-1 text-xs text-muted transition hover:border-line-strong hover:text-ink"
          >
            {question}
          </button>
        ))}
      </div>

      {s.status !== "idle" && (
        <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px] [&>*]:min-w-0" aria-live="polite">
          <section aria-label="Answer">
            <h2 className="font-serif text-2xl leading-snug tracking-tight">{s.question}</h2>
            <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-muted">
              {s.sample && <span className="rounded-full bg-surface-2 px-2 py-0.5">recorded answer</span>}
              {s.ms != null && <span className="rounded-full bg-surface-2 px-2 py-0.5 tabular">{(s.ms / 1000).toFixed(1)} s</span>}
              {s.status === "done" && !s.abstained && s.answers && <span className="rounded-full bg-ok-soft px-2 py-0.5 text-ok">answered from {s.sources.length} sources</span>}
              {s.abstained && <span className="rounded-full bg-note-soft px-2 py-0.5 text-note">declined: not in the docs</span>}
            </div>
            {s.status === "searching" && (
              <div className="mt-6 space-y-2" aria-label="Searching">
                <p className="text-sm text-muted">Searching 2,824 passages…</p>
                {[92, 80, 66].map((w) => (
                  <div key={w} className="h-3 animate-pulse rounded bg-surface-2" style={{ width: `${w}%` }} />
                ))}
              </div>
            )}
            {s.error && <p className="mt-6 rounded-xl bg-bad-soft px-4 py-3 text-sm text-bad">{s.error}</p>}
            {!s.answers && s.status === "done" && (
              <p className="mt-6 rounded-xl bg-note-soft px-4 py-3 text-sm text-note">AI answers aren&apos;t switched on for this deployment, so here are the most relevant passages.</p>
            )}
            {(s.answer || s.abstained) && (
              <div className={`prose-answer mt-5 text-[15.5px] leading-7 ${s.status === "answering" ? "caret" : ""}`}>
                {s.abstained ? <p>{s.answer}</p> : <Markdown text={s.answer} onCite={cite} maxCite={s.sources.length} />}
              </div>
            )}
          </section>

          <aside aria-label="Sources">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Sources</h3>
            {s.sources.length === 0 && s.status === "searching" && <div className="mt-3 h-24 animate-pulse rounded-xl bg-surface-2" />}
            <ol className="mt-3 space-y-2">
              {s.sources.map((src) => (
                <li
                  key={src.n}
                  ref={(el) => {
                    sourceRefs.current[src.n] = el;
                  }}
                  className={`rounded-xl border bg-surface p-3 transition ${active === src.n ? "border-note shadow-[0_0_0_3px_var(--note-soft)]" : "border-line"}`}
                >
                  <div className="flex items-start gap-2">
                    <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded bg-note-soft font-mono text-[10.5px] font-semibold text-note">{src.n}</span>
                    <a href={src.url} target="_blank" rel="noreferrer" className="min-w-0 text-[13px] font-medium leading-snug hover:underline">
                      {src.heading.split(" › ").slice(-2).join(" › ")}
                    </a>
                  </div>
                  <details className="mt-1.5 pl-7">
                    <summary className="cursor-pointer text-[11px] text-muted hover:text-ink">{src.url.replace("https://nextjs.org", "")}</summary>
                    <p className="mt-1.5 max-h-48 overflow-auto whitespace-pre-wrap text-[12px] leading-relaxed text-muted">{src.text.slice(0, 900)}</p>
                  </details>
                  {inspect && (
                    <dl className="mt-2 grid grid-cols-4 gap-1 pl-7 text-[10.5px] text-muted">
                      <Stat label="BM25" value={src.bm25Rank ? `#${src.bm25Rank}` : "–"} />
                      <Stat label="Vector" value={src.vectorRank ? `#${src.vectorRank}` : "–"} />
                      <Stat label="RRF" value={src.fused.toFixed(3)} />
                      <Stat label="Grade" value={src.relevance != null ? `${src.relevance}/3` : "–"} />
                    </dl>
                  )}
                </li>
              ))}
            </ol>
            {inspect && s.timings && (
              <p className="mt-3 text-[11px] text-muted tabular">
                embed {s.timings.embed} ms · search {s.timings.search} ms · rerank {s.timings.rerank} ms{s.reranked ? "" : " (off)"}
              </p>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className="font-mono text-ink">{value}</dd>
    </div>
  );
}
