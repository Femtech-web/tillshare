"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { api, downloadCsv, saveCheckoutToken, workspaceSession, type PublicSale } from "@/lib/api";
import { ago, ckb, ckbFee, ms } from "@/lib/format";
import { AppShell, Balance, Empty, Panel } from "@/components/app-shell";
import { Button, ErrorState, Notice, Skeleton, StatePill } from "@/components/ui";
import { SalesTable } from "@/components/sales-table";

interface Vendor {
  id: string;
  name: string;
  kind: string;
  since: number;
  via: string;
  offline: boolean;
  sold: number;
  sales_volume: string;
  paid_to_brand: string;
  net_margin: string;
  last_sale: number | null;
  products: { sku: string; title: string; image: string; retailPrice: string; brandShare: string; available: number }[];
}
interface Overview {
  store: { name: string };
  capacity: { outbound: string; inbound: string; in_flight_out: string; reserved: { outbound: string; inbound: string } };
  committed: string;
  totals: { settled: number; volume: string; paid_to_brands: string; gross_margin: string; routing_fees: string; net_margin: string };
  private_pilot_brands: number;
  open: (PublicSale & { age_ms: number })[];
  vendors: Vendor[];
}

const NEXT: Record<string, string> = {
  awaiting_payment: "Checkout open. No customer money has moved; it expires by itself after 15 minutes.",
  held: "Customer payment held. The brand is paid next, or the payment is released if that's unsafe.",
  paying_brand: "Paying the brand. If the payment system can't confirm the outcome yet, the sale waits rather than guessing.",
  brand_paid: "Brand paid. Only collection can follow; it can no longer be cancelled.",
  refunding: "The brand couldn't be paid. Releasing the customer's payment; marked refunded once your payment account confirms it.",
};

