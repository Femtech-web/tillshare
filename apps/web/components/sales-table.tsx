"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { api, type PublicSale } from "@/lib/api";
import { ago, ckb, ckbFee, ms } from "@/lib/format";
import { Button, Dialog, ErrorState, Hash, Skeleton, StatePill } from "./ui";

export type SaleRow = PublicSale & { channel: string; brand_node_status: string | null };
interface Page {
  total: number;
  page: number;
  size: number;
  rows: SaleRow[];
}

const FILTERS: { key: string; label: string; states: string }[] = [
  { key: "all", label: "All", states: "" },
  { key: "complete", label: "Complete", states: "settled" },
  { key: "progress", label: "In progress", states: "awaiting_payment,held,paying_brand,brand_paid,refunding" },
  { key: "refunded", label: "Refunded", states: "refunded" },
  { key: "unpaid", label: "Expired unpaid", states: "expired,blocked" },
  { key: "missed", label: "Missed collection", states: "missed" },
];
const SIZES = [10, 20, 50];

const NODE_STATUS: Record<string, string> = {
  Paid: "Paid to the brand",
  Open: "Reserved, unpaid",
  Received: "Arriving",
  Cancelled: "Released, unpaid",
  Expired: "Expired, unpaid",
};

export function SalesTable(props: { endpoint: string; session?: string | null; perspective: "store" | "brand"; anchor?: string }) {
  return (
    <Suspense fallback={<Rows loading />}>
      <Inner {...props} />
    </Suspense>
  );
}

