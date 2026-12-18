"use client";

import Image from "next/image";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { api, checkoutToken, saveCheckoutToken, type Check, type PublicSale } from "@/lib/api";
import { ckb, ckbFee, ms, short } from "@/lib/format";
import { CheckRow, Hash, Notice, StatePill } from "@/components/ui";
import { SiteNav } from "@/components/site-nav";

interface Review {
  verdict: { ok: boolean; checks: Check[] };
  capacity: Check[];
  payable: boolean;
}
interface Kit {
  payment_hash: string;
  brand: { name: string; pubkey: string };
  store_pubkey: string;
  brand_authorization: string;
  store_invoice: string;
  check: string[];
}

const PROGRESS = [
  { key: "held", label: "Your payment is held", hint: "Locked at the store. It can't be collected yet." },
  { key: "brand_paid", label: "The brand is paid", hint: "It received its share, which unlocks the store's collection." },
  { key: "settled", label: "Purchase complete", hint: "The store used that secret to collect. Your receipt is ready." },
];
const ORDER = ["awaiting_payment", "held", "paying_brand", "brand_paid", "settled"];
const FAILED = ["refunding", "refunded", "expired", "blocked", "missed"];

export default function Checkout() {
  const { id } = useParams<{ id: string }>();
  const [sale, setSale] = useState<PublicSale | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [kit, setKit] = useState<Kit | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [paidAt, setPaidAt] = useState<number | null>(null);

  const load = useCallback(() => api<PublicSale>(`/api/checkouts/${id}`).then(setSale).catch((e) => setErr(e.message)), [id]);

  // The pay token arrives in the link's fragment; read it on load and if only the fragment changes.
  useEffect(() => {
    const read = () => {
      const fromLink = new URLSearchParams(window.location.hash.slice(1)).get("t");
      if (fromLink) {
        saveCheckoutToken(id, fromLink);
        history.replaceState(null, "", window.location.pathname);
      }
      setToken(fromLink || checkoutToken(id));
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [id]);

  useEffect(() => {
    load();
    api<Review>(`/api/checkouts/${id}/review`, { method: "POST" })
      .then(setReview)
      .catch((e) => setErr(e.message));
  }, [id, load]);

  // Keeps polling while unpaid too, so a payment from another wallet shows up here.
  useEffect(() => {
    if (!sale || sale.terminal) return;
    const t = setInterval(load, sale.state === "awaiting_payment" && !paying ? 2500 : 400);
    return () => clearInterval(t);
  }, [sale, paying, load]);

  async function pay() {
    setPaying(true);
    setErr(null);
    setPaidAt(Date.now());
    try {
      setSale(await api<PublicSale>(`/api/checkouts/${id}/pay`, { method: "POST", checkout: token }));
    } catch (e) {
      setErr((e as Error).message);
      setPaying(false);
    }
  }

  const openKit = () => {
    if (!kit) api<Kit>(`/api/checkouts/${id}/verify-kit`).then(setKit).catch((e) => setErr(e.message));
  };

  if (!sale)
    return (
      <>
        <SiteNav />
        <div className="mx-auto max-w-[1180px] px-5 pt-20 text-ink-2 md:px-8">{err ?? "Opening checkout…"}</div>
      </>
    );

  const step = ORDER.indexOf(sale.state);
  const started = sale.state !== "awaiting_payment" || paying;
  const settledAt = sale.timeline?.find((t) => t.type === "settled")?.at;
  const heldAt = sale.timeline?.find((t) => t.type === "held")?.at;
  const failedCapacity = review?.capacity.filter((c) => !c.pass) ?? [];
  const checks = [...(review?.verdict.checks ?? []), ...(review?.capacity ?? [])];
  const storeCut = BigInt(sale.retail_amount) - BigInt(sale.brand_amount);
  const external = sale.ledger?.payer === "external" || (sale.state !== "awaiting_payment" && !sale.wallet_payment && !paying);

  return (
    <>
      <SiteNav />
      <section className="mx-auto grid max-w-[1180px] gap-10 px-5 pb-24 pt-8 md:grid-cols-[1fr_1fr] md:gap-14 md:px-8 md:pt-14">
        <div>
          <div className="relative overflow-hidden rounded-[20px] bg-ivory-2">
            <Image src={sale.product.image} alt={sale.product.title} width={1000} height={800} className="aspect-[5/4] w-full object-cover" priority />
            <div className="absolute bottom-4 left-4 right-4 space-y-2 sm:right-auto sm:w-[300px]">
              <div className="tag flex items-center justify-between gap-4 bg-citron py-2.5 pl-9 pr-4 text-forest" style={{ ["--tag-hole" as string]: "#ebe4d5" }}>
                <span className="text-[13px]">{sale.brand.name} · paid first</span>
                <span className="num text-[15px] font-medium">{ckb(sale.brand_amount)}</span>
              </div>
              <div className="tag flex items-center justify-between gap-4 bg-forest py-2.5 pl-9 pr-4 text-ivory" style={{ ["--tag-hole" as string]: "#ebe4d5" }}>
                <span className="text-[13px]">{sale.store.name} · after</span>
                <span className="num text-[15px]">{ckb(storeCut)}</span>
              </div>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-[13px] text-ink-2">
            <span>Order {sale.order}</span>
            <span>
              Sold by {sale.store.name} for {sale.brand.name}
            </span>
          </div>
        </div>

        <div>
          <p className="eyebrow text-moss">{sale.brand.name}</p>
          <h1 className="display mt-3 text-[40px] leading-[1.02] text-forest md:text-[54px]">{sale.product.title}</h1>
          {sale.product.detail && <p className="mt-2 text-[15px] text-ink-2">{sale.product.detail}</p>}
          <div className="mt-7 flex items-end justify-between gap-4 border-y border-line py-5">
            <div>
              <p className="text-[13px] text-ink-2">You pay</p>
              <p className="display num text-[44px] leading-none text-forest">{ckb(sale.retail_amount)}</p>
              <p className="mt-2 text-[12px] text-ink-2">plus a Fiber routing fee of about {ckbFee((BigInt(sale.retail_amount) / 1000n).toString())} (0.1%)</p>
            </div>
            <p className="max-w-[220px] text-right text-[13px] leading-snug text-ink-2">
              {sale.brand.name} is paid its {ckb(sale.brand_amount)} before {sale.store.name} can collect its {ckb(storeCut)}.
            </p>
          </div>

          {!started && (
            <div className="mt-6">
              {!review && (
                <p role="status" className="py-3 text-[14px] text-ink-2">
                  Your wallet is checking the brand&apos;s signature…
                </p>
              )}
              {review && (
                <div className={`rounded-[14px] p-5 ${review.payable ? "bg-moss-2" : "bg-brick-2"}`}>
                  <div className="flex items-start gap-3">
                    <span className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-[12px] text-ivory ${review.payable ? "bg-moss" : "bg-brick"}`} aria-hidden>
                      {review.payable ? "✓" : "✕"}
                    </span>
                    <p className="text-[15px] leading-relaxed text-ink">
                      {review.payable ? (
                        <>
                          <span className="font-medium">{sale.brand.name} signed this sale.</span> The price matches, it hasn&apos;t been sold before, and{" "}
                          {sale.brand.name} will be paid before {sale.store.name} can collect.
                        </>
                      ) : (
                        <>
                          <span className="font-medium">Your wallet won&apos;t pay this.</span> {checks.find((c) => !c.pass)?.detail ?? "A check did not pass."}
                        </>
                      )}
                    </p>
                  </div>
                  <button onClick={() => setShowAll((v) => !v)} aria-expanded={showAll} className="mt-3 pl-9 text-[13px] text-ink-2 underline decoration-ink/30 underline-offset-4">
                    {showAll ? "Hide the checks" : `See all ${checks.length} checks`}
                  </button>
                  {showAll && (
                    <ul className="mt-2 divide-y divide-ink/10 pl-9">
                      {checks.map((c) => (
                        <CheckRow key={c.id} c={c} />
                      ))}
                    </ul>
                  )}
                </div>
              )}
              {failedCapacity.length > 0 && (
                <p className="mt-4 rounded-lg bg-amber-2 px-4 py-3 text-[13px] text-amber">
                  This sale was stopped before any money moved: {failedCapacity.map((c) => c.label.toLowerCase()).join(", ")}.
                </p>
              )}
              <button
                onClick={pay}
                disabled={!review?.payable || sale.state !== "awaiting_payment" || !token}
                className="mt-6 w-full rounded-full bg-forest py-4 text-[16px] font-medium text-ivory transition hover:bg-forest-3 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Pay {ckb(sale.retail_amount)} with the test wallet
              </button>
              {token ? (
                <p className="mt-3 text-center text-[13px] text-ink-2">Paid from Tillshare&apos;s demo wallet on CKB testnet, with test CKB.</p>
              ) : (
                <Notice tone="warn" className="mt-3">
                  This link doesn&apos;t include permission to pay with the demo wallet. Scan the shop&apos;s QR code or use its checkout link, or pay from your own Fiber wallet
                  below.
                </Notice>
              )}
              <div className="mt-5 rounded-[14px] bg-ivory-2 p-4 text-[13px] leading-relaxed text-ink-2">
                <p className="font-medium text-ink">What happens when you pay</p>
                <p className="mt-1">
                  Your payment is held at {sale.store.name}. {sale.brand.name} is paid its share, and only then can the shop collect. If {sale.brand.name} can&apos;t be
                  paid, your payment is released automatically. This checkout expires at{" "}
                  {new Date(sale.expires_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} if unpaid.
                </p>
              </div>

              {sale.artifacts && (
                <details onToggle={(e) => (e.currentTarget as HTMLDetailsElement).open && openKit()} className="mt-6 rounded-[14px] p-5 ring-1 ring-line">
                  <summary className="cursor-pointer text-[14px] text-forest">Pay with your own Fiber wallet</summary>
                  <div className="mt-4 grid gap-5 sm:grid-cols-[auto_1fr] sm:items-start">
                    <div className="rounded-lg bg-card p-2 ring-1 ring-line">
                      <QRCodeSVG value={sale.artifacts.retailer_invoice} size={132} bgColor="#fbf8f1" fgColor="#0d2a1f" />
                    </div>
                    <div className="text-[13px] leading-relaxed text-ink-2">
                      <p className="text-ink">Check before you pay. Don&apos;t take our word for it:</p>
                      <ol className="mt-2 list-decimal space-y-1 pl-4">
                        {(kit?.check ?? []).map((c) => (
                          <li key={c}>{c}</li>
                        ))}
                      </ol>
                    </div>
                  </div>
                  {kit && (
                    <dl className="mt-5 grid gap-2 border-t border-line pt-4 text-[12px]">
                      <Row k="Brand key">
                        <Hash value={kit.brand.pubkey} />
                      </Row>
                      <Row k="Store key">
                        <Hash value={kit.store_pubkey} />
                      </Row>
                      <Row k="Payment hash">
                        <Hash value={kit.payment_hash} />
                      </Row>
                      <Row k="Brand authorization">
                        <Hash value={kit.brand_authorization} head={14} tail={6} />
                      </Row>
                      <Row k="Store invoice (pay this)">
                        <Hash value={kit.store_invoice} head={14} tail={6} />
                      </Row>
                    </dl>
                  )}
                  <p className="mt-4 rounded-lg bg-amber-2 px-3 py-2 text-[12px] leading-snug text-amber">
                    Testnet only. Your wallet needs a channel with a route to the Tillshare hub. If the brand can&apos;t be paid, the hold on your payment is released; it may
                    take up to the lock time your wallet set to clear.
                  </p>
                </details>
              )}
            </div>
          )}

          {started && (
            <div className="mt-8" aria-live="polite">
              {external && <p className="mb-5 rounded-lg bg-citron-2 px-4 py-2.5 text-[13px] text-forest">Paid from another wallet. This page updates as the sale moves.</p>}
              <ol className="space-y-5">
                {PROGRESS.map((p, i) => {
                  const reached = step >= ORDER.indexOf(p.key);
                  return (
                    <li key={p.key} className="flex gap-4">
                      <motion.span
                        animate={{ backgroundColor: reached ? "#0d2a1f" : "#ebe4d5", color: reached ? "#d6f35b" : "#646a60" }}
                        className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full text-[12px]"
                      >
                        {reached ? "✓" : i + 1}
                      </motion.span>
                      <div className={FAILED.includes(sale.state) && !reached ? "opacity-40" : ""}>
                        <p className="text-[16px] text-ink">{p.label}</p>
                        <p className="text-[13px] text-ink-2">{p.hint}</p>
                      </div>
                    </li>
                  );
                })}
              </ol>
              <AnimatePresence>
                {sale.state === "settled" && (
                  <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mt-8 rounded-[18px] bg-forest p-6 text-ivory">
                    <div className="flex items-baseline justify-between">
                      <p className="display text-[30px]">Receipt</p>
                      <p className="text-[12px] text-ivory/65">{heldAt && settledAt ? `settled ${ms(settledAt - (paidAt ?? heldAt))} after payment` : ""}</p>
                    </div>
                    <dl className="mt-4 grid grid-cols-[1fr_auto] gap-y-2 text-[14px]">
                      <dt className="text-ivory/70">Item price</dt>
                      <dd className="num text-right">{ckb(sale.ledger?.invoice_amount ?? sale.retail_amount)}</dd>
                      {sale.ledger?.customer_fee != null && (
                        <>
                          <dt className="text-ivory/70">Network fee you paid</dt>
                          <dd className="num text-right">{ckbFee(sale.ledger.customer_fee)}</dd>
                        </>
                      )}
                      <dt className="text-citron">Received by {sale.brand.name}</dt>
                      <dd className="num text-right text-citron">{ckb(sale.ledger?.brand_receipt ?? sale.brand_amount)}</dd>
                      <dt className="text-ivory/70">{sale.store.name}&apos;s margin</dt>
                      <dd className="num text-right">{ckb(sale.ledger?.gross_margin ?? storeCut)}</dd>
                      {sale.ledger && (
                        <>
                          <dt className="text-ivory/70">…less its fee to pay the brand</dt>
                          <dd className="num text-right">{ckbFee(sale.ledger.store_fee)}</dd>
                        </>
                      )}
                      <dt className="text-ivory/70">Order</dt>
                      <dd className="text-right font-mono text-[12px]">{sale.order}</dd>
                      <dt className="text-ivory/70">Receipt reference</dt>
                      <dd className="text-right font-mono text-[12px]">{short(sale.payment_hash)}</dd>
                    </dl>
                    <Link href={`/proof/${sale.payment_hash}`} className="mt-6 inline-block rounded-full bg-citron px-5 py-2.5 text-[14px] font-medium text-forest">
                      See the proof the brand was paid first
                    </Link>
                  </motion.div>
                )}
                {FAILED.includes(sale.state) && (
                  <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mt-8 rounded-[18px] bg-brick-2 p-6">
                    <p className="display text-[26px] text-brick">
                      {sale.state === "refunded"
                        ? "Your payment was released"
                        : sale.state === "refunding"
                          ? "Releasing your payment"
                          : sale.state === "missed"
                            ? "The brand was paid; the store didn't collect"
                            : "This checkout ended unpaid"}
                    </p>
                    <p className="mt-2 text-[14px] text-ink">
                      {sale.state === "expired"
                        ? "Nobody paid within 15 minutes, so the checkout closed and the item went back on the shelf. No money moved."
                        : sale.state === "blocked"
                          ? "This checkout was stopped before any money moved."
                          : (sale.failure ?? "The brand could not be paid, so the store could not collect, and your payment was released.")}
                    </p>
                    <Link href={`/proof/${sale.payment_hash}`} className="mt-4 inline-block text-[14px] text-forest underline underline-offset-4">
                      See what happened
                    </Link>
                  </motion.div>
                )}
              </AnimatePresence>
              {!sale.terminal && (
                <p className="mt-6 flex items-center gap-2 text-[13px] text-ink-2">
                  <StatePill state={sale.state} /> updating live
                </p>
              )}
            </div>
          )}
          {err && (
            <p role="alert" className="mt-6 rounded-lg bg-brick-2 px-4 py-3 text-[14px] text-brick">
              {err}
            </p>
          )}
        </div>
      </section>
    </>
  );
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-ink-2">{k}</dt>
      <dd>{children}</dd>
    </div>
  );
}
