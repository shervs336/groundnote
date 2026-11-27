import Link from "next/link";
import { ThemeToggle } from "./theme-toggle";

export const GITHUB = "https://github.com/shervs336/groundnote";

export function Logo({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <rect width="64" height="64" rx="14" fill="var(--accent)" />
      <path d="M18 20h20M18 29h28M18 38h16" stroke="var(--accent-ink)" strokeWidth="4" strokeLinecap="round" />
      <text x="44" y="47" fontFamily="Georgia, serif" fontSize="20" fontWeight="700" fill="var(--note)">
        1
      </text>
    </svg>
  );
}

export function Header({ current }: { current?: "ask" | "evals" }) {
  const link = (href: string, label: string, active: boolean) => (
    <Link href={href} aria-current={active ? "page" : undefined} className={`rounded-md px-3 py-1.5 transition ${active ? "bg-surface-2 text-ink" : "text-muted hover:text-ink"}`}>
      {label}
    </Link>
  );
  return (
    <header className="border-b border-line/70">
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
          <Logo className="size-6" />
          Groundnote
        </Link>
        <nav aria-label="Main" className="flex items-center gap-1 text-sm">
          {link("/", "Ask", current === "ask")}
          {link("/evals", "Evals", current === "evals")}
          <a href={GITHUB} className="hidden rounded-md px-3 py-1.5 text-muted transition hover:text-ink sm:block">
            GitHub
          </a>
          <ThemeToggle />
        </nav>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="mt-20 border-t border-line">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-8 text-sm text-muted sm:px-6">
        <p>
          Groundnote · answers from the{" "}
          <a className="underline decoration-line-strong underline-offset-4 hover:text-ink" href="https://github.com/vercel/next.js/tree/v16.4.6/docs">
            Next.js v16.4.6 docs
          </a>{" "}
          (MIT) · not affiliated with Vercel
        </p>
        <div className="flex gap-4">
          <a href={GITHUB} className="transition hover:text-ink">
            GitHub
          </a>
          <a href={`${GITHUB}/blob/main/docs/case-study.md`} className="transition hover:text-ink">
            Case study
          </a>
        </div>
      </div>
    </footer>
  );
}