function Inner({ endpoint, session, perspective, anchor = "activity" }: { endpoint: string; session?: string | null; perspective: "store" | "brand"; anchor?: string }) {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const filter = FILTERS.find((f) => f.key === params.get("status")) ?? FILTERS[0]!;
  const size = SIZES.includes(Number(params.get("size"))) ? Number(params.get("size")) : 10;
  const page = Math.max(1, Number(params.get("page")) || 1);
  const order = params.get("order") === "oldest" ? "oldest" : "newest";
  const q = params.get("q") ?? "";

  const [text, setText] = useState(q);
  const [data, setData] = useState<Page | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState<SaleRow | null>(null);

  const set = useCallback(
    (next: Record<string, string | number | null>, resetPage = true) => {
      const sp = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(next)) {
        if (v === null || v === "" || (k === "status" && v === "all") || (k === "order" && v === "newest") || (k === "size" && v === 10) || (k === "page" && v === 1)) sp.delete(k);
        else sp.set(k, String(v));
      }
      if (resetPage && !("page" in next)) sp.delete("page");
      router.replace(`${path}${sp.size ? `?${sp}` : ""}#${anchor}`, { scroll: false });
    },
    [params, path, router, anchor],
  );

  useEffect(() => {
    const t = setTimeout(() => text !== q && set({ q: text }), 300);
    return () => clearTimeout(t);
  }, [text, q, set]);

  const query = useMemo(() => {
    const sp = new URLSearchParams({ page: String(page), size: String(size), order });
    if (q) sp.set("q", q);
    if (filter.states) sp.set("status", filter.states);
    return `${endpoint}?${sp}`;
  }, [endpoint, page, size, order, q, filter.states]);

  const load = useCallback(
    (quiet = false) => {
      if (!quiet) setLoading(true);
      api<Page>(query, { session })
        .then((r) => {
          setData(r);
          setErr(null);
        })
        .catch((e) => setErr((e as Error).message))
        .finally(() => setLoading(false));
    },
    [query, session],
  );

  useEffect(() => {
    load();
  }, [load]);

  // Refresh quietly while any visible sale is still moving.
  useEffect(() => {
    if (!data?.rows.some((r) => !r.terminal)) return;
    const t = setInterval(() => load(true), 4000);
    return () => clearInterval(t);
  }, [data, load]);

  const pages = data ? Math.max(1, Math.ceil(data.total / size)) : 1;
  const from = data && data.total ? (page - 1) * size + 1 : 0;
  const to = data ? Math.min(page * size, data.total) : 0;
  const filtered = !!q || filter.key !== "all";

  return (
    <div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-[200px] flex-1 text-[12px] text-ink-2">
          Search
          <input
            type="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={perspective === "store" ? "Order, item or brand" : "Order or item"}
            className="mt-1 w-full rounded-lg bg-ivory px-3 py-2 text-[14px] text-ink ring-1 ring-line focus:ring-forest"
          />
        </label>
        <label className="text-[12px] text-ink-2">
          Sort
          <select value={order} onChange={(e) => set({ order: e.target.value })} className="mt-1 block rounded-lg bg-ivory px-3 py-2 text-[14px] text-ink ring-1 ring-line">
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
        </label>
        <label className="text-[12px] text-ink-2">
          Rows
          <select value={size} onChange={(e) => set({ size: Number(e.target.value) })} className="mt-1 block rounded-lg bg-ivory px-3 py-2 text-[14px] text-ink ring-1 ring-line">
            {SIZES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div role="group" aria-label="Filter by status" className="mt-3 flex flex-wrap gap-1.5">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            onClick={() => set({ status: f.key })}
            aria-pressed={f.key === filter.key}
            className={`rounded-full px-3 py-1.5 text-[13px] transition ${f.key === filter.key ? "bg-forest text-ivory" : "text-ink-2 ring-1 ring-line hover:ring-forest"}`}
          >
            {f.label}
          </button>
        ))}
      </div>

      <p className="mt-4 text-[13px] text-ink-2" aria-live="polite">
        {data ? (data.total ? `Showing ${from}–${to} of ${data.total} ${filtered ? "matching " : ""}${data.total === 1 ? "sale" : "sales"}` : "") : "Loading sales…"}
      </p>

      {err && (
        <div className="mt-3">
          <ErrorState message={`Couldn't load sales: ${err}`} onRetry={() => load()} />
        </div>
      )}

      {!err && loading && !data && <Rows loading />}
      {!err && data && data.rows.length === 0 && (
        <div className="mt-3 rounded-xl border border-dashed border-line px-5 py-8 text-center text-[14px] text-ink-2">
          {filtered ? (
            <>
              No sales match these filters.{" "}
              <button onClick={() => (setText(""), set({ q: null, status: "all" }))} className="text-forest underline underline-offset-4">
                Clear filters
              </button>
            </>
          ) : perspective === "store" ? (
            "No sales yet. Create a checkout above to make the first one."
          ) : (
            "No sales yet. When a store sells your item, it appears here as soon as you're paid."
          )}
        </div>
      )}

      {data && data.rows.length > 0 && (
        <div className={loading ? "opacity-60 transition" : "transition"}>
          <table className="mt-2 hidden w-full text-left text-[14px] lg:table">
            <thead className="text-[12px] text-ink-2">
              <tr className="border-b border-line">
                <th className="py-2 font-normal">Order</th>
                <th className="py-2 font-normal">Item</th>
                <th className="py-2 text-right font-normal">{perspective === "store" ? "Sale" : "Your share"}</th>
                <th className="py-2 pl-6 font-normal">Status</th>
                <th className="py-2 text-right font-normal">When</th>
                <th className="py-2">
                  <span className="sr-only">Details</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.rows.map((s) => (
                <tr key={s.id} className="hover:bg-ivory-2/50">
                  <td className="whitespace-nowrap py-3 pr-4 font-mono text-[12px] text-ink-2">{s.order}</td>
                  <td className="py-3">
                    {s.product.title}
                    {perspective === "store" && <span className="text-ink-2"> · {s.brand.name}</span>}
                    {s.channel === "scenario" && <span className="ml-2 rounded bg-ivory-2 px-1.5 py-0.5 text-[11px] text-ink-2">test scenario</span>}
                  </td>
                  <td className="num whitespace-nowrap py-3 text-right">{ckb(perspective === "store" ? s.retail_amount : s.brand_amount)}</td>
                  <td className="py-3 pl-6">
                    <StatePill state={s.state} />
                  </td>
                  <td className="whitespace-nowrap py-3 pl-4 text-right text-ink-2">{ago(s.created_at)}</td>
                  <td className="whitespace-nowrap py-3 pl-4 text-right">
                    <Button variant="link" className="text-[13px]" onClick={() => setOpen(s)}>
                      Details<span className="sr-only"> for order {s.order}</span>
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <ul className="mt-2 divide-y divide-line lg:hidden">
            {data.rows.map((s) => (
              <li key={s.id}>
                <button onClick={() => setOpen(s)} className="flex w-full items-start justify-between gap-3 py-3 text-left">
                  <span className="min-w-0">
                    <span className="block truncate text-[15px] text-ink">{s.product.title}</span>
                    <span className="block text-[12px] text-ink-2">
                      {s.order} · {perspective === "store" ? `${s.brand.name} · ` : ""}
                      {ago(s.created_at)}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1.5">
                    <span className="num text-[14px]">{ckb(perspective === "store" ? s.retail_amount : s.brand_amount)}</span>
                    <StatePill state={s.state} />
                  </span>
                </button>
              </li>
            ))}
          </ul>

          <nav aria-label="Pagination" className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-4">
            <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => set({ page: page - 1 }, false)}>
              ← Previous
            </Button>
            <span className="text-[13px] text-ink-2">
              Page {Math.min(page, pages)} of {pages}
            </span>
            <Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => set({ page: page + 1 }, false)}>
              Next →
            </Button>
          </nav>
        </div>
      )}

      <SaleDetail sale={open} perspective={perspective} onClose={() => setOpen(null)} />
    </div>
  );
}

