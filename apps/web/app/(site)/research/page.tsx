import Link from "next/link";
import { SiteNav } from "@/components/site-nav";

export const metadata = { title: "Research · Tillshare", description: "What public reports say about consignment payouts, and what Tillshare changes." };

const SOURCES = [
  {
    id: "S1",
    name: "News 5 Cleveland on Made Cleveland",
    href: "https://www.news5cleveland.com/news/local-news/former-cleveland-heights-consignment-shop-vendors-say-owner-hasnt-paid-them-in-months",
    note: "Vendors owed $500 to $1,296.97, seven small-claims cases, 60/40 split paid on the 7th of each month. Read in full.",
  },
  {
    id: "S2",
    name: "News 5 follow-ups: store closed, stock locked inside",
    href: "https://www.news5cleveland.com/news/local-news/we-follow-through/merchandise-still-locked-inside-made-cleveland-following-permanent-closure",
    note: "Headlines only.",
  },
  {
    id: "S3",
    name: "Inc. and Modern Retail on Neighborhood Goods",
    href: "https://www.modernretail.co/operations/as-neighborhood-goods-shuts-down-brands-await-final-payments/",
    note: "Multi-brand retailer closed January 2024; brands said they were owed thousands, one over $10,000. From search summaries.",
  },
  {
    id: "S8",
    name: "Painted Tree Boutiques closure, April 2026",
    href: "https://www.wsmv.com/2026/04/14/painted-tree-boutiques-closures-leave-hundreds-vendors-scrambling/",
    note: "Closed every location by email; vendors' unpaid sales for the month become bankruptcy claims (one vendor: $700). From news summaries.",
  },
  { id: "S4", name: "Rue Saint Paul consignment FAQ", href: "https://ruestpaul.com/pages/consignmentfaq", note: "60% to partner, monthly payouts, returns netted from the payout. Partly read." },
  { id: "S5", name: "ConsignCloud consignor management", href: "https://consigncloud.com/features/consignor-management", note: "Tracks balances, batches payouts by cash, check or ACH, consignor login." },
];

const FINDINGS = [
  { k: "Sold, but not paid", q: "“I was able to see that they were selling, but I was not getting paid for them.”", s: "S1", fix: "The store can't collect until the brand is paid. Nothing is owed for a sold item." },
  { k: "The store holds the money", q: "“Ash controlled all the money, and we didn't have access to that.”", s: "S1", fix: "The brand's balance comes from its own payment account, not the store's records." },
  { k: "Payouts are batched monthly", q: "Payouts “processed every seventh of the month.”", s: "S1, S4", fix: "Each sale settles in about a second; the share is spendable at once." },
  { k: "Makers run on thin cash", q: "“I live paycheck to paycheck.”", s: "S1", fix: "Pay the supplier from proceeds and restock the shop in one action." },
  { k: "Software tracks the debt", q: "Vendors watched an invoice portal show what they were owed.", s: "S1, S5", fix: "Statements on both sides, confirmed with each payment account, with nothing outstanding." },
];

const STATUS: [string, string, boolean][] = [
  ["Consignment payouts fail in public, repeatedly", "Researched", true],
  ["Monthly batch payouts are the norm", "Researched", true],
  ["Pass-through settlement works on unmodified Fiber", "Measured on testnet", true],
  ["Makers would accept invites for per-sale settlement", "Not validated", false],
  ["Shops would give up float for less admin", "Not validated", false],
  ["Shoppers would pay over Fiber at a till", "Not validated, the largest risk", false],
];

