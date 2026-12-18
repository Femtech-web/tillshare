"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";

const LINKS = [
  { href: "/shop", label: "Shop" },
  { href: "/store", label: "Store" },
  { href: "/brands/brand-a", label: "Brands" },
  { href: "/proof", label: "Proof" },
];

export function SiteNav() {
  const path = usePathname();
  const [net, setNet] = useState<{ ok: boolean; network?: string } | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    const check = () =>
      api<{ ok: boolean; network: string }>("/api/health")
        .then((r) => alive && setNet(r))
        .catch(() => alive && setNet({ ok: false }));
    check();
    const t = setInterval(check, 20_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  return (
    <header className="sticky top-0 z-40 border-b hairline bg-paper/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-[1240px] items-center justify-between px-5 md:px-8">
        <Link href="/" className="flex items-baseline gap-2" onClick={() => setOpen(false)}>
          <span className="display text-[28px] leading-none">Tillshare</span>
        </Link>
        <nav className="hidden items-center gap-9 md:flex">
          {LINKS.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className={`text-[14px] transition-colors ${path?.startsWith(l.href.split("/").slice(0, 2).join("/")) ? "text-ink" : "text-ink-2 hover:text-ink"}`}
            >
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-4">
          <span className="hidden items-center gap-2 font-mono text-[11px] uppercase tracking-[0.12em] text-muted sm:flex" title="Live status of the Tillshare settlement service">
            <span className={`h-1.5 w-1.5 rounded-full ${net === null ? "bg-line" : net.ok ? "bg-moss animate-pulse-dot" : "bg-brick"}`} />
            {net === null ? "checking" : net.ok ? `${net.network} live` : "offline"}
          </span>
          <Link href="/shop" className="hidden rounded-full bg-ink px-4 py-2 text-[13px] text-paper transition hover:bg-clay sm:inline-block">
            Make a protected purchase
          </Link>
          <button className="md:hidden" aria-label="Menu" onClick={() => setOpen((v) => !v)}>
            <span className="block h-px w-6 bg-ink" />
            <span className="mt-1.5 block h-px w-6 bg-ink" />
          </button>
        </div>
      </div>
      {open && (
        <nav className="border-t hairline px-5 pb-5 md:hidden">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} onClick={() => setOpen(false)} className="block border-b hairline py-4 text-lg">
              {l.label}
            </Link>
          ))}
        </nav>
      )}
    </header>
  );
}
