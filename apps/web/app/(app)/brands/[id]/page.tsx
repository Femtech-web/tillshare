"use client";

import Image from "next/image";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, downloadCsv, pilotBrands, workspaceSession } from "@/lib/api";
import { ago, ckb, ckbFee } from "@/lib/format";
import { AppShell, Balance, Empty, Panel } from "@/components/app-shell";
import { Button, ErrorState, Notice, Skeleton } from "@/components/ui";
import { SalesTable } from "@/components/sales-table";

interface Overview {
  profile: { id: string; name: string; craft: string; story: string; kind: string };
  pubkey: string;
  offline: boolean;
  earnings: { spendable: string; receivable: string; custody: "pilot-node-subledger" | "own-node"; channels: { id: string; outpoint: string | null }[] } | null;
  received_total: string;
  products: { sku: string; title: string; image: string; retailPrice: string; brandShare: string; stock: number; available: number }[];
  retailers: { retailer_id: string; name: string; status: string; via: string; created_at: number }[];
  by_sku: Record<string, { sold: number; held: number }>;
  paid_count: number;
  upstream: { payment_hash: string; amount: string; note: string; status: string; fee: string | null; created_at: number }[];
}

export default function Brand() {
  const { id } = useParams<{ id: string }>();
  const [o, setO] = useState<Overview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [amount, setAmount] = useState("20");
  const [note, setNote] = useState("Materials for the next batch");
  const [restockSku, setRestockSku] = useState("");
  const [units, setUnits] = useState("2");
  const [invoice, setInvoice] = useState<{ invoice: string; amount: string; note: string; fee_cap?: string } | null>(null);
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

  const pilot = o?.profile.kind === "pilot";
  const token = pilotBrands().find((p) => p.id === id)?.token;
  const field = "rounded-lg bg-ivory px-3 py-2 text-[14px] text-ink ring-1 ring-line focus:ring-forest";
  const inputCls = `mt-1 w-full ${field}`;
  const spentOnSupplies = (o?.upstream ?? []).filter((u) => u.status === "Success").reduce((a, u) => a + BigInt(u.amount), 0n);
  const amountOk = Number(amount) > 0 && Number(amount) <= 500;

  return (
    <AppShell
      kicker={pilot ? "Brand workspace · your testnet pilot" : "Brand workspace · demo"}
      title={o?.profile.name ?? (err ? "Brand" : "Loading…")}
      sections={[
        { id: "balance", label: "Balance" },
        { id: "inventory", label: "Inventory" },
        { id: "restock", label: "Pay supplier and restock" },
        { id: "sales", label: "Sales history" },
        { id: "stores", label: "Stores" },
      ]}
      actions={
        o && (
          <Button variant="secondary" size="sm" onClick={() => downloadCsv(`/api/brands/${id}/statement.csv`, `${id}-statement.csv`, token).catch((e) => setErr(e.message))}>
            Download statement (CSV)
          </Button>
        )
      }
    >
      {err && !o && (
        <div className="mt-6">
          <ErrorState message={err.includes("private") ? "This pilot brand belongs to another browser. Set up your own in the pilot." : `Couldn't load this brand: ${err}`} onRetry={load} />
        </div>
      )}
      {err && o && (
        <Notice tone="error" className="mt-6">
          {err}
        </Notice>
      )}
      {o?.offline && (
        <Notice tone="warn" className="mt-6">
          This brand&apos;s payment account is offline. Stores can&apos;t open checkouts for its items until it&apos;s back, so no sale can complete without paying it.
        </Notice>
      )}

      <div id="balance" className="mt-8 grid scroll-mt-20 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Balance
          tone="citron"
          kind="Balance now"
          label="Available to spend"
          value={o?.earnings ? ckbFee(o.earnings.spendable) : <Skeleton className="h-8 w-32 bg-forest/10" />}
          note="Sale proceeds you can pay out now"
        />
        <Balance
          kind="Running total"
          label="Received from stores"
          value={o ? ckb(o.received_total) : <Skeleton className="h-8 w-32" />}
          note={o ? `${o.paid_count} sale${o.paid_count === 1 ? "" : "s"}, each paid before the store collected` : undefined}
        />
        <Balance kind="Running total" label="Paid to your supplier" value={o ? ckb(spentOnSupplies) : <Skeleton className="h-8 w-32" />} note="Spent from proceeds over Fiber" />
        <Balance
          kind="Stock now"
          label="Units on consignment"
          value={o ? o.products.reduce((a, p) => a + p.available, 0).toLocaleString() : <Skeleton className="h-8 w-20" />}
          note={o ? `${o.products.length} product${o.products.length === 1 ? "" : "s"} at ${o.retailers.length} store${o.retailers.length === 1 ? "" : "s"}` : undefined}
        />
      </div>
      {o?.earnings && (
        <p className="mt-3 text-[12px] text-ink-2">
          {o.earnings.custody === "pilot-node-subledger"
            ? "Testnet pilot: your balance is kept in a payment account Tillshare runs for pilot brands, worked out from the payments made to you. A real brand would have its own."
            : `Held in this brand's own payment channel${o.earnings.channels.length === 1 ? "" : "s"} on CKB testnet.`}{" "}
          Your profile, products and stock are records in Tillshare&apos;s app; the payments settle over Fiber on CKB testnet. Totals here are for this brand only.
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
                    <p className="text-[15px] text-ink">{p.title}</p>
                    <p className="text-[13px] text-ink-2">
                      Shelf price {ckb(p.retailPrice)} · your share {ckb(p.brandShare)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="num text-[18px] text-forest">{p.available.toLocaleString()} available</p>
                    <p className="text-[12px] text-ink-2">
                      {o?.by_sku[p.sku]?.sold ?? 0} sold
                      {(o?.by_sku[p.sku]?.held ?? 0) > 0 && ` · ${o!.by_sku[p.sku]!.held} held by open checkouts`}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-4 text-[12px] leading-snug text-ink-2">
            Stock is counted on your side, not the store's. A checkout reserves a unit when you approve it; an unpaid checkout releases it.
          </p>
        </Panel>

        <Panel id="restock" title="Pay your supplier, then restock">
          <p className="text-[13px] leading-relaxed text-ink-2">
            Spend sale proceeds on materials without waiting for a payout run. When the supplier is paid, the units you choose go back on consignment.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-[110px_1fr]">
            <label className="text-[12px] text-ink-2">
              Amount (CKB)
              <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" aria-invalid={!amountOk} className={inputCls} />
            </label>
            <label className="text-[12px] text-ink-2">
              What for
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={60} className={inputCls} />
            </label>
            <label className="text-[12px] text-ink-2 sm:col-span-2">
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
          {!amountOk && <p className="mt-2 text-[12px] text-brick">Enter an amount between 0 and 500 CKB.</p>}
          {o?.earnings && amountOk && Number(amount) * 1e8 * 1.005 + 1e6 > Number(o.earnings.spendable) && (
            <p className="mt-2 text-[12px] text-amber">That&apos;s more than your available {ckb(o.earnings.spendable)}; the payment will be refused.</p>
          )}
          {!invoice ? (
            <Button onClick={requestInvoice} disabled={busy || !o || !amountOk} className="mt-4">
              {busy ? "Asking Sparrow Clay Works…" : "Get invoice from Sparrow Clay Works"}
            </Button>
          ) : (
            <div className="mt-4 rounded-xl bg-ivory p-4 ring-1 ring-line">
              <p className="text-[13px]">
                Sparrow Clay Works invoiced <span className="num">{ckb(invoice.amount)}</span> for “{invoice.note}”.
              </p>
              <p className="mt-1 break-all font-mono text-[11px] text-ink-2">{invoice.invoice.slice(0, 64)}…</p>
              {invoice.fee_cap && (
                <p className="mt-2 text-[12px] text-ink-2">
                  Routing fee: at most {ckbFee(invoice.fee_cap)}. That cap is held from your balance until the payment finishes; you&apos;re charged the actual fee.
                </p>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="accent" onClick={payInvoice} disabled={busy}>
                  {busy ? "Paying over Fiber…" : `Pay ${ckb(invoice.amount)} from proceeds`}
                </Button>
                <Button variant="secondary" onClick={() => setInvoice(null)} disabled={busy}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
          {result && (
            <Notice tone={result.status === "Success" ? "success" : "error"} className="mt-4">
              {result.status === "Success"
                ? `Supplier paid (network fee ${ckbFee(result.fee)}).${result.restocked ? ` ${result.restocked.units} ${result.restocked.units === 1 ? "unit is" : "units are"} back on consignment.` : ""}`
                : ["Created", "Inflight"].includes(result.status)
                  ? "Payment still in progress. The amount and its fee cap stay reserved from your balance; the restock is applied once the payment succeeds."
                  : `Payment ${result.status.toLowerCase()}. No money left your balance and nothing was restocked.`}
            </Notice>
          )}
          {o && o.upstream.length > 0 && (
            <ul className="mt-5 divide-y divide-line border-t border-line text-[13px]">
              {o.upstream.slice(0, 5).map((u) => (
                <li key={u.payment_hash} className="flex justify-between gap-3 py-2">
                  <span className="text-ink-2">{u.note}</span>
                  <span className={`num ${u.status === "Success" ? "text-forest" : "text-ink-2"}`}>
                    {u.status === "Success" ? "−" : ""}
                    {ckb(u.amount)} · {ago(u.created_at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel id="sales" title="Sales history" className="mt-6">
        <SalesTable endpoint={`/api/brands/${id}/sales`} session={token} perspective="brand" anchor="sales" />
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
                  <p className="text-[12px] text-ink-2">
                    {r.via === "invite" ? "Joined by the store's invitation" : r.via === "pilot-request" ? "Joined through the testnet pilot" : "Demo relationship"} · since{" "}
                    {new Date(r.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                  </p>
                </div>
                <span className="rounded-full bg-moss-2 px-2.5 py-1 text-[12px] text-moss">{r.status === "active" ? "Active" : r.status}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-4 text-[12px] leading-snug text-ink-2">
          A store can only sell your items through a checkout you approve, so ending a relationship stops new sales immediately.
        </p>
      </Panel>
    </AppShell>
  );
}
