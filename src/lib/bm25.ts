/**
 * BM25 over chunk text + heading. Exact terms matter in technical docs (`generateStaticParams`,
 * `revalidatePath`, `use cache`), which is where vector search alone is weakest.
 */
const STOP = new Set(
  "a an and are as at be but by can do does for from how i if in into is it its me my of on or our so that the their then there these this to use used using was we what when where which why will with you your".split(" "),
);

/** Lowercased words; camelCase identifiers also add their parts (`generateStaticParams` → generate, static, params). */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.match(/[A-Za-z0-9_$.-]+/g) ?? []) {
    const word = raw.replace(/^[.-]+|[.-]+$/g, "");
    if (!word) continue;
    const lower = word.toLowerCase();
    if (!STOP.has(lower) && lower.length > 1) out.push(lower);
    const parts = word.split(/(?<=[a-z0-9])(?=[A-Z])|[._-]/).filter((p) => p.length > 1);
    if (parts.length > 1) for (const p of parts) if (!STOP.has(p.toLowerCase())) out.push(p.toLowerCase());
  }
  return out;
}

export class Bm25 {
  private readonly tf: Map<string, number>[] = [];
  private readonly df = new Map<string, number>();
  private readonly len: number[] = [];
  private readonly avg: number;

  constructor(
    docs: string[],
    private readonly k1 = 1.2,
    private readonly b = 0.75,
  ) {
    for (const d of docs) {
      const counts = new Map<string, number>();
      const toks = tokenize(d);
      for (const t of toks) counts.set(t, (counts.get(t) ?? 0) + 1);
      for (const t of counts.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
      this.tf.push(counts);
      this.len.push(toks.length);
    }
    this.avg = this.len.reduce((s, n) => s + n, 0) / Math.max(1, this.len.length);
  }

  scores(query: string): Float32Array {
    const n = this.tf.length;
    const out = new Float32Array(n);
    const terms = [...new Set(tokenize(query))];
    for (const t of terms) {
      const df = this.df.get(t);
      if (!df) continue;
      const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
      for (let i = 0; i < n; i++) {
        const f = this.tf[i]!.get(t);
        if (!f) continue;
        out[i]! += (idf * f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + (this.b * this.len[i]!) / this.avg));
      }
    }
    return out;
  }
}
