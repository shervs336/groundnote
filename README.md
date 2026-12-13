# Groundnote: ask the Next.js docs

**Live:** https://groundnote-docs.vercel.app · **Evaluation:** [/evals](https://groundnote-docs.vercel.app/evals)

A retrieval-augmented assistant for the Next.js 16 App Router documentation. It finds passages with keyword search and embeddings together, has a model grade them, and answers only from the passages that hold up, citing each claim. When the docs don't cover a question, it says so instead of guessing. A published evaluation of 40 questions shows how well each step works.

![Groundnote](docs/thumbnail@2x.png)

The case study is in [`docs/case-study.md`](docs/case-study.md).

## Screenshots

| Cited answer | Retrieval details | Declining |
|---|---|---|
| ![Answer with citations](docs/screenshots/desktop/02-answer.png) | ![Retrieval details](docs/screenshots/desktop/03-retrieval-details.png) | ![Out-of-scope question declined](docs/screenshots/desktop/04-declined.png) |

| Evaluation | Graded answers | Every question | Dark | Phone |
|---|---|---|---|---|
| ![Evals](docs/screenshots/desktop/05-evals.png) | ![Answer metrics](docs/screenshots/desktop/06-evals-answers.png) | ![Per question](docs/screenshots/desktop/07-evals-questions.png) | ![Dark](docs/screenshots/desktop/09-dark.png) | ![Phone](docs/screenshots/mobile/02-answer.png) |

## Results (40 questions)

| Retrieval (30 answerable) | Right page first | In the top 5 | MRR@10 |
|---|---|---|---|
| Keywords (BM25) | 70% | **97%** | 0.82 |
| Vectors (bge-small) | 80% | 93% | 0.84 |
| Hybrid (RRF) | **80%** | 93% | **0.86** |
| Hybrid + rerank | **80%** | 90% | 0.85 |

| Answers (full pipeline) | |
|---|---|
| Expected facts stated | 94% |
| Fully correct (every fact) | 90% |
| Faithful (no unsupported claim, per judge) | 97% |
| Out-of-scope questions declined | **100%** (10 of 10) |
| Answerable questions wrongly declined | 3% (1 of 30) |
| Citations to a source that wasn't given | 0 |

Each question, its expected facts, the answer and the judge's verdict are on [/evals](https://groundnote-docs.vercel.app/evals) and in [`data/eval-results.json`](data/eval-results.json).

## How it works

1. **Ingest** (`npm run ingest`, offline):
   - The Next.js docs at v16.4.6 (MIT): 305 App Router and architecture pages, cleaned of Pages Router-only blocks, images and duplicate JS code samples.
   - Split at headings into 2,824 chunks. Each carries its heading path and the exact `nextjs.org` URL with an anchor.
2. **Embed:** `bge-small-en-v1.5` (MIT) runs locally through ONNX Runtime. Vectors are normalized and stored as int8: 1 MB for the whole index, with no per-query cost.
3. **Retrieve:**
   - BM25 (camelCase-aware, so `generateStaticParams` matches "static params") and cosine similarity each return their top 40.
   - The lists are fused with Reciprocal Rank Fusion, at most three chunks per page.
4. **Rerank:** one listwise call to `gemini-3.5-flash-lite` grades the top 15 passages from 0 to 3.
5. **Guardrail:** if no passage is graded at least 2, Groundnote declines before generating anything.
6. **Answer:**
   - The top 6 passages go to `gemini-3.5-flash-lite` with strict instructions: only facts from the sources, a citation on every sentence, and the exact reply `NOT_IN_DOCS` if the answer isn't there.
   - The answer streams as NDJSON, sources first. The sentinel is held back so it's never shown.
   - Citations to sources that weren't given are stripped.
7. **Fallbacks:** without an API key the site still searches and shows sources. If the embedding model can't load, it falls back to keyword search.

## Built with

Next.js 16 · AI SDK 7 + Gemini (`gemini-3.5-flash-lite`) · Transformers.js (bge-small-en-v1.5, ONNX) · BM25 + RRF written from scratch · Zod · Vitest · Tailwind CSS v4 · Vercel.

## Decisions worth noting

- **Hybrid beats either half.** Keywords alone have the best recall (97% in the top 5), because exact API names matter in docs. Vectors put the right page first more often. Fusing them gives the best ranking (MRR 0.86).
- **The reranker is a guardrail more than a ranker.** On its own it ranks slightly worse than plain fusion (90% vs 93% in the top 5). But its "nothing here answers this" signal is what makes every out-of-scope question get declined, without spending a generation call.
- **Local embeddings.** The free Gemini tier allows 1,000 embeddings a day and the index needs 2,824. A small open model run in-process removed the quota, the cost and the network hop for every query.
- **The eval found a bug.** In v1 the reranker saw only the first 700 characters of each passage, and the `cacheLife` tables start after character 800. Raising it to 1,400 took the reranked top hit from 73% to 80% and fully correct answers from 87% to 90%.
- **No database.** The corpus is fixed, so the index ships with the app (4.5 MB) and loads in memory. Retrieval itself takes milliseconds.

## Testing

- **14 unit tests:**
  - chunking: URLs, Pages Router removal, code-switcher deduplication, headings inside code
  - BM25 tokenizing and ranking, int8 vs float cosine, citation parsing and stripping
  - per-visitor limits
  - the real index (exact API names found, at most three chunks per page)
- **The evaluation** (`npm run eval`) caches every model call, so an interrupted run resumes. CI runs the retrieval half on every push.
- **16 browser tests:**
  - sample answers with clickable citations, an out-of-scope question declined
  - retrieval details, a live streamed answer
  - the evals page with all 40 questions
  - 360 px layouts, no console errors

## Lighthouse

| | Performance | Accessibility | Best Practices | SEO |
|---|---|---|---|---|
| Desktop (/, /evals) | 100 | 100 | 100 | 100 |
| Mobile (/) | 100 | 100 | 100 | 100 |
| Mobile (/evals, 40-row table) | 93 | 100 | 100 | 100 |

## Run it

```bash
npm install
echo "GOOGLE_GENERATIVE_AI_API_KEY=..." > .env.local   # optional: without it, search still works
npm run dev
npm test
npm run eval                 # full evaluation (about 110 model calls; fits the free tier)
npm run eval -- --retrieval-only
npm run ingest -- path/to/next.js/docs   # rebuild the index
npm run record               # re-record the sample answers
```

**Deploy:** import on Vercel and set `GOOGLE_GENERATIVE_AI_API_KEY`. Nothing else is needed: the index is in the repo. The free AI quota is protected by per-visitor limits and recorded samples.

## Project structure

```
scripts/        chunk (MDX → chunks), ingest, eval, record-samples
src/lib/        bm25, vectors (int8), embedder (bge-small), search (hybrid + RRF), rag (rerank, guardrail, answer), limits
src/app/        / (ask), /evals, /api/ask (NDJSON stream)
data/           chunks.json, vectors.bin, eval-results.json, eval-history.json
evals/          questions.json (40 questions with expected pages and facts)
```

## What I learned

- **Measure before tuning.** I expected the reranker to improve ranking. The eval showed it doesn't, but that it's still worth having for declining.
- **Small details break retrieval.** A preview cut at 700 characters hid the most important table in the docs from the reranker.
- **Free tiers shape architecture.** Embedding quotas pushed the embeddings onto the server's CPU, and judge quotas decided which model grades the answers. The caveats are written down next to the numbers.
- **"I don't know" has to be designed.** A sentinel the model must use, held back from the stream, plus a retrieval-based guardrail, together declined all 10 out-of-scope questions.

_Edit these in your own words before sharing._
