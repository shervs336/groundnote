# Groundnote: case study

**Role:** Design and development (solo)
**Type:** Retrieval-augmented assistant with a published evaluation
**Stack:** Next.js 16, AI SDK 7, Gemini 3.5 Flash-Lite, Transformers.js (bge-small-en-v1.5), BM25 + RRF, Vitest, Tailwind CSS v4, Vercel
**Links:** [Live](https://groundnote-docs.vercel.app) · [Evaluation](https://groundnote-docs.vercel.app/evals) · [Code](https://github.com/shervs336/groundnote)

![Groundnote](thumbnail@2x.png)

---

## Short version (for a portfolio card)

> An assistant for the Next.js docs that cites every claim and declines what the docs don't cover. Hybrid search (BM25 + local embeddings, fused with RRF), a reranker that doubles as a guardrail, and a 40-question evaluation published per question.
>
> Results: 94% of expected facts stated, 97% of answers faithful to their sources, 10 of 10 out-of-scope questions declined, and no broken citations.

---

## Problem

"Chat with the docs" demos are easy to build and hard to trust. They answer confidently when retrieval missed, cite pages that don't say what they claim, and nobody measures either problem. I wanted an assistant whose reliability is a number anyone can check, and that says "I don't know" when it should.

## Approach

- **Corpus:** the Next.js v16.4.6 App Router docs (MIT), split at headings into 2,824 passages, each linking to its exact section on nextjs.org.
- **Two kinds of search:**
  - BM25 for exact API names, splitting camelCase so `generateStaticParams` matches "static params".
  - Embeddings for meaning.
  - Reciprocal Rank Fusion combines the two without calibrating their scores.
- **A reranker with a second job:** one model call grades the candidates. If nothing is graded "answers it", the pipeline stops and declines before any generation.
- **Strict generation:**
  - Every sentence must cite.
  - A sentinel reply when the sources don't answer, held back from the stream so users never see it.
  - Citations to missing sources are stripped.
- **An evaluation:**
  - 30 answerable questions with their expected pages and facts, plus 10 the docs can't answer.
  - Retrieval is scored automatically for four configurations.
  - Answers are graded by a separate model for facts and faithfulness.

![Answer with citations](screenshots/desktop/02-answer.png)

## Key decisions

| Decision | Why |
|---|---|
| Hybrid retrieval with RRF | Keywords alone found the right page in the top 5 most often (97%), and vectors ranked it first more often (80% vs 70%). Fused, the mean reciprocal rank is best (0.86). |
| Local embeddings (bge-small, int8) | The free embedding quota (1,000 a day) couldn't index 2,824 passages. Running the model in-process removed the quota, the cost and a network call per query. The whole index is 1 MB. |
| Reranker as a guardrail | It doesn't beat fusion at ranking (90% vs 93% top-5), but its "nothing relevant" signal declined all 10 out-of-scope questions with no generation call. |
| No vector database | A fixed corpus fits in memory. Shipping the index with the app means nothing to provision or pay for. |
| Recorded samples + per-visitor limits | The live demo stays inside the free AI quota, and samples play back instantly. |

![Retrieval details](screenshots/desktop/03-retrieval-details.png)

## The evaluation at work

The first full run looked fine overall, but two questions about `cacheLife` profiles got answers missing their timings. The per-question view showed why:
- The right passage was retrieved, but the reranker graded it low.
- It only saw the first 700 characters of each passage, and the table of timings starts after character 800.

Showing it 1,400 characters fixed both questions:

| | First hit (reranked) | Facts stated | Fully correct |
|---|---|---|---|
| v1 | 73% | 89% | 87% |
| v2 | **80%** | **94%** | **90%** |

![Evaluation](screenshots/desktop/05-evals.png)

## Challenges

- **Free-tier limits everywhere.**
  - Embeddings moved on-device.
  - The judge became `gemini-3.1-flash-lite`, because the bigger Flash models allow 20 requests a day and a run needs 30. That caveat is printed next to the numbers.
  - The eval caches every model call, so a quota stop resumes instead of starting over.
- **Shipping ONNX to serverless.** The ONNX runtime package is 288 MB across platforms. Excluding everything except linux-x64 from the function's file trace keeps it under Vercel's limit. If the model can't load, search falls back to keywords instead of failing.
- **One hard miss.** "What does the (..) prefix mean on a folder name?" defeats both keyword and vector search, because the meaning is in the punctuation. It's left in the set, unsolved, rather than patched with a special case.

## Result

- 94% of expected facts stated, 90% fully correct, and 97% of answers with no unsupported claim.
- 100% of out-of-scope questions declined, 3% of answerable ones wrongly declined, and no broken citations.
- Answers start streaming in about 2–5 seconds. Retrieval itself takes milliseconds.
- **Lighthouse:** desktop 100 / 100 / 100 / 100; mobile 100 / 100 / 100 / 100 on the home page and 93 / 100 / 100 / 100 on the evals page.

| Declining | Phone | Dark |
|---|---|---|
| ![Declined](screenshots/desktop/04-declined.png) | ![Phone](screenshots/mobile/02-answer.png) | ![Dark](screenshots/desktop/09-dark.png) |

## What I'd do next

- Follow-up questions, rewriting each into a standalone query before retrieval.
- A larger question set, written by someone else, to reduce my own bias.
- Compare a cross-encoder reranker run locally against the LLM grader.
