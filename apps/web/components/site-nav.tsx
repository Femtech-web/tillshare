"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Wordmark } from "./brand-mark";

const LINKS = [
  { href: "/#how", label: "How it works" },
  { href: "/#retailers", label: "For stores" },
  { href: "/proof", label: "Proof" },
  { href: "/shop", label: "Live purchase" },
];

export function SiteNav({ dark = false }: { dark?: boolean }) {
  const [net, setNet] = useState<{ ok: boolean; network?: string; payments?: { ready: boolean } } | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    const check = () =>
      api<{ ok: boolean; network: string; payments?: { ready: boolean } }>("/api/health")
        .then((r) => alive && setNet(r))
        .catch(() => alive && setNet({ ok: false }));
    check();
    const t = setInterval(check, 30_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  const ready = net?.payments ? net.payments.ready : !!net?.ok;
  const text = dark ? "text-ivory" : "text-forest";
  return (
    <header className={`${dark ? "on-dark absolute inset-x-0 top-0 z-40" : "sticky top-0 z-40 border-b hairline bg-ivory/90 backdrop-blur-md"}`}>
      <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between px-5 md:px-8">
        <Link href="/" aria-label="Tillshare home" onClick={() => setOpen(false)}>
          <Wordmark tone={dark ? "ivory" : "forest"} />
        </Link>
        <nav className="hidden items-center gap-8 lg:flex" aria-label="Main">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} className={`text-[14px] ${dark ? "text-ivory/75 hover:text-ivory" : "text-ink-2 hover:text-ink"}`}>
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-3">
          <span
            title={net?.ok ? (ready ? "The service is up and the store's Fiber channels can take payments" : "The service is up, but Fiber payments can't go through right now") : undefined}
            className={`hidden items-center gap-2 font-mono text-[11px] uppercase tracking-[0.12em] md:flex ${dark ? "text-ivory/70" : "text-ink-2"}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${net === null ? "bg-line" : !net.ok ? "bg-brick" : ready ? "bg-citron animate-pulse-dot" : "bg-amber"}`} />
            {net === null ? "checking" : !net.ok ? "offline" : ready ? `${net.network} live` : "payments paused"}
          </span>
          <Link href="/store" className={`hidden rounded-full px-4 py-2 text-[13px] sm:inline-block ${dark ? "text-ivory hover:bg-ivory/10" : "text-forest hover:bg-ivory-2"}`}>
            Workspaces
          </Link>
          <Link href="/pilot" className="rounded-full bg-citron px-4 py-2 text-[13px] font-medium text-forest transition hover:brightness-95">
            Set up a test brand
          </Link>
          <button className="ml-1 lg:hidden" aria-label="Menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            <span className={`block h-px w-6 ${dark ? "bg-ivory" : "bg-forest"}`} />
            <span className={`mt-1.5 block h-px w-6 ${dark ? "bg-ivory" : "bg-forest"}`} />
          </button>
        </div>
      </div>
      {open && (
        <nav className={`border-t px-5 pb-5 lg:hidden ${dark ? "border-ivory/15 bg-forest" : "hairline bg-ivory"}`}>
          {[...LINKS, { href: "/store", label: "Workspaces" }].map((l) => (
            <Link key={l.href} href={l.href} onClick={() => setOpen(false)} className={`block border-b py-4 text-lg ${dark ? "border-ivory/15 text-ivory" : "hairline"} ${text}`}>
              {l.label}
            </Link>
          ))}
        </nav>
      )}
    </header>
  );
}
