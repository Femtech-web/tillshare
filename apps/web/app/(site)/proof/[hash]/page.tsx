"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { API, api, type PublicSale } from "@/lib/api";
import { ckb, ckbFee, ms, short } from "@/lib/format";
import { Button, Disclosure, Hash, StatePill, Tier } from "@/components/ui";
import { SiteNav } from "@/components/site-nav";

interface ProofDoc {
  network: string;
  sale: { order: string; sku: string; qty: number; state: string; retail_amount: string; brand_amount: string; payment_hash: string; failure: string | null };
  independently_verifiable: {
    verifier_node: string;
    brand_invoice: { signature_valid: boolean; payee?: string; expected_brand?: string; payee_is_brand?: boolean; amount?: string; payment_hash?: string; terms?: Record<string, unknown> | null; error?: string };
    retailer_invoice: { signature_valid: boolean; payee?: string; payee_is_authorized_store?: boolean; amount?: string; payment_hash?: string; error?: string };
    preimage: string | null;
    preimage_opens_hash: boolean;
  };
  node_reported: {
    fetched_at: number;
    brand_node_invoice: string | { error: string };
    store_node_invoice: string | { error: string };
    store_payment_to_brand: { status: string; fee: string; node_updated_at: number; preimage_matches: boolean } | { error: string };
    customer_payment: { status: string; fee: string; created_at: number; node_updated_at: number } | { error: string };
  };
  tillshare_log: { held_at: number | null; brand_paid_at: number | null; settled_at: number | null; refunded_at: number | null; events: { at: number; type: string; data: Record<string, unknown> }[] };
  artifacts: { brand_invoice: string; retailer_invoice: string };
}

const val = <T,>(x: T | { error: string }): T | null => (x && typeof x === "object" && "error" in (x as object) ? null : (x as T));
const time = (t: number) => new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "medium" });

const EVENT: Record<string, string> = {
  authorized: "Brand approved the sale",
  "wallet.verified": "Customer's wallet checked the sale",
  "wallet.sent": "Customer paid",
  held: "Payment held by the store",
  paying_brand: "Store paying the brand",
  brand_paid: "Brand paid",
  settled: "Store collected; sale complete",
  refunding: "Releasing the customer's payment",
  refunded: "Customer's payment released",
  expired: "Checkout expired unpaid",
  missed: "Store missed its collection",
};

const isHash = (h: unknown): h is string => typeof h === "string" && /^0x[0-9a-f]{64}$/i.test(h);