export default function Research() {
  return (
    <>
      <SiteNav />
      <section className="mx-auto max-w-[1100px] px-5 pb-24 pt-12 md:px-8 md:pt-16">
        <p className="eyebrow text-moss">Research</p>
        <h1 className="display mt-3 max-w-[18ch] text-[42px] leading-[1.02] text-forest md:text-[64px]">
          The maker&apos;s money sits with the store. <span className="accent">Sometimes for good.</span>
        </h1>
        <p className="mt-6 max-w-2xl text-[16px] leading-relaxed text-ink-2">
          Desk research from public reports and shop terms. We haven&apos;t interviewed stores or makers yet, and Tillshare has no customers. What&apos;s below is the
          evidence for the problem, kept separate from what still needs validating.
        </p>

        <div className="mt-16 divide-y divide-line border-y border-line">
          {FINDINGS.map((f) => (
            <div key={f.k} className="grid gap-3 py-6 md:grid-cols-[1fr_1.3fr_1.2fr] md:gap-10">
              <h2 className="display text-[22px] text-forest">{f.k}</h2>
              <p className="text-[15px] leading-relaxed text-ink">
                {f.q} <span className="text-[12px] text-ink-2">{f.s}</span>
              </p>
              <p className="text-[14px] leading-relaxed text-ink-2">
                <span className="mr-2 inline-block rounded-full bg-citron-2 px-2 py-0.5 text-[11px] text-forest">Tillshare</span>
                {f.fix}
              </p>
            </div>
          ))}
        </div>

        <div className="mt-20 grid gap-12 md:grid-cols-2">
          <div>
            <h2 className="display text-[30px] text-forest">Against Stripe Connect</h2>
            <p className="mt-3 text-[15px] leading-relaxed text-ink-2">
              Connect already splits payments: a platform charges once and transfers each share, keeping its fee by transferring less. Automated splits are a solved
              problem. What doesn&apos;t change is who holds the money in between: the platform collects first and transfers later. Tillshare&apos;s difference is{" "}
              <span className="text-ink">conditional collection</span>: the store can&apos;t collect until the maker is paid, in one atomic payment the maker can verify.
              Stripe wins on cards, buyer protection and familiarity.
            </p>
          </div>
          <div>
            <h2 className="display text-[30px] text-forest">Against consignment software</h2>
            <p className="mt-3 text-[15px] leading-relaxed text-ink-2">
              Tools like ConsignCloud are better at intake, tagging and the till today. They track what a store owes and batch the payouts. Tillshare removes the owing,
              so it fits behind a consignment POS as the way a sale is paid, not in place of it.
            </p>
          </div>
        </div>

        <div className="mt-20 rounded-[20px] bg-forest p-6 text-ivory md:p-10">
          <h2 className="display text-[30px]">The loop after the first sale</h2>
          <ol className="mt-6 grid gap-4 text-[14px] sm:grid-cols-5">
            {["A store sells the item", "The maker is paid first", "The maker pays its supplier", "The maker restocks the shelf", "The store sells again"].map((s, i) => (
              <li key={s} className="border-t border-ivory/20 pt-3">
                <span className="num text-citron">{String(i + 1).padStart(2, "0")}</span>
                <p className="mt-1 text-ivory/90">{s}</p>
              </li>
            ))}
          </ol>
          <p className="mt-6 text-[13px] text-ivory/70">
            Every step is a Fiber payment between the same businesses, and each one runs on testnet in the brand workspace.
          </p>
        </div>

        <div className="mt-20 grid gap-12 md:grid-cols-[1fr_1.1fr]">
          <div>
            <h2 className="display text-[30px] text-forest">Researched vs validated</h2>
            <p className="mt-3 text-[14px] leading-relaxed text-ink-2">
              The first ten stores come through makers who already consign to them, using the store&apos;s invite links, with a one-shelf trial beside the existing
              POS. The trial measures settlement time, payout-admin hours, and invite acceptance.
            </p>
          </div>
          <ul className="divide-y divide-line border-y border-line text-[14px]">
            {STATUS.map(([c, s, ok]) => (
              <li key={c} className="flex justify-between gap-4 py-3">
                <span className="text-ink">{c}</span>
                <span className={`shrink-0 text-right ${ok ? "text-moss" : "text-amber"}`}>{s}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-20">
          <h2 className="display text-[26px] text-forest">Sources</h2>
          <ul className="mt-4 divide-y divide-line border-y border-line text-[14px]">
            {SOURCES.map((s) => (
              <li key={s.id} className="grid gap-1 py-3 md:grid-cols-[40px_1fr_1.4fr] md:gap-6">
                <span className="font-mono text-[12px] text-ink-2">{s.id}</span>
                <a href={s.href} target="_blank" rel="noreferrer" className="text-forest underline underline-offset-4">
                  {s.name}
                </a>
                <span className="text-ink-2">{s.note}</span>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-[13px] text-ink-2">
            Four Reddit threads were suggested as sources but couldn&apos;t be read by our tools, so nothing here relies on them. The full write-up with personas, journeys
            and the acquisition plan is in the repository at <span className="font-mono text-[12px]">docs/research/customer-discovery.md</span>.{" "}
            <Link href="/pilot" className="text-forest underline underline-offset-4">
              Try the pilot
            </Link>
            .
          </p>
        </div>
      </section>
    </>
  );
}
