import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { TagSplit } from "@/components/tag-split";
import { BrandPreview, LiveStrip, StorePreview } from "@/components/live-previews";
import { TagMark } from "@/components/brand-mark";

const STEPS = [
  { n: "01", t: "The brand signs the sale", b: "Its own node signs the price, quantity, store and its share." },
  { n: "02", t: "The customer pays once", b: "The payment is held at the store. It cannot be collected yet." },
  { n: "03", t: "The brand is paid first", b: "Only the brand's payment releases the key the store needs to collect." },
];

const LOOP = [
  { t: "Sell", b: "A customer buys at the store" },
  { t: "Receive", b: "The brand's share lands first" },
  { t: "Buy materials", b: "Paid straight from that share" },
  { t: "Restock", b: "New stock goes back on the shelf" },
];

export default function Home() {
  return (
    <>
      <section className="on-dark relative overflow-hidden bg-forest text-ivory">
        <SiteNav dark />
        <div className="mx-auto grid max-w-[1280px] gap-14 px-5 pb-20 pt-32 md:px-8 lg:grid-cols-[1.1fr_1fr] lg:items-center lg:pb-28 lg:pt-36">
          <div>
            <p className="eyebrow text-citron">Consignment checkout · Fiber Network</p>
            <h1 className="display mt-6 text-[48px] sm:text-[64px] lg:text-[78px]">
              Your products may sit in someone else&apos;s store.
              <span className="mt-2 block text-citron">
                Your money <span className="accent text-[1.06em]">shouldn&apos;t</span> have to.
              </span>
            </h1>
            <p className="mt-8 max-w-[44ch] text-[18px] leading-relaxed text-ivory/80">
              Tillshare pays the brand its share inside the sale, before the store can collect. Built for makers and the boutiques, shared shops and
              pop-up markets that stock them.
            </p>
            <div className="mt-10 flex flex-wrap gap-3">
              <Link href="/pilot" className="rounded-full bg-citron px-6 py-3.5 text-[15px] font-medium text-forest transition hover:brightness-95">
                Set up your brand
              </Link>
              <Link href="/shop" className="rounded-full border border-ivory/30 px-6 py-3.5 text-[15px] text-ivory transition hover:border-ivory">
                Make a live testnet purchase
              </Link>
            </div>
            <p className="mt-6 text-[12px] text-ivory/55">Testnet pilot. No real money moves. Demo businesses are fictional.</p>
          </div>
          <TagSplit />
        </div>
        <div className="border-t border-ivory/10 bg-forest-2">
          <div className="mx-auto max-w-[1280px] px-5 py-12 md:px-8">
            <LiveStrip />
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[1280px] px-5 py-24 md:px-8">
        <p className="eyebrow text-moss">The problem has two sides</p>
        <h2 className="display mt-4 max-w-[22ch] text-[40px] text-forest md:text-[56px]">Consignment runs on trust in the till.</h2>
        <div className="mt-12 grid gap-6 md:grid-cols-2">
          <div className="rounded-[18px] bg-card p-8 ring-1 ring-line">
            <p className="eyebrow text-muted">Brands today</p>
            <ul className="mt-5 space-y-4 text-[16px] leading-relaxed text-ink-2">
              <li>
                <span className="text-ink">Paid weeks after the sale, if at all.</span> At one Ohio shop on a 60/40 split, vendors reported payouts months behind
                and filed small-claims cases.
              </li>
              <li>
                <span className="text-ink">They can see sales but not the money.</span> &ldquo;I was able to see that they were selling, but I was not getting paid
                for them.&rdquo;
              </li>
              <li>
                <span className="text-ink">Cash is stuck in someone else&apos;s till</span> while materials for the next batch still need paying for.
              </li>
            </ul>
          </div>
          <div className="rounded-[18px] bg-card p-8 ring-1 ring-line">
            <p className="eyebrow text-muted">Stores today</p>
            <ul className="mt-5 space-y-4 text-[16px] leading-relaxed text-ink-2">
              <li>
                <span className="text-ink">A payout run every month</span> for every vendor, reconciled by hand against the till.
              </li>
              <li>
                <span className="text-ink">Vendor ledgers in spreadsheets</span> or separate consignment software, and disputes when the numbers differ.
              </li>
              <li>
                <span className="text-ink">Holding other people&apos;s money</span> is a liability: it makes good brands wary of consigning at all.
              </li>
            </ul>
          </div>
        </div>
        <p className="mt-5 text-[12px] text-muted">
          Sources: News 5 Cleveland on Made Cleveland vendors; Rue Saint Paul consignment terms (60/40, monthly payouts); Inc. on Neighborhood Goods.{" "}
          <Link href="/research" className="underline underline-offset-4">
            Our research notes
          </Link>
        </p>
      </section>

      <section id="how" className="scroll-mt-20 bg-ivory-2">
        <div className="mx-auto max-w-[1280px] px-5 py-24 md:px-8">
          <div className="flex flex-wrap items-end justify-between gap-6">
            <h2 className="display max-w-[18ch] text-[40px] text-forest md:text-[56px]">
              One payment. <span className="accent">Two</span> parties paid, in the right order.
            </h2>
            <Link href="/proof" className="text-[14px] text-forest">
              <span className="link-underline">How we prove it</span> →
            </Link>
          </div>
          <div className="mt-12 grid gap-4 md:grid-cols-3">
            {STEPS.map((s, i) => (
              <div key={s.n} className={`flex min-h-[230px] flex-col justify-between rounded-[18px] p-7 ${i === 2 ? "bg-forest text-ivory" : "bg-card ring-1 ring-line"}`}>
                <div className="flex items-center justify-between">
                  <span className={`font-mono text-[12px] ${i === 2 ? "text-citron" : "text-moss"}`}>{s.n}</span>
                  <TagMark className="h-6 w-8" tone={i === 2 ? "citron" : "forest"} />
                </div>
                <div>
                  <p className="display text-[28px] leading-[1.05]">{s.t}</p>
                  <p className={`mt-3 text-[15px] leading-relaxed ${i === 2 ? "text-ivory/75" : "text-ink-2"}`}>{s.b}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[1280px] px-5 py-24 md:px-8">
        <p className="eyebrow text-moss">The product, live</p>
        <h2 className="display mt-4 max-w-[20ch] text-[40px] text-forest md:text-[56px]">Both sides see the same money, as it moves.</h2>
        <div className="mt-12 grid gap-5 lg:grid-cols-2">
          <BrandPreview />
          <StorePreview />
        </div>
      </section>

      <section id="retailers" className="scroll-mt-20 bg-forest text-ivory">
        <div className="mx-auto grid max-w-[1280px] gap-14 px-5 py-24 md:px-8 lg:grid-cols-[1fr_1.2fr]">
          <div>
            <p className="eyebrow text-citron">Why a store says yes</p>
            <h2 className="display mt-4 text-[40px] md:text-[52px]">Fewer payout runs. More brands willing to consign.</h2>
            <p className="mt-6 max-w-[42ch] text-[16px] leading-relaxed text-ivory/75">
              The store keeps its margin on every sale and stops being a bank for its vendors. The brand&apos;s side of each sale is already settled when the
              customer walks out.
            </p>
            <Link href="/store" className="mt-8 inline-block rounded-full bg-citron px-6 py-3.5 text-[15px] font-medium text-forest">
              See the store workspace
            </Link>
          </div>
          <dl className="grid gap-px overflow-hidden rounded-[18px] bg-ivory/10 sm:grid-cols-2">
            {[
              ["No monthly payout run", "Each sale pays the brand as it happens. There is nothing left to distribute at month end."],
              ["Statements write themselves", "Every vendor's sales, share and your margin, reconciled from the nodes, exportable as CSV."],
              ["Capital for one sale, not a month", "The store only needs enough to pay the brands for sales currently in flight."],
              ["A reason for brands to say yes", "Invite a brand with a link. It sees its money arrive and never has to chase you."],
            ].map(([t, b]) => (
              <div key={t} className="bg-forest p-7">
                <dt className="display text-[22px] text-citron">{t}</dt>
                <dd className="mt-3 text-[14px] leading-relaxed text-ivory/75">{b}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="mx-auto max-w-[1280px] px-5 py-24 md:px-8">
        <div className="grid gap-12 lg:grid-cols-[1fr_1.3fr] lg:items-center">
          <div>
            <p className="eyebrow text-moss">Money that keeps working</p>
            <h2 className="display mt-4 text-[40px] text-forest md:text-[52px]">Sell, get paid, buy materials, restock.</h2>
            <p className="mt-6 max-w-[44ch] text-[16px] leading-relaxed text-ink-2">
              A brand&apos;s share arrives on Fiber and can pay its own suppliers straight away. On testnet, Halden Ceramics pays Sparrow Clay Works from its sale
              proceeds and the new stock is added to its consignment at Common Room.
            </p>
          </div>
          <ol className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {LOOP.map((l, i) => (
              <li key={l.t} className={`rounded-[16px] p-5 ${i === 1 ? "bg-citron text-forest" : "bg-card ring-1 ring-line"}`}>
                <span className="font-mono text-[11px] text-muted">{String(i + 1).padStart(2, "0")}</span>
                <p className="display mt-6 text-[22px]">{l.t}</p>
                <p className="mt-1 text-[13px] leading-snug text-ink-2">{l.b}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="bg-ivory-2">
        <div className="mx-auto max-w-[1280px] px-5 py-24 md:px-8">
          <p className="eyebrow text-moss">An honest comparison</p>
          <h2 className="display mt-4 max-w-[24ch] text-[40px] text-forest md:text-[52px]">Split payments already exist. Conditional collection doesn&apos;t.</h2>
          <div className="mt-10 overflow-x-auto rounded-[18px] bg-card ring-1 ring-line">
            <table className="w-full min-w-[720px] text-left text-[14px]">
              <thead className="text-muted">
                <tr className="border-b border-line">
                  <th className="p-5 font-normal" />
                  <th className="p-5 font-normal">Consignment POS software</th>
                  <th className="p-5 font-normal">Card split payouts (e.g. Stripe Connect)</th>
                  <th className="p-5 font-medium text-forest">Tillshare</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {[
                  ["When the brand is paid", "At the store's payout run", "Automatically, on the platform's payout schedule", "Before the store can collect the sale"],
                  ["Who holds the money in between", "The store", "The payment platform, under the store's account", "Nobody: it is locked until the brand is paid"],
                  ["Can the payout be reversed or withheld", "Yes, by the store", "Platform can reverse transfers and set holds", "No: once the brand's node releases its secret, the sale completes"],
                  ["Works for", "Card and cash sales", "Card sales where the platform operates", "Sales paid over Fiber (testnet pilot today)"],
                ].map(([k, ...v]) => (
                  <tr key={k}>
                    <th className="p-5 font-normal text-muted">{k}</th>
                    {v.map((x, i) => (
                      <td key={i} className={`p-5 ${i === 2 ? "font-medium text-forest" : "text-ink-2"}`}>
                        {x}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-4 text-[12px] text-muted">Tillshare does not cover cash or card sales; a store can still sell outside a verified checkout.</p>
        </div>
      </section>

      <section className="mx-auto max-w-[1280px] px-5 py-24 md:px-8">
        <div className="on-dark grid gap-10 rounded-[24px] bg-forest p-10 text-ivory md:grid-cols-[1.4fr_1fr] md:items-center md:p-14">
          <div>
            <h2 className="display text-[36px] md:text-[48px]">Bring one product. See it sell, and see who got paid first.</h2>
            <p className="mt-4 max-w-[48ch] text-[15px] text-ivory/70">
              The pilot takes about two minutes: create a brand, list a product, consign it to Common Room, and complete a protected sale on testnet.
            </p>
          </div>
          <div className="flex flex-wrap gap-3 md:justify-end">
            <Link href="/pilot" className="rounded-full bg-citron px-6 py-3.5 text-[15px] font-medium text-forest">
              Start the pilot
            </Link>
            <Link href="/proof" className="rounded-full border border-ivory/30 px-6 py-3.5 text-[15px] text-ivory">
              Inspect the evidence
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
