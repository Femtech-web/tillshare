import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { TagSplit } from "@/components/tag-split";
import { BrandPreview, LiveStrip, StorePreview } from "@/components/live-previews";
import { Button } from "@/components/ui";

const STEPS = [
  { t: "The brand authorizes the sale", b: "Its own payment account signs the price, its share, the store and the order. That also reserves the item." },
  { t: "The customer pays once", b: "They pay the full price. The money is held at the store, which can't collect it yet." },
  { t: "The brand is paid, then the store collects", b: "The store pays the brand's share first. Only that payment unlocks the rest of the sale for the store." },
];

const FAILURES = [
  { when: "The brand can't be paid", then: "The store can't collect. The customer's payment is released automatically, and the sale is marked refunded once the store's payment account confirms it." },
  { when: "The brand's payment account is offline", then: "The checkout is refused before the customer pays. The store's other brands keep selling." },
  { when: "The store doesn't collect in time", then: "The brand keeps the share it was already paid. The customer's payment is released, and the store bears the loss." },
];

export default function Home() {
  return (
    <>
      <section className="on-dark relative overflow-hidden bg-forest text-ivory">
        <SiteNav dark />
        <div className="mx-auto grid max-w-[1280px] gap-12 px-5 pb-20 pt-28 md:px-8 lg:grid-cols-[1.15fr_1fr] lg:items-center lg:gap-16 lg:pb-24 lg:pt-32">
          <div>
            <p className="eyebrow text-citron">Consignment checkout</p>
            <h1 className="display mt-5 text-[38px] leading-[1.05] sm:text-[48px] lg:text-[58px]">
              <span className="block text-balance">Your products may sit in someone else&apos;s store.</span>
              <span className="mt-3 block text-balance text-citron">
                Your money <span className="accent text-[1.06em]">shouldn&apos;t</span> have to.
              </span>
            </h1>
            <p className="mt-6 max-w-[48ch] text-[17px] leading-relaxed text-ivory/85">
              Sell through another store without waiting for them to pay you later. When a customer buys your product, Tillshare ensures your agreed share is paid first.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button href="/pilot" variant="accent" size="lg">
                Set up a test brand
              </Button>
              <Button href="/shop" variant="inverse" size="lg">
                Try a live purchase
              </Button>
            </div>
            <p className="mt-5 text-[13px] text-ivory/70">Running on a test network with test money. Demo shops and brands are fictional.</p>
          </div>
          <TagSplit />
        </div>
      </section>

      <section className="mx-auto max-w-[1180px] px-5 py-24 md:px-8">
        <h2 className="display max-w-[22ch] text-[30px] text-forest md:text-[42px]">On consignment, the shop holds the maker&apos;s money.</h2>
        <p className="mt-5 max-w-[62ch] text-[17px] leading-relaxed text-ink-2">
          Makers leave stock in shops that sell it for them. The shop collects every sale and pays makers later, usually once a month. Until then, the maker is owed money
          by every shop that carries them.
        </p>
        <div className="mt-12 grid gap-10 border-t border-line pt-10 md:grid-cols-2 md:gap-16">
          <div>
            <h3 className="text-[15px] font-medium text-forest">For makers</h3>
            <ul className="mt-4 space-y-4 text-[16px] leading-relaxed text-ink-2">
              <li>
                <span className="text-ink">Paid weeks after the sale, sometimes never.</span> Vendors of one Ohio shop on a 60/40 split reported months of missing
                payouts and filed small-claims cases.
              </li>
              <li>
                <span className="text-ink">They see sales but not the money:</span> &ldquo;I was able to see that they were selling, but I was not getting paid for
                them.&rdquo;
              </li>
            </ul>
          </div>
          <div>
            <h3 className="text-[15px] font-medium text-forest">For shops</h3>
            <ul className="mt-4 space-y-4 text-[16px] leading-relaxed text-ink-2">
              <li>
                <span className="text-ink">A payout run every month</span> for every vendor, reconciled by hand against the till.
              </li>
              <li>
                <span className="text-ink">Holding other people&apos;s money is a liability,</span> and it makes good makers wary of consigning at all.
              </li>
            </ul>
          </div>
        </div>
        <p className="mt-8 text-[13px] text-ink-2">
          Sources: News 5 Cleveland on Made Cleveland&apos;s vendors; Rue Saint Paul&apos;s consignment terms; Inc. on Neighborhood Goods.{" "}
          <Link href="/research" className="text-forest underline underline-offset-4">
            Read the research
          </Link>
        </p>
      </section>

      <section id="how" className="scroll-mt-20 bg-ivory-2">
        <div className="mx-auto max-w-[1180px] px-5 py-24 md:px-8">
          <h2 className="display max-w-[20ch] text-[30px] text-forest md:text-[42px]">
            How a sale works: one payment, <span className="accent">two</span> parties paid, in the right order.
          </h2>
          <ol className="mt-12 grid gap-10 md:grid-cols-3 md:gap-8">
            {STEPS.map((s, i) => (
              <li key={s.t} className="border-t-2 border-forest pt-5">
                <span className="num font-mono text-[13px] text-moss">Step {i + 1}</span>
                <h3 className="display mt-3 text-[24px] leading-tight text-forest">{s.t}</h3>
                <p className="mt-3 text-[15px] leading-relaxed text-ink-2">{s.b}</p>
              </li>
            ))}
          </ol>
          <p className="mt-12 max-w-[64ch] text-[16px] leading-relaxed text-ink">
            <span className="font-medium">What happens to the money:</span> on a 12.00 CKB cup where the maker&apos;s share is 9.00, the maker receives 9.00 and the shop keeps
            3.00, less a small network fee. Nothing is left owing after the customer walks out.
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-[1180px] px-5 py-24 md:px-8">
        <h2 className="display max-w-[22ch] text-[30px] text-forest md:text-[42px]">When something goes wrong</h2>
        <p className="mt-5 max-w-[60ch] text-[17px] leading-relaxed text-ink-2">Payments fail. Each case below has a defined outcome. The first two have been run on the test network; the third is covered by automated tests.</p>
        <dl className="mt-10 divide-y divide-line border-y border-line">
          {FAILURES.map((f) => (
            <div key={f.when} className="grid gap-2 py-6 md:grid-cols-[1fr_2fr] md:gap-10">
              <dt className="text-[17px] text-forest">{f.when}</dt>
              <dd className="text-[16px] leading-relaxed text-ink-2">{f.then}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-6 text-[14px] text-ink-2">
          See the test-network runs, with their evidence, on the{" "}
          <Link href="/proof#scenarios" className="text-forest underline underline-offset-4">
            proof page
          </Link>
          .
        </p>
      </section>

      <section id="retailers" className="scroll-mt-20 bg-forest text-ivory">
        <div className="mx-auto max-w-[1180px] px-5 py-24 md:px-8">
          <h2 className="display max-w-[22ch] text-[30px] md:text-[42px]">What each side gets</h2>
          <div className="mt-12 grid gap-12 md:grid-cols-2 md:gap-16">
            <div>
              <h3 className="eyebrow text-citron">For makers and brands</h3>
              <ul className="mt-5 space-y-5 text-[16px] leading-relaxed text-ivory/80">
                <li>
                  <span className="text-ivory">Paid at the moment of sale.</span> Your share arrives before the shop can touch the rest.
                </li>
                <li>
                  <span className="text-ivory">Your own record.</span> Sales and your balance come from your own payment account, not the shop&apos;s books.
                </li>
                <li>
                  <span className="text-ivory">Spend it straight away.</span> Pay your supplier from your proceeds, then put new stock back on the shelf.
                </li>
              </ul>
            </div>
            <div>
              <h3 className="eyebrow text-citron">For shops</h3>
              <ul className="mt-5 space-y-5 text-[16px] leading-relaxed text-ivory/80">
                <li>
                  <span className="text-ivory">No monthly payout run.</span> Every sale has already paid the brand, so there&apos;s nothing to distribute.
                </li>
                <li>
                  <span className="text-ivory">Statements that match.</span> Each brand&apos;s sales, share and your margin, exportable as CSV.
                </li>
                <li>
                  <span className="text-ivory">A reason for good makers to say yes.</span> Invite a brand with a link; it never has to chase you for money.
                </li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[1180px] px-5 py-24 md:px-8">
        <h2 className="display max-w-[22ch] text-[30px] text-forest md:text-[42px]">The product, running on testnet</h2>
        <p className="mt-5 max-w-[60ch] text-[17px] leading-relaxed text-ink-2">
          A shop sells consigned stock, pays its brands and sees its margin. Each brand sees what it was paid and what&apos;s left on the shelf. Open either workspace; no
          sign-up needed.
        </p>
        <div className="mt-10 grid gap-5 lg:grid-cols-2">
          <BrandPreview />
          <StorePreview />
        </div>
      </section>

      <section className="on-dark bg-forest-2 text-ivory">
        <div className="mx-auto max-w-[1180px] px-5 py-20 md:px-8">
          <div className="flex flex-wrap items-end justify-between gap-6">
            <h2 className="display max-w-[20ch] text-[28px] md:text-[38px]">Real payments, checkable by anyone</h2>
            <Button href="/proof" variant="accent">
              See the evidence
            </Button>
          </div>
          <div className="mt-10">
            <LiveStrip />
          </div>
          <p className="mt-8 max-w-[70ch] text-[14px] leading-relaxed text-ivory/75">
            Live figures from CKB testnet, confirmed with each business&apos;s payment account. Every sale has a public receipt. Tillshare hasn&apos;t been used by real businesses yet; see{" "}
            <Link href="/proof#limits" className="text-citron underline underline-offset-4">
              what this does and doesn&apos;t show
            </Link>{" "}
            and{" "}
            <Link href="/research" className="text-citron underline underline-offset-4">
              how it compares with card splits and consignment software
            </Link>
            .
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-[1180px] px-5 py-24 md:px-8">
        <div className="grid gap-10 md:grid-cols-[1.4fr_1fr] md:items-end">
          <div>
            <h2 className="display text-[30px] text-forest md:text-[40px]">Bring one product. See it sell, and who got paid first.</h2>
            <p className="mt-4 max-w-[52ch] text-[16px] leading-relaxed text-ink-2">
              About two minutes: create a test brand, list a product, consign it to the demo shop, and complete a sale. Your brand stays in this browser for 30 days.
            </p>
          </div>
          <div className="flex flex-wrap gap-3 md:justify-end">
            <Button href="/pilot" size="lg">
              Set up a test brand
            </Button>
            <Button href="/store" variant="secondary" size="lg">
              Open the shop workspace
            </Button>
          </div>
        </div>
      </section>
    </>
  );
}
