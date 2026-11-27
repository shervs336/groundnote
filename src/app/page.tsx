import Link from "next/link";
import { Ask } from "@/components/ask";
import { Footer, Header } from "@/components/chrome";
import results from "../../data/eval-results.json";

const pct = (n: number | undefined | null) => (n == null ? "–" : `${Math.round(n * 100)}%`);

export default function Home() {
  const hybrid = results.retrieval["hybrid + rerank" as keyof typeof results.retrieval] ?? results.retrieval.hybrid;
  const a = results.answers as null | Record<string, number>;
  return (
    <>
      <Header current="ask" />
      <main className="mx-auto max-w-5xl px-4 pt-12 sm:px-6 sm:pt-16">
        <p className="font-mono text-xs uppercase tracking-[0.14em] text-muted">Retrieval-augmented · Next.js 16 App Router docs</p>
        <h1 className="mt-4 max-w-3xl font-serif text-[2.6rem] leading-[1.05] tracking-tight sm:text-[3.4rem]">
          Ask the Next.js docs. <em className="text-accent">Every answer cites its source</em>, or says it doesn&apos;t know.
        </h1>
        <p className="mt-5 max-w-2xl text-[17px] leading-relaxed text-muted">
          Groundnote searches 2,824 passages with keywords and meaning together, has a model grade what it found, and answers only from the
          passages that hold up.
        </p>
        <div className="mt-6 flex flex-wrap items-end gap-x-8 gap-y-3 text-sm">
        <dl className="flex flex-wrap gap-x-8 gap-y-3">
          <Metric label="right page in the top 5" value={pct(hybrid?.recall_at_5)} />
          {a && <Metric label="answers with no unsupported claims" value={pct(a.faithful_rate)} />}
          {a && <Metric label="out-of-scope questions declined" value={pct(a.correct_abstention_rate)} />}
        </dl>
          <Link href="/evals" className="text-sm text-accent underline decoration-accent/40 underline-offset-4 hover:decoration-accent">
            See the evaluation →
          </Link>
        </div>
        <div className="mt-10">
          <Ask />
        </div>
      </main>
      <Footer />
    </>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col-reverse">
      <dt className="mt-1 text-xs text-muted">{label}</dt>
      <dd className="font-serif text-3xl leading-none">{value}</dd>
    </div>
  );
}
