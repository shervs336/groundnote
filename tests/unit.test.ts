import { describe, expect, it } from "vitest";
import { chunkPage, pageUrl, slug } from "../scripts/chunk";
import { Bm25, tokenize } from "../src/lib/bm25";
import { allow } from "../src/lib/limits";
import { citations, isAbstention, stripInvalid } from "../src/lib/rag";
import { loadIndex, retrieve } from "../src/lib/search";
import { normalize, quantize, scoreAll } from "../src/lib/vectors";

const PAGE = `---
title: Caching
description: How caching works.
---

Intro paragraph.

## Use cache

The \`use cache\` directive caches a function.

<PagesOnly>
Pages Router only text.
</PagesOnly>

<AppOnly>
App Router text stays.
</AppOnly>

<Image alt="x" srcLight="/a.png" srcDark="/b.png" width="1" height="1" />

\`\`\`tsx filename="app/page.tsx" switcher
export default function Page() {}
\`\`\`

\`\`\`jsx filename="app/page.js" switcher
export default function Page() {}
\`\`\`

### Nested heading

## Not a heading inside code
\`\`\`md
## this is code, not a heading
\`\`\`
`;

describe("chunking", () => {
  const chunks = chunkPage("01-app/01-getting-started/08-caching.mdx", PAGE);
  const all = chunks.map((c) => c.text).join("\n");

  it("maps file paths to nextjs.org URLs", () => {
    expect(pageUrl("01-app/03-api-reference/04-functions/after.mdx")).toBe("https://nextjs.org/docs/app/api-reference/functions/after");
    expect(pageUrl("01-app/02-guides/index.mdx")).toBe("https://nextjs.org/docs/app/guides");
    expect(slug("`use cache` directive!")).toBe("use-cache-directive");
  });
  it("drops Pages Router blocks and images, keeps App Router text", () => {
    expect(all).not.toContain("Pages Router only");
    expect(all).not.toContain("srcLight");
    expect(all).toContain("App Router text stays.");
  });
  it("keeps only the TypeScript half of a code switcher, with its file name", () => {
    expect(all).toContain("```tsx app/page.tsx");
    expect(all).not.toContain("app/page.js");
  });
  it("carries heading paths and anchors, and ignores headings inside code", () => {
    const c = chunks.find((x) => x.text.includes("use cache"))!;
    expect(c.heading).toContain("Caching › Use cache");
    expect(c.url).toBe("https://nextjs.org/docs/app/getting-started/caching#use-cache");
    expect(all).toContain("## this is code, not a heading");
    expect(chunks.some((x) => x.heading.endsWith("this is code, not a heading"))).toBe(false);
  });
  it("puts the page description in the first chunk", () => {
    expect(chunks[0]!.text).toContain("How caching works.");
  });
});

describe("BM25", () => {
  it("splits camelCase identifiers but keeps the whole word", () => {
    expect(tokenize("generateStaticParams()")).toEqual(expect.arrayContaining(["generatestaticparams", "generate", "static", "params"]));
    expect(tokenize("How do I use the router?")).toEqual(["router"]);
  });
  it("ranks exact identifiers first", () => {
    const bm = new Bm25(["revalidatePath purges a route", "revalidateTag purges a tag", "static params"]);
    const s = bm.scores("revalidateTag");
    expect(s.indexOf(Math.max(...s))).toBe(1);
  });
});

describe("vectors", () => {
  it("int8 cosine stays close to float cosine", () => {
    const a = Array.from({ length: 384 }, (_, i) => Math.sin(i));
    const b = Array.from({ length: 384 }, (_, i) => Math.sin(i + 0.3));
    const exact = normalize(a).reduce((s, x, i) => s + x * normalize(b)[i]!, 0);
    const approx = scoreAll(normalize(a), quantize(b))[0]!;
    expect(Math.abs(exact - approx)).toBeLessThan(0.01);
  });
});

describe("citations", () => {
  it("finds valid and invalid citation numbers", () => {
    expect(citations("Use X [1][3]. Also Y [7] and [0].", 4)).toEqual({ valid: [1, 3], invalid: [7, 0] });
  });
  it("removes citations to sources that weren't provided", () => {
    expect(stripInvalid("A [1]. B [9].", 3)).toBe("A [1]. B .");
  });
  it("recognises the abstention sentinel", () => {
    expect(isAbstention("  NOT_IN_DOCS")).toBe(true);
    expect(isAbstention("The docs say NOT_IN_DOCS is…")).toBe(false);
  });
});

describe("the real index", () => {
  it("loads and finds exact API names with keyword search", () => {
    const { chunks } = loadIndex();
    expect(chunks.length).toBeGreaterThan(2000);
    const hits = retrieve("useLinkStatus pending state", null, { mode: "bm25", k: 5 });
    expect(hits[0]!.chunk.page).toContain("use-link-status");
  });
  it("caps chunks per page so one page can't fill the results", () => {
    const hits = retrieve("cacheLife profiles stale revalidate expire", null, { mode: "bm25", k: 20 });
    const counts = new Map<string, number>();
    for (const h of hits) counts.set(h.chunk.page, (counts.get(h.chunk.page) ?? 0) + 1);
    expect(Math.max(...counts.values())).toBeLessThanOrEqual(3);
  });
});

describe("limits", () => {
  it("allows a few questions a minute per visitor", () => {
    const t = Date.UTC(2026, 0, 1);
    const results = Array.from({ length: 8 }, (_, i) => allow("1.2.3.4", t + i * 1000).ok);
    expect(results).toEqual([true, true, true, true, true, true, false, false]);
    expect(allow("1.2.3.4", t + 61_000).ok).toBe(true);
  });
});
