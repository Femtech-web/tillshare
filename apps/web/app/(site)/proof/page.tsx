"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { ago, ckb, ms, short } from "@/lib/format";
import { Tier } from "@/components/ui";
import { SiteNav } from "@/components/site-nav";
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
  nodes: { role: string; pubkey?: string; version?: string; commit?: string; error?: string; channels?: { peer: string; state: string; local: string; funding_tx: string | null; explorer: string | null }[] }[];
}
interface Metrics {
  counts: Record<string, number>;
  money: {
    invoice_volume: string;
    brand_receipts: string;
    store_gross_margin: string;
    store_routing_fees: string;
    store_net_margin: string;
    customer_routing_fees: string;
    sales_paid_by_external_wallets: string;
    brand_node_paid_confirmations: string;
  };
  settled: number;
  store_committed: string;
  turnover: number | null;
  max_concurrent_brand_legs: number;
  concurrency_note: string;
  latency_ms: { hold_to_brand_paid_p50: number | null; hold_to_settle_p50: number | null; hold_to_settle_p95: number | null; samples: number };
}
interface Steward {
  last: { at: number; trigger: string; transfers: { from: string; amount: string; status: string; fee?: string | null }[] } | null;
  floor_ckb: number;
}

const SCENARIOS: { kind: string; title: string; body: string; earlier?: string }[] = [
  { kind: "protected-sale", title: "A protected sale", body: "A real checkout paid by the demo wallet. The brand is paid, then the store settles." },
  { kind: "tampered-checkout", title: "Tampered checkouts", body: "Five manipulated checkouts built from real invoices. The wallet must refuse every one, then pay a genuine one." },
  {
    kind: "brand-fails-after-hold",
    title: "Brand fails after payment",
    body: "The brand drops off the network after the customer pays. The store's payment to the brand fails, so the customer is refunded and the store never collects.",
    earlier:
      "One early run stopped at its pre-check: an earlier failure had left a route limit in the node's memory, so the scenario now sells a dedicated item over its own channel. Two later runs on 18 Dec stayed at “refunding”: the stricter release check waited for the store's node to stop listing the customer's payment, but fnn keeps an acknowledged removal listed until the channel's next update. The check now accepts an acknowledged removal; the next run passed with release verified in 830 ms.",
  },
  { kind: "brand-offline-continuity", title: "One brand offline", body: "One brand is offline. Its sale is refused before money moves while the other brand keeps selling." },
  {
    kind: "brand-spends-proceeds",
    title: "Brand pays its supplier",
    body: "A brand pays its own supplier from sale proceeds, which frees room to receive more sales.",
    earlier: "An earlier run read the balance before the channel had updated and reported no change. It now waits for the node to confirm the new balance.",
  },
  {
    kind: "burst",
    title: "Five sales at once",
    body: "Five concurrent checkouts across both brands from one store channel.",
    earlier:
      "Two earlier runs failed: in one, two of five sales were refused before payment for lack of capacity; in the other, two stayed unresolved past the 60 s limit. Both followed route-limit memory from the outage scenario, which now restores the brand's channel first.",
  },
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

const STATUS = (s: string) => (s === "passed" ? ["Passed", "text-moss"] : s === "running" ? ["Running…", "text-amber"] : s === "failed" ? ["Failed", "text-brick"] : ["Error", "text-brick"]);

export default function Proof() {
  const [runs, setRuns] = useState<Run[]>([]);
  const [pub, setPub] = useState<string[]>([]);
  const [running, setRunning] = useState<string | null>(null);
  const [net, setNet] = useState<Network | null>(null);
  const [m, setM] = useState<Metrics | null>(null);
  const [steward, setSteward] = useState<Steward | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => {
    api<{ running: string | null; public: string[]; runs: Run[] }>("/api/scenarios")
      .then((r) => {
        setRuns(r.runs);
        setPub(r.public ?? []);
        setRunning(r.running);
      })
      .catch(() => undefined);
    api<Metrics>("/api/metrics").then(setM).catch(() => undefined);
  }, []);

  useEffect(() => {
    load();
    api<Network>("/api/network").then(setNet).catch(() => undefined);
    api<Steward>("/api/steward").then(setSteward).catch(() => undefined);
    const t = setInterval(load, 4000);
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

  const money = m?.money;
  const failures = runs.filter((r) => r.status !== "passed" && r.status !== "running");

  return (
    <>
      <SiteNav />
      <section className="mx-auto max-w-[1180px] px-5 pb-24 pt-12 md:px-8 md:pt-16">
        <p className="eyebrow text-moss">Evidence</p>
        <h1 className="display mt-3 max-w-[16ch] text-[46px] leading-[1.02] text-forest md:text-[72px]">
          Don&apos;t take our <span className="accent">word</span> for it.
        </h1>
        <p className="mt-6 max-w-2xl text-[17px] leading-relaxed text-ink-2">
          Every claim on this site is backed by a real Fiber payment on CKB testnet. Each fact is labelled by who you have to trust to believe it.
        </p>
        <div className="mt-8 grid gap-5 text-[13px] sm:grid-cols-2 lg:grid-cols-4">
          {(
            [
              ["verifiable", "Signatures and the payment secret. Check them yourself."],
              ["node", "Live answers from the Fiber nodes we operate. Trust the node, or rerun with your own."],
              ["chain", "Channel funding transactions on the public CKB testnet explorer."],
              ["log", "Our own timestamps and labels. Context, not proof."],
            ] as const
          ).map(([k, t]) => (
            <div key={k} className="flex flex-col items-start gap-2">
              <Tier kind={k} />
              <span className="text-ink-2">{t}</span>
            </div>
          ))}
        </div>

        <div id="ledger" className="mt-20 scroll-mt-24">
          <div className="flex flex-wrap items-center gap-3">
            <p className="eyebrow text-moss">Where the money went</p>
            <Tier kind="node" />
          </div>
          <h2 className="display mt-3 text-[34px] text-forest md:text-[40px]">The reconciled ledger.</h2>
          <p className="mt-3 max-w-2xl text-[14px] leading-relaxed text-ink-2">
            After each sale settles, Tillshare asks the nodes what actually happened: what the store paid to reach the brand, what the brand&apos;s node recorded as paid,
            and what the customer&apos;s wallet paid in fees. These are those answers, summed over {m?.settled ?? "—"} settled sales.
          </p>
          <div className="mt-8 overflow-hidden rounded-[18px] ring-1 ring-line">
            <dl className="grid divide-y divide-line bg-card text-[14px] md:grid-cols-2 md:divide-x md:divide-y-0">
              <div className="divide-y divide-line">
                <Line k="Invoice amounts (what items sold for)" v={money && ckb(money.invoice_volume, 2)} />
                <Line k="Received by brands (on their own nodes)" v={money && ckb(money.brand_receipts, 2)} accent />
                <Line k="Store gross margin" v={money && ckb(money.store_gross_margin, 2)} />
                <Line k="Store routing fees to pay brands" v={money && `−${ckb(money.store_routing_fees, 3)}`} />
                <Line k="Store net margin" v={money && ckb(money.store_net_margin, 2)} strong />
              </div>
              <div className="divide-y divide-line">
                <Line k="Customer routing fees (on top of the price)" v={money && ckb(money.customer_routing_fees, 3)} />
                <Line k="Sales paid by outside wallets (fees not visible to us)" v={money?.sales_paid_by_external_wallets} />
                <Line k="Brand-node 'Paid' confirmations" v={money && `${money.brand_node_paid_confirmations} of ${m?.settled}`} />
                <Line k="Store capital turnover" v={m?.turnover != null ? `${m.turnover.toFixed(2)}×` : "—"} note={m ? `brand receipts ÷ ${ckb(m.store_committed, 0)} committed` : ""} />
                <Line k="Hold to brand paid · to settled (median)" v={m ? `${ms(m.latency_ms.hold_to_brand_paid_p50)} · ${ms(m.latency_ms.hold_to_settle_p50)}` : "—"} />
              </div>
            </dl>
          </div>
          <p className="mt-3 text-[12px] text-muted">
            Earlier versions of this page summed fees recorded when payments were sent, before they finished; that understated customer fees. Every figure here is now
            read back from the nodes after settlement.
          </p>
          {m && (
            <p className="mt-2 text-[12px] text-muted">
              Most sales in flight at once: <span className="text-ink-2">{m.max_concurrent_brand_legs}</span>. {m.concurrency_note} All outcomes:{" "}
              {Object.entries(m.counts)
                .map(([k, v]) => `${v} ${k.replace("_", " ")}`)
                .join(" · ")}
              .
            </p>
          )}
        </div>

        <div className="mt-24 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="eyebrow text-moss">Scenarios · live on {net?.network ?? "testnet"}</p>
            <h2 className="display mt-3 text-[34px] text-forest md:text-[40px]">Six scenarios, real payments.</h2>
          </div>
          <p className="max-w-sm text-[13px] text-ink-2">
            Three are safe for anyone to run. The other three briefly take a brand offline or use the store&apos;s capacity, so only the operator runs them, away from
            visitors&apos; checkouts. Their latest evidence is shown.
          </p>
        </div>
        {err && (
          <p role="alert" className="mt-6 rounded-lg bg-brick-2 px-4 py-3 text-[14px] text-brick">
            {err}
          </p>
        )}
        <ul className="mt-8 divide-y divide-line border-y border-line">
          {SCENARIOS.map((s) => {
            const mine = runs.filter((r) => r.kind === s.kind);
            const last = mine[0];
            const canRun = pub.includes(s.kind);
            const hashes = hashesOf(last?.result ?? null);
            const [label, tone] = last ? STATUS(last.status) : ["Not run yet", "text-muted"];
            return (
              <li key={s.kind} className="grid gap-4 py-6 md:grid-cols-[1.1fr_1fr_auto] md:gap-10">
                <div>
                  <h3 className="display text-[22px] text-forest">{s.title}</h3>
                  <p className="mt-1.5 text-[14px] leading-relaxed text-ink-2">{s.body}</p>
                  {s.earlier && <p className="mt-2 text-[12px] leading-snug text-muted">Earlier failure: {s.earlier}</p>}
                </div>
                <div className="text-[13px]">
                  <p className={tone}>
                    {label}
                    {last?.finished_at && <span className="text-ink-2"> · {ms(last.finished_at - last.started_at)} · {ago(last.finished_at)}</span>}
                  </p>
                  {s.kind === "tampered-checkout" && Array.isArray(last?.result?.cases) && (
                    <ul className="mt-2 space-y-0.5 text-ink-2">
                      {(last!.result!.cases as { case: string; refused: boolean }[]).map((c) => (
                        <li key={c.case}>
                          <span className={c.refused ? "text-moss" : "text-brick"}>{c.refused ? "refused" : "paid"}</span> · {c.case}
                        </li>
                      ))}
                    </ul>
                  )}
                  {typeof last?.result?.error === "string" && <p className="mt-1 text-brick">{last.result.error as string}</p>}
                  <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
                    {hashes.slice(0, 5).map((h) => (
                      <Link key={h} href={`/proof/${h}`} className="font-mono text-[11px] text-forest underline underline-offset-4">
                        {short(h, 8, 4)}
                      </Link>
                    ))}
                  </div>
                  {mine.length > 1 && (
                    <p className="mt-2 text-[12px] text-muted">
                      History: {mine.filter((r) => r.status === "passed").length} passed, {mine.filter((r) => r.status === "failed" || r.status === "error").length} failed of{" "}
                      {mine.length} runs
                    </p>
                  )}
                </div>
                <div className="md:text-right">
                  {canRun ? (
                    <button
                      onClick={() => run(s.kind)}
                      disabled={!!running}
                      className="rounded-full px-4 py-2 text-[13px] text-forest ring-1 ring-forest/30 transition hover:ring-forest disabled:opacity-40"
                    >
                      {last?.status === "running" ? "Running…" : "Run on testnet"}
                    </button>
                  ) : (
                    <span className="inline-block rounded-full bg-ivory-2 px-3 py-1.5 text-[12px] text-ink-2">Operator-run</span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        {failures.length > 0 && (
          <p className="mt-4 text-[12px] text-muted">
            {failures.length} failed runs are kept in the history above and in the archived evidence, not deleted. In none of them did a store collect without the
            brand being paid.
          </p>
        )}

        <div id="steward" className="mt-24 grid scroll-mt-24 gap-10 md:grid-cols-[1fr_1.2fr]">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <p className="eyebrow text-moss">Keeping the demo open</p>
              <Tier kind="node" />
            </div>
            <h2 className="display mt-3 text-[34px] text-forest">Liquidity steward.</h2>
            <p className="mt-3 text-[14px] leading-relaxed text-ink-2">
              On testnet, money only flows one way: customer to store to brand. So that the demo can keep selling, the steward sends brand proceeds back around the
              hub to the demo wallet once the store&apos;s room to pay falls below {steward?.floor_ckb ?? "—"} CKB. It never touches capacity reserved for an open
              checkout, and never moves a pilot brand&apos;s balance. In a real deployment, brands spend their proceeds instead.
            </p>
          </div>
          <div className="rounded-[18px] bg-card p-5 ring-1 ring-line">
            {steward?.last ? (
              <>
                <p className="text-[13px] text-ink-2">
                  Last run {ago(steward.last.at)} · {steward.last.trigger}
                </p>
                <ul className="mt-3 divide-y divide-line text-[13px]">
                  {steward.last.transfers.map((t, i) => (
                    <li key={i} className="flex justify-between gap-3 py-2">
                      <span className="capitalize text-ink">{t.from.replace("-", " ")}</span>
                      <span className="num text-ink-2">
                        {ckb(t.amount, 1)} · <span className={t.status === "Success" ? "text-moss" : "text-brick"}>{t.status}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="text-[13px] text-ink-2">No steward run recorded yet on this deployment.</p>
            )}
          </div>
        </div>

        <div className="mt-24">
          <div className="flex flex-wrap items-center gap-3">
            <p className="eyebrow text-moss">The network behind it</p>
            <Tier kind="node" />
            <Tier kind="chain" />
          </div>
          <h2 className="display mt-3 text-[34px] text-forest md:text-[40px]">{net ? `${net.nodes.length} unmodified` : "Unmodified"} Fiber v0.10.1 nodes.</h2>
          <p className="mt-3 max-w-2xl text-[14px] text-ink-2">
            Operated by Tillshare on one testnet host. The pilot node holds the balances of every visitor-created pilot brand; demo brands each have their own.
          </p>
          <div className="mt-6 overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-[13px]">
              <thead className="text-ink-2">
                <tr className="border-b border-line">
                  <th className="py-2 font-normal">Role</th>
                  <th className="py-2 font-normal">Node key</th>
                  <th className="py-2 font-normal">Version</th>
                  <th className="py-2 font-normal">Channels (funding transaction)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line align-top">
                {(net?.nodes ?? []).map((n) => (
                  <tr key={n.role}>
                    <td className="py-3 capitalize text-ink">{n.role.replace("-", " ")}</td>
                    <td className="py-3 font-mono text-[12px] text-ink-2">{short(n.pubkey, 10, 6)}</td>
                    <td className="py-3 text-ink-2">{n.version ? `${n.version} · ${n.commit}` : n.error}</td>
                    <td className="py-3 text-ink-2">
                      {(n.channels ?? []).map((c) => (
                        <div key={(c.funding_tx ?? "") + c.peer}>
                          {c.state} · local {ckb(c.local, 1)}{" "}
                          {c.explorer ? (
                            <a href={c.explorer} target="_blank" rel="noreferrer" className="font-mono text-forest underline underline-offset-4">
                              {short(c.funding_tx, 8, 4)}
                            </a>
                          ) : (
                            <span className="font-mono">{short(c.funding_tx, 8, 4)}</span>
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
            <p className="eyebrow text-moss">Before we built anything</p>
            <h2 className="display mt-3 text-[34px] text-forest">The feasibility record.</h2>
            <p className="mt-4 text-[15px] leading-relaxed text-ink-2">{DEVNET.summary}</p>
            <a href={DEVNET.link} target="_blank" rel="noreferrer" className="mt-4 inline-block text-[14px] text-forest underline underline-offset-4">
              Raw devnet evidence
            </a>
          </div>
          <ul className="divide-y divide-line text-[14px]">
            {DEVNET.results.map((r) => (
              <li key={r.test} className="flex justify-between gap-6 py-3">
                <span className="text-ink">{r.test}</span>
                <span className="shrink-0 text-right text-ink-2">{r.result}</span>
              </li>
            ))}
          </ul>
        </div>

        <div id="limits" className="mt-24 scroll-mt-24">
          <p className="eyebrow text-moss">Limits, stated plainly</p>
          <h2 className="display mt-3 text-[34px] text-forest md:text-[40px]">What Tillshare does not guarantee.</h2>
          <div className="mt-8 grid gap-x-12 gap-y-8 md:grid-cols-2">
            {LIMITS.map(([t, b]) => (
              <div key={t} className="border-t border-line pt-4">
                <h3 className="text-[16px] text-ink">{t}</h3>
                <p className="mt-2 text-[14px] leading-relaxed text-ink-2">{b}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}

function Line({ k, v, note, accent, strong }: { k: string; v: React.ReactNode; note?: string; accent?: boolean; strong?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-4 px-5 py-3.5 ${strong ? "bg-forest text-ivory" : ""}`}>
      <dt className={strong ? "text-ivory/80" : "text-ink-2"}>
        {k}
        {note && <span className="block text-[11px] text-muted">{note}</span>}
      </dt>
      <dd className={`num shrink-0 ${accent ? "text-moss" : strong ? "text-citron" : "text-ink"}`}>{v ?? "—"}</dd>
    </div>
  );
}

const LIMITS: [string, string][] = [
  ["Sales outside a verified checkout", "If a store takes cash, or a customer pays an invoice without the wallet's checks, the brand is not protected. The wallet refuses tampered invoices; it cannot stop a store from never creating one."],
  ["Store expiry exposure", "Once a store pays the brand it must collect before the customer's payment expires. A store that stays offline past that loses the brand's share: the brand keeps it, the customer gets the payment back, and the sale is recorded as missed collection."],
  ["Brands need an always-online node", "The brand's node must be reachable when the sale happens. Offline brands are refused before customer money moves, and their sales pause."],
  ["Liquidity limits concurrency", "The store can have only as many brand payments in flight as its channel can fund, and a brand can receive only up to its channel capacity until it spends."],
  ["Route memory after a failure", "After a failed payment, a Fiber node remembers that route's limit for about 30 minutes. Tillshare checks routes before customers pay, so this appears as a refusal, not a stuck payment."],
  ["Testnet only, operated by us", "Every node, including the demo wallet, the demo brands and the shared pilot node, is operated by Tillshare on CKB testnet with test CKB. The demo businesses are fictional. Pilot brands are created by visitors but don't run their own nodes."],
  ["Not production authentication", "Workspaces use signed browser tokens. Pilot brands are private to the browser that created them. There are no accounts, passwords or recovery yet."],
  ["The brand directory is ours", "The wallet trusts brand keys from Tillshare's directory. In production each brand would publish its key itself, and the wallet would pin it."],
  ["Not audited", "This is new software on a pre-1.0 payment network. Nothing here has been security audited."],
];
