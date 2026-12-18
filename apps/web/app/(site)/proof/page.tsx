"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { API, api, type PublicSale } from "@/lib/api";
import { ago, ckb, ckbFee, ms, short } from "@/lib/format";
import { Button, Disclosure, Notice, Skeleton, Tier } from "@/components/ui";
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
  checks?: { rows: number; store_invoice_paid: number; price_matches_store_node: number; share_matches_brand_node: number; brand_node_paid: number };
  settled: number;
  store_committed: string;
  turnover: number | null;
  max_concurrent_brand_legs: number;
  concurrency_note: string;
  latency_ms: { hold_to_brand_paid_p50: number | null; hold_to_settle_p50: number | null; hold_to_settle_p95: number | null; samples: number };
}
interface Steward {
  last: { at: number; trigger: string; wallet_before: string; wallet_after: string; transfers: { from: string; amount: string; status: string; hash: string | null }[] } | null;
  floor_ckb: number;
}
type R = Record<string, unknown>;

const SCENARIOS: { kind: string; title: string; type: string; tests: string; expected: string; actual: (r: R) => string; earlier?: string }[] = [
  {
    kind: "protected-sale",
    title: "A protected sale",
    type: "Completes a sale",
    tests: "A real checkout paid by the demo wallet.",
    expected: "The brand is paid first, then the store collects.",
    actual: (r) => (r.state === "settled" ? `Completed in ${ms(r.ms as number)}: brand paid, then store collected.` : `Ended as ${String(r.state)}.`),
  },
  {
    kind: "tampered-checkout",
    title: "Tampered checkouts",
    type: "Refuses an unsafe payment",
    tests: "Five checkouts manipulated from real invoices: a swapped secret, tripled quantity, a replay, an impostor brand key, edited signed text.",
    expected: "The wallet refuses all five before paying, then pays a genuine checkout.",
    actual: (r) => {
      const cases = (r.cases as { case: string; refused: boolean }[]) ?? [];
      const bad = cases.filter((c) => !/genuine/i.test(c.case));
      return `${bad.filter((c) => c.refused).length} of ${bad.length} tampered checkouts refused; the genuine checkout ${cases.some((c) => /genuine/i.test(c.case) && !c.refused) ? "paid" : "did not pay"}.`;
    },
  },
  {
    kind: "brand-fails-after-hold",
    title: "Brand fails after the customer pays",
    type: "Recovers from a failure",
    tests: "The brand drops off the network after the customer's payment is held. Uses a test-only item.",
    expected: "The store can't pay the brand, so it never collects; the customer's payment is released.",
    actual: (r) =>
      r.state === "refunded"
        ? `Brand payment failed; customer's payment released${r.release_verified_ms ? `, confirmed by the store's payment account ${ms(r.release_verified_ms as number)} after the sale started` : ""}. The store collected nothing.`
        : `Ended as ${String(r.state)}.`,
    earlier:
      "One early run stopped at its pre-check because a previous failure had left a route limit in Fiber's route memory; the scenario now sells a dedicated item over its own channel. Two runs on 18 Dec stayed at “refunding”: the stricter release check waited for the store's node to stop listing the customer's payment, but Fiber keeps an acknowledged removal listed until the channel's next update. The check now accepts an acknowledged removal.",
  },
  {
    kind: "brand-offline-continuity",
    title: "One brand offline",
    type: "Refuses an unsafe payment",
    tests: "One brand's payment account is offline while the store keeps selling.",
    expected: "That brand's checkout is refused before the customer pays; the other brand keeps selling.",
    actual: (r) => {
      const other = r.other_brand as { state?: string; ms?: number } | undefined;
      return `Offline brand refused before payment; the other brand's sale ${other?.state === "settled" ? `completed in ${ms(other.ms)}` : `ended as ${other?.state}`}.`;
    },
  },
  {
    kind: "brand-spends-proceeds",
    title: "Brand pays its supplier",
    type: "Completes a payment",
    tests: "A brand pays its own supplier from sale proceeds.",
    expected: "The supplier is paid over Fiber, and the brand's room to receive new sales grows by the same amount.",
    actual: (r) => `Paid ${ckb(r.amount as string)} (fee ${ckbFee(r.fee as string)}); room to receive grew from ${ckb(r.receivable_before as string)} to ${ckb(r.receivable_after as string)}.`,
    earlier: "An earlier run read the balance before the channel had updated and reported no change. It now waits for the payment account to confirm the new balance.",
  },
  {
    kind: "burst",
    title: "Five sales at once",
    type: "Completes several sales",
    tests: "Five checkouts across both brands, paid at the same moment from one store channel.",
    expected: "All five complete, each with its brand paid first.",
    actual: (r) => {
      const refused = Object.keys((r.refused_before_payment as object) ?? {}).length;
      return `${r.settled} of ${r.total} completed in ${ms(r.ms as number)}${refused ? `; ${refused} refused before payment` : ""}.`;
    },
    earlier:
      "Two earlier runs failed: in one, two of five sales were refused before payment for lack of capacity; in the other, two stayed unresolved past the 60-second limit. Both followed route-limit memory left by the outage scenario, which now restores the brand's channel first.",
  },
];