function Check({ ok, title, source, children }: { ok: boolean | null; title: string; source: "verifiable" | "browser" | "node"; children: React.ReactNode }) {
  return (
    <li className="flex gap-3 py-3">
      <span aria-hidden className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-[12px] ${ok === null ? "bg-ivory-2 text-ink-2" : ok ? "bg-moss text-ivory" : "bg-brick text-ivory"}`}>
        {ok === null ? "·" : ok ? "✓" : "✕"}
      </span>
      <div>
        <p className="text-[15px] text-ink">
          {title}
          <span className="sr-only">{ok === null ? " (not applicable)" : ok ? " (confirmed)" : " (not confirmed)"}</span>
        </p>
        <p className="mt-0.5 text-[13px] leading-relaxed text-ink-2">{children}</p>
        <p className="mt-1.5">
          <Tier kind={source} />
        </p>
      </div>
    </li>
  );
}

export default function Receipt() {
  const { hash } = useParams<{ hash: string }>();
  const [p, setP] = useState<ProofDoc | null>(null);
  const [sale, setSale] = useState<PublicSale | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [browserCheck, setBrowserCheck] = useState<boolean | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    api<ProofDoc>(`/api/proof/${hash}`)
      .then((d) => {
        setP(d);
        return api<{ rows: PublicSale[] }>(`/api/retailer/sales?q=${encodeURIComponent(d.sale.order)}&size=10`);
      })
      .then((r) => setSale(r.rows.find((s) => s.payment_hash === hash) ?? null))
      .catch((e) => setErr((e as Error).message));
  }, [hash]);

  useEffect(() => {
    const pre = p?.independently_verifiable.preimage;
    if (!pre) return;
    const lock = p!.independently_verifiable.brand_invoice.payment_hash;
    if (!isHash(pre) || !isHash(lock) || !isHash(p!.sale.payment_hash)) {
      setBrowserCheck(false);
      return;
    }
    const bytes = new Uint8Array(pre.slice(2).match(/.{2}/g)!.map((b) => parseInt(b, 16)));
    crypto.subtle.digest("SHA-256", bytes).then((d) => {
      const hex = "0x" + [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
      setBrowserCheck(hex === lock.toLowerCase() && hex === p!.sale.payment_hash.toLowerCase());
    });
  }, [p]);

  if (!p)
    return (
      <>
        <SiteNav />
        <div className="mx-auto max-w-[860px] px-5 pt-20 text-ink-2 md:px-8">{err ?? "Loading the receipt…"}</div>
      </>
    );

  const iv = p.independently_verifiable;
  const nr = p.node_reported;
  const log = p.tillshare_log;
  const storeLeg = val(nr.store_payment_to_brand);
  const customer = val(nr.customer_payment);
  const settled = p.sale.state === "settled";
  const brandName = sale?.brand.name ?? "the brand";
  const storeName = sale?.store.name ?? "the store";
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const item = sale ? `${sale.product.title}${p.sale.qty > 1 ? ` × ${p.sale.qty}` : ""}` : `Item ${p.sale.sku}`;
  const storeCut = BigInt(p.sale.retail_amount) - BigInt(p.sale.brand_amount);

  const steps: [string, string][] = settled
    ? [
        [`Customer paid ${ckb(p.sale.retail_amount)}`, log.held_at ? time(log.held_at) : ""],
        [`${cap(brandName)} received ${ckb(p.sale.brand_amount)}`, log.held_at && log.brand_paid_at ? `${ms(log.brand_paid_at - log.held_at)} later` : ""],
        [`${cap(storeName)} collected ${ckb(storeCut)}`, log.brand_paid_at && log.settled_at ? `${ms(log.settled_at - log.brand_paid_at)} after that` : ""],
      ]
    : p.sale.state === "refunded"
      ? [
          [`Customer paid ${ckb(p.sale.retail_amount)}; the store held it`, log.held_at ? time(log.held_at) : ""],
          [`${cap(brandName)} couldn't be paid`, ""],
          ["The customer's payment was released back to them", log.refunded_at ? time(log.refunded_at) : ""],
        ]
      : [];

  return (
    <>
      <div className="print:hidden">
        <SiteNav />
      </div>
      <section className="mx-auto max-w-[860px] px-5 pb-24 pt-10 md:px-8 md:pt-14 print:pt-0">
        <Link href="/proof" className="text-[13px] text-ink-2 hover:text-forest print:hidden">
          ← All evidence
        </Link>
        <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="eyebrow text-moss">Receipt · test network, test CKB</p>
            <h1 className="display mt-2 text-[32px] text-forest md:text-[42px]">Order {p.sale.order}</h1>
            <p className="mt-1 text-[15px] text-ink-2">
              {item} · sold by {storeName} for {brandName}
            </p>
            {!sale && (
              <p className="mt-2 max-w-[58ch] text-[13px] leading-relaxed text-ink-2">
                Names aren&apos;t shown because this sale belongs to a testnet pilot brand, whose workspace stays private to its owner. Everything else on
                this receipt is the same for anyone with the link.
              </p>
            )}
          </div>
          <div className="flex flex-col items-end gap-1.5">
            <StatePill state={p.sale.state} />
            <span className="text-[11px] text-ink-2">Status from our payment records</span>
          </div>
        </div>

        <p className="mt-6 max-w-[62ch] text-[16px] leading-relaxed text-ink">
          {settled
            ? `${cap(brandName)} was paid its ${ckb(p.sale.brand_amount)} before ${storeName} could collect anything. ${cap(storeName)} then collected its ${ckb(storeCut)}.`
            : p.sale.state === "refunded"
              ? `${cap(brandName)} couldn't be paid, so ${storeName} never collected, and the customer's ${ckb(p.sale.retail_amount)} was released back to them.`
              : p.sale.state === "missed"
                ? `${cap(brandName)} was paid its ${ckb(p.sale.brand_amount)}, but the customer's payment expired before ${storeName} collected. The store bears that loss.`
                : p.sale.state === "expired"
                  ? "Nobody paid within 15 minutes, so the checkout closed. No money moved."
                  : "This sale is still in progress."}
        </p>

        {steps.length > 0 && (
          <ol className="mt-8 space-y-0 border-l-2 border-forest/20 pl-6">
            {steps.map(([what, when], i) => (
              <li key={i} className="relative pb-5 last:pb-0">
                <span aria-hidden className="absolute -left-[31px] top-1 grid h-4 w-4 place-items-center rounded-full bg-forest" />
                <p className="text-[15px] text-ink">{what}</p>
                {when && <p className="text-[13px] text-ink-2">{when}</p>}
              </li>
            ))}
          </ol>
        )}

        <dl className="mt-8 divide-y divide-line rounded-[16px] bg-card text-[15px] ring-1 ring-line">
          <Line k="Item price" v={ckb(p.sale.retail_amount)} />
          {customer && settled && <Line k="Network fee, paid by the customer" v={ckbFee(customer.fee)} />}
          <Line k={`To ${brandName}, paid first`} v={settled || p.sale.state === "missed" ? ckb(p.sale.brand_amount) : `${ckb(0)} (not paid)`} strong />
          <Line k={`To ${storeName}, collected after`} v={settled ? ckb(storeCut) : ckb(0)} />
          {storeLeg && settled && <Line k={`${cap(storeName)}'s fee to pay the brand`} v={`−${ckbFee(storeLeg.fee)}`} />}
        </dl>

        <h2 className="mt-10 text-[17px] font-medium text-forest">How you can be sure</h2>
        <ul className="mt-2 divide-y divide-line">
          <Check ok={iv.brand_invoice.signature_valid === true && iv.brand_invoice.payee_is_brand === true} source="verifiable" title={`${cap(brandName)} agreed to this exact sale`}>
            The brand signed the price, its share and the order before anything was paid.
          </Check>
          <Check
            ok={isHash(iv.brand_invoice.payment_hash) && iv.brand_invoice.payment_hash === iv.retailer_invoice.payment_hash && iv.brand_invoice.payment_hash === p.sale.payment_hash}
            source="verifiable"
            title={`${cap(storeName)} couldn't collect without paying the brand first`}>
            The store&apos;s payment request is locked to the brand&apos;s. Only the brand can unlock it, and only after being paid.
          </Check>
          <Check ok={iv.preimage ? browserCheck : null} source="browser" title={iv.preimage ? "The brand's payment went through" : "The brand was never paid, so the store couldn't collect"}>
            {iv.preimage
              ? `The brand released its unlock code, and your browser just checked that it fits the lock${browserCheck === null ? " (checking…)" : browserCheck ? "." : " — it does not match."}`
              : "No unlock code was released."}
          </Check>
        </ul>

        <div className="mt-8 flex flex-wrap gap-3 print:hidden">
          <Button onClick={() => window.print()}>Print or save as PDF</Button>
          <Button
            variant="secondary"
            onClick={() =>
              navigator.clipboard?.writeText(window.location.href).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              })
            }
          >
            {copied ? "Link copied" : "Copy link to this receipt"}
          </Button>
        </div>

        <Disclosure summary="Technical evidence, for checking it yourself" className="mt-12 print:hidden">
          <div className="space-y-8">
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="text-[15px] font-medium text-forest">Checks anyone can repeat</h3>
                <Tier kind="verifiable" />
              </div>
              <ul className="mt-2 space-y-2 text-[13px] text-ink-2">
                <li>
                  Brand&apos;s signing key <span className="font-mono">{short(iv.brand_invoice.payee, 10, 6)}</span> matches its registered key; signed amount {ckb(iv.brand_invoice.amount)}.
                </li>
                <li>
                  Store&apos;s signing key <span className="font-mono">{short(iv.retailer_invoice.payee, 10, 6)}</span>; amount {ckb(iv.retailer_invoice.amount)}.
                </li>
                <li>
                  Shared payment lock (hash) <Hash value={p.sale.payment_hash} />; unlock code (preimage) <Hash value={iv.preimage} />, SHA-256 recomputed in this browser.
                </li>
                <li>
                  Signatures checked by an uninvolved Fiber node ({iv.verifier_node}). To check them yourself, run <span className="font-mono">parse_invoice</span> on the two
                  invoices below with any Fiber node, or <span className="font-mono">tools/invoice-check</span> from the repository.
                </li>
              </ul>
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="text-[15px] font-medium text-forest">What each Fiber node reports</h3>
                <Tier kind="node" />
              </div>
              <ul className="mt-2 space-y-1 text-[13px] text-ink-2">
                <li>Brand&apos;s node: payment request {val(nr.brand_node_invoice) ?? "unreachable"}</li>
                <li>
                  Store&apos;s node: payment to the brand {storeLeg?.status ?? "not started"}
                  {storeLeg ? `, fee ${ckbFee(storeLeg.fee)}` : ""}
                </li>
                <li>Store&apos;s node: customer&apos;s payment request {val(nr.store_node_invoice) ?? "unreachable"}</li>
                <li>
                  Customer&apos;s wallet: payment {customer?.status ?? "none"}
                  {customer ? `, fee ${ckbFee(customer.fee)}` : ""}
                  {p.sale.state === "refunded" && customer?.status === "Failed" ? " (Failed means the held payment was returned)" : ""}
                </li>
              </ul>
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="text-[15px] font-medium text-forest">Tillshare&apos;s timeline</h3>
                <Tier kind="log" />
              </div>
              <ol className="mt-2 space-y-1 text-[13px]">
                {log.events.map((e, i) => (
                  <li key={i} className="grid grid-cols-[72px_1fr] gap-3">
                    <span className="num text-ink-2">+{ms(e.at - log.events[0]!.at)}</span>
                    <span className="text-ink">
                      {EVENT[e.type] ?? e.type}
                      {typeof e.data.failure === "string" ? `: ${e.data.failure}` : ""}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              {(
                [
                  ["Brand's signed payment request", p.artifacts.brand_invoice],
                  ["Store's payment request", p.artifacts.retailer_invoice],
                ] as const
              ).map(([l, v]) => (
                <div key={l} className="rounded-xl p-3 ring-1 ring-line">
                  <p className="text-[12px] text-ink-2">{l}</p>
                  <p className="mt-1 break-all font-mono text-[11px] leading-relaxed text-ink">{v}</p>
                </div>
              ))}
            </div>
            <a href={`${API}/api/proof/${hash}`} target="_blank" rel="noreferrer" className="inline-block text-[13px] text-forest underline underline-offset-4">
              Raw data for developers (JSON)
            </a>
          </div>
        </Disclosure>
      </section>
    </>
  );
}

function Line({ k, v, strong }: { k: string; v: React.ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-5 py-3">
      <dt className="text-ink-2">{k}</dt>
      <dd className={`num ${strong ? "font-medium text-forest" : "text-ink"}`}>{v}</dd>
    </div>
  );
}
