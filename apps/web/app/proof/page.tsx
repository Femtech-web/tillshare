"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { ago, ckb, ms, short } from "@/lib/format";
import { useMetrics } from "@/components/live-numbers";
import { Tier } from "@/components/ui";
import { DEVNET } from "@/lib/devnet";

interface Run {
  id: string;
  kind: string;
  status: string;
  started_at: number;
  finished_at: number | null;
  result: Record<string, unknown> | null;
}
interface Network {
  network: string;
  explorer: string | null;
  nodes: { role: string; pubkey?: string; version?: string; commit?: string; error?: string; channels?: { peer: string; state: string; local: string; remote: string; funding_tx: string | null; explorer: string | null }[] }[];
}

const SCENARIOS: { kind: string; title: string; body: string }[] = [
  { kind: "protected-sale", title: "A protected sale", body: "A real checkout, paid by the demo wallet. The brand is paid, then the store settles." },
  { kind: "tampered-checkout", title: "Tampered checkouts", body: "Five manipulated checkouts built from real invoices. The wallet must refuse every one, then pay a genuine one." },
  { kind: "brand-fails-after-hold", title: "Brand fails after payment", body: "The brand drops off the network after the customer pays (a scenario-only order). The store's payment to the brand fails, so it must refund, never collect." },
  { kind: "brand-offline-continuity", title: "One brand offline", body: "One brand is offline. Its sale is refused before money moves while the other brand keeps selling." },
  { kind: "brand-spends-proceeds", title: "Brand pays its supplier", body: "A brand pays its own upstream supplier from sale proceeds, freeing room to receive more sales." },
  { kind: "burst", title: "Five sales at once", body: "Five concurrent checkouts across both brands from one store channel." },
];

function hashesOf(r: Record<string, unknown> | null): string[] {
  if (!r) return [];
  const out = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === "string" && /^0x[0-9a-f]{64}$/.test(v)) out.add(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(r);
  return [...out];
}

