"use client";

import Image from "next/image";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, downloadCsv, pilotBrands, workspaceSession } from "@/lib/api";
import { ago, ckb } from "@/lib/format";
import { AppShell, Balance, Empty, Panel } from "@/components/app-shell";
import { StatePill } from "@/components/ui";

interface Overview {
  profile: { id: string; name: string; craft: string; story: string; kind: string };
  pubkey: string;
  offline: boolean;
  earnings: { spendable: string; receivable: string; custody: "pilot-node-subledger" | "own-node"; channels: { id: string; outpoint: string | null }[] } | null;
  received_total: string;
  products: { sku: string; title: string; image: string; retailPrice: string; brandShare: string; stock: number; available: number }[];
  retailers: { retailer_id: string; name: string; status: string; via: string; created_at: number }[];
  sales: { payment_hash: string; sku: string; qty: number; order_id: string; amount: string; status: string; created_at: number; sale: string | null }[];
  upstream: { payment_hash: string; amount: string; note: string; status: string; fee: string | null; created_at: number }[];
}

const STATUS: Record<string, [string, string]> = {
  Paid: ["Paid to you", "text-moss"],
  Open: ["Reserved for a checkout", "text-ink-2"],
  Reserving: ["Reserving", "text-ink-2"],
  Received: ["Arriving", "text-amber"],
  Cancelled: ["Released, unpaid", "text-muted"],
  Expired: ["Expired, unpaid", "text-muted"],
};

