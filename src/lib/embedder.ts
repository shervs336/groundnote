import { env, pipeline, type FeatureExtractionPipeline } from "@huggingface/transformers";
import { EMBED_MODEL } from "./vectors";

// BGE models expect this instruction in front of queries (not documents).
const QUERY_PREFIX = "Represent this sentence for searching relevant passages: ";

let extractor: Promise<FeatureExtractionPipeline> | undefined;

/**
 * bge-small-en-v1.5 (MIT), quantized to 8 bits, running in-process with ONNX Runtime.
 * No API calls and no per-query cost: the model (about 34 MB) is downloaded once per server
 * instance and cached in /tmp.
 */
function load() {
  if (!extractor) {
    if (process.env.VERCEL) env.cacheDir = "/tmp/transformers-cache";
    extractor = pipeline("feature-extraction", EMBED_MODEL, { dtype: "q8" }) as Promise<FeatureExtractionPipeline>;
  }
  return extractor;
}

export async function embedTexts(texts: string[], kind: "query" | "document"): Promise<number[][]> {
  const run = await load();
  const input = kind === "query" ? texts.map((t) => QUERY_PREFIX + t) : texts;
  const out = await run(input, { pooling: "cls", normalize: true });
  return out.tolist() as number[][];
}