export default function Proof() {
  const [runs, setRuns] = useState<Run[]>([]);
  const [running, setRunning] = useState<string | null>(null);
  const [net, setNet] = useState<Network | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const { m } = useMetrics(8000);

  const load = useCallback(() => {
    api<{ running: string | null; runs: Run[] }>("/api/scenarios")
      .then((r) => {
        setRuns(r.runs);
        setRunning(r.running);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    load();
    api<Network>("/api/network").then(setNet).catch(() => undefined);
    const t = setInterval(load, 2500);
    return () => clearInterval(t);
  }, [load]);

  async function run(kind: string) {
    setErr(null);
    try {
      await api(`/api/scenarios/${kind}`, { method: "POST" });
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  return (
    <section className="mx-auto max-w-[1240px] px-5 pt-12 md:px-8">
      <p className="eyebrow">Evidence</p>
      <h1 className="display mt-3 max-w-[16ch] text-[56px] md:text-[84px]">Don&apos;t take our word for it.</h1>
      <p className="mt-6 max-w-2xl text-[17px] leading-relaxed text-ink-2">
        Every claim on this site is backed by a real Fiber payment you can inspect or a scenario you can run yourself on CKB testnet. Each fact is
        labelled by who you have to trust to believe it.
      </p>
      <div className="mt-8 grid gap-4 text-[13px] sm:grid-cols-2 lg:grid-cols-4">
        <div className="flex flex-col items-start gap-2"><Tier kind="verifiable" /><span className="text-ink-2">Signatures and the payment secret. Check them yourself, no trust needed.</span></div>
        <div className="flex flex-col items-start gap-2"><Tier kind="node" /><span className="text-ink-2">Live answers from the Fiber nodes we operate. Trust the node, or rerun with your own.</span></div>
        <div className="flex flex-col items-start gap-2"><Tier kind="chain" /><span className="text-ink-2">Channel funding and closing transactions on the public CKB testnet explorer.</span></div>
        <div className="flex flex-col items-start gap-2"><Tier kind="log" /><span className="text-ink-2">Our own timestamps and labels. Useful context, not proof.</span></div>
      </div>

      <div className="mt-20 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Run it yourself · live on {net?.network ?? "testnet"}</p>
          <h2 className="display mt-3 text-[40px]">Six scenarios, real payments.</h2>
        </div>
        <p className="max-w-sm text-[13px] text-muted">One scenario runs at a time and each address is rate limited, so results stay readable for everyone.</p>
      </div>
      {err && <p className="mt-6 rounded-md bg-brick-2 px-4 py-3 text-[14px] text-brick">{err}</p>}
      <div className="mt-8 grid gap-px overflow-hidden rounded-[10px] border hairline bg-line md:grid-cols-2 lg:grid-cols-3">
        {SCENARIOS.map((s) => {
          const last = runs.find((r) => r.kind === s.kind);
          const isRunning = last?.status === "running";
          const hashes = hashesOf(last?.result ?? null);
          return (
            <div key={s.kind} className="flex flex-col bg-card p-6">
              <p className="display text-[26px]">{s.title}</p>
              <p className="mt-2 flex-1 text-[14px] leading-relaxed text-ink-2">{s.body}</p>
              {last && (
                <div className="mt-4 text-[13px]">
                  <p className={last.status === "passed" ? "text-moss" : last.status === "running" ? "text-amber" : "text-brick"}>
                    {last.status === "passed" ? "Passed" : last.status === "running" ? "Running…" : last.status === "failed" ? "Failed" : "Error"}
                    {last.finished_at && ` · ${ms(last.finished_at - last.started_at)} · ${ago(last.finished_at)}`}
                  </p>
                  {s.kind === "tampered-checkout" && Array.isArray(last.result?.cases) && (
                    <ul className="mt-2 space-y-1 text-ink-2">
                      {(last.result!.cases as { case: string; refused: boolean }[]).map((c) => (
                        <li key={c.case}>
                          <span className={c.refused ? "text-moss" : "text-ink"}>{c.refused ? "refused" : "paid"}</span> · {c.case}
                        </li>
                      ))}
                    </ul>
                  )}
                  {typeof last.result?.error === "string" && <p className="mt-1 text-brick">{last.result.error as string}</p>}
                  <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
                    {hashes.slice(0, 5).map((h) => (
                      <Link key={h} href={`/proof/${h}`} className="font-mono text-[11px] text-clay underline underline-offset-4">
                        {short(h, 8, 4)}
                      </Link>
                    ))}
                  </div>
                </div>
              )}
              <button
                onClick={() => run(s.kind)}
                disabled={!!running}
                className="mt-5 self-start rounded-full border border-ink/20 px-4 py-2 text-[13px] transition hover:border-ink disabled:opacity-40"
              >
                {isRunning ? "Running…" : "Run on testnet"}
              </button>
            </div>
          );
        })}
      </div>

      <div className="mt-24">
        <p className="eyebrow">Measured, not estimated</p>
        <h2 className="display mt-3 text-[40px]">Capital, speed and cost.</h2>
        <div className="mt-8 grid grid-cols-2 gap-8 md:grid-cols-4">
          {[
            ["Store capital turnover", m?.turnover != null ? `${m.turnover.toFixed(2)}×` : "—", m ? `${ckb(m.brand_payouts, 0)} paid to brands on ${ckb(m.store_committed, 0)} committed` : ""],
            ["Most brand payments in flight at once", m ? String(m.max_concurrent_brand_legs) : "—", "from a single store channel"],
            ["Hold to settle", m ? `${ms(m.latency_ms.hold_to_settle_p50)} / ${ms(m.latency_ms.hold_to_settle_p95)}` : "—", "median / 95th percentile"],
            ["Routing fees paid", m ? ckb(BigInt(m.fees.customer_total) + BigInt(m.fees.store_to_brand_total), 4) : "—", "customer + store legs, all sales"],
          ].map(([l, v, n]) => (
            <div key={l} className="border-t border-ink pt-4">
              <p className="display text-[40px] leading-none">{v}</p>
              <p className="mt-3 text-[13px] text-ink-2">{l}</p>
              <p className="mt-1 text-[12px] text-muted">{n}</p>
            </div>
          ))}
        </div>
        {m && (
          <p className="mt-6 text-[13px] text-muted">
            Outcomes so far: {Object.entries(m.counts).map(([k, v]) => `${v} ${k.replace("_", " ")}`).join(" · ")}
          </p>
        )}
      </div>

      <div className="mt-24">
        <div className="flex flex-wrap items-center gap-3">
          <p className="eyebrow">The network behind it</p>
          <Tier kind="node" />
          <Tier kind="chain" />
        </div>
        <h2 className="display mt-3 text-[40px]">Six unmodified Fiber v0.10.1 nodes.</h2>
        <div className="mt-6 overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-[13px]">
            <thead className="text-muted">
              <tr className="border-b hairline">
                <th className="py-2 font-normal">Role</th>
                <th className="py-2 font-normal">Node key</th>
                <th className="py-2 font-normal">Version</th>
                <th className="py-2 font-normal">Channels (funding transaction on testnet)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line align-top">
              {(net?.nodes ?? []).map((n) => (
                <tr key={n.role}>
                  <td className="py-3 capitalize">{n.role.replace("-", " ")}</td>
                  <td className="py-3 font-mono text-[12px]">{short(n.pubkey, 10, 6)}</td>
                  <td className="py-3">{n.version ? `${n.version} · ${n.commit}` : n.error}</td>
                  <td className="py-3">
                    {(n.channels ?? []).map((c) => (
                      <div key={(c.funding_tx ?? "") + c.peer}>
                        {c.state} · local {ckb(c.local, 1)}{" "}
                        {c.explorer ? (
                          <a href={c.explorer} target="_blank" rel="noreferrer" className="font-mono text-clay underline underline-offset-4">
                            {short(c.funding_tx, 8, 4)}
                          </a>
                        ) : (
                          <span className="font-mono text-muted">{short(c.funding_tx, 8, 4)}</span>
                        )}
                      </div>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="mt-24 grid gap-12 md:grid-cols-[1fr_1.2fr]">
        <div>
          <p className="eyebrow">Before we built anything</p>
          <h2 className="display mt-3 text-[40px]">The feasibility record.</h2>
          <p className="mt-4 text-[15px] leading-relaxed text-ink-2">{DEVNET.summary}</p>
          <a href={DEVNET.link} target="_blank" rel="noreferrer" className="mt-4 inline-block text-[14px] text-clay underline underline-offset-4">
            Raw devnet evidence
          </a>
        </div>
        <ul className="divide-y divide-line text-[14px]">
          {DEVNET.results.map((r) => (
            <li key={r.test} className="flex justify-between gap-6 py-3">
              <span>{r.test}</span>
              <span className="shrink-0 text-right text-ink-2">{r.result}</span>
            </li>
          ))}
        </ul>
      </div>

      <div id="limits" className="mt-24 scroll-mt-24">
        <p className="eyebrow">Limits, stated plainly</p>
        <h2 className="display mt-3 text-[40px]">What Tillshare does not guarantee.</h2>
        <div className="mt-8 grid gap-x-12 gap-y-8 md:grid-cols-2">
          {LIMITS.map(([t, b]) => (
            <div key={t} className="border-t hairline pt-4">
              <p className="text-[16px]">{t}</p>
              <p className="mt-2 text-[14px] leading-relaxed text-ink-2">{b}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

const LIMITS: [string, string][] = [
  ["Sales outside a verified checkout", "If a store takes cash, or a customer pays an invoice without the wallet's checks, the brand is not protected. Our tampered-checkout scenario shows the wallet refusing such invoices; it cannot stop a store from never creating one."],
  ["Store expiry exposure", "Once a store pays the brand it must settle before the customer's payment expires (about 16 hours with our settings). A store that stays offline past that loses the brand share: the brand keeps it and the customer is refunded."],
  ["Brands need an always-online node", "The brand's node must be reachable when the sale happens. Offline brands are refused before customer money moves, and their sales pause."],
  ["Liquidity limits throughput", "The store can only have as many brand payments in flight as its channel can fund, and a brand can only receive up to its channel's capacity until it spends."],
  ["Route memory after a failure", "After a failed payment, a Fiber node remembers that route's limit for roughly 30 minutes, even after the brand restores capacity. Tillshare checks routes before customers pay so this shows up as a refusal, not a stuck payment."],
  ["Testnet only, operated by us", "All six nodes, including the demo wallet and both brands, are operated by Tillshare on CKB testnet with test CKB. The businesses are fictional. The wallet is custodial for evaluation."],
  ["The brand directory is ours", "The wallet trusts brand keys from Tillshare's directory. In production each brand would publish its key itself, and the wallet would pin it."],
  ["Not audited", "This is new software on a pre-1.0 payment network. Nothing here has been security audited."],
];
