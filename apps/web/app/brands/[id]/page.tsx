"use client";

import Image from "next/image";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, workspaceSession } from "@/lib/api";
import { ago, ckb } from "@/lib/format";
import { Stat } from "@/components/ui";

interface Overview {
  profile: { id: string; name: string; craft: string; story: string };
  pubkey: string;
  offline: boolean;
  earnings: { spendable: string; receivable: string; channels: { id: string; outpoint: string | null }[] } | null;
  products: { sku: string; title: string; image: string; retailPrice: string; brandShare: string; stock: number; available: number }[];
  sales: { payment_hash: string; sku: string; qty: number; order_id: string; amount: string; status: string; created_at: number; sale: string | null }[];
  upstream: { payment_hash: string; amount: string; note: string; status: string; fee: string | null; before_receivable: string; after_receivable: string | null; created_at: number }[];
}

const STATUS: Record<string, [string, string]> = {
  Paid: ["Paid to you", "text-moss"],
  Open: ["Authorized, unpaid", "text-ink-2"],
  Received: ["Arriving", "text-amber"],
  Cancelled: ["Withdrawn", "text-muted"],
  Expired: ["Expired unpaid", "text-muted"],
};

export default function Brand() {
  const { id } = useParams<{ id: "brand-a" | "brand-b" }>();
  const [o, setO] = useState<Overview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [amount, setAmount] = useState("40");
  const [note, setNote] = useState("Clay and glaze restock");
  const [invoice, setInvoice] = useState<{ invoice: string; amount: string; note: string } | null>(null);
  const [result, setResult] = useState<{ status: string; fee: string; before: { spendable: string; receivable: string }; after: { spendable: string; receivable: string } } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<Overview>(`/api/brands/${id}/overview`).then(setO).catch((e) => setErr(e.message)), [id]);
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
      const session = await workspaceSession(id);
      setInvoice(await api(`/api/brands/${id}/upstream-invoice`, { method: "POST", session, body: JSON.stringify({ amount: Number(amount), note }) }));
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
      const session = await workspaceSession(id);
      setResult(await api(`/api/brands/${id}/pay-upstream`, { method: "POST", session, body: JSON.stringify({ invoice: invoice.invoice, note: invoice.note }) }));
      setInvoice(null);
      load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const paid = o?.sales.filter((s) => s.status === "Paid") ?? [];
  const other = id === "brand-a" ? "brand-b" : "brand-a";

  return (
    <section className="mx-auto max-w-[1240px] px-5 pt-12 md:px-8">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <p className="eyebrow">Brand workspace · demo</p>
          <h1 className="display mt-3 text-[56px] md:text-[72px]">{o?.profile.name ?? "…"}</h1>
          <p className="mt-2 text-[14px] text-ink-2">{o?.profile.craft}</p>
        </div>
        <div className="text-right text-[13px] text-muted">
          <p>
            Signing key <span className="font-mono">{o?.pubkey.slice(0, 14)}…</span>
          </p>
          <Link href={`/brands/${other}`} className="mt-2 inline-block text-clay underline underline-offset-4">
            Switch to the other demo brand
          </Link>
        </div>
      </div>
      {o?.offline && <p className="mt-6 rounded-md bg-brick-2 px-4 py-3 text-[14px] text-brick">This brand is offline right now. Stores cannot sell its stock until it returns.</p>}
      {err && <p className="mt-6 rounded-md bg-brick-2 px-4 py-3 text-[14px] text-brick">{err}</p>}

      <div className="mt-12 grid grid-cols-2 gap-8 md:grid-cols-4">
        <Stat label="Earned, in your channel" value={o?.earnings ? ckb(o.earnings.spendable) : "—"} note="spendable now, withdrawable on-chain" />
        <Stat label="Can still receive" value={o?.earnings ? ckb(o.earnings.receivable, 0) : "—"} note="the hub's side of your channel" />
        <Stat label="Sales paid to you" value={paid.length} note={`${paid.reduce((a, s) => a + s.qty, 0)} items`} />
        <Stat label="Paid before the store" value={paid.length ? "Every one" : "—"} note="the store needed your node's secret to collect" />
      </div>

      <div className="mt-16 grid gap-14 lg:grid-cols-[1.2fr_1fr]">
        <div>
          <p className="eyebrow">Your terms at Common Room</p>
          <table className="mt-4 w-full text-left text-[14px]">
            <thead className="text-[12px] text-muted">
              <tr className="border-b hairline">
                <th className="py-2 font-normal">Product</th>
                <th className="py-2 font-normal">Shelf price</th>
                <th className="py-2 font-normal">Your share</th>
                <th className="py-2 text-right font-normal">In stock</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {(o?.products ?? []).map((p) => (
                <tr key={p.sku}>
                  <td className="flex items-center gap-3 py-3">
                    <Image src={p.image} alt="" width={48} height={48} className="h-11 w-11 rounded object-cover" />
                    {p.title}
                  </td>
                  <td>{ckb(p.retailPrice, 0)}</td>
                  <td className="text-moss">{ckb(p.brandShare, 0)}</td>
                  <td className="text-right">
                    {p.available} / {p.stock}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-[12px] leading-relaxed text-muted">
            Your node signs these terms into every sale authorization. The store cannot change the price, quantity or your share without the
            customer&apos;s wallet refusing the checkout.
          </p>

          <p className="eyebrow mt-14">Sales</p>
          <ul className="mt-4 divide-y divide-line">
            {(o?.sales ?? []).slice(0, 14).map((s) => (
              <li key={s.payment_hash} className="flex items-center justify-between gap-3 py-3 text-[14px]">
                <div>
                  <p>
                    {o?.products.find((p) => p.sku === s.sku)?.title ?? s.sku} × {s.qty}
                  </p>
                  <p className="text-[12px] text-muted">
                    {s.order_id} · {ago(s.created_at)}
                  </p>
                </div>
                <div className="flex items-center gap-4">
                  <span className={STATUS[s.status]?.[1] ?? "text-ink-2"}>
                    {STATUS[s.status]?.[0] ?? s.status} · {ckb(s.amount, 0)}
                  </span>
                  {s.status === "Paid" && (
                    <Link href={`/proof/${s.payment_hash}`} className="text-[12px] text-clay underline underline-offset-4">
                      receipt
                    </Link>
                  )}
                </div>
              </li>
            ))}
            {o && o.sales.length === 0 && <li className="py-3 text-[14px] text-muted">No sales yet. Buy something in the shop to see one arrive.</li>}
          </ul>
        </div>

        <div>
          <div className="rounded-[10px] border hairline bg-card p-6">
            <p className="eyebrow">Spend your proceeds</p>
            <p className="display mt-3 text-[30px] leading-tight">Pay your own supplier from what you earned.</p>
            <p className="mt-3 text-[14px] leading-relaxed text-ink-2">
              Sparrow Clay Works (a demo supplier) sends you an invoice. You pay it straight from your sale proceeds, with no top-up, and the
              payment frees room in your channel to receive the next sales.
            </p>
            {!invoice && (
              <div className="mt-5 grid gap-3 sm:grid-cols-[110px_1fr_auto]">
                <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" className="rounded-md border hairline bg-paper px-3 py-2.5 text-[14px]" aria-label="Amount in CKB" />
                <input value={note} onChange={(e) => setNote(e.target.value)} className="rounded-md border hairline bg-paper px-3 py-2.5 text-[14px]" aria-label="What it is for" />
                <button onClick={requestInvoice} disabled={busy} className="rounded-full bg-ink px-5 py-2.5 text-[14px] text-paper hover:bg-clay disabled:opacity-40">
                  Get invoice
                </button>
              </div>
            )}
            {invoice && (
              <div className="mt-5 rounded-md border hairline p-4">
                <p className="text-[14px]">
                  Sparrow Clay Works asks for <span className="text-clay">{ckb(invoice.amount)}</span> · {invoice.note}
                </p>
                <p className="mt-1 break-all font-mono text-[11px] text-muted">{invoice.invoice.slice(0, 64)}…</p>
                <button onClick={payInvoice} disabled={busy} className="mt-4 rounded-full bg-ink px-5 py-2.5 text-[14px] text-paper hover:bg-clay disabled:opacity-40">
                  {busy ? "Paying…" : "Pay from earnings"}
                </button>
              </div>
            )}
            {result && (
              <dl className="mt-5 grid grid-cols-[1fr_auto_auto] gap-x-4 gap-y-1 text-[13px]">
                <dt className="text-muted" />
                <dd className="text-muted">before</dd>
                <dd className="text-muted">after</dd>
                <dt>Earned, spendable</dt>
                <dd>{ckb(result.before.spendable)}</dd>
                <dd>{ckb(result.after.spendable)}</dd>
                <dt>Can still receive</dt>
                <dd>{ckb(result.before.receivable)}</dd>
                <dd className="text-moss">{ckb(result.after.receivable)}</dd>
                <dt className="col-span-3 mt-2 text-moss">
                  {result.status} · routing fee {ckb(result.fee, 4)}
                </dt>
              </dl>
            )}
          </div>

          <p className="eyebrow mt-10">Supplier payments</p>
          <ul className="mt-3 divide-y divide-line">
            {(o?.upstream ?? []).map((u) => (
              <li key={u.payment_hash} className="flex justify-between py-3 text-[14px]">
                <span>
                  {u.note} <span className="text-muted">· {ago(u.created_at)}</span>
                </span>
                <span className={u.status === "Success" ? "text-moss" : "text-ink-2"}>
                  {ckb(u.amount)} · {u.status}
                </span>
              </li>
            ))}
            {o && o.upstream.length === 0 && <li className="py-3 text-[14px] text-muted">None yet.</li>}
          </ul>
        </div>
      </div>
    </section>
  );
}
