"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { ckb, ms } from "@/lib/format";

interface Metrics {
  settled: number;
  money: { invoice_volume: string; brand_receipts: string; store_net_margin: string; store_routing_fees: string; customer_routing_fees: string; brand_node_paid_confirmations: string };
  latency_ms: { hold_to_brand_paid_p50: number | null; hold_to_settle_p50: number | null; samples: number };
}
interface BrandOverview {
  profile: { name: string };
  earnings: { spendable: string; receivable: string } | null;
  received_total: string;
  upstream: { note: string; amount: string; status: string }[];
}
interface StoreOverview {
  vendors: { id: string; name: string; sold: number; paid_to_brand: string; net_margin: string }[];
  totals: { settled: number; paid_to_brands: string; net_margin: string };
}

function useJson<T>(path: string, every = 20_000) {
  const [v, setV] = useState<T | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => api<T>(path).then((r) => alive && setV(r)).catch(() => undefined);
    load();
    const t = setInterval(load, every);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [path, every]);
  return v;
}

export function LiveStrip() {
  const m = useJson<Metrics>("/api/metrics");
  const items = [
    { v: m ? String(m.settled) : "—", l: "sales completed on CKB testnet" },
    { v: m ? ckb(m.money.brand_receipts) : "—", l: "paid to brands in test CKB, each before the store collected" },
    { v: m ? ms(m.latency_ms.hold_to_brand_paid_p50) : "—", l: "median from the customer's payment being held to the brand being paid" },
    { v: m ? `${m.money.brand_node_paid_confirmations} of ${m.settled}` : "—", l: "sales confirmed Paid by the brand's own node" },
  ];
  return (
    <div className="grid grid-cols-2 gap-x-6 gap-y-8 md:grid-cols-4">
      {items.map((i) => (
        <div key={i.l}>
          <p className="display num text-[40px] text-citron md:text-[48px]">{i.v}</p>
          <p className="mt-2 max-w-[26ch] text-[13px] leading-snug text-ivory/75">{i.l}</p>
        </div>
      ))}
    </div>
  );
}

export function BrandPreview() {
  const b = useJson<BrandOverview>("/api/brands/brand-a/overview");
  return (
    <Link href="/brands/brand-a" className="group block rounded-[18px] bg-forest p-6 text-ivory ring-1 ring-forest transition hover:ring-citron">
      <div className="flex items-center justify-between">
        <p className="eyebrow text-citron">Brand workspace</p>
        <span className="text-[12px] text-ivory/75">{b?.profile.name ?? "Halden Ceramics"}</span>
      </div>
      <p className="mt-6 text-[13px] text-ivory/75">Available to spend, in its own channel</p>
      <p className="display num mt-1 text-[44px]">{b?.earnings ? ckb(b.earnings.spendable) : "—"}</p>
      <div className="mt-5 grid grid-cols-2 gap-4 border-t border-ivory/15 pt-4 text-[13px]">
        <div>
          <p className="text-ivory/75">Received from sales</p>
          <p className="num mt-1">{b ? ckb(b.received_total) : "—"}</p>
        </div>
        <div>
          <p className="text-ivory/75">Room to receive</p>
          <p className="num mt-1">{b?.earnings ? ckb(b.earnings.receivable) : "—"}</p>
        </div>
      </div>
      <p className="mt-5 text-[12px] text-citron group-hover:underline">Open the brand workspace →</p>
    </Link>
  );
}

export function StorePreview() {
  const s = useJson<StoreOverview>("/api/retailer/overview");
  return (
    <Link href="/store" className="group block rounded-[18px] bg-card p-6 ring-1 ring-line transition hover:ring-forest">
      <div className="flex items-center justify-between">
        <p className="eyebrow text-forest">Store workspace</p>
        <span className="text-[12px] text-ink-2">Common Room</span>
      </div>
      <table className="mt-5 w-full text-[13px]">
        <thead className="text-left text-ink-2">
          <tr>
            <th className="pb-2 font-normal">Vendor</th>
            <th className="pb-2 text-right font-normal">Sold</th>
            <th className="pb-2 text-right font-normal">Paid to brand</th>
            <th className="pb-2 text-right font-normal">Your margin</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {(s?.vendors ?? []).slice(0, 3).map((v) => (
            <tr key={v.id}>
              <td className="py-2.5">{v.name}</td>
              <td className="num py-2.5 text-right">{v.sold}</td>
              <td className="num py-2.5 text-right text-moss">{ckb(v.paid_to_brand)}</td>
              <td className="num py-2.5 text-right">{ckb(v.net_margin)}</td>
            </tr>
          ))}
          {!s && (
            <tr>
              <td className="py-3 text-ink-2" colSpan={4}>
                Loading live statements…
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <p className="mt-4 text-[12px] text-ink-2">Every row is a completed sale, confirmed with each payment account. Export it as CSV.</p>
      <p className="mt-3 text-[12px] text-forest group-hover:underline">Open the store workspace →</p>
    </Link>
  );
}
