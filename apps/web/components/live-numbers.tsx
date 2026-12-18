"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { ckb, ms } from "@/lib/format";

export interface Metrics {
  settled: number;
  volume: string;
  brand_payouts: string;
  store_committed: string;
  turnover: number | null;
  max_concurrent_brand_legs: number;
  latency_ms: { hold_to_settle_p50: number | null; hold_to_settle_p95: number | null; samples: number };
  fees: { customer_total: string; store_to_brand_total: string };
  counts: Record<string, number>;
}

export function useMetrics(interval = 15_000) {
  const [m, setM] = useState<Metrics | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      api<Metrics>("/api/metrics")
        .then((r) => alive && (setM(r), setErr(null)))
        .catch((e) => alive && setErr((e as Error).message));
    load();
    const t = setInterval(load, interval);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [interval]);
  return { m, err };
}

export function LiveNumbers() {
  const { m, err } = useMetrics();
  const items = [
    { label: "Protected sales settled", value: m ? m.settled.toLocaleString() : "—" },
    { label: "Paid to brands first", value: m ? ckb(m.brand_payouts, 0) : "—" },
    { label: "Store capital turnover", value: m?.turnover != null ? `${m.turnover.toFixed(2)}×` : "—", note: m ? `on ${ckb(m.store_committed, 0)} committed` : undefined },
    { label: "Median hold to settle", value: m ? ms(m.latency_ms.hold_to_settle_p50) : "—", note: m ? `${m.latency_ms.samples} samples` : undefined },
  ];
  return (
    <div className="mt-6">
      <div className="grid grid-cols-2 gap-x-8 gap-y-8 md:grid-cols-4">
        {items.map((it) => (
          <div key={it.label} className="border-t border-ink pt-4">
            <p className="display text-[44px] leading-none md:text-[56px]">{it.value}</p>
            <p className="mt-3 text-[13px] text-ink-2">{it.label}</p>
            {it.note && <p className="mt-1 font-mono text-[11px] text-muted">{it.note}</p>}
          </div>
        ))}
      </div>
      {err && <p className="mt-4 text-[13px] text-brick">Live numbers unavailable: {err}</p>}
    </div>
  );
}
