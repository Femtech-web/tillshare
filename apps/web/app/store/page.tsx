"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { api, workspaceSession, type PublicSale } from "@/lib/api";
import { ago, ckb, ckbNumber } from "@/lib/format";
import { Stat, StatePill } from "@/components/ui";

interface Overview {
  store: { name: string; kind: string; pubkey: string };
  capacity: { outbound: string; inbound: string; in_flight_out: string; in_flight_in: string; reserved: { outbound: string; inbound: string } };
  margin_earned: string;
  settled: number;
  open: PublicSale[];
  brands: {
    id: string;
    name: string;
    offline: boolean;
    sold: number;
    paid_to_brand: string;
    products: { sku: string; title: string; image: string; retailPrice: string; brandShare: string; available: number }[];
  }[];
}

const RECOVERY_COPY: Record<string, string> = {
  awaiting_payment: "Checkout is open. No customer money has moved yet; it expires on its own after 15 minutes.",
  held: "The customer's payment is held. The engine pays the brand next, or releases the payment if that is unsafe.",
  paying_brand: "The brand payment is in flight. It will either succeed (then the sale settles) or fail (then the customer is refunded).",
  brand_paid: "The brand is paid. Only settlement can follow; cancelling is refused by the node.",
  refunding: "The brand could not be paid. The customer's held payment is being released.",
};