export default function Brand() {
  const { id } = useParams<{ id: string }>();
  const [o, setO] = useState<Overview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [amount, setAmount] = useState("20");
  const [note, setNote] = useState("Materials for the next batch");
  const [restockSku, setRestockSku] = useState("");
  const [units, setUnits] = useState("2");
  const [invoice, setInvoice] = useState<{ invoice: string; amount: string; note: string } | null>(null);
  const [result, setResult] = useState<{ status: string; fee: string; restocked: { sku: string; units: number } | null } | null>(null);
  const [busy, setBusy] = useState(false);

  const session = useCallback(async () => pilotBrands().find((p) => p.id === id)?.token ?? workspaceSession(id as "brand-a" | "brand-b"), [id]);

  const load = useCallback(
    () =>
      api<Overview>(`/api/brands/${id}/overview`, { session: pilotBrands().find((p) => p.id === id)?.token })
        .then((r) => {
          setO(r);
          setErr(null);
        })
        .catch((e) => setErr(e.message)),
    [id],
  );
  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  async function requestInvoice() {
    setBusy(true);
    setErr(null);
    setResult(null);
    try {
      setInvoice(await api(`/api/brands/${id}/upstream-invoice`, { method: "POST", session: await session(), body: JSON.stringify({ amount: Number(amount), note }) }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function payInvoice() {
    if (!invoice) return;
    setBusy(true);
    setErr(null);
    try {
      const restock = restockSku ? { sku: restockSku, units: Number(units) } : undefined;
      setResult(await api(`/api/brands/${id}/pay-upstream`, { method: "POST", session: await session(), body: JSON.stringify({ invoice: invoice.invoice, note: invoice.note, restock }) }));
      setInvoice(null);
      load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const paid = o?.sales.filter((s) => s.status === "Paid") ?? [];
  const pilot = o?.profile.kind === "pilot";
  const field = "rounded-lg bg-ivory px-3 py-2 text-[14px] text-ink ring-1 ring-line focus:ring-forest";
  const inputCls = `mt-1 w-full ${field}`;
  const count = (sku: string, statuses: string[]) => (o?.sales ?? []).filter((s) => s.sku === sku && statuses.includes(s.status)).reduce((a, s) => a + s.qty, 0);

  return (
    <AppShell
      kicker={pilot ? "Brand workspace · your testnet pilot" : "Brand workspace · demo"}
      title={o?.profile.name ?? (err ? "Brand" : "Loading…")}
      sections={[
        { id: "balance", label: "Balance" },
        { id: "inventory", label: "Inventory" },
        { id: "sales", label: "Sales history" },
        { id: "restock", label: "Pay supplier and restock" },
        { id: "stores", label: "Stores" },
      ]}
      actions={
        o && (
          <button
            onClick={() => downloadCsv(`/api/brands/${id}/statement.csv`, `${id}-statement.csv`, pilotBrands().find((p) => p.id === id)?.token).catch((e) => setErr(e.message))}
            className="rounded-full px-4 py-2 text-[13px] text-forest ring-1 ring-line hover:ring-forest"
          >
            Download statement (CSV)
          </button>
        )
      }
    >
      {err && <p role="alert" className="mt-6 rounded-lg bg-brick-2 px-4 py-3 text-[14px] text-brick">{err}</p>}
      {o?.offline && (
        <p className="mt-6 rounded-lg bg-amber-2 px-4 py-3 text-[14px] text-amber">
          This brand's node is offline. Stores can't open checkouts for its items until it is back, so no sale can complete without paying it.
        </p>
      )}

      <div id="balance" className="mt-8 grid scroll-mt-20 grid-cols-2 gap-3 xl:grid-cols-4">
        <Balance tone="citron" label="Available to spend" value={o?.earnings ? ckb(o.earnings.spendable, 2) : "—"} note="sale proceeds you can pay out now" />
        <Balance label="Received from stores" value={o ? ckb(o.received_total, 0) : "—"} note={`${paid.length} sale${paid.length === 1 ? "" : "s"}, each paid before the store collected`} />
        <Balance
          label="Products on consignment"
          value={o ? o.products.length : "—"}
          note={o ? `${o.products.reduce((a, p) => a + p.available, 0).toLocaleString()} units available at ${o.retailers.length} store${o.retailers.length === 1 ? "" : "s"}` : undefined}
        />
        <Balance label="Waiting on stores" value="0 CKB" note="Tillshare never lets a store owe you for a sale" />
      </div>
      {o?.earnings && (
        <p className="mt-3 text-[12px] text-muted">
          {o.earnings.custody === "pilot-node-subledger"
            ? "Testnet pilot: your balance is a sub-ledger on Tillshare's shared pilot node, reconciled from that node's paid invoices. A production brand runs its own node or a hosted one it controls."
            : `Held in this brand's own Fiber channel${o.earnings.channels.length === 1 ? "" : "s"} on CKB testnet.`}
        </p>
      )}

      <div className="mt-8 grid gap-6 2xl:grid-cols-[1.3fr_1fr]">
        <Panel id="inventory" title="Inventory on consignment">
          {o && o.products.length === 0 ? (
            <Empty>
              No products yet. <Link href="/pilot" className="text-forest underline underline-offset-4">Add one in the pilot setup</Link>.
            </Empty>
          ) : (
            <ul className="divide-y divide-line">
              {(o?.products ?? []).map((p) => (
                <li key={p.sku} className="flex flex-wrap items-center gap-4 py-3">
                  <Image src={p.image} alt="" width={56} height={56} className="h-12 w-12 rounded-lg object-cover" />
                  <div className="min-w-[160px] flex-1">
                    <p className="text-[14px]">{p.title}</p>
                    <p className="text-[12px] text-muted">
                      Shelf {ckb(p.retailPrice, 0)} · your share {ckb(p.brandShare, 0)} · {p.sku}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="num text-[18px] text-forest">{p.available}</p>
                    <p className="text-[11px] text-muted">
                      available · {count(p.sku, ["Paid"])} sold
                      {count(p.sku, ["Open", "Reserving", "Received"]) > 0 && ` · ${count(p.sku, ["Open", "Reserving", "Received"])} held by open checkouts`}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-4 text-[12px] leading-snug text-muted">
            Stock is counted by your node, not the store. A checkout reserves a unit when your node signs it; an unpaid checkout releases it.
          </p>
        </Panel>

        <Panel id="restock" title="Pay your supplier, then restock">
          <p className="text-[13px] leading-relaxed text-ink-2">
            Spend sale proceeds on materials without waiting for a payout run. When the supplier is paid, the units you choose go back on consignment.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-[110px_1fr]">
            <label className="text-[12px] text-muted">
              Amount (CKB)
              <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" className={inputCls} />
            </label>
            <label className="text-[12px] text-muted">
              What for
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={60} className={inputCls} />
            </label>
            <label className="text-[12px] text-muted sm:col-span-2">
              Restock after paying (optional)
              <div className="mt-1 flex gap-2">
                <select value={restockSku} onChange={(e) => setRestockSku(e.target.value)} className={`${field} min-w-0 flex-1`}>
                  <option value="">Don't restock</option>
                  {(o?.products ?? []).map((p) => (
                    <option key={p.sku} value={p.sku}>
                      {p.title}
                    </option>
                  ))}
                </select>
                <input value={units} onChange={(e) => setUnits(e.target.value)} inputMode="numeric" aria-label="Units" disabled={!restockSku} className={`${field} w-20 disabled:opacity-40`} />
              </div>
            </label>
          </div>
          {!invoice ? (
            <button onClick={requestInvoice} disabled={busy || !o} className="mt-4 rounded-full bg-forest px-5 py-2.5 text-[14px] text-ivory hover:bg-forest-3 disabled:opacity-40">
              {busy ? "Asking Sparrow Clay Works…" : "Get invoice from Sparrow Clay Works"}
            </button>
          ) : (
            <div className="mt-4 rounded-xl bg-ivory p-4 ring-1 ring-line">
              <p className="text-[13px]">
                Sparrow Clay Works invoiced <span className="num">{ckb(invoice.amount, 2)}</span> for “{invoice.note}”.
              </p>
              <p className="mt-1 break-all font-mono text-[11px] text-muted">{invoice.invoice.slice(0, 64)}…</p>
              <button onClick={payInvoice} disabled={busy} className="mt-3 rounded-full bg-citron px-5 py-2.5 text-[14px] font-medium text-forest disabled:opacity-40">
                {busy ? "Paying over Fiber…" : `Pay ${ckb(invoice.amount, 2)} from proceeds`}
              </button>
            </div>
          )}
          {result && (
            <p role="status" className={`mt-4 rounded-lg px-4 py-3 text-[13px] ${result.status === "Success" ? "bg-moss-2 text-moss" : "bg-brick-2 text-brick"}`}>
              {result.status === "Success"
                ? `Supplier paid (routing fee ${ckb(result.fee, 4)}).${result.restocked ? ` ${result.restocked.units} units restocked.` : ""}`
                : `Payment ${result.status.toLowerCase()}. Nothing was restocked.`}
            </p>
          )}
          {o && o.upstream.length > 0 && (
            <ul className="mt-5 divide-y divide-line border-t border-line text-[13px]">
              {o.upstream.slice(0, 5).map((u) => (
                <li key={u.payment_hash} className="flex justify-between gap-3 py-2">
                  <span className="text-ink-2">{u.note}</span>
                  <span className={`num ${u.status === "Success" ? "text-forest" : "text-muted"}`}>
                    {u.status === "Success" ? "−" : ""}
                    {ckb(u.amount, 2)} · {ago(u.created_at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel id="sales" title="Sales history" className="mt-6" aside={<span className="text-[12px] text-muted">from your node's invoices</span>}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-[14px]">
            <thead className="text-[12px] text-muted">
              <tr className="border-b border-line">
                <th className="pb-2 font-normal">Order</th>
                <th className="pb-2 font-normal">Item</th>
                <th className="pb-2 text-right font-normal">Your share</th>
                <th className="pb-2 pl-6 font-normal">On your node</th>
                <th className="pb-2 font-normal">Sale</th>
                <th className="pb-2 text-right font-normal">When</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {(o?.sales ?? []).slice(0, 40).map((s) => {
                const [label, tone] = STATUS[s.status] ?? [s.status, "text-ink-2"];
                const title = o?.products.find((p) => p.sku === s.sku)?.title ?? s.sku;
                return (
                  <tr key={s.payment_hash}>
                    <td className="py-3 font-mono text-[12px] text-ink-2">{s.order_id}</td>
                    <td className="py-3">{title}</td>
                    <td className="num py-3 text-right">{ckb(s.amount, 2)}</td>
                    <td className={`py-3 pl-6 text-[13px] ${tone}`}>{label}</td>
                    <td className="py-3">{s.sale && <StatePill state={s.sale} />}</td>
                    <td className="py-3 text-right text-ink-2">{ago(s.created_at)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {o && o.sales.length === 0 && (
            <Empty>No sales yet. When a store sells your item, it appears here as soon as your node is paid.</Empty>
          )}
        </div>
      </Panel>

      <Panel id="stores" title="Stores you consign with" className="mt-6">
        {o && o.retailers.length === 0 ? (
          <Empty>Not consigning anywhere yet.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {(o?.retailers ?? []).map((r) => (
              <li key={r.retailer_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p className="text-[14px]">{r.name}</p>
                  <p className="text-[12px] text-muted">
                    {r.via === "invite" ? "Joined by the store's invitation" : r.via === "pilot-request" ? "Joined through the testnet pilot" : "Demo relationship"} · since{" "}
                    {new Date(r.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                  </p>
                </div>
                <span className="rounded-full bg-moss-2 px-2.5 py-1 text-[12px] text-moss">{r.status === "active" ? "Active" : r.status}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-4 text-[12px] leading-snug text-muted">
          A store can only sell your items through a checkout your node signs, so ending a relationship stops new sales immediately.
        </p>
      </Panel>
    </AppShell>
  );
}
