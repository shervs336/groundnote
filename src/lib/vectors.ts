export const EMBED_MODEL = "Xenova/bge-small-en-v1.5";
export const DIMS = 384;

/**
 * Normalizes a vector and stores it as int8 (each component × 127). Cosine similarity of two
 * normalized vectors is their dot product, and int8 keeps the index at a quarter of the size
 * with no measurable loss in ranking (checked in the evals).
 */
export function quantize(v: number[]): Int8Array {
  let norm = 0;
  for (const x of v) norm += x * x;
  norm = Math.sqrt(norm) || 1;
  const out = new Int8Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = Math.max(-127, Math.min(127, Math.round((v[i]! / norm) * 127)));
  return out;
}

export function normalize(v: number[]): Float32Array {
  let norm = 0;
  for (const x of v) norm += x * x;
  norm = Math.sqrt(norm) || 1;
  return Float32Array.from(v, (x) => x / norm);
}

/** Cosine similarity of a normalized query against every int8 row. */
export function scoreAll(query: Float32Array, vectors: Int8Array, dims = DIMS): Float32Array {
  const n = vectors.length / dims;
  const out = new Float32Array(n);
  for (let r = 0; r < n; r++) {
    let dot = 0;
    const base = r * dims;
    for (let i = 0; i < dims; i++) dot += query[i]! * vectors[base + i]!;
    out[r] = dot / 127;
  }
  return out;
}
