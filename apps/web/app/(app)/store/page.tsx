"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { api, downloadCsv, saveCheckoutToken, workspaceSession, type PublicSale } from "@/lib/api";
import { ago, ckb, ms } from "@/lib/format";
import { AppShell, Balance, Empty, Panel } from "@/components/app-shell";
import { StatePill } from "@/components/ui";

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
  recent: PublicSale[];
}

const NEXT: Record<string, string> = {
  awaiting_payment: "Checkout open. No customer money has moved; it expires by itself after 15 minutes.",
  held: "Customer payment held. The engine pays the brand next, or releases the payment if that is unsafe.",
  paying_brand: "Paying the brand. If the node can't confirm the outcome yet, the sale waits rather than guessing.",
  brand_paid: "Brand paid. Only settlement can follow; the node refuses cancellation.",
  refunding: "The brand couldn't be paid. Releasing the customer's payment; marked refunded once it has left your channel.",
};

export default function Store() {
  const [o, setO] = useState<Overview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [created, setCreated] = useState<{ sale: PublicSale; link: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [invite, setInvite] = useState<string | null>(null);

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
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  async function sell(sku: string) {
    setBusy(sku);
    setErr(null);
    try {
      const session = await workspaceSession("retailer");
      const sale = await api<PublicSale>("/api/checkouts", { method: "POST", session, body: JSON.stringify({ sku, qty: 1 }) });
      if (sale.access_token) saveCheckoutToken(sale.id, sale.access_token);
      setCreated({ sale, link: `${window.location.origin}/checkout/${sale.id}#t=${sale.access_token ?? ""}` });
      load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function makeInvite() {
    setErr(null);
    try {
      const session = await workspaceSession("retailer");
      const r = await api<{ path: string }>("/api/retailer/invites", { method: "POST", session, body: JSON.stringify({ note: "Consign with Common Room" }) });
      setInvite(`${window.location.origin}${r.path}`);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function recheck(id: string) {
    const session = await workspaceSession("retailer");
    await api(`/api/retailer/sales/${id}/reconcile`, { method: "POST", session }).catch((e) => setErr(e.message));
    load();
  }

  const freeOut = o ? BigInt(o.capacity.outbound) - BigInt(o.capacity.reserved.outbound) : 0n;
  const csv = (brand?: string) =>
    downloadCsv(`/api/retailer/statement.csv${brand ? `?brand=${brand}` : ""}`, `common-room-${brand ?? "all-brands"}-statement.csv`).catch((e) => setErr(e.message));

  return (
    <AppShell
      kicker="Store workspace · demo"
      title={o?.store.name ?? "Common Room"}
      sections={[
        { id: "overview", label: "Overview" },
        { id: "sell", label: "Sell" },
        { id: "vendors", label: "Vendors and statements" },
        { id: "attention", label: "Needs attention" },
        { id: "activity", label: "Activity" },
      ]}
      actions={
        <>
          <button onClick={() => csv()} className="rounded-full px-4 py-2 text-[13px] text-forest ring-1 ring-line hover:ring-forest">
            Export statements (CSV)
          </button>
          <button onClick={makeInvite} className="rounded-full bg-forest px-4 py-2 text-[13px] text-ivory hover:bg-forest-3">
            Invite a brand
          </button>
        </>
      }
    >
      {err && <p role="alert" className="mt-6 rounded-lg bg-brick-2 px-4 py-3 text-[14px] text-brick">{err}</p>}
      {invite && (
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-citron-2 px-5 py-4 text-[14px] text-forest">
          <span>
            Invite link for a new brand: <span className="break-all font-mono text-[12px]">{invite}</span>
          </span>
          <button onClick={() => navigator.clipboard?.writeText(invite)} className="rounded-full bg-forest px-4 py-1.5 text-[12px] text-ivory">
            Copy
          </button>
        </div>
      )}

      <div id="overview" className="mt-8 grid scroll-mt-20 grid-cols-2 gap-3 xl:grid-cols-4">
        <Balance tone="dark" label="Net margin kept" value={o ? ckb(o.totals.net_margin, 2) : "—"} note={o ? `${o.totals.settled} settled sales · after ${ckb(o.totals.routing_fees, 3)} routing fees` : undefined} />
        <Balance label="Paid to your brands" value={o ? ckb(o.totals.paid_to_brands, 0) : "—"} note="each before you collected the sale" />
        <Balance label="Ready to pay brands" value={o ? ckb(freeOut.toString(), 0) : "—"} note={o ? `of ${ckb(o.committed, 0)} committed; reservations excluded` : undefined} />
        <Balance label="Room to receive" value={o ? ckb(o.capacity.inbound, 0) : "—"} note="incoming capacity from the hub" />
      </div>
      <p className="mt-3 text-[12px] text-muted">
        Margins and fees are reconciled from the nodes after each sale. Capacity limits how many brand payments can be in flight at once; it is not a
        throughput figure.
      </p>

      <div className="mt-8 grid gap-6 2xl:grid-cols-[1.4fr_1fr]">
        <Panel id="sell" title="Sell consigned stock">
          {created && (
            <div className="mb-5 grid gap-5 rounded-[14px] bg-forest p-5 text-ivory sm:grid-cols-[auto_1fr] sm:items-center">
              <div className="rounded-lg bg-ivory p-2">
                <QRCodeSVG value={created.link} size={128} bgColor="#f5f0e6" fgColor="#0d2a1f" />
              </div>
              <div>
                <p className="eyebrow text-citron">Protected checkout ready</p>
                <p className="display mt-2 text-[24px]">
                  {created.sale.product.title} · {ckb(created.sale.retail_amount, 0)}
                </p>
                <p className="mt-1 text-[13px] text-ivory/70">
                  {created.sale.brand.name} signed order {created.sale.order}. The customer scans this code; the link carries the right to pay it.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link href={`/checkout/${created.sale.id}`} className="rounded-full bg-citron px-4 py-2 text-[13px] font-medium text-forest">
                    Open as customer
                  </Link>
                  <button onClick={() => navigator.clipboard?.writeText(created.link)} className="rounded-full px-4 py-2 text-[13px] ring-1 ring-ivory/30">
                    Copy link
                  </button>
                </div>
              </div>
            </div>
          )}
          <ul className="divide-y divide-line">
            {(o?.vendors ?? []).flatMap((v) =>
              v.products.map((p) => (
                <li key={p.sku} className="flex flex-wrap items-center gap-4 py-3">
                  <Image src={p.image} alt="" width={56} height={56} className="h-12 w-12 rounded-lg object-cover" />
                  <div className="min-w-[180px] flex-1">
                    <p className="text-[14px]">{p.title}</p>
                    <p className="text-[12px] text-muted">
                      {v.name} · {ckb(p.retailPrice, 0)} · brand {ckb(p.brandShare, 0)} · you {ckb(BigInt(p.retailPrice) - BigInt(p.brandShare), 0)} · {p.available} on
                      consignment
                    </p>
                  </div>
                  <button
                    onClick={() => sell(p.sku)}
                    disabled={!!busy || v.offline || p.available < 1}
                    className="rounded-full px-4 py-2 text-[13px] text-forest ring-1 ring-line transition hover:ring-forest disabled:opacity-40"
                  >
                    {busy === p.sku ? "Asking the brand…" : "Create checkout"}
                  </button>
                </li>
              )),
            )}
          </ul>
          {!o && <Empty>Loading consigned stock…</Empty>}
        </Panel>

        <Panel id="attention" title="Needs attention" aside={<span className="text-[12px] text-muted">{o?.open.length ?? 0} open</span>}>
          {o && o.open.length === 0 ? (
            <Empty>Nothing in progress. Interrupted or unresolved sales appear here with what happens next.</Empty>
          ) : (
            <ul className="space-y-3">
              {(o?.open ?? []).map((s) => (
                <li key={s.id} className="rounded-xl bg-ivory p-4 ring-1 ring-line">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-[14px]">
                      {s.product.title} <span className="text-muted">· {s.order}</span>
                    </p>
                    <StatePill state={s.state} />
                  </div>
                  <p className="mt-2 text-[13px] leading-snug text-ink-2">{NEXT[s.state]}</p>
                  <div className="mt-2 flex items-center justify-between text-[12px] text-muted">
                    <span>unchanged for {ms(s.age_ms)}</span>
                    <button onClick={() => recheck(s.id)} className="text-forest underline underline-offset-4">
                      Re-check with the node
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel
        id="vendors"
        title="Vendors and statements"
        className="mt-6"
        aside={o && o.private_pilot_brands > 0 ? <span className="text-[12px] text-muted">+ {o.private_pilot_brands} private pilot brands</span> : null}
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-[14px]">
            <thead className="text-[12px] text-muted">
              <tr className="border-b border-line">
                <th className="pb-2 font-normal">Brand</th>
                <th className="pb-2 font-normal">Consigning since</th>
                <th className="pb-2 text-right font-normal">Items sold</th>
                <th className="pb-2 text-right font-normal">Sales</th>
                <th className="pb-2 text-right font-normal">Paid to brand</th>
                <th className="pb-2 text-right font-normal">Your net margin</th>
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
                    <span className="ml-2 text-[11px] text-muted">{v.kind === "pilot" ? (v.via === "invite" ? "pilot · invited" : "pilot") : "demo"}</span>
                    {v.offline && <span className="ml-2 text-[11px] text-brick">offline</span>}
                  </td>
                  <td className="py-3 text-ink-2">{ago(v.since)}</td>
                  <td className="num py-3 text-right">{v.sold}</td>
                  <td className="num py-3 text-right">{ckb(v.sales_volume, 0)}</td>
                  <td className="num py-3 text-right text-moss">{ckb(v.paid_to_brand, 0)}</td>
                  <td className="num py-3 text-right">{ckb(v.net_margin, 2)}</td>
                  <td className="py-3 text-right">
                    <button onClick={() => csv(v.id)} className="text-[12px] text-forest underline underline-offset-4">
                      CSV
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel id="activity" title="Activity" className="mt-6">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-[14px]">
            <thead className="text-[12px] text-muted">
              <tr className="border-b border-line">
                <th className="pb-2 font-normal">Order</th>
                <th className="pb-2 font-normal">Item</th>
                <th className="pb-2 text-right font-normal">Sale</th>
                <th className="pb-2 pl-6 font-normal">Status</th>
                <th className="pb-2 text-right font-normal">When</th>
                <th className="pb-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {(o?.recent ?? []).map((s) => (
                <tr key={s.id}>
                  <td className="py-3 font-mono text-[12px] text-ink-2">{s.order}</td>
                  <td className="py-3">
                    {s.product.title} <span className="text-muted">· {s.brand.name}</span>
                  </td>
                  <td className="num py-3 text-right">{ckb(s.retail_amount, 0)}</td>
                  <td className="py-3 pl-6">
                    <StatePill state={s.state} />
                  </td>
                  <td className="py-3 text-right text-ink-2">{ago(s.created_at)}</td>
                  <td className="py-3 text-right">
                    {["settled", "refunded", "missed"].includes(s.state) && (
                      <Link href={`/proof/${s.payment_hash}`} className="text-[12px] text-forest underline underline-offset-4">
                        Proof
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {o && o.recent.length === 0 && <Empty>No sales yet. Create a checkout above to make the first one.</Empty>}
        </div>
      </Panel>
    </AppShell>
  );
}