const STATUS = (s: string): [string, string] =>
  s === "passed" ? ["✓ Passed", "text-moss"] : s === "running" ? ["Running…", "text-amber"] : s === "failed" ? ["✕ Failed", "text-brick"] : ["✕ Error", "text-brick"];

function hashesOf(r: R | null): string[] {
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
  const [pub, setPub] = useState<string[]>([]);
  const [running, setRunning] = useState<string | null>(null);
  const [net, setNet] = useState<Network | null>(null);
  const [m, setM] = useState<Metrics | null>(null);
  const [steward, setSteward] = useState<Steward | null>(null);
  const [recent, setRecent] = useState<PublicSale[] | null>(null);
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
    api<{ rows: PublicSale[] }>("/api/retailer/sales?status=settled&size=10")
      .then((r) => setRecent(r.rows.slice(0, 5)))
      .catch(() => setRecent([]));
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (!running) return;
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [running, load]);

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
  const latest = SCENARIOS.map((s) => runs.find((r) => r.kind === s.kind && r.status !== "running") ?? runs.find((r) => r.kind === s.kind));
  const latestPassed = latest.filter((r) => r?.status === "passed").length;
  const failures = runs.filter((r) => r.status === "failed" || r.status === "error").length;
  const confirmed = money ? Number(money.brand_node_paid_confirmations) : null;
  const channels = (net?.nodes ?? []).flatMap((n) => n.channels ?? []);
  const versions = [...new Set((net?.nodes ?? []).map((n) => n.version).filter(Boolean))];

  return (
    <>
      <SiteNav />
      <section className="mx-auto max-w-[1100px] px-5 pb-24 pt-12 md:px-8 md:pt-16">
        <p className="eyebrow text-moss">Evidence · CKB testnet</p>
        <h1 className="display mt-3 max-w-[18ch] text-[42px] leading-[1.02] text-forest md:text-[64px]">
          Don&apos;t take our <span className="accent">word</span> for it.
        </h1>
        <p className="mt-5 max-w-[60ch] text-[17px] leading-relaxed text-ink-2">
          Every number here comes from real Fiber payments on CKB testnet, confirmed with the payment accounts that made them. Every sale has a public receipt you can check yourself.
        </p>

        <dl className="mt-10 grid gap-x-8 gap-y-8 border-y border-line py-8 sm:grid-cols-2 lg:grid-cols-4">
          <Summary value={m ? m.settled : null} label="Sales completed" note="Customer purchases where the brand was paid, then the store collected." />
          <Summary
            value={m && confirmed !== null ? `${confirmed} of ${m.settled}` : null}
            label="Confirmed by the brand's own account"
            note="For each completed sale, the brand's own payment account shows its share as paid."
          />
          <Summary
            value={m ? (m.counts.refunded ?? 0) : null}
            label="Payments refunded"
            note={`Marked refunded only after the store's payment account confirmed the money was released.${m?.counts.missed ? ` ${m.counts.missed} missed collection.` : ""}`}
          />
          <Summary
            value={runs.length ? `${latestPassed} of ${SCENARIOS.length}` : null}
            label="Scenarios passing"
            note="Latest run of each. Three deliberately make a payment fail or refuse it."
          />
        </dl>
        {m && confirmed === m.settled && (
          <p className="mt-4 text-[14px] text-ink">
            <span aria-hidden className="text-moss">
              ✓{" "}
            </span>
            No store collected a sale without first paying the brand.
          </p>
        )}
        <p className="mt-2 text-[14px] text-ink-2">
          Don&apos;t want to rely on our records?{" "}
          <a href="#independent" className="text-forest underline underline-offset-4">
            See the batch anyone can re-check from public CKB data
          </a>
          .
        </p>

        <div className="mt-8 grid gap-6 md:grid-cols-[1fr_1.1fr]">
          <div>
            <h2 className="text-[15px] font-medium text-forest">Inspect a receipt</h2>
            <p className="mt-1 text-[14px] text-ink-2">The latest completed sales. Each proof checks the brand&apos;s signature and the released payment secret.</p>
            <ul className="mt-3 divide-y divide-line border-y border-line text-[14px]">
              {recent === null &&
                [0, 1, 2].map((i) => (
                  <li key={i} className="py-2.5">
                    <Skeleton className="h-5 w-full" />
                  </li>
                ))}
              {recent?.map((s) => (
                <li key={s.id}>
                  <Link href={`/proof/${s.payment_hash}`} className="flex items-center justify-between gap-3 py-2.5 hover:text-forest">
                    <span>
                      {s.product.title} <span className="text-ink-2">· {s.order}</span>
                    </span>
                    <span className="shrink-0 text-ink-2">{ago(s.created_at)} →</span>
                  </Link>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[13px] text-ink-2">
              Every sale is listed in the{" "}
              <Link href="/store#activity" className="text-forest underline underline-offset-4">
                store&apos;s sales history
              </Link>
              .
            </p>
          </div>
          <div className="rounded-[16px] bg-ivory-2 p-5 text-[14px]">
            <h2 className="text-[15px] font-medium text-forest">What the words mean</h2>
            <dl className="mt-3 space-y-2.5">
              <Term t="Sale">One customer buying one item at the store.</Term>
              <Term t="Payment">Money moving between two parties over Fiber. Every sale has two: customer to store, and store to brand, linked by one lock.</Term>
              <Term t="Scenario">A scripted test on testnet. Some are meant to fail a payment, to show nothing unsafe happens.</Term>
              <Term t="Proof">A page for one sale: the brand&apos;s signed terms, the released secret, and what each payment account reports.</Term>
              <Term t="Payment account">A business&apos;s own Fiber node: the software that holds its money and makes and receives its payments.</Term>
            </dl>
          </div>
        </div>

        <IndependentCheck />

        <section id="ledger" className="mt-24 scroll-mt-24">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="display text-[32px] text-forest md:text-[40px]">Where the money went</h2>
            <Tier kind="node" />
          </div>
          <p className="mt-3 max-w-[62ch] text-[15px] leading-relaxed text-ink-2">
            After each sale completes, Tillshare asks the store&apos;s, the brand&apos;s and the customer&apos;s payment accounts what actually moved, and records their answers. These
            are those answers, summed over {m?.settled ?? "—"} completed sales.
          </p>

          <div className="mt-8 grid gap-px overflow-hidden rounded-[18px] bg-line ring-1 ring-line md:grid-cols-3">
            <Group title="Customers paid">
              <Fig k="Item prices" v={money && ckb(money.invoice_volume)} />
              <Fig k="Network fees, on top" v={money && ckbFee(money.customer_routing_fees)} />
              <Fig k="Total paid" v={money && ckb(BigInt(money.invoice_volume) + BigInt(money.customer_routing_fees))} strong />
            </Group>
            <Group title="Brands received">
              <Fig k="Their shares" v={money && ckb(money.brand_receipts)} strong />
              <Fig k="Confirmed Paid on the brand's node" v={money && `${money.brand_node_paid_confirmations} of ${m?.settled}`} />
            </Group>
            <Group title="The store kept">
              <Fig k="Margin on item prices" v={money && ckb(money.store_gross_margin)} />
              <Fig k="Less fees to pay brands" v={money && `−${ckbFee(money.store_routing_fees)}`} />
              <Fig k="Net margin" v={money && ckb(money.store_net_margin)} strong />
            </Group>
          </div>

          {money && (
            <ul className="mt-4 space-y-1.5 text-[14px] text-ink">
              {m?.checks &&
                (
                  [
                    [m.checks.store_invoice_paid, "store invoices marked paid in the store's own payment account"],
                    [m.checks.price_matches_store_node, "prices in the store's payment account match the price Tillshare recorded"],
                    [m.checks.share_matches_brand_node, "brand shares in the brand's signed requests match the agreed share Tillshare recorded"],
                  ] as const
                ).map(([n, label]) => (
                  <li key={label}>
                    <span aria-hidden className={n === m.checks!.rows ? "text-moss" : "text-brick"}>
                      {n === m.checks!.rows ? "✓ " : "✕ "}
                    </span>
                    {n} of {m.checks!.rows} {label}.
                  </li>
                ))}
              <li className="text-ink-2">
                The store&apos;s margin is derived (price less brand share), so it isn&apos;t an independent check. Not included: {m?.counts.refunded ?? 0} refunded and{" "}
                {m?.counts.expired ?? 0} expired checkouts, where the store kept nothing.
                {Number(money.sales_paid_by_external_wallets) > 0 ? ` ${money.sales_paid_by_external_wallets} sales were paid from outside wallets; their fees aren't visible to us.` : ""}
              </li>
            </ul>
          )}

          <Disclosure summary="Exact values, timing and sources" className="mt-6">
            <div className="grid gap-6 text-[13px] md:grid-cols-2">
              <dl className="space-y-1.5">
                {money &&
                  Object.entries(money).map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-3">
                      <dt className="text-ink-2">{k.replace(/_/g, " ")}</dt>
                      <dd className="num font-mono text-[12px]">{v}</dd>
                    </div>
                  ))}
                <p className="pt-1 text-[12px] text-ink-2">Amounts in shannons (1 CKB = 100,000,000 shannons).</p>
              </dl>
              <div className="space-y-2 text-ink-2">
                <p>
                  Median time from the customer&apos;s payment being held to the brand being paid: <span className="text-ink">{ms(m?.latency_ms.hold_to_brand_paid_p50)}</span>;
                  to the sale completing: <span className="text-ink">{ms(m?.latency_ms.hold_to_settle_p50)}</span> (95th percentile {ms(m?.latency_ms.hold_to_settle_p95)}).
                </p>
                <p>
                  Most sales in flight at the same moment: <span className="text-ink">{m?.max_concurrent_brand_legs ?? "—"}</span>. Observed, not a throughput benchmark.
                </p>
                <p>
                  Earlier versions of this page added up fees recorded when payments were sent, before they finished, which understated customer fees. Every figure is now
                  read back from the payment accounts after the sale completes.
                </p>
                <p>
                  Raw data:{" "}
                  <a href={`${API}/api/metrics`} target="_blank" rel="noreferrer" className="text-forest underline underline-offset-4">
                    metrics
                  </a>{" "}
                  ·{" "}
                  <a href={`${API}/api/ledger`} target="_blank" rel="noreferrer" className="text-forest underline underline-offset-4">
                    per-sale ledger
                  </a>
                </p>
              </div>
            </div>
          </Disclosure>
        </section>

        <section id="scenarios" className="mt-24 scroll-mt-24">
          <h2 className="display text-[32px] text-forest md:text-[40px]">Six scenarios on testnet</h2>
          <p className="mt-3 max-w-[62ch] text-[15px] leading-relaxed text-ink-2">
            Three can be run by anyone. The other three briefly take a brand offline or use the store&apos;s capacity, so only the operator runs them, away from
            visitors&apos; checkouts. Every run is kept, including failures. Open a scenario for what it tests and its evidence.
          </p>
          {err && (
            <Notice tone="error" className="mt-4">
              {err}
            </Notice>
          )}
          <ul className="mt-8 divide-y divide-line border-y border-line">
            {SCENARIOS.map((s, i) => {
              const mine = runs.filter((r) => r.kind === s.kind);
              const last = latest[i];
              const [label, tone] = last ? STATUS(last.status) : ["Not run yet", "text-ink-2"];
              const hashes = hashesOf(last?.result ?? null);
              const canRun = pub.includes(s.kind);
              const failed = mine.filter((r) => r.status === "failed" || r.status === "error").length;
              return (
                <li key={s.kind} className="py-5">
                  <details className="group">
                    <summary className="grid cursor-pointer list-none gap-2 md:grid-cols-[1.4fr_1fr_auto] md:items-center md:gap-8 [&::-webkit-details-marker]:hidden">
                      <span>
                        <span className="flex items-center gap-2">
                          <span aria-hidden className="inline-block text-forest transition group-open:rotate-90">
                            ›
                          </span>
                          <span className="display text-[20px] text-forest">{s.title}</span>
                        </span>
                        <span className="ml-5 block text-[13px] text-ink-2">{s.type}</span>
                      </span>
                      <span className="ml-5 text-[14px] md:ml-0">
                        <span className={tone}>{label}</span>
                        {last?.finished_at && <span className="text-ink-2"> · {ago(last.finished_at)}</span>}
                      </span>
                      <span className="ml-5 md:ml-0">
                        {canRun ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={!!running}
                            onClick={(e) => {
                              e.preventDefault();
                              run(s.kind);
                            }}
                          >
                            {running === s.kind ? "Running…" : "Run it now"}
                          </Button>
                        ) : (
                          <span className="inline-block rounded-full bg-ivory-2 px-3 py-1.5 text-[12px] text-ink-2">Operator-run</span>
                        )}
                      </span>
                    </summary>
                    <div className="ml-5 mt-4 grid gap-4 text-[14px] md:grid-cols-3">
                      <div>
                        <p className="text-[12px] text-ink-2">What&apos;s tested</p>
                        <p className="mt-1 text-ink">{s.tests}</p>
                      </div>
                      <div>
                        <p className="text-[12px] text-ink-2">Expected</p>
                        <p className="mt-1 text-ink">{s.expected}</p>
                      </div>
                      <div>
                        <p className="text-[12px] text-ink-2">Latest result</p>
                        <p className="mt-1 text-ink">
                          {last?.status === "passed" && last.result
                            ? s.actual(last.result)
                            : last
                              ? `${label}. ${typeof last.result?.error === "string" ? last.result.error : ""}`
                              : "No runs yet."}
                        </p>
                      </div>
                    </div>
                    <div className="ml-5 mt-4 space-y-2 text-[13px] text-ink-2">
                      {hashes.length > 0 && (
                        <p className="flex flex-wrap gap-x-3 gap-y-1">
                          <span>Evidence:</span>
                          {hashes.slice(0, 5).map((h) => (
                            <Link key={h} href={`/proof/${h}`} className="font-mono text-[12px] text-forest underline underline-offset-4">
                              {short(h, 8, 4)}
                            </Link>
                          ))}
                        </p>
                      )}
                      <p>
                        History: {mine.length - failed} passed, {failed} failed, across {mine.length} runs.
                      </p>
                      {s.earlier && <p className="max-w-[80ch]">Earlier failures: {s.earlier}</p>}
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
          {failures > 0 && (
            <p className="mt-3 text-[13px] text-ink-2">
              {failures} failed runs are kept in the history and in the archived evidence. In none did a store collect without paying the brand.
            </p>
          )}
        </section>

        <section id="stress" className="mt-24 scroll-mt-24">
          <h2 className="display text-[32px] text-forest md:text-[40px]">Pushed until something breaks</h2>
          <p className="mt-3 max-w-[62ch] text-[15px] leading-relaxed text-ink-2">
            Real payments on the test network, with things deliberately going wrong. Each result was read from the payment accounts involved.
          </p>
          <ul className="mt-6 divide-y divide-line border-y border-line text-[14px]">
            {(
              [
                [
                  "Two tills, one last item",
                  "Two checkouts for the last unit, sent at the same instant, 8 times. Every time exactly one got the item and the other was turned away before paying. Six winners paid, and each brand was paid exactly once. Two walked away; their units came back after 15 minutes, and one was sold again.",
                  "/evidence/last-unit-race-20261218.jsonl",
                ],
                [
                  "The store's payment system goes down mid-sale",
                  "Stopped right after the customer paid. The sale waited instead of refunding, then completed when it came back. A lost response and a restart of Tillshare itself also ended in a completed sale.",
                  "/evidence/engine-faults-20261218.jsonl",
                ],
                [
                  "The brand holds back for 16 minutes",
                  "The brand received the store's payment, waited 16.5 minutes and went briefly offline before releasing it. The customer's payment stayed safely held, and the store collected afterwards.",
                  "/evidence/hold-expiry-20261218.jsonl",
                ],
                [
                  "Tampered evidence",
                  "Seven altered copies of the independent check (a changed share, a swapped receipt, an edited payment request, a wrong secret and others). The checker rejected all seven.",
                  null,
                ],
              ] as const
            ).map(([t, b, href]) => (
              <li key={t} className="grid gap-1 py-4 md:grid-cols-[1fr_2fr] md:gap-8">
                <p className="text-ink">
                  <span aria-hidden className="text-moss">
                    ✓{" "}
                  </span>
                  {t}
                </p>
                <p className="text-ink-2">
                  {b}{" "}
                  {href && (
                    <a href={href} className="text-forest underline underline-offset-4">
                      Log
                    </a>
                  )}
                </p>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[13px] text-ink-2">
            Not shown live: a store failing to collect after paying the brand (it needs a wait of more than 12 hours; covered by automated tests), and participants run by
            anyone other than us.
          </p>
        </section>

        <section id="network" className="mt-24 scroll-mt-24">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="display text-[32px] text-forest md:text-[40px]">The Fiber nodes</h2>
            <Tier kind="node" />
            <Tier kind="chain" />
          </div>
          <p className="mt-3 max-w-[62ch] text-[15px] leading-relaxed text-ink-2">
            {net
              ? `${net.nodes.length} unmodified Fiber nodes (${versions.join(", ") || "version unknown"}) with ${channels.length} channels, ${channels.filter((c) => c.state === "ChannelReady").length} ready.`
              : "Loading the nodes…"}{" "}
            Tillshare operates all of them on one testnet host. Demo brands each have their own node; visitor-created pilot brands share one pilot node. Each channel&apos;s
            funding transaction is on the public CKB testnet explorer.
          </p>
          <Disclosure summary="Node keys, versions and channels" className="mt-5">
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-[13px]">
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
                            {c.state} · local {ckb(c.local)}{" "}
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
            <ul className="divide-y divide-line text-[13px] md:hidden">
              {(net?.nodes ?? []).map((n) => (
                <li key={n.role} className="py-3">
                  <p className="capitalize text-ink">
                    {n.role.replace("-", " ")} <span className="font-mono text-[12px] text-ink-2">{short(n.pubkey, 8, 4)}</span>
                  </p>
                  <p className="text-ink-2">{n.version ? `${n.version} · ${n.commit}` : n.error}</p>
                  {(n.channels ?? []).map((c) => (
                    <p key={(c.funding_tx ?? "") + c.peer} className="text-ink-2">
                      {c.state} · {ckb(c.local)}{" "}
                      {c.explorer && (
                        <a href={c.explorer} target="_blank" rel="noreferrer" className="font-mono text-forest underline underline-offset-4">
                          {short(c.funding_tx, 6, 4)}
                        </a>
                      )}
                    </p>
                  ))}
                </li>
              ))}
            </ul>
          </Disclosure>
          <Disclosure summary="How the demo keeps its liquidity (steward)" className="mt-4">
            <div className="max-w-[70ch] space-y-3 text-[14px] text-ink-2">
              <p>
                On testnet, money only flows one way: customer to store to brand. So that visitors can keep buying, an operator-run steward sends demo-brand proceeds and
                store margin above its committed capital back around to the demo wallet. It never moves a pilot brand&apos;s balance and never touches capacity reserved for an
                open checkout. In a real deployment, brands spend their own proceeds.
              </p>
              {steward?.last ? (
                <div>
                  <p className="text-ink">
                    Last run {ago(steward.last.at)} ({steward.last.trigger}): wallet {ckb(steward.last.wallet_before)} → {ckb(steward.last.wallet_after)}.
                  </p>
                  <ul className="mt-1">
                    {steward.last.transfers.map((t, i) => (
                      <li key={i}>
                        {t.from.replace("-", " ")}: {ckb(t.amount)}, final status <span className={t.status === "Success" ? "text-moss" : "text-brick"}>{t.status}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p>No steward run recorded on this deployment yet.</p>
              )}
            </div>
          </Disclosure>
          <Disclosure summary="Before we built the product: the devnet feasibility record" className="mt-4">
            <div className="grid gap-6 md:grid-cols-[1fr_1.2fr]">
              <div className="text-[14px] text-ink-2">
                <p>{DEVNET.summary}</p>
                <a href={DEVNET.link} target="_blank" rel="noreferrer" className="mt-3 inline-block text-forest underline underline-offset-4">
                  Raw devnet evidence
                </a>
              </div>
              <ul className="divide-y divide-line text-[13px]">
                {DEVNET.results.map((r) => (
                  <li key={r.test} className="flex justify-between gap-6 py-2">
                    <span className="text-ink">{r.test}</span>
                    <span className="shrink-0 text-right text-ink-2">{r.result}</span>
                  </li>
                ))}
              </ul>
            </div>
          </Disclosure>
        </section>

        <section id="limits" className="mt-24 scroll-mt-24">
          <h2 className="display text-[32px] text-forest md:text-[40px]">What this does and doesn&apos;t show</h2>
          <div className="mt-8 grid gap-x-12 gap-y-10 md:grid-cols-2">
            {CLAIMS.map(([title, items]) => (
              <div key={title}>
                <h3 className="text-[15px] font-medium text-forest">{title}</h3>
                <ul className="mt-3 space-y-2 text-[14px] leading-relaxed text-ink-2">
                  {items.map((x) => (
                    <li key={x} className="flex gap-2">
                      <span aria-hidden>–</span>
                      <span>{x}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      </section>
    </>
  );
}

const BATCH = "/evidence/batch-20261218";
const EXPLORER = "https://testnet.explorer.nervos.org/transaction/";
type VerifyRow = { kind: string; claim: string; ok: boolean; detail: string };
type Bundle = {
  sales: { price: string; brand_share: string }[];
  supplier_payment: { amount: string; fee: string };
  channels: Record<string, { funding_tx: string; shutdown_tx: string }>;
};
const KIND_LABEL: Record<string, string> = {
  PUBLIC: "Public CKB data",
  CRYPTO: "Signed Fiber artifacts",
  NODE: "Reported by our payment accounts",
  DECLARED: "Stated by us",
  TESTS: "Automated tests only",
  "SELF-TEST": "Self-test",
};

// A fresh-channel batch re-checked by scripts/verify/verify.py from public data; this section only reads its published output.
function IndependentCheck() {
  const [rows, setRows] = useState<VerifyRow[] | null>(null);
  const [b, setB] = useState<Bundle | null>(null);
  useEffect(() => {
    fetch(`${BATCH}/verify-output.json`).then((r) => r.json()).then(setRows).catch(() => setRows([]));
    fetch(`${BATCH}/bundle.json`).then((r) => r.json()).then(setB).catch(() => undefined);
  }, []);
  const passed = (prefix: string) => !!rows?.find((r) => r.claim.startsWith(prefix))?.ok;
  const sale = b?.sales[0];
  const price = sale ? BigInt(sale.price) : 0n;
  const share = sale ? BigInt(sale.brand_share) : 0n;
  const sup = b ? BigInt(b.supplier_payment.amount) : 0n;
  const fee = b ? BigInt(b.supplier_payment.fee) : 0n;
  const parties = [
    { who: "Customer", value: -price, what: "paid for one item; the failed checkout cost nothing", ok: passed("Customer paid one sale's price") },
    { who: "Brand", value: share - sup - fee, what: `received its ${ckb(share)} share first, then paid its supplier ${ckb(sup)}`, ok: passed("Brand's share arrived") },
    { who: "Store", value: price - share + fee, what: `kept its ${ckb(price - share)} margin, plus ${ckbFee(fee)} for passing on the supplier payment`, ok: passed("Store kept its margin") },
    { who: "Supplier", value: sup, what: "was paid from the brand's proceeds", ok: passed("Supplier received") },
  ];
  const ok = rows ? rows.filter((r) => r.ok).length : 0;
  return (
    <section id="independent" className="mt-24 scroll-mt-24">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="display text-[32px] text-forest md:text-[40px]">Checked without trusting us</h2>
        <Tier kind="chain" />
      </div>
      <p className="mt-3 max-w-[64ch] text-[15px] leading-relaxed text-ink-2">
        We set up four new payment accounts on the test network (a customer, a store, a brand and its supplier), opened three channels between them, and ran one sale, one supplier payment and one
        checkout that fails on purpose. Then we closed the channels. Anyone can compare what each party had when the channels opened and closed, using public CKB data.
      </p>
      <dl className="mt-8 grid gap-px overflow-hidden rounded-[18px] bg-line ring-1 ring-line sm:grid-cols-2 lg:grid-cols-4">
        {parties.map((p) => (
          <div key={p.who} className="bg-card p-5">
            <dt className="text-[14px] text-ink">{p.who}</dt>
            <dd>
              <span className="display num mt-1 block text-[26px] text-forest">{b ? `${p.value >= 0n ? "+" : "−"}${ckbFee(p.value < 0n ? -p.value : p.value)}` : <Skeleton className="h-7 w-24" />}</span>
              <span className="mt-1 block text-[13px] leading-snug text-ink-2">{p.what}</span>
              {rows && (
                <span className={`mt-2 block text-[12px] ${p.ok ? "text-moss" : "text-brick"}`}>{p.ok ? "✓ Matches the on-chain closing balances" : "✕ Does not match the on-chain data"}</span>
              )}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 text-[14px] text-ink">
        {rows ? `${ok} of ${rows.length} checks pass.` : "Loading the checks…"} A copy of the evidence with the brand&apos;s share changed is rejected, so these checks can fail.
      </p>
      <p className="mt-2 max-w-[70ch] text-[13px] text-ink-2">
        What this does and doesn&apos;t prove: the closing balances prove how much each party gained or paid in total. Combined with the signed payment requests and the brand&apos;s
        released secret, they match exactly one sale, one supplier payment and no payment for the failed checkout. They don&apos;t show the order of payments on their own, and
        these four accounts are also run by us.
      </p>
      <Disclosure summary="Every check, the transactions and how to re-run it" className="mt-5">
        <div className="space-y-6 text-[13px]">
          <div>
            <p className="text-ink-2">Channel transactions on the CKB testnet explorer:</p>
            <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
              {b &&
                Object.entries(b.channels).map(([name, c]) => (
                  <li key={name} className="text-ink">
                    {name}:{" "}
                    <a href={EXPLORER + c.funding_tx} target="_blank" rel="noreferrer" className="font-mono text-[12px] text-forest underline underline-offset-4">
                      opened {short(c.funding_tx, 6, 4)}
                    </a>{" "}
                    ·{" "}
                    <a href={EXPLORER + c.shutdown_tx} target="_blank" rel="noreferrer" className="font-mono text-[12px] text-forest underline underline-offset-4">
                      closed {short(c.shutdown_tx, 6, 4)}
                    </a>
                  </li>
                ))}
            </ul>
          </div>
          <ul className="divide-y divide-line border-y border-line">
            {(rows ?? []).map((r, i) => (
              <li key={i} className="grid gap-1 py-2.5 md:grid-cols-[150px_1fr]">
                <span className={r.ok ? "text-moss" : "text-brick"}>
                  {r.ok ? "✓" : "✕"} {KIND_LABEL[r.kind] ?? r.kind}
                </span>
                <span>
                  <span className="block text-ink">{r.claim}</span>
                  <span className="block break-words text-ink-2">{r.detail}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="text-ink-2">
            Re-run it yourself with no keys: <span className="font-mono text-[12px] text-ink">python3 scripts/verify/verify.py --tamper</span>. Invoice signatures are checked with
            Fiber&apos;s own <span className="font-mono text-[12px]">fiber-types</span> v0.10.1 (<span className="font-mono text-[12px]">tools/invoice-check</span>). Raw files:{" "}
            <a href={`${BATCH}/bundle.json`} className="text-forest underline underline-offset-4">
              evidence bundle
            </a>{" "}
            ·{" "}
            <a href={`${BATCH}/verify-output.txt`} className="text-forest underline underline-offset-4">
              verifier output
            </a>
          </p>
        </div>
      </Disclosure>
    </section>
  );
}

function Summary({ value, label, note }: { value: React.ReactNode; label: string; note: string }) {
  return (
    <div>
      <dt className="text-[14px] text-ink">{label}</dt>
      <dd>
        <span className="display num mt-1 block text-[38px] leading-none text-forest">{value ?? <Skeleton className="h-9 w-20" />}</span>
        <span className="mt-2 block text-[13px] leading-snug text-ink-2">{note}</span>
      </dd>
    </div>
  );
}

function Term({ t, children }: { t: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[84px_1fr] gap-3">
      <dt className="font-medium text-forest">{t}</dt>
      <dd className="text-ink-2">{children}</dd>
    </div>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-card p-5">
      <h3 className="text-[13px] font-medium text-ink-2">{title}</h3>
      <dl className="mt-3 space-y-2.5">{children}</dl>
    </div>
  );
}

function Fig({ k, v, strong }: { k: string; v: React.ReactNode; strong?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 ${strong ? "border-t border-line pt-2.5" : ""}`}>
      <dt className={`text-[14px] ${strong ? "text-ink" : "text-ink-2"}`}>{k}</dt>
      <dd className={`num shrink-0 ${strong ? "display text-[20px] text-forest" : "text-[14px] text-ink"}`}>{v ?? "—"}</dd>
    </div>
  );
}

const CLAIMS: [string, string[]][] = [
  [
    "Demonstrated on testnet",
    [
      "On every completed sale, the brand was paid before the store collected, confirmed by the brand's own payment account.",
      "Tampered checkouts are refused before the customer pays.",
      "If the brand can't be paid after the customer pays, the customer's payment is released and the store collects nothing.",
      "An offline brand's sales are refused before payment while other brands keep selling.",
      "A brand can pay its supplier from proceeds and restock straight away.",
      "Five concurrent sales from one store channel.",
      "A customer's held payment stays safe while a brand delays releasing its secret for 16.5 minutes and briefly goes offline; the store then collects normally (hold-expiry experiment, 18 Dec).",
      "In a fresh batch on new channels, the closing balances on CKB match one sale, one supplier payment and an uncollected failed checkout, to the shannon.",
    ],
  ],
  [
    "Operational today",
    [
      "The hosted product on CKB testnet with test CKB, and seven unmodified Fiber v0.10.1 nodes, all operated by Tillshare.",
      "Pilot brands that persist, sell through Common Room, and see their sales and statements.",
      "A custodial demo wallet for customers, and a verify kit for paying from your own Fiber wallet.",
    ],
  ],
  [
    "Not yet tested live",
    [
      "The timeout path where a customer's payment expires on its own (needs a wait of 16 hours or more). Covered by unit tests.",
      "The missed-collection outcome, where the store fails to collect after paying the brand. Covered by unit tests only.",
      "A customer paying from a wallet we don't operate: none recorded yet.",
      "More than five sales in flight at once.",
    ],
  ],
  [
    "Not guaranteed",
    [
      "Sales outside a verified checkout: a store can still take cash, or show an invoice that skips the checks.",
      "After paying the brand, the store must collect before the customer's payment expires (about 16 hours here), or it bears the loss.",
      "A brand's payment account must be online; an offline brand's sales pause.",
      "A store can have only as many brand payments in flight as its channel can fund.",
      "After a failed payment, Fiber avoids that route for about 30 minutes, which can cause refusals.",
    ],
  ],
  [
    "Needed before a real commercial pilot",
    [
      "Brands running their own payment account, or a hosted one they control, and publishing their own keys.",
      "Real accounts and authentication; today workspaces use browser tokens.",
      "A stable-value asset and mainnet, and a returns flow after a sale completes.",
      "A security audit of the settlement service.",
      "Conversations with real makers and shops. We have researched the problem but not validated it with users.",
      "Working alongside a store's existing till and stock system: an integration contract is proposed, not built.",
      "Withdrawing to a bank in naira: a licensed off-ramp exists for USDT/USDC, but no route yet connects it to payments on Fiber. Under investigation, not built.",
    ],
  ],
];
