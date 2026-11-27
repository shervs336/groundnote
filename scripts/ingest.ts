/**
 * Builds the search index from the Next.js docs (MIT, vercel/next.js at v16.4.6).
 *   npm run ingest -- <path to next.js/docs>
 * Writes data/chunks.json and data/vectors.bin (int8, 384 dims, bge-small-en-v1.5 run locally). Embeddings are cached by
 * content hash in .cache/, so re-running only embeds chunks that changed.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { embedTexts } from "../src/lib/embedder";
import { chunkPage, type Chunk } from "./chunk";
import { DIMS, EMBED_MODEL, quantize } from "../src/lib/vectors";

const docs = process.argv[2];
if (!docs) throw new Error("Pass the path to next.js/docs");
const INCLUDE = ["01-app", "03-architecture", "index.mdx"];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith(".mdx") ? [p] : [];
  });
}

const files = INCLUDE.flatMap((p) => (p.endsWith(".mdx") ? [join(docs, p)] : walk(join(docs, p))));
const chunks: Chunk[] = files.flatMap((f) => chunkPage(relative(docs, f), readFileSync(f, "utf8")));
// Ids must be unique; a page can repeat a heading.
const seen = new Map<string, number>();
for (const c of chunks) {
  const n = seen.get(c.id) ?? 0;
  seen.set(c.id, n + 1);
  if (n) c.id = `${c.id}~${n + 1}`;
}
console.log(`${files.length} pages → ${chunks.length} chunks (avg ${Math.round(chunks.reduce((s, c) => s + c.text.length, 0) / chunks.length)} chars)`);

mkdirSync(".cache", { recursive: true });
const cacheFile = ".cache/embeddings.json";
const cache: Record<string, number[]> = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, "utf8")) : {};
const input = (c: Chunk) => `${c.heading}\n\n${c.text}`;
const hash = (s: string) => createHash("sha256").update(`${EMBED_MODEL}:${DIMS}:${s}`).digest("hex").slice(0, 32);

const todo = chunks.filter((c) => !cache[hash(input(c))]);
console.log(`${todo.length} to embed (${chunks.length - todo.length} cached)`);
for (let i = 0; i < todo.length; i += 32) {
  const batch = todo.slice(i, i + 32);
  const embeddings = await embedTexts(batch.map(input), "document");
  batch.forEach((c, j) => (cache[hash(input(c))] = embeddings[j]!));
  if ((i / 32) % 10 === 0 || i + 32 >= todo.length) {
    writeFileSync(cacheFile, JSON.stringify(cache));
    console.log(`  embedded ${Math.min(i + 32, todo.length)}/${todo.length}`);
  }
}

mkdirSync("data", { recursive: true });
const vectors = new Int8Array(chunks.length * DIMS);
chunks.forEach((c, i) => vectors.set(quantize(cache[hash(input(c))]!), i * DIMS));
writeFileSync("data/vectors.bin", vectors);
writeFileSync("data/chunks.json", JSON.stringify({ source: "vercel/next.js@v16.4.6 docs (MIT)", model: EMBED_MODEL, dims: DIMS, chunks }));
console.log(`Wrote data/chunks.json and data/vectors.bin (${(vectors.byteLength / 1024 / 1024).toFixed(1)} MB)`);
