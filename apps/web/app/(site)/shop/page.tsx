"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, saveCheckoutToken, type PublicSale } from "@/lib/api";
import { ckb } from "@/lib/format";
import { SiteNav } from "@/components/site-nav";

interface Catalog {
  network: string;
  store: { name: string; kind: string; location: string };
  brands: { id: string; name: string; craft: string; offline: boolean }[];
  products: { sku: string; brandId: string; title: string; detail: string; image: string; retailPrice: string; brandShare: string; available: number }[];
}

export default function Shop() {
  const [cat, setCat] = useState<Catalog | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    api<Catalog>("/api/catalog").then(setCat).catch((e) => setErr(e.message));
  }, []);

  async function buy(sku: string) {
    setBusy(sku);
    setErr(null);
    try {
      const sale = await api<PublicSale>("/api/checkouts", { method: "POST", body: JSON.stringify({ sku, qty: 1 }) });
      if (sale.access_token) saveCheckoutToken(sale.id, sale.access_token);
      router.push(`/checkout/${sale.id}`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(null);
    }
  }

  return (
    <>
    <SiteNav />
    <section className="mx-auto max-w-[1180px] px-5 pb-24 pt-12 md:px-8 md:pt-16">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <p className="eyebrow text-moss">{cat ? `${cat.store.kind} · ${cat.store.location}` : "Demo store"}</p>
          <h1 className="display mt-3 text-[48px] leading-none text-forest md:text-[72px]">{cat?.store.name ?? "Common Room"}</h1>
        </div>
        <p className="max-w-sm text-[15px] leading-relaxed text-ink-2">
          A live testnet store. Everything here is consigned by independent brands, and each purchase pays the brand its share before the store can
          collect. Prices are in test CKB; nothing of real value moves.
        </p>
      </div>
      {err && <p role="alert" className="mt-8 rounded-lg bg-brick-2 px-4 py-3 text-[14px] text-brick">{err}</p>}

      {(cat?.brands ?? []).map((b) => (
        <div key={b.id} className="mt-16">
          <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-line pb-4">
            <h2 className="display text-[30px] text-forest">{b.name}</h2>
            <p className="text-[13px] text-ink-2">
              {b.craft} · consigned to Common Room {b.offline && <span className="ml-2 text-brick">· brand offline right now</span>}
            </p>
          </div>
          <div className="mt-6 grid gap-8 sm:grid-cols-2">
            {cat!.products
              .filter((p) => p.brandId === b.id)
              .map((p) => (
                <article key={p.sku} className="group">
                  <div className="relative overflow-hidden rounded-[18px] bg-ivory-2">
                    <Image src={p.image} alt={p.title} width={900} height={700} className="aspect-[5/4] w-full object-cover transition duration-700 group-hover:scale-[1.02]" />
                  </div>
                  <div className="mt-4 flex items-start justify-between gap-4">
                    <div>
                      <h3 className="text-[18px] text-ink">{p.title}</h3>
                      <p className="text-[14px] text-ink-2">{p.detail}</p>
                      <p className="mt-3 inline-flex items-center gap-2 rounded-full bg-citron-2 px-3 py-1 text-[12px] text-forest">
                        {ckb(p.brandShare)} to {b.name} first · {p.available.toLocaleString()} in stock
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="display num whitespace-nowrap text-[28px] leading-none text-forest">{ckb(p.retailPrice)}</p>
                      <button
                        onClick={() => buy(p.sku)}
                        disabled={!!busy || b.offline || p.available < 1}
                        className="mt-3 rounded-full bg-forest px-5 py-2.5 text-[14px] text-ivory transition hover:bg-forest-3 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {busy === p.sku ? "Asking the brand to sign…" : p.available < 1 ? "Sold out" : b.offline ? "Brand offline" : "Buy with test CKB"}
                      </button>
                    </div>
                  </div>
                </article>
              ))}
          </div>
        </div>
      ))}
      {!cat && !err && <p className="mt-16 text-ink-2">Loading the store…</p>}
    </section>
    </>
  );
}
