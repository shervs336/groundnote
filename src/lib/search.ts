import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Bm25 } from "./bm25";
import { DIMS, normalize, scoreAll } from "./vectors";

export interface Chunk {
  id: string;
  url: string;
  page: string;
  title: string;
  heading: string;
  text: string;
}

export interface Candidate {
  chunk: Chunk;
  /** 1-based ranks in each list (absent = not in that list's top). */
  bm25Rank?: number;
  vectorRank?: number;
  vectorScore?: number;
  fused: number;
}

export type Mode = "bm25" | "vector" | "hybrid";

interface Index {
  chunks: Chunk[];
  vectors: Int8Array;
  bm25: Bm25;
}

let index: Index | undefined;

/** Loads the prebuilt index once per server instance (about 3 MB). */
export function loadIndex(dir = join(process.cwd(), "data")): Index {
  if (index) return index;
  const { chunks } = JSON.parse(readFileSync(join(dir, "chunks.json"), "utf8")) as { chunks: Chunk[] };
  const buf = readFileSync(join(dir, "vectors.bin"));
  const vectors = new Int8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  if (vectors.length !== chunks.length * DIMS) throw new Error("Index is out of date: run npm run ingest");
  index = { chunks, vectors, bm25: new Bm25(chunks.map((c) => `${c.heading} ${c.heading} ${c.text}`)) };
  return index;
}

const topK = (scores: Float32Array, k: number) =>
  Array.from(scores, (s, i) => [i, s] as const)
    .filter(([, s]) => s > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, k);

/** Reciprocal Rank Fusion constant: dampens the difference between rank 1 and rank 2. */
const RRF_K = 60;

/**
 * Retrieves candidates. `hybrid` fuses BM25 and vector rankings with Reciprocal Rank Fusion,
 * which needs no score calibration between the two, then keeps at most `perPage` chunks from
 * one page so a single long page can't crowd out the rest.
 */
export function retrieve(query: string, queryVector: number[] | null, { mode = "hybrid" as Mode, k = 20, depth = 40, perPage = 3 } = {}): Candidate[] {
  const { chunks, vectors, bm25 } = loadIndex();
  const lists: { kind: "bm25" | "vector"; hits: (readonly [number, number])[] }[] = [];
  if (mode !== "vector") lists.push({ kind: "bm25", hits: topK(bm25.scores(query), depth) });
  if (mode !== "bm25") {
    if (!queryVector) throw new Error("vector search needs a query embedding");
    lists.push({ kind: "vector", hits: topK(scoreAll(normalize(queryVector), vectors), depth) });
  }
  const byId = new Map<number, Candidate>();
  for (const { kind, hits } of lists) {
    hits.forEach(([i, s], r) => {
      const c = byId.get(i) ?? { chunk: chunks[i]!, fused: 0 };
      c.fused += 1 / (RRF_K + r + 1);
      if (kind === "bm25") c.bm25Rank = r + 1;
      else {
        c.vectorRank = r + 1;
        c.vectorScore = s;
      }
      byId.set(i, c);
    });
  }
  const perPageCount = new Map<string, number>();
  const out: Candidate[] = [];
  for (const c of [...byId.values()].sort((a, b) => b.fused - a.fused)) {
    const n = perPageCount.get(c.chunk.page) ?? 0;
    if (n >= perPage) continue;
    perPageCount.set(c.chunk.page, n + 1);
    out.push(c);
    if (out.length >= k) break;
  }
  return out;
}
