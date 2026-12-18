"use client";

import Image from "next/image";
import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { api, pilotBrands, saveCheckoutToken, savePilotBrand, workspaceSession, type PilotBrand, type PublicSale } from "@/lib/api";
import { ckb } from "@/lib/format";
import { SiteNav } from "@/components/site-nav";
import { Button, Notice, StatePill } from "@/components/ui";

const IMAGES = [
  { src: "/products/cup.jpg", label: "Ceramic" },
  { src: "/products/bowl.jpg", label: "Tableware" },
  { src: "/products/tote.jpg", label: "Textile" },
  { src: "/products/throw.jpg", label: "Home" },
];

const STEPS = ["Your brand", "First product", "Consign to a store", "Sell it", "See it in both workspaces"];

interface Product {
  sku: string;
  title: string;
  retailPrice: string;
  brandShare: string;
  image: string;
  available?: number;
  stock?: number;
}

export default function PilotPage() {
  return (
    <Suspense>
      <Pilot />
    </Suspense>
  );
}

function Pilot() {
  const invite = useSearchParams().get("invite");
  const [step, setStep] = useState(0);
  const [brand, setBrand] = useState<PilotBrand | null>(null);
  const [product, setProduct] = useState<Product | null>(null);
  const [sale, setSale] = useState<PublicSale | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [inviteNote, setInviteNote] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [craft, setCraft] = useState("");
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const [image, setImage] = useState(IMAGES[0]!.src);
  const [price, setPrice] = useState("14");
  const [share, setShare] = useState("10");
  const [stock, setStock] = useState("6");

  useEffect(() => {
    if (invite) {
      api<{ used_by: string | null; note: string }>(`/api/invites/${invite}`)
        .then((r) => setInviteNote(r.used_by ? "This invite has already been used." : "Common Room invited you to consign with them."))
        .catch(() => setInviteNote("This invite link isn't valid."));
    }
    const existing = pilotBrands()[0];
    if (!existing || invite) return;
    api<{ products: Product[]; paid_count: number }>(`/api/brands/${existing.id}/overview`, { session: existing.token })
      .then((o) => {
        setBrand(existing);
        const p = o.products[0];
        if (p) {
          setProduct(p);
          setStep(o.paid_count > 0 ? 4 : 2);
        } else setStep(1);
      })
      .catch(() => {});
  }, [invite]);

  useEffect(() => {
    if (step !== 3 || !sale || sale.terminal) return;
    const t = setInterval(
      () =>
        api<PublicSale>(`/api/checkouts/${sale.id}`)
          .then((s) => setSale((cur) => (cur && cur.id === s.id ? { ...s, access_token: cur.access_token } : cur)))
          .catch(() => undefined),
      2000,
    );
    return () => clearInterval(t);
  }, [step, sale]);

  async function run(f: () => Promise<void>) {
    setBusy(true);
    setErr(null);
    try {
      await f();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const createBrand = () =>
    run(async () => {
      const r = await api<{ brand: { id: string; name: string }; token: string }>("/api/pilot/brands", {
        method: "POST",
        body: JSON.stringify({ name, craft, invite: invite ?? undefined }),
      });
      const b = { id: r.brand.id, name: r.brand.name, token: r.token };
      savePilotBrand(b);
      setBrand(b);
      setStep(1);
    });

  const createProduct = () =>
    run(async () => {
      if (!brand) return;
      const p = await api<Product>(`/api/pilot/brands/${brand.id}/products`, {
        method: "POST",
        session: brand.token,
        body: JSON.stringify({ title, detail, image, price: Number(price), share: Number(share), stock: Number(stock) }),
      });
      setProduct(p);
      setStep(2);
    });

  const refreshProduct = async () => {
    if (!brand || !product) return;
    const o = await api<{ products: Product[] }>(`/api/brands/${brand.id}/overview`, { session: brand.token }).catch(() => null);
    const p = o?.products.find((x) => x.sku === product.sku);
    if (p) setProduct(p);
  };

  const openCheckout = () =>
    run(async () => {
      if (!product) return;
      const session = await workspaceSession("retailer");
      const s = await api<PublicSale>("/api/checkouts", { method: "POST", session, body: JSON.stringify({ sku: product.sku, qty: 1 }) });
      if (s.access_token) saveCheckoutToken(s.id, s.access_token);
      setSale(s);
      setStep(3);
    });

  const margin = Number(price) - Number(share);
  const available = product?.available ?? product?.stock ?? 0;
  const field = "mt-1.5 w-full rounded-lg bg-card px-3.5 py-2.5 text-[15px] text-ink ring-1 ring-line focus:ring-2 focus:ring-forest";

  return (
    <>
      <SiteNav />
      <section className="mx-auto grid max-w-[1180px] gap-10 px-5 pb-24 pt-12 md:px-8 lg:grid-cols-[320px_1fr] lg:gap-16 lg:pt-16">
        <aside>
          <p className="eyebrow text-moss">Testnet pilot</p>
          <h1 className="display mt-3 text-[38px] leading-[1.02] text-forest md:text-[46px]">
            Set up your brand <span className="accent">in five steps.</span>
          </h1>
          <p className="mt-4 text-[15px] leading-relaxed text-ink-2">
            You'll list a product, consign it to Common Room, sell one, and watch your share arrive before the store collects anything.
          </p>
          <ol className="mt-8 space-y-1" aria-label="Setup progress">
            {STEPS.map((s, i) => (
              <li key={s} aria-current={i === step ? "step" : undefined} className={`flex items-center gap-3 rounded-lg px-3 py-2 text-[14px] ${i === step ? "bg-forest text-ivory" : i < step ? "text-forest" : "text-ink-2"}`}>
                <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] ${i < step || (step === 4 && i === 4) ? "bg-citron text-forest" : i === step ? "bg-ivory/15" : "ring-1 ring-line"}`}>
                  {i < step || (step === 4 && i === 4) ? "✓" : i + 1}
                </span>
                {s}
              </li>
            ))}
          </ol>
          <p className="mt-8 border-t border-line pt-5 text-[12px] leading-relaxed text-ink-2">
            Your brand, products and stock are records in Tillshare&apos;s app; the payments between customer, store and brand settle over Fiber on CKB testnet. Your workspace stays private to this browser for 30 days. Pilot brands share a payment account
            run by Tillshare, and your balance is tracked within it; a real brand would have its own. Sign-in is a browser token, not a full account.
          </p>
        </aside>

        <div className="min-w-0">
          {err && (
            <Notice tone="error" className="mb-6">
              {err}
            </Notice>
          )}

          {step === 0 && (
            <Card title="Tell stores who you are" note={inviteNote}>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="text-[13px] text-ink-2">
                  Brand name
                  <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="e.g. Fennel Candle Co." className={field} />
                </label>
                <label className="text-[13px] text-ink-2">
                  What you make
                  <input value={craft} onChange={(e) => setCraft(e.target.value)} maxLength={60} placeholder="e.g. Hand-poured soy candles" className={field} />
                </label>
              </div>
              <Next onClick={createBrand} disabled={busy || name.trim().length < 2 || craft.trim().length < 2}>
                {busy ? "Creating your brand…" : "Create brand"}
              </Next>
            </Card>
          )}

          {step === 1 && brand && (
            <Card title={`List ${brand.name}'s first product`}>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="text-[13px] text-ink-2">
                  Product
                  <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={50} placeholder="e.g. Fig leaf candle" className={field} />
                </label>
                <label className="text-[13px] text-ink-2">
                  Short detail
                  <input value={detail} onChange={(e) => setDetail(e.target.value)} maxLength={80} placeholder="e.g. 200 g, 40-hour burn" className={field} />
                </label>
              </div>
              <fieldset className="mt-5">
                <legend className="text-[13px] text-ink-2">Photo (pilot presets)</legend>
                <div className="mt-2 flex flex-wrap gap-3">
                  {IMAGES.map((im) => (
                    <label key={im.src} className={`cursor-pointer overflow-hidden rounded-xl ring-2 ${image === im.src ? "ring-forest" : "ring-transparent"}`}>
                      <input type="radio" name="image" value={im.src} checked={image === im.src} onChange={() => setImage(im.src)} className="sr-only" />
                      <Image src={im.src} alt={im.label} width={88} height={88} className="h-[72px] w-[72px] object-cover" />
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="mt-5 grid grid-cols-3 gap-4">
                <label className="text-[13px] text-ink-2">
                  Shelf price (CKB)
                  <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" className={field} />
                </label>
                <label className="text-[13px] text-ink-2">
                  Your share (CKB)
                  <input value={share} onChange={(e) => setShare(e.target.value)} inputMode="decimal" className={field} />
                </label>
                <label className="text-[13px] text-ink-2">
                  Units
                  <input value={stock} onChange={(e) => setStock(e.target.value)} inputMode="numeric" className={field} />
                </label>
              </div>
              <p className={`mt-3 text-[13px] ${margin > 0 ? "text-ink-2" : "text-brick"}`}>
                {margin > 0
                  ? `On each sale you're paid ${share} CKB first; the store keeps ${margin.toFixed(2).replace(/\.00$/, "")} CKB (${Math.round((margin / Number(price)) * 100)}%) after.`
                  : "Your share must be less than the shelf price."}
              </p>
              <Next onClick={createProduct} disabled={busy || title.trim().length < 2 || !(margin > 0) || Number(share) < 1}>
                {busy ? "Listing…" : "List product"}
              </Next>
            </Card>
          )}

          {step === 2 && brand && product && (
            <Card title="Consign it to Common Room">
              <div className="flex flex-wrap items-center gap-5 rounded-xl bg-ivory-2 p-4">
                <Image src={product.image} alt="" width={80} height={80} className="h-16 w-16 rounded-lg object-cover" />
                <div className="flex-1">
                  <p className="text-[15px] text-forest">{product.title}</p>
                  <p className="text-[13px] text-ink-2">
                    {ckb(product.retailPrice)} on the shelf · {ckb(product.brandShare)} to {brand.name} · {available} {available === 1 ? "unit" : "units"} consigned
                  </p>
                </div>
              </div>
              <p className="mt-5 text-[14px] leading-relaxed text-ink-2">
                Common Room now carries your product. The store can't sell it with a checkout of its own: each sale needs your approval, which names your
                share and reserves a unit. The store creates that checkout next.
              </p>
              <Next onClick={openCheckout} disabled={busy || available < 1}>
                {available < 1 ? "Out of stock: restock it from your workspace" : busy ? "Approving the checkout…" : "Ring it up at Common Room"}
              </Next>
            </Card>
          )}

          {step === 3 && sale && (
            <Card title="A customer is at the till">
              <p className="text-[14px] leading-relaxed text-ink-2">
                Common Room opened a protected checkout for {sale.product.title} at {ckb(sale.retail_amount)}, order {sale.order}. Open it as the customer and pay with the
                test wallet. This page follows the sale.
              </p>
              <div className="mt-5 flex flex-wrap items-center gap-3" aria-live="polite">
                <span className="text-[13px] text-ink-2">Status</span>
                <StatePill state={sale.state} />
              </div>
              {sale.state === "settled" && (
                <Notice tone="success" className="mt-4">
                  Paid. {brand?.name} received {ckb(sale.brand_amount)} first; Common Room then collected its {ckb(BigInt(sale.retail_amount) - BigInt(sale.brand_amount))}.
                </Notice>
              )}
              {sale.terminal && sale.state !== "settled" && (
                <Notice tone="warn" className="mt-4">
                  This checkout ended without completing ({sale.state.replace("_", " ")}). Nothing was collected. Ring it up again to try another sale.
                </Notice>
              )}
              <div className="mt-5 flex flex-wrap gap-3">
                {sale.state === "settled" ? (
                  <Button onClick={() => setStep(4)}>See it in both workspaces</Button>
                ) : sale.terminal ? (
                  <Button onClick={openCheckout} disabled={busy}>
                    Ring it up again
                  </Button>
                ) : (
                  <Button href={`/checkout/${sale.id}#t=${sale.access_token ?? ""}`} external>
                    Open the customer checkout ↗
                  </Button>
                )}
              </div>
            </Card>
          )}

          {step === 4 && brand && (
            <Card title="Both sides now see the same sale">
              <p className="text-[14px] leading-relaxed text-ink-2">
                Your workspace shows the share you received and the unit that left consignment. Common Room's shows the sale, what it paid you, and the margin it kept.
              </p>
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                <Link href={`/brands/${brand.id}`} className="rounded-xl bg-citron p-5 text-forest">
                  <p className="text-[12px]">Your brand workspace</p>
                  <p className="display mt-1 text-[22px]">{brand.name} →</p>
                </Link>
                <Link href="/store" className="rounded-xl bg-forest p-5 text-ivory">
                  <p className="text-[12px] text-ivory/70">The store's workspace</p>
                  <p className="display mt-1 text-[22px]">Common Room →</p>
                </Link>
              </div>
              <button onClick={() => refreshProduct().then(() => setStep(2))} className="mt-5 text-[13px] text-forest underline underline-offset-4">
                Sell another one
              </button>
            </Card>
          )}
        </div>
      </section>
    </>
  );
}

function Card({ title, note, children }: { title: string; note?: string | null; children: React.ReactNode }) {
  return (
    <div className="rounded-[20px] bg-card p-6 ring-1 ring-line md:p-9">
      {note && <p className="mb-5 rounded-lg bg-citron-2 px-4 py-2.5 text-[13px] text-forest">{note}</p>}
      <h2 className="display text-[28px] text-forest md:text-[32px]">{title}</h2>
      <div className="mt-6">{children}</div>
    </div>
  );
}

function Next({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button onClick={onClick} disabled={disabled} className="mt-7 rounded-full bg-forest px-6 py-3 text-[15px] text-ivory transition hover:bg-forest-3 disabled:opacity-40">
      {children}
    </button>
  );
}
