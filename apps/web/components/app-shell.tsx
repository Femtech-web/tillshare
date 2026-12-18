"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { api, pilotBrands, type PilotBrand } from "@/lib/api";
import { Wordmark } from "./brand-mark";

export interface ShellSection {
  id: string;
  label: string;
}

export function AppShell({
  title,
  kicker,
  actions,
  sections,
  children,
}: {
  title: string;
  kicker: string;
  actions?: React.ReactNode;
  sections: ShellSection[];
  children: React.ReactNode;
}) {
  const path = usePathname();
  const [pilots, setPilots] = useState<PilotBrand[]>([]);
  const [net, setNet] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setPilots(pilotBrands());
    api<{ ok: boolean }>("/api/health")
      .then((r) => setNet(r.ok))
      .catch(() => setNet(false));
  }, []);

  const workspaces = [
    { href: "/store", label: "Common Room", sub: "Store · demo" },
    { href: "/brands/brand-a", label: "Halden Ceramics", sub: "Brand · demo" },
    { href: "/brands/brand-b", label: "Marrow Linen", sub: "Brand · demo" },
    ...pilots.map((p) => ({ href: `/brands/${p.id}`, label: p.name, sub: "Your pilot brand" })),
  ];

  const nav = (
    <>
      <div>
        <p className="eyebrow px-3 text-ivory/45">Workspaces</p>
        <ul className="mt-2 space-y-0.5">
          {workspaces.map((w) => {
            const active = path === w.href;
            return (
              <li key={w.href}>
                <Link
                  href={w.href}
                  onClick={() => setOpen(false)}
                  aria-current={active ? "page" : undefined}
                  className={`block rounded-lg px-3 py-2 ${active ? "bg-ivory/10 text-ivory" : "text-ivory/70 hover:bg-ivory/5 hover:text-ivory"}`}
                >
                  <span className="block text-[14px]">{w.label}</span>
                  <span className="block text-[11px] text-ivory/45">{w.sub}</span>
                </Link>
              </li>
            );
          })}
        </ul>
        <Link href="/pilot" onClick={() => setOpen(false)} className="mt-3 block rounded-lg px-3 py-2 text-[13px] text-citron hover:bg-ivory/5">
          + Set up a pilot brand
        </Link>
      </div>
      <div className="mt-8">
        <p className="eyebrow px-3 text-ivory/45">On this page</p>
        <ul className="mt-2 space-y-0.5">
          {sections.map((s) => (
            <li key={s.id}>
              <a href={`#${s.id}`} onClick={() => setOpen(false)} className="block rounded-lg px-3 py-1.5 text-[13px] text-ivory/70 hover:bg-ivory/5 hover:text-ivory">
                {s.label}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </>
  );

  return (
    <div className="lg:grid lg:min-h-screen lg:grid-cols-[260px_1fr]">
      <div className="hidden bg-forest lg:block">
      <aside className="on-dark sticky top-0 flex h-screen flex-col justify-between overflow-y-auto px-4 py-6 text-ivory">
        <div>
          <Link href="/" className="block px-3" aria-label="Tillshare home">
            <Wordmark tone="ivory" />
          </Link>
          <div className="mt-8">{nav}</div>
        </div>
        <div className="px-3 text-[11px] text-ivory/50">
          <p className="flex items-center gap-2">
            <span className={`h-1.5 w-1.5 rounded-full ${net === null ? "bg-ivory/30" : net ? "bg-citron" : "bg-brick"}`} />
            CKB testnet · Fiber v0.10.1
          </p>
          <p className="mt-1">Test CKB only. No real money.</p>
        </div>
      </aside>
      </div>

      <div className="on-dark sticky top-0 z-30 flex h-14 items-center justify-between bg-forest px-4 text-ivory lg:hidden">
        <Link href="/" aria-label="Tillshare home">
          <Wordmark tone="ivory" />
        </Link>
        <button onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label="Workspace menu" className="rounded-lg px-3 py-1.5 text-[13px] ring-1 ring-ivory/20">
          {open ? "Close" : "Menu"}
        </button>
      </div>
      {open && <div className="on-dark bg-forest px-4 pb-6 text-ivory lg:hidden">{nav}</div>}

      <main className="min-w-0 px-5 pb-24 pt-6 md:px-10 md:pt-8">
        <p className="mb-6 rounded-lg bg-amber-2 px-4 py-2 text-[13px] text-amber">
          <span className="font-medium">Testnet demo.</span> All amounts are test CKB on CKB testnet. No real money moves, and the demo businesses are fictional.
        </p>
        <header className="flex flex-wrap items-end justify-between gap-5 border-b border-line pb-7">
          <div>
            <p className="eyebrow text-moss">{kicker}</p>
            <h1 className="display mt-2 text-[36px] text-forest md:text-[48px]">{title}</h1>
          </div>
          {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        </header>
        {children}
      </main>
    </div>
  );
}

export function Panel({ id, title, aside, children, className = "" }: { id?: string; title: string; aside?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section id={id} className={`scroll-mt-20 rounded-[16px] bg-card ring-1 ring-line ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
        <h2 className="text-[15px] font-medium text-forest">{title}</h2>
        {aside}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

// `kind` says what sort of figure this is (a running total, a balance now, capacity), so similar-looking numbers aren't confused.
export function Balance({ label, kind, value, note, tone = "light" }: { label: string; kind?: string; value: React.ReactNode; note?: React.ReactNode; tone?: "light" | "dark" | "citron" }) {
  const cls = tone === "dark" ? "bg-forest text-ivory" : tone === "citron" ? "bg-citron text-forest" : "bg-card text-forest ring-1 ring-line";
  const soft = tone === "dark" ? "text-ivory/70" : "text-ink-2";
  return (
    <div className={`rounded-[16px] p-5 ${cls}`}>
      {kind && <p className={`font-mono text-[10px] uppercase tracking-[0.12em] ${soft}`}>{kind}</p>}
      <p className={`mt-1 text-[14px] ${tone === "dark" ? "text-ivory" : "text-ink"}`}>{label}</p>
      <p className="display num mt-2 text-[26px] leading-none md:text-[30px]">{value}</p>
      {note && <p className={`mt-2 text-[12px] leading-snug ${soft}`}>{note}</p>}
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="rounded-xl border border-dashed border-line px-5 py-8 text-center text-[14px] text-ink-2">{children}</div>;
}