export default function Store() {
  const [o, setO] = useState<Overview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [created, setCreated] = useState<{ sale: PublicSale; link: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [invite, setInvite] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(() => {
    api<Overview>("/api/retailer/overview")
      .then((r) => {
        setO(r);
        setErr(null);
      })
      .catch((e) => setErr(e.message));
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [load]);

  // Follow the checkout the operator just created until it finishes.
  useEffect(() => {
    if (!created || created.sale.terminal) return;
    const t = setInterval(
      () =>
        api<PublicSale>(`/api/checkouts/${created.sale.id}`)
          .then((sale) => setCreated((c) => (c && c.sale.id === sale.id ? { ...c, sale } : c)))
          .catch(() => undefined),
      2000,
    );
    return () => clearInterval(t);
  }, [created]);

  const copy = (text: string, what: string) => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(what);
      setTimeout(() => setCopied(null), 1500);
    });
  };

  async function sell(sku: string) {
    setBusy(sku);
    setActionErr(null);
    try {
      const session = await workspaceSession("retailer");
      const sale = await api<PublicSale>("/api/checkouts", { method: "POST", session, body: JSON.stringify({ sku, qty: 1 }) });
      if (sale.access_token) saveCheckoutToken(sale.id, sale.access_token);
      setCreated({ sale, link: `${window.location.origin}/checkout/${sale.id}#t=${sale.access_token ?? ""}` });
      document.getElementById("sell")?.scrollIntoView({ behavior: "smooth", block: "start" });
      load();
    } catch (e) {
      setActionErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function makeInvite() {
    setActionErr(null);
    try {
      const session = await workspaceSession("retailer");
      const r = await api<{ path: string }>("/api/retailer/invites", { method: "POST", session, body: JSON.stringify({ note: "Consign with Common Room" }) });
      setInvite(`${window.location.origin}${r.path}`);
    } catch (e) {
      setActionErr((e as Error).message);
    }
  }

  async function recheck(id: string) {
    const session = await workspaceSession("retailer");
    await api(`/api/retailer/sales/${id}/reconcile`, { method: "POST", session }).catch((e) => setActionErr(e.message));
    load();
  }

  const csv = (brand?: string) =>
    downloadCsv(`/api/retailer/statement.csv${brand ? `?brand=${brand}` : ""}`, `common-room-${brand ?? "all-brands"}-statement.csv`).catch((e) => setActionErr(e.message));

  const freeOut = o ? BigInt(o.capacity.outbound) - BigInt(o.capacity.reserved.outbound) : 0n;
  const cs = created?.sale;

  return (
    <AppShell
      kicker="Store workspace · demo"
      title={o?.store.name ?? "Common Room"}
      sections={[
        { id: "overview", label: "Overview" },
        { id: "sell", label: "Sell" },
        { id: "attention", label: "Needs attention" },
        { id: "vendors", label: "Brands and statements" },
        { id: "activity", label: "Sales history" },
      ]}
      actions={
        <>
          <Button variant="secondary" size="sm" onClick={() => csv()}>
            Export statements (CSV)
          </Button>
          <Button size="sm" onClick={makeInvite}>
            Invite a brand
          </Button>
        </>
      }
    >
      {err && !o && (
        <div className="mt-6">
          <ErrorState message={`Couldn't reach the store's payment account: ${err}`} onRetry={load} />
        </div>
      )}
      {actionErr && (
        <Notice tone="error" className="mt-6">
          {actionErr}
        </Notice>
      )}
      {invite && (
        <Notice tone="info" className="mt-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>
              Send this link to a brand. It creates their testnet brand, already consigning with you:{" "}
              <span className="break-all font-mono text-[12px]">{invite}</span>
            </span>
            <Button size="sm" onClick={() => copy(invite, "invite")}>
              {copied === "invite" ? "Copied" : "Copy link"}
            </Button>
          </div>
        </Notice>
      )}

      <div id="overview" className="mt-8 grid scroll-mt-20 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Balance
          tone="dark"
          kind="Running total"
          label="Your margin, after fees"
          value={o ? ckb(o.totals.net_margin) : <Skeleton className="h-8 w-32 bg-ivory/10" />}
          note={o ? `${ckb(o.totals.gross_margin)} gross from ${o.totals.settled} completed sales, less ${ckbFee(o.totals.routing_fees)} in routing fees to pay brands` : undefined}
        />
        <Balance kind="Running total" label="Paid to brands" value={o ? ckb(o.totals.paid_to_brands) : <Skeleton className="h-8 w-32" />} note="Each paid before you collected that sale" />
        <Balance
          kind="Balance now"
          label="Available to pay brands"
          value={o ? ckb(freeOut.toString()) : <Skeleton className="h-8 w-32" />}
          note={o ? `Your funds on testnet, less ${ckb(o.capacity.reserved.outbound)} reserved for open checkouts` : undefined}
        />
        <Balance
          kind="Capacity now"
          label="Room for customer payments"
          value={o ? ckb(o.capacity.inbound) : <Skeleton className="h-8 w-32" />}
          note="How much more you can receive right now"
        />
      </div>
      <p className="mt-3 text-[12px] text-ink-2">
        Totals cover this store&apos;s sales for its demo brands and any pilot brands set up in this browser. Figures for every Tillshare testnet sale are on the{" "}
        <Link href="/proof" className="text-forest underline underline-offset-4">
          Proof page
        </Link>
        .
      </p>

      <div className="mt-8 grid gap-6 2xl:grid-cols-[1.4fr_1fr]">
        <Panel id="sell" title="Sell consigned stock" aside={<span className="text-[12px] text-ink-2">The brand approves each checkout</span>}>
          {cs && created && (
            <div className="mb-6 grid gap-5 rounded-[14px] bg-forest p-5 text-ivory sm:grid-cols-[auto_1fr] sm:items-start" aria-live="polite">
              <div className="w-fit rounded-lg bg-ivory p-2">
                <QRCodeSVG value={created.link} size={136} bgColor="#f5f0e6" fgColor="#0d2a1f" aria-label="Checkout QR code" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-[13px] text-ivory/75">Order {cs.order}</p>
                  <StatePill state={cs.state} />
                </div>
                <p className="display mt-2 text-[24px] leading-tight">
                  {cs.product.title} · {ckb(cs.retail_amount)}
                </p>
                <p className="mt-1 text-[13px] text-ivory/75">
                  {cs.brand.name} gets {ckb(cs.brand_amount)} first; you keep {ckb(BigInt(cs.retail_amount) - BigInt(cs.brand_amount))} after.
                </p>
                <p className="mt-3 text-[13px] text-ivory">
                  {cs.state === "awaiting_payment"
                    ? "Next: the customer scans this code, or opens the link, and pays. This updates when they do."
                    : cs.state === "settled"
                      ? `Complete. ${cs.brand.name} was paid, then you collected.`
                      : cs.terminal
                        ? "This checkout has ended. Its receipt is in Sales history."
                        : "Payment received. Paying the brand, then collecting."}
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button href={`/checkout/${cs.id}`} variant="accent" size="sm">
                    Open as the customer
                  </Button>
                  <Button variant="inverse" size="sm" onClick={() => copy(created.link, "link")}>
                    {copied === "link" ? "Copied" : "Copy checkout link"}
                  </Button>
                  {cs.terminal && (
                    <Button variant="inverse" size="sm" href={`/proof/${cs.payment_hash}`}>
                      Proof
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )}
          {!o && !err && (
            <div className="space-y-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          )}
          <ul className="divide-y divide-line">
            {(o?.vendors ?? []).flatMap((v) =>
              v.products.map((p) => {
                const unavailable = v.offline ? "Brand offline" : p.available < 1 ? "Out of stock" : null;
                return (
                  <li key={p.sku} className="flex flex-wrap items-center gap-4 py-3.5">
                    <Image src={p.image} alt="" width={56} height={56} className="h-12 w-12 rounded-lg object-cover" />
                    <div className="min-w-[180px] flex-1">
                      <p className="text-[15px] text-ink">
                        {p.title} <span className="text-ink-2">· {v.name}</span>
                      </p>
                      <p className="mt-0.5 text-[13px] text-ink-2">
                        <span className="num text-ink">{ckb(p.retailPrice)}</span> · brand gets {ckb(p.brandShare)} · you keep {ckb(BigInt(p.retailPrice) - BigInt(p.brandShare))}
                      </p>
                      <p className="text-[12px] text-ink-2">{p.available.toLocaleString()} available</p>
                    </div>
                    <Button variant="secondary" size="sm" onClick={() => sell(p.sku)} disabled={!!busy || !!unavailable}>
                      {busy === p.sku ? "Brand is signing…" : unavailable ?? "Create checkout"}
                    </Button>
                  </li>
                );
              }),
            )}
          </ul>
        </Panel>

        <Panel id="attention" title="Needs attention" aside={<span className="text-[12px] text-ink-2">{o ? `${o.open.length} open` : ""}</span>}>
          {o && o.open.length === 0 ? (
            <Empty>Nothing in progress. Interrupted or unresolved sales appear here with what happens next.</Empty>
          ) : (
            <ul className="space-y-3">
              {(o?.open ?? []).map((s) => (
                <li key={s.id} className="rounded-xl bg-ivory p-4 ring-1 ring-line">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-[14px]">
                      {s.product.title} <span className="text-ink-2">· {s.order}</span>
                    </p>
                    <StatePill state={s.state} />
                  </div>
                  <p className="mt-2 text-[13px] leading-snug text-ink">{NEXT[s.state]}</p>
                  <div className="mt-2 flex items-center justify-between text-[12px] text-ink-2">
                    <span>unchanged for {ms(s.age_ms)}</span>
                    <Button variant="link" className="text-[12px]" onClick={() => recheck(s.id)}>
                      Check again
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel
        id="vendors"
        title="Brands and statements"
        className="mt-6"
        aside={o && o.private_pilot_brands > 0 ? <span className="text-[12px] text-ink-2">+ {o.private_pilot_brands} private pilot brands</span> : null}
      >
        <table className="hidden w-full text-left text-[14px] lg:table">
          <thead className="text-[12px] text-ink-2">
            <tr className="border-b border-line">
              <th className="pb-2 font-normal">Brand</th>
              <th className="pb-2 text-right font-normal">Items sold</th>
              <th className="pb-2 text-right font-normal">Sales</th>
              <th className="pb-2 text-right font-normal">Paid to brand</th>
              <th className="pb-2 text-right font-normal">Your margin, after fees</th>
              <th className="pb-2 text-right font-normal">Statement</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {(o?.vendors ?? []).map((v) => (
              <tr key={v.id}>
                <td className="py-3">
                  <Link href={`/brands/${v.id}`} className="text-forest hover:underline">
                    {v.name}
                  </Link>
                  <span className="ml-2 text-[12px] text-ink-2">
                    {v.kind === "pilot" ? (v.via === "invite" ? "pilot, invited" : "pilot") : "demo"}
                    {v.last_sale ? ` · last sale ${ago(v.last_sale)}` : ""}
                  </span>
                  {v.offline && <span className="ml-2 text-[12px] text-brick">offline</span>}
                </td>
                <td className="num py-3 text-right">{v.sold}</td>
                <td className="num py-3 text-right">{ckb(v.sales_volume)}</td>
                <td className="num py-3 text-right">{ckb(v.paid_to_brand)}</td>
                <td className="num py-3 text-right">{ckb(v.net_margin)}</td>
                <td className="py-3 text-right">
                  <Button variant="link" className="text-[13px]" onClick={() => csv(v.id)}>
                    CSV<span className="sr-only"> statement for {v.name}</span>
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <ul className="divide-y divide-line lg:hidden">
          {(o?.vendors ?? []).map((v) => (
            <li key={v.id} className="py-3">
              <div className="flex items-center justify-between gap-3">
                <Link href={`/brands/${v.id}`} className="text-[15px] text-forest">
                  {v.name}
                </Link>
                <Button variant="link" className="text-[13px]" onClick={() => csv(v.id)}>
                  CSV<span className="sr-only"> statement for {v.name}</span>
                </Button>
              </div>
              <dl className="mt-1 grid grid-cols-3 gap-2 text-[12px] text-ink-2">
                <div>
                  <dt>Sold</dt>
                  <dd className="num text-[14px] text-ink">{v.sold}</dd>
                </div>
                <div>
                  <dt>Paid to brand</dt>
                  <dd className="num text-[14px] text-ink">{ckb(v.paid_to_brand)}</dd>
                </div>
                <div>
                  <dt>Your margin</dt>
                  <dd className="num text-[14px] text-ink">{ckb(v.net_margin)}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-[12px] text-ink-2">Figures are confirmed with each payment account after every sale. Statements list every completed sale with its fees.</p>
      </Panel>

      <Panel id="activity" title="Sales history" className="mt-6">
        <SalesTable endpoint="/api/retailer/sales" perspective="store" />
      </Panel>
    </AppShell>
  );
}