function Rows({ loading }: { loading?: boolean }) {
  if (!loading) return null;
  return (
    <div className="mt-3 space-y-3" aria-hidden>
      {Array.from({ length: 5 }, (_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  );
}

const EXPLAIN: Record<string, string> = {
  settled: "The brand was paid its share first, then the store collected the sale.",
  refunded: "The brand couldn't be paid, so the store never collected. The customer's payment was released, confirmed by the store's payment account.",
  expired: "The customer never paid. The reserved unit went back on the shelf.",
  blocked: "The checkout was stopped before any money moved.",
  missed: "The brand was paid, but the customer's payment expired before the store collected. The store bears that loss.",
  awaiting_payment: "Waiting for the customer to pay. Unpaid checkouts expire after 15 minutes.",
  held: "The customer's payment is held at the store; the brand is paid next.",
  paying_brand: "The store is paying the brand. If the payment system can't confirm the outcome yet, the sale waits rather than guessing.",
  brand_paid: "The brand is paid. The store collects next; cancellation is no longer possible.",
  refunding: "The brand couldn't be paid. Releasing the customer's payment; marked refunded once the store's payment account confirms it.",
};

function SaleDetail({ sale, perspective, onClose }: { sale: SaleRow | null; perspective: "store" | "brand"; onClose: () => void }) {
  const [full, setFull] = useState<PublicSale | null>(null);
  useEffect(() => {
    setFull(null);
    if (sale) api<PublicSale>(`/api/checkouts/${sale.id}`).then(setFull).catch(() => undefined);
  }, [sale]);
  const s = full ?? sale;
  const l = s?.ledger;
  const settledAt = s?.timeline?.find((t) => t.type === "settled")?.at;
  const heldAt = s?.timeline?.find((t) => t.type === "held")?.at;
  return (
    <Dialog open={!!sale} onClose={onClose} title={s ? `Order ${s.order}` : "Sale"}>
      {s && (
        <div className="space-y-6">
          <div>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[18px] text-forest">{s.product.title}</p>
                <p className="text-[13px] text-ink-2">
                  {s.brand.name} · sold at {s.store.name} · {new Date(s.created_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
                </p>
              </div>
              <StatePill state={s.state} />
            </div>
            <p className="mt-3 text-[14px] leading-relaxed text-ink">{EXPLAIN[s.state]}</p>
            {s.failure && <p className="mt-2 text-[13px] text-ink-2">Details: {s.failure}</p>}
          </div>

          <div>
            <h3 className="text-[13px] font-medium text-ink-2">Receipt</h3>
            <dl className="mt-2 divide-y divide-line rounded-xl bg-card text-[14px] ring-1 ring-line">
              <Line k="Customer paid for the item" v={ckb(l?.invoice_amount ?? s.retail_amount)} />
              {l?.customer_fee != null && <Line k="…plus network fee (customer)" v={ckbFee(l.customer_fee)} />}
              <Line k={`Received by ${s.brand.name}`} v={s.state === "settled" || s.state === "missed" ? ckb(l?.brand_receipt ?? s.brand_amount) : `${ckb(s.brand_amount)} (not paid)`} strong={perspective === "brand"} />
              <Line k="Store margin" v={s.state === "settled" ? ckb(l?.gross_margin ?? BigInt(s.retail_amount) - BigInt(s.brand_amount)) : "—"} strong={perspective === "store"} />
              {l && <Line k="…less the store's fee to pay the brand" v={ckbFee(l.store_fee)} />}
              {heldAt && settledAt && <Line k="Payment held to complete" v={ms(settledAt - heldAt)} />}
            </dl>
            {s.state === "settled" && !l && <p className="mt-2 text-[12px] text-ink-2">Still being confirmed; the figures shown are the agreed terms.</p>}
          </div>

          <div>
            <h3 className="text-[13px] font-medium text-ink-2">References</h3>
            <dl className="mt-2 space-y-2 text-[13px]">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-ink-2">Order</dt>
                <dd className="font-mono text-[12px]">{s.order}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-ink-2">Payment hash (receipt reference)</dt>
                <dd>
                  <Hash value={s.payment_hash} />
                </dd>
              </div>
              {sale?.brand_node_status && (
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-ink-2">Brand&apos;s account shows</dt>
                  <dd>{NODE_STATUS[sale.brand_node_status] ?? sale.brand_node_status}</dd>
                </div>
              )}
            </dl>
          </div>

          {s.timeline && s.timeline.length > 0 && (
            <div>
              <h3 className="text-[13px] font-medium text-ink-2">Timeline</h3>
              <ol className="mt-2 space-y-1 font-mono text-[12px] text-ink-2">
                {s.timeline.map((t, i) => (
                  <li key={i} className="flex gap-3">
                    <span className="w-[86px] shrink-0">{new Date(t.at).toLocaleTimeString([], { hour12: false })}</span>
                    <span className="text-ink">{t.type.replace(/_/g, " ")}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}

          {s.terminal && (
            <Button href={`/proof/${s.payment_hash}`} variant="primary" size="md">
              Open the full proof
            </Button>
          )}
          <p className="text-[12px] text-ink-2">
            The proof page checks the brand&apos;s signature and the released payment secret, and shows what each party&apos;s payment account reports.{" "}
            <Link href="/proof" className="underline underline-offset-4">
              How proofs work
            </Link>
          </p>
        </div>
      )}
    </Dialog>
  );
}

function Line({ k, v, strong }: { k: string; v: React.ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-4 py-2.5">
      <dt className="text-ink-2">{k}</dt>
      <dd className={`num ${strong ? "font-medium text-forest" : "text-ink"}`}>{v}</dd>
    </div>
  );
}