export default function Store() {
  const [o, setO] = useState<Overview | null>(null);
  const [sales, setSales] = useState<PublicSale[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [created, setCreated] = useState<PublicSale | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    api<Overview>("/api/retailer/overview").then(setO).catch((e) => setErr(e.message));
    api<PublicSale[]>("/api/sales?limit=25").then(setSales).catch(() => undefined);
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  async function createCheckout(sku: string) {
    setBusy(sku);
    setErr(null);
    try {
      setCreated(await api<PublicSale>("/api/checkouts", { method: "POST", body: JSON.stringify({ sku, qty: 1 }) }));
      load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function recheck(id: string) {
    const session = await workspaceSession("retailer");
    await api(`/api/retailer/sales/${id}/reconcile`, { method: "POST", session }).catch((e) => setErr(e.message));
    load();
  }

  const freeOut = o ? BigInt(o.capacity.outbound) - BigInt(o.capacity.reserved.outbound) : 0n;
  const typicalShare = 9n * 100_000_000n;
  const link = created && typeof window !== "undefined" ? `${window.location.origin}/checkout/${created.id}` : "";

  return (
    <section className="mx-auto max-w-[1240px] px-5 pt-12 md:px-8">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <p className="eyebrow">Store workspace · demo</p>
          <h1 className="display mt-3 text-[56px] md:text-[72px]">{o?.store.name ?? "Common Room"}</h1>
        </div>
        <p className="max-w-md text-[14px] leading-relaxed text-ink-2">
          You sell consigned stock and keep your margin. You never hold a brand&apos;s share: every sale pays the brand before you can collect.
        </p>
      </div>
      {err && <p className="mt-6 rounded-md bg-brick-2 px-4 py-3 text-[14px] text-brick">{err}</p>}

      <div className="mt-12 grid grid-cols-2 gap-8 md:grid-cols-4">
        <Stat label="Margin earned" value={o ? ckb(o.margin_earned) : "—"} note={o ? `${o.settled} settled sales` : undefined} />
        <Stat label="Can pay brands now" value={o ? ckb(freeOut.toString(), 0) : "—"} note="outgoing capacity, minus reservations" />
        <Stat label="Can receive now" value={o ? ckb(o.capacity.inbound, 0) : "—"} note="incoming capacity from the hub" />
        <Stat
          label="Sales it can carry at once"
          value={o ? Math.max(0, Number(freeOut / (typicalShare + typicalShare / 200n))) : "—"}
          note="at a 9 CKB brand share; each sale frees its capacity in about a second"
        />
      </div>

      {o && (
        <div className="mt-6 h-2 overflow-hidden rounded-full bg-paper-2" title="Outgoing capacity in flight to brands">
          <div
            className="h-full bg-clay transition-all"
            style={{ width: `${Math.min(100, (ckbNumber(o.capacity.in_flight_out) / Math.max(1, ckbNumber(o.capacity.outbound) + ckbNumber(o.capacity.in_flight_out))) * 100)}%` }}
          />
        </div>
      )}

      {created && (
        <div className="mt-10 grid gap-6 rounded-[10px] border border-ink/15 bg-card p-6 md:grid-cols-[auto_1fr] md:items-center">
          <QRCodeSVG value={link} size={140} bgColor="transparent" fgColor="#1b1915" />
          <div>
            <p className="eyebrow">Protected checkout ready</p>
            <p className="display mt-2 text-[30px]">
              {created.product.title} · {ckb(created.retail_amount, 0)}
            </p>
            <p className="mt-1 text-[14px] text-ink-2">
              {created.brand.name} signed order {created.order}. Show this code to the customer or send the link.
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              <Link href={`/checkout/${created.id}`} className="rounded-full bg-ink px-5 py-2.5 text-[14px] text-paper hover:bg-clay">
                Open as customer
              </Link>
              <button onClick={() => navigator.clipboard?.writeText(link)} className="rounded-full border border-ink/20 px-5 py-2.5 text-[14px]">
                Copy link
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="mt-16 grid gap-14 lg:grid-cols-[1.3fr_1fr]">
        <div>
          <p className="eyebrow">Consigned inventory</p>
          {(o?.brands ?? []).map((b) => (
            <div key={b.id} className="mt-6">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b hairline pb-3">
                <Link href={`/brands/${b.id}`} className="display text-[28px] hover:text-clay">
                  {b.name}
                </Link>
                <span className="text-[13px] text-muted">
                  {b.offline ? <span className="text-brick">offline · sales paused</span> : `${b.sold} sold · ${ckb(b.paid_to_brand, 0)} paid to brand`}
                </span>
              </div>
              <ul className="divide-y divide-line">
                {b.products.map((p) => (
                  <li key={p.sku} className="flex items-center gap-4 py-3">
                    <Image src={p.image} alt="" width={64} height={64} className="h-14 w-14 rounded object-cover" />
                    <div className="flex-1">
                      <p className="text-[15px]">{p.title}</p>
                      <p className="text-[12px] text-muted">
                        {ckb(p.retailPrice, 0)} · brand {ckb(p.brandShare, 0)} · you {ckb(BigInt(p.retailPrice) - BigInt(p.brandShare), 0)} · {p.available} left
                      </p>
                    </div>
                    <button
                      onClick={() => createCheckout(p.sku)}
                      disabled={!!busy || b.offline}
                      className="rounded-full border border-ink/20 px-4 py-2 text-[13px] transition hover:border-ink disabled:opacity-40"
                    >
                      {busy === p.sku ? "Requesting…" : "Create checkout"}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div>
          <p className="eyebrow">Needs attention</p>
          <div className="mt-6 space-y-3">
            {o && o.open.length === 0 && <p className="text-[14px] text-muted">No sales in progress. Interrupted sales appear here with what happens next.</p>}
            {(o?.open ?? []).map((s) => (
              <div key={s.id} className="rounded-md border hairline bg-card p-4">
                <div className="flex items-center justify-between">
                  <p className="text-[14px]">
                    {s.product.title} · {s.order}
                  </p>
                  <StatePill state={s.state} />
                </div>
                <p className="mt-2 text-[13px] leading-snug text-ink-2">{RECOVERY_COPY[s.state]}</p>
                <button onClick={() => recheck(s.id)} className="mt-3 text-[12px] text-clay underline underline-offset-4">
                  Re-check node state now
                </button>
              </div>
            ))}
          </div>

          <p className="eyebrow mt-12">Recent sales</p>
          <ul className="mt-4 divide-y divide-line">
            {sales.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 py-3 text-[14px]">
                <div>
                  <p>{s.product.title}</p>
                  <p className="text-[12px] text-muted">
                    {s.brand.name} · {ago(s.created_at)}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <StatePill state={s.state} />
                  {["settled", "refunded"].includes(s.state) && (
                    <Link href={`/proof/${s.payment_hash}`} className="text-[12px] text-clay underline underline-offset-4">
                      proof
                    </Link>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
