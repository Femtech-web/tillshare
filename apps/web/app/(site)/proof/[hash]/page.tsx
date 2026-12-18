"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { API, api } from "@/lib/api";
import { ckb, ckbFee, ms, short } from "@/lib/format";
import { Hash, StatePill, Tier } from "@/components/ui";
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

function Row({ ok, label, children }: { ok: boolean | null; label: string; children?: React.ReactNode }) {
  return (
    <li className="grid grid-cols-[22px_1fr] gap-3 py-3">
      <span className={`mt-0.5 grid h-5 w-5 place-items-center rounded-full text-[11px] ${ok === null ? "bg-ivory-2 text-ink-2" : ok ? "bg-moss text-ivory" : "bg-brick text-ivory"}`}>
        {ok === null ? "·" : ok ? "✓" : "✕"}
      </span>
      <div>
        <p className="text-[15px]">{label}</p>
        {children && <div className="mt-1 text-[13px] leading-relaxed text-ink-2">{children}</div>}
      </div>
    </li>
  );
}

const val = <T,>(x: T | { error: string }): T | null => (x && typeof x === "object" && "error" in (x as object) ? null : (x as T));

export default function SaleProof() {
  const { hash } = useParams<{ hash: string }>();
  const [p, setP] = useState<ProofDoc | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [browserCheck, setBrowserCheck] = useState<boolean | null>(null);

  useEffect(() => {
    api<ProofDoc>(`/api/proof/${hash}`).then(setP).catch((e) => setErr(e.message));
  }, [hash]);

  useEffect(() => {
    const pre = p?.independently_verifiable.preimage;
    if (!pre) return;
    const bytes = new Uint8Array(pre.slice(2).match(/.{2}/g)!.map((b) => parseInt(b, 16)));
    crypto.subtle.digest("SHA-256", bytes).then((d) => {
      const hex = "0x" + [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
      setBrowserCheck(hex === p!.sale.payment_hash);
    });
  }, [p]);

  if (!p)
    return (
      <>
        <SiteNav />
        <div className="mx-auto max-w-[980px] px-5 pt-20 text-ink-2 md:px-8">{err ?? "Gathering evidence from the nodes…"}</div>
      </>
    );

  const iv = p.independently_verifiable;
  const nr = p.node_reported;
  const storeLeg = val(nr.store_payment_to_brand);
  const customer = val(nr.customer_payment);
  const terms = iv.brand_invoice.terms as { order?: string; qty?: number; retailer?: string } | undefined;
  const settledEvent = p.tillshare_log.settled_at;
  const settled = p.sale.state === "settled";

  return (
    <>
    <SiteNav />
    <section className="mx-auto max-w-[980px] px-5 pb-24 pt-12 md:px-8">
      <Link href="/proof" className="text-[13px] text-ink-2 hover:text-forest">← All evidence</Link>
      <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow text-moss">Sale proof · {p.network}</p>
          <h1 className="display mt-3 text-[40px] text-forest md:text-[60px]">Order {p.sale.order}</h1>
        </div>
        <StatePill state={p.sale.state} />
      </div>
      <p className="mt-4 max-w-2xl text-[16px] leading-relaxed text-ink-2">
        {settled
          ? `The customer paid ${ckb(p.sale.retail_amount)}. The brand received ${ckb(p.sale.brand_amount)} first, and the store could only collect with the secret the brand's node released.`
          : p.sale.state === "refunded"
            ? `The brand could not be paid, so the store never obtained the secret and the customer's ${ckb(p.sale.retail_amount)} was released. ${p.sale.failure ?? ""}`
            : p.sale.state === "missed"
              ? `The brand was paid its ${ckb(p.sale.brand_amount)}, but the customer's payment expired before the store collected. The store bears that loss. ${p.sale.failure ?? ""}`
              : `This sale is ${p.sale.state.replace("_", " ")}.`}
      </p>
      <div className="mt-2">
        <Hash value={p.sale.payment_hash} head={18} tail={12} />
      </div>

      <div className="mt-12 rounded-[16px] border border-line bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-6 py-4">
          <p className="text-[15px]">Checks you can repeat without trusting us</p>
          <Tier kind="verifiable" />
        </div>
        <ul className="divide-y divide-line px-6">
          <Row ok={iv.brand_invoice.signature_valid && !!iv.brand_invoice.payee_is_brand} label="The brand signed this sale's terms">
            Payee key <span className="font-mono">{short(iv.brand_invoice.payee, 10, 6)}</span> matches the brand&apos;s registered key. Signed amount{" "}
            {ckb(iv.brand_invoice.amount)}
            {terms ? `, order ${terms.order}, quantity ${terms.qty}` : ""}.
          </Row>
          <Row ok={iv.retailer_invoice.signature_valid && !!iv.retailer_invoice.payee_is_authorized_store} label="The store's invoice comes from the store the brand authorized">
            Store key <span className="font-mono">{short(iv.retailer_invoice.payee, 10, 6)}</span>, amount {ckb(iv.retailer_invoice.amount)}.
          </Row>
          <Row ok={iv.brand_invoice.payment_hash === iv.retailer_invoice.payment_hash} label="Both invoices share one payment lock">
            So the store&apos;s invoice can only be settled with the secret that pays the brand&apos;s invoice.
          </Row>
          <Row ok={iv.preimage ? iv.preimage_opens_hash : null} label={iv.preimage ? "The released secret opens the lock" : "No secret was released"}>
            {iv.preimage ? (
              <>
                Secret <Hash value={iv.preimage} />. SHA-256 recomputed in your browser just now:{" "}
                <span className={browserCheck ? "text-moss" : "text-brick"}>{browserCheck === null ? "checking…" : browserCheck ? "matches" : "does not match"}</span>. The
                brand&apos;s node only releases this after receiving its full signed amount.
              </>
            ) : (
              "Without it, the store could not collect the customer's payment."
            )}
          </Row>
        </ul>
        <p className="border-t border-line px-6 py-3 text-[12px] text-ink-2">
          Signatures were checked by an uninvolved node ({iv.verifier_node}) with fnn&apos;s own invoice parser. To check them yourself, call{" "}
          <span className="font-mono">parse_invoice</span> on the two invoices below from any Fiber node.
        </p>
      </div>

      <div className="mt-8 rounded-[16px] border border-line bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-6 py-4">
          <p className="text-[15px]">What each node reports right now</p>
          <Tier kind="node" />
        </div>
        <ul className="divide-y divide-line px-6">
          <Row ok={val(nr.brand_node_invoice) === "Paid" ? true : settled ? false : null} label={`Brand's node: authorization ${val(nr.brand_node_invoice) ?? "unreachable"}`} />
          <Row ok={storeLeg ? storeLeg.status === "Success" : null} label={`Store's node: payment to the brand ${storeLeg?.status ?? "not started"}`}>
            {storeLeg && (
              <>
                Routing fee {ckbFee(storeLeg.fee)}, completed {new Date(storeLeg.node_updated_at).toLocaleTimeString()} (node clock).{" "}
                {storeLeg.preimage_matches ? "The secret it learned is the one shown above." : ""}
              </>
            )}
          </Row>
          <Row ok={val(nr.store_node_invoice) === "Paid" ? true : val(nr.store_node_invoice) === "Cancelled" ? false : null} label={`Store's node: customer invoice ${val(nr.store_node_invoice) ?? "unreachable"}`} />
          <Row ok={customer ? customer.status === "Success" || (p.sale.state === "refunded" && customer.status === "Failed") : null} label={`Customer's wallet node: payment ${customer?.status ?? "none"}`}>
            {customer && (
              <>
                {p.sale.state === "refunded" && customer.status === "Failed" ? "Failed means the held payment was returned to the customer. " : ""}
                Routing fee {ckbFee(customer.fee)}, {ms(customer.node_updated_at - customer.created_at)} from send to final state.
              </>
            )}
          </Row>
        </ul>
      </div>

      <div className="mt-8 rounded-[16px] border border-line bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-6 py-4">
          <p className="text-[15px]">Tillshare&apos;s settlement log</p>
          <Tier kind="log" />
        </div>
        <ol className="px-6 py-4 font-mono text-[12px]">
          {p.tillshare_log.events.map((e, i) => (
            <li key={i} className="grid grid-cols-[110px_1fr] gap-3 py-1">
              <span className="text-ink-2">
                +{ms(e.at - p.tillshare_log.events[0]!.at)}
              </span>
              <span>
                {e.type}
                {typeof e.data.failure === "string" ? ` — ${e.data.failure}` : ""}
              </span>
            </li>
          ))}
        </ol>
        {settledEvent && p.tillshare_log.brand_paid_at && (
          <p className="border-t border-line px-6 py-3 text-[12px] text-ink-2">
            Brand paid {ms(p.tillshare_log.brand_paid_at - (p.tillshare_log.held_at ?? p.tillshare_log.brand_paid_at))} after the hold; the store settled{" "}
            {ms(settledEvent - p.tillshare_log.brand_paid_at)} after that.
          </p>
        )}
      </div>

      <div className="mt-8 grid gap-4 md:grid-cols-2">
        {(
          [
            ["Brand authorization (signed invoice)", p.artifacts.brand_invoice],
            ["Store invoice", p.artifacts.retailer_invoice],
          ] as const
        ).map(([l, v]) => (
          <div key={l} className="rounded-[16px] border border-line p-4">
            <p className="text-[13px] text-ink-2">{l}</p>
            <p className="mt-2 break-all font-mono text-[11px] leading-relaxed">{v}</p>
          </div>
        ))}
      </div>
      <a href={`${API}/api/proof/${hash}`} target="_blank" rel="noreferrer" className="mt-6 inline-block text-[14px] text-forest underline underline-offset-4">
        Download the full proof as JSON
      </a>
    </section>
    </>
  );
}
