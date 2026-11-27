/**
 * Turns one Next.js docs MDX file into retrieval chunks.
 * - Drops Pages Router-only blocks (this assistant covers the App Router), images and imports.
 * - Keeps the TypeScript half of each TS/JS code switcher, so code isn't indexed twice.
 * - Splits at h2/h3 headings, carrying the heading path and the anchor for the citation link,
 *   and splits long sections at paragraph boundaries without breaking code blocks.
 */

export interface Chunk {
  id: string;
  /** Page URL on nextjs.org, with the section anchor. */
  url: string;
  page: string;
  title: string;
  /** "Page › Section › Subsection" */
  heading: string;
  text: string;
}

const MAX = 1800;
const MIN = 250;

export function pageUrl(relPath: string): string {
  const parts = relPath
    .replace(/\\/g, "/")
    .replace(/\.mdx$/, "")
    .split("/")
    .map((p) => p.replace(/^\d+-/, ""));
  if (parts.at(-1) === "index") parts.pop();
  return `https://nextjs.org/docs/${parts.join("/")}`.replace(/\/$/, "");
}

export const slug = (h: string) =>
  h
    .toLowerCase()
    .replace(/`/g, "")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");

function frontmatter(src: string): { data: Record<string, string>; body: string } {
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { data: {}, body: src };
  const data: Record<string, string> = {};
  for (const line of m[1]!.split(/\r?\n/)) {
    const kv = line.match(/^(\w+):\s*(.+)$/);
    if (kv) data[kv[1]!] = kv[2]!.replace(/^['"]|['"]$/g, "");
  }
  return { data, body: src.slice(m[0].length) };
}

/** Cleans prose (never code): removes JSX that isn't text and unwraps what is. */
function cleanProse(s: string): string {
  return s
    .replace(/<PagesOnly>[\s\S]*?<\/PagesOnly>/g, "")
    .replace(/<\/?AppOnly>/g, "")
    .replace(/^import .*$/gm, "")
    .replace(/<Image[\s\S]*?\/>/g, "")
    .replace(/<Video[\s\S]*?\/>/g, "")
    .replace(/<\/?(FixCardGrid|Card|Cards|Check|Cross)\b[^>]*>/g, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\n{3,}/g, "\n\n");
}

/** Splits the body into prose and code segments, keeping only the TS version of switcher pairs. */
function segments(body: string): { code: boolean; text: string }[] {
  const out: { code: boolean; text: string }[] = [];
  const fence = /```(\w*)([^\n]*)\n([\s\S]*?)```/g;
  let last = 0;
  let prevSwitcherTs = false;
  for (const m of body.matchAll(fence)) {
    out.push({ code: false, text: body.slice(last, m.index) });
    const [, lang = "", meta = "", code = ""] = m;
    const switcher = /\bswitcher\b/.test(meta);
    const isJsTwin = switcher && /^(jsx|js)$/.test(lang) && prevSwitcherTs;
    if (!isJsTwin) {
      const file = meta.match(/filename="([^"]+)"/)?.[1];
      out.push({ code: true, text: `\`\`\`${lang}${file ? ` ${file}` : ""}\n${code.trimEnd()}\n\`\`\`` });
    }
    prevSwitcherTs = switcher && /^(tsx|ts)$/.test(lang);
    last = m.index + m[0].length;
  }
  out.push({ code: false, text: body.slice(last) });
  return out;
}

/** Splits at blank lines, but never inside a code fence. */
function paragraphs(text: string): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  let inCode = false;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("```")) inCode = !inCode;
    if (!inCode && line.trim() === "") {
      if (cur.length) out.push(cur.join("\n"));
      cur = [];
    } else cur.push(line);
  }
  if (cur.length) out.push(cur.join("\n"));
  return out;
}

export function chunkPage(relPath: string, src: string): Chunk[] {
  const { data, body } = frontmatter(src);
  const url = pageUrl(relPath);
  const title = data.title ?? url.split("/").at(-1)!;
  // Rebuild the page as clean markdown first, then split it.
  const md = segments(body)
    .map((s) => (s.code ? s.text : cleanProse(s.text)))
    .join("")
    .trim();
  const intro = data.description ? `${data.description}\n\n` : "";

  const sections: { path: string[]; anchor: string; text: string }[] = [];
  let path: string[] = [];
  let anchor = "";
  let buf: string[] = [];
  let inCode = false;
  const flush = () => {
    const text = buf.join("\n").trim();
    if (text) sections.push({ path: [...path], anchor, text });
    buf = [];
  };
  for (const line of md.split(/\r?\n/)) {
    if (line.startsWith("```")) inCode = !inCode;
    const h = !inCode && line.match(/^(##|###)\s+(.+)$/);
    if (h) {
      flush();
      const name = h[2]!.replace(/`/g, "").trim();
      path = h[1] === "##" ? [name] : [path[0] ?? "", name].filter(Boolean);
      anchor = slug(name);
      continue;
    }
    buf.push(line);
  }
  flush();
  if (sections[0] && sections[0].path.length === 0) sections[0].text = intro + sections[0].text;
  else if (intro) sections.unshift({ path: [], anchor: "", text: intro.trim() });

  // Merge tiny sections into the next one; split long ones at paragraph breaks.
  const merged: typeof sections = [];
  for (const s of sections) {
    const prev = merged.at(-1);
    if (prev && prev.text.length < MIN && prev.path[0] === s.path[0]) {
      prev.text = `${prev.text}\n\n${s.path.length > (prev.path.length || 0) ? `### ${s.path.at(-1)}\n` : ""}${s.text}`;
      continue;
    }
    merged.push({ ...s });
  }

  const chunks: Chunk[] = [];
  for (const s of merged) {
    const parts: string[] = [];
    let cur = "";
    for (const para of paragraphs(s.text)) {
      if (cur && (cur + para).length > MAX) {
        parts.push(cur);
        cur = "";
      }
      cur = cur ? `${cur}\n\n${para}` : para;
    }
    if (cur) parts.push(cur);
    parts.forEach((text, i) => {
      chunks.push({
        id: `${url.replace("https://nextjs.org/docs/", "")}#${s.anchor || "top"}${parts.length > 1 ? `:${i + 1}` : ""}`,
        url: s.anchor ? `${url}#${s.anchor}` : url,
        page: url,
        title,
        heading: [title, ...s.path].join(" › "),
        text,
      });
    });
  }
  return chunks;
}
