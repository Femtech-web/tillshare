"use client";

import Image from "next/image";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { api, type Check, type PublicSale } from "@/lib/api";
import { ckb, ms, short } from "@/lib/format";
import { CheckRow, StatePill } from "@/components/ui";

interface Review {
  verdict: { ok: boolean; checks: Check[] };
  capacity: Check[];
  payable: boolean;
}

const PROGRESS = [
  { key: "held", label: "Your payment is held", hint: "Locked at the store. It can't be collected yet." },
  { key: "brand_paid", label: "The brand is paid", hint: "Its node released the secret after receiving its share." },
  { key: "settled", label: "Purchase complete", hint: "The store used that secret to collect. Your receipt is ready." },
];
const ORDER = ["awaiting_payment", "held", "paying_brand", "brand_paid", "settled"];

export default function Checkout() {
  const { id } = useParams<{ id: string }>();
  const [sale, setSale] = useState<PublicSale | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [paidAt, setPaidAt] = useState<number | null>(null);

  const load = useCallback(() => api<PublicSale>(`/api/checkouts/${id}`).then(setSale).catch((e) => setErr(e.message)), [id]);

  useEffect(() => {
    load();
    api<Review>(`/api/checkouts/${id}/review`, { method: "POST" })
      .then(setReview)
      .catch((e) => setErr(e.message));
  }, [id, load]);

  useEffect(() => {
    if (!sale || sale.terminal) return;
    if (sale.state === "awaiting_payment" && !paying && !sale.wallet_payment) return;
    const t = setInterval(load, 400);
    return () => clearInterval(t);
  }, [sale, paying, load]);

  async function pay() {
    setPaying(true);
    setErr(null);
    setPaidAt(Date.now());
    try {
      setSale(await api<PublicSale>(`/api/checkouts/${id}/pay`, { method: "POST" }));
    } catch (e) {
      setErr((e as Error).message);
      setPaying(false);
    }
  }

  if (!sale) return <div className="mx-auto max-w-[1240px] px-5 pt-20 text-muted md:px-8">{err ?? "Opening checkout…"}</div>;

  const step = ORDER.indexOf(sale.state);
  const started = !!sale.wallet_payment || paying;
  const settledAt = sale.timeline?.find((t) => t.type === "settled")?.at;
  const failedCapacity = review?.capacity.filter((c) => !c.pass) ?? [];
  const checks = [...(review?.verdict.checks ?? []), ...(review?.capacity ?? [])];

  return (
    <section className="mx-auto grid max-w-[1240px] gap-10 px-5 pt-10 md:grid-cols-[1.05fr_1fr] md:gap-16 md:px-8 md:pt-16">
      <div>
        <div className="overflow-hidden rounded-[10px] bg-paper-2">
          <Image src={sale.product.image} alt={sale.product.title} width={1000} height={800} className="aspect-[5/4] w-full object-cover" priority />
        </div>
        <div className="mt-5 flex items-center justify-between text-[13px] text-muted">
          <span>Order {sale.order}</span>
          <span>Sold by {sale.store.name} on behalf of {sale.brand.name}</span>
        </div>
      </div>

      <div>
        <p className="eyebrow">{sale.brand.name}</p>
        <h1 className="display mt-3 text-[48px] md:text-[60px]">{sale.product.title}</h1>
        <p className="mt-2 text-[15px] text-ink-2">{sale.product.detail}</p>
        <div className="mt-8 flex items-end justify-between border-y hairline py-5">
          <div>
            <p className="text-[13px] text-muted">You pay</p>
            <p className="display text-[46px] leading-none">{ckb(sale.retail_amount, 2)}</p>
          </div>
          <div className="text-right text-[13px] leading-relaxed text-ink-2">
            <p>
              <span className="text-moss">{ckb(sale.brand_amount, 2)}</span> to {sale.brand.name}, first
            </p>
            <p>{ckb(BigInt(sale.retail_amount) - BigInt(sale.brand_amount), 2)} to {sale.store.name}, after</p>
          </div>
        </div>

        {!started && (
          <div className="mt-6">
            {!review && <p className="py-3 text-[14px] text-muted">Your wallet is checking the brand&apos;s signature…</p>}
            {review && (
              <div className={`rounded-[12px] p-5 ${review.payable ? "bg-moss-2/60" : "bg-brick-2/60"}`}>
                <div className="flex items-start gap-3">
                  <span className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-[12px] text-paper ${review.payable ? "bg-moss" : "bg-brick"}`}>
                    {review.payable ? "✓" : "✕"}
                  </span>
                  <p className="text-[15px] leading-relaxed">
                    {review.payable ? (
                      <>
                        <span className="font-medium">{sale.brand.name} signed this sale.</span> The price matches, it hasn&apos;t been sold before,
                        and {sale.brand.name} will be paid before {sale.store.name} can collect.
                      </>
                    ) : (
                      <>
                        <span className="font-medium">Your wallet won&apos;t pay this.</span>{" "}
                        {checks.filter((c) => !c.pass)[0]?.detail ?? "A check did not pass."}
                      </>
                    )}
                  </p>
                </div>
                <button onClick={() => setShowAll((v) => !v)} className="mt-3 pl-9 text-[13px] text-ink-2 underline decoration-ink/20 underline-offset-4">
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
              <p className="mt-4 rounded-md bg-amber-2 px-4 py-3 text-[13px] text-amber">
                This sale was stopped before any money moved: {failedCapacity.map((c) => c.label.toLowerCase()).join(", ")}.
              </p>
            )}
            <button
              onClick={pay}
              disabled={!review?.payable || sale.state !== "awaiting_payment"}
              className="mt-6 w-full rounded-full bg-ink py-4 text-[16px] text-paper transition hover:bg-clay disabled:cursor-not-allowed disabled:opacity-40"
            >
              Pay {ckb(sale.retail_amount, 2)}
            </button>
            <p className="mt-3 text-center text-[12px] text-muted">
              Paid from Tillshare&apos;s demo testnet wallet. No setup needed, nothing of real value moves.
            </p>
            {sale.artifacts && (
              <details className="mt-6 rounded-md border hairline p-4 text-[13px]">
                <summary className="cursor-pointer text-ink-2">Pay with your own Fiber wallet instead</summary>
                <div className="mt-4 grid gap-4 sm:grid-cols-[auto_1fr] sm:items-start">
                  <QRCodeSVG value={sale.artifacts.retailer_invoice} size={132} bgColor="transparent" fgColor="#1b1915" />
                  <p className="leading-relaxed text-ink-2">
                    This is the store&apos;s invoice. Check that its payment hash matches the brand&apos;s signed authorization (
                    <span className="font-mono">{short(sale.payment_hash)}</span>) before paying. Your wallet needs a route to the Tillshare hub on
                    testnet.
                  </p>
                </div>
              </details>
            )}
          </div>
        )}

        {started && (
          <div className="mt-8">
            <ol className="space-y-5">
              {PROGRESS.map((p, i) => {
                const reached = step >= ORDER.indexOf(p.key);
                const failed = ["refunding", "refunded"].includes(sale.state);
                return (
                  <li key={p.key} className="flex gap-4">
                    <motion.span
                      animate={{ backgroundColor: reached ? "#2f5b44" : "#ebe4d7", color: reached ? "#f4efe6" : "#8a8174" }}
                      className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full text-[12px]"
                    >
                      {reached ? "✓" : i + 1}
                    </motion.span>
                    <div className={failed && !reached ? "opacity-40" : ""}>
                      <p className="text-[16px]">{p.label}</p>
                      <p className="text-[13px] text-muted">{p.hint}</p>
                    </div>
                  </li>
                );
              })}
            </ol>
            <AnimatePresence>
              {sale.state === "settled" && (
                <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mt-8 rounded-[10px] border border-moss bg-moss-2/40 p-6">
                  <p className="display text-[32px]">Receipt</p>
                  <dl className="mt-4 grid grid-cols-2 gap-y-2 text-[14px]">
                    <dt className="text-muted">Paid to {sale.brand.name}</dt>
                    <dd className="text-right">{ckb(sale.brand_amount)}</dd>
                    <dt className="text-muted">Paid to {sale.store.name}</dt>
                    <dd className="text-right">{ckb(BigInt(sale.retail_amount) - BigInt(sale.brand_amount))}</dd>
                    <dt className="text-muted">Settled in</dt>
                    <dd className="text-right">{paidAt && settledAt ? ms(settledAt - paidAt) : "—"}</dd>
                    <dt className="text-muted">Payment hash</dt>
                    <dd className="text-right font-mono text-[12px]">{short(sale.payment_hash)}</dd>
                  </dl>
                  <Link href={`/proof/${sale.payment_hash}`} className="mt-6 inline-block rounded-full bg-ink px-5 py-2.5 text-[14px] text-paper hover:bg-clay">
                    See the proof the brand was paid first
                  </Link>
                </motion.div>
              )}
              {["refunding", "refunded"].includes(sale.state) && (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mt-8 rounded-[10px] border border-brick/40 bg-brick-2/50 p-6">
                  <p className="display text-[28px]">{sale.state === "refunded" ? "Your payment was released" : "Releasing your payment"}</p>
                  <p className="mt-2 text-[14px] text-ink-2">{sale.failure ?? "The brand could not be paid, so the store could not collect."}</p>
                  <Link href={`/proof/${sale.payment_hash}`} className="mt-4 inline-block text-[14px] text-clay underline underline-offset-4">
                    See what happened
                  </Link>
                </motion.div>
              )}
            </AnimatePresence>
            {!sale.terminal && (
              <p className="mt-6 flex items-center gap-2 text-[13px] text-muted">
                <StatePill state={sale.state} /> updating live
              </p>
            )}
          </div>
        )}
        {err && <p className="mt-6 rounded-md bg-brick-2 px-4 py-3 text-[14px] text-brick">{err}</p>}
      </div>
    </section>
  );
}
