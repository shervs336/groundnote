import { Fragment, type ReactNode } from "react";

/**
 * A small Markdown renderer for answers: paragraphs, lists, fenced code, inline code, bold,
 * links and citation markers. No HTML is ever injected, so model output can't run script.
 */
export function Markdown({ text, onCite, maxCite }: { text: string; onCite: (n: number) => void; maxCite: number }) {
  const blocks: ReactNode[] = [];
  const lines = text.split(/\r?\n/);
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.startsWith("```")) {
      const lang = line.slice(3).trim();
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.startsWith("```")) code.push(lines[i++]!);
      i++;
      blocks.push(
        <div key={key++} className="overflow-hidden rounded-lg border border-line bg-code-bg text-code-ink">
          {lang && <div className="border-b border-white/10 px-3 py-1 font-mono text-[11px] text-white/50">{lang}</div>}
          <pre className="overflow-x-auto p-3 font-mono text-[12.5px] leading-relaxed">{code.join("\n")}</pre>
        </div>,
      );
      continue;
    }
    if (/^\s*[-*]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items: string[] = [];
      while (i < lines.length && (/^\s*[-*]\s+/.test(lines[i]!) || /^\s*\d+\.\s+/.test(lines[i]!))) items.push(lines[i++]!.replace(/^\s*([-*]|\d+\.)\s+/, ""));
      const List = ordered ? "ol" : "ul";
      blocks.push(
        <List key={key++}>
          {items.map((it, j) => (
            <li key={j}>{inline(it, onCite, maxCite)}</li>
          ))}
        </List>,
      );
      continue;
    }
    if (/^#{1,4}\s/.test(line)) {
      blocks.push(
        <p key={key++} className="font-semibold">
          {inline(line.replace(/^#+\s/, ""), onCite, maxCite)}
        </p>,
      );
      i++;
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !lines[i]!.startsWith("```") && !/^\s*([-*]|\d+\.)\s+/.test(lines[i]!) && !/^#{1,4}\s/.test(lines[i]!)) para.push(lines[i++]!);
    blocks.push(<p key={key++}>{inline(para.join(" "), onCite, maxCite)}</p>);
  }
  return <>{blocks}</>;
}

const INLINE = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\[(\d+)\])|(\[([^\]]+)\]\((https?:\/\/[^)\s]+|\/[^)\s]*)\))/g;

function inline(text: string, onCite: (n: number) => void, maxCite: number): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let k = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push(<Fragment key={k++}>{text.slice(last, m.index)}</Fragment>);
    if (m[1]) out.push(<code key={k++}>{m[1].slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={k++}>{m[2].slice(2, -2)}</strong>);
    else if (m[4]) {
      const n = Number(m[4]);
      if (n >= 1 && n <= maxCite)
        out.push(
          <button
            key={k++}
            type="button"
            onClick={() => onCite(n)}
            aria-label={`Source ${n}`}
            className="mx-px inline-grid h-[1.15rem] min-w-[1.15rem] -translate-y-px place-items-center leading-none rounded bg-note-soft px-1 align-middle font-mono text-[10.5px] font-semibold text-note transition hover:bg-note hover:text-surface"
          >
            {n}
          </button>,
        );
    } else if (m[6]) {
      const href = m[7]!.startsWith("/") ? `https://nextjs.org${m[7]}` : m[7]!;
      out.push(
        <a key={k++} href={href} target="_blank" rel="noreferrer">
          {m[6]}
        </a>,
      );
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(<Fragment key={k++}>{text.slice(last)}</Fragment>);
  return out;
}
