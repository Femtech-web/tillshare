import Image from "next/image";
import Link from "next/link";
import { SettlementFlow } from "@/components/settlement-flow";
import { LiveNumbers } from "@/components/live-numbers";
import { SplitReceipt } from "@/components/split-receipt";

const STEPS = [
  {
    n: "01",
    title: "The brand signs the sale",
    body: "Price, quantity, store and the brand's share, signed by the brand's own node.",
    href: "/brands/brand-a",
    cta: "Open a brand",
  },
  {
    n: "02",
    title: "The customer pays once",
    body: "The money is held at the store. It cannot be collected yet.",
    href: "/shop",
    cta: "Buy something",
  },
  {
    n: "03",
    title: "The brand is paid first",
    body: "Only the brand's payment releases the key the store needs to collect.",
    href: "#settle",
    cta: "Watch it settle",
  },
];

export default function Home() {
  return (
    <>
      <section className="px-3 pt-3 md:px-5 md:pt-4">
        <div className="relative overflow-hidden rounded-[22px] md:rounded-[28px]">
          <Image src="/scenes/shelf.jpg" alt="" fill priority sizes="100vw" className="object-cover" />
          <div className="absolute inset-0 bg-[linear-gradient(100deg,rgba(20,18,15,0.92)_0%,rgba(20,18,15,0.78)_45%,rgba(20,18,15,0.35)_100%)]" />
          <div className="relative mx-auto grid min-h-[calc(100svh-96px)] max-w-[1240px] gap-12 px-6 py-10 md:px-10 md:py-14 lg:grid-cols-[1.35fr_1fr] lg:items-center">
            <div className="flex flex-col justify-between gap-12 text-paper">
              <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-paper/60">Consignment checkout · Fiber Network</p>
              <div>
                <h1 className="display text-[52px] sm:text-[72px] md:text-[92px]">
                  Your products may sit in someone else&apos;s store.
                  <span className="mt-2 block italic text-[#e9a27f]">Your money shouldn&apos;t have to.</span>
                </h1>
                <p className="mt-8 max-w-[40ch] text-[17px] leading-relaxed text-paper/75">
                  When your product sells, your share reaches you before the store can collect a single coin.
                </p>
                <div className="mt-9 flex flex-wrap gap-3">
                  <Link href="/shop" className="rounded-full bg-paper px-6 py-3.5 text-[15px] text-ink transition hover:bg-[#e9a27f]">
                    Make a real purchase
                  </Link>
                  <Link href="/proof" className="rounded-full border border-paper/30 px-6 py-3.5 text-[15px] text-paper transition hover:border-paper">
                    See the proof
                  </Link>
                </div>
              </div>
              <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-paper/50">Live on CKB testnet · test assets only</p>
            </div>
            <SplitReceipt />
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[1240px] px-5 pt-28 md:px-8">
        <h2 className="display max-w-[20ch] text-[44px] md:text-[64px]">
          Today the store keeps the money and pays you later. <span className="italic text-clay">Tillshare flips the order.</span>
        </h2>
        <div className="mt-14 grid gap-4 md:grid-cols-3">
          {STEPS.map((s, i) => (
            <Link
              key={s.n}
              href={s.href}
              className={`group flex min-h-[300px] flex-col justify-between rounded-[18px] p-7 transition ${
                i === 2 ? "bg-ink text-paper hover:bg-[#2a2620]" : "bg-card hover:bg-paper-2"
              }`}
            >
              <div className="flex items-start justify-between">
                <span className={`font-mono text-[12px] ${i === 2 ? "text-[#e9a27f]" : "text-clay"}`}>{s.n}</span>
                <StepIcon i={i} />
              </div>
              <div>
                <p className="display text-[34px] leading-[1.05]">{s.title}</p>
                <p className={`mt-3 text-[15px] leading-relaxed ${i === 2 ? "text-paper/70" : "text-ink-2"}`}>{s.body}</p>
                <p className={`mt-8 text-[13px] ${i === 2 ? "text-[#e9a27f]" : "text-clay"}`}>
                  <span className="link-underline">{s.cta}</span> →
                </p>
              </div>
            </Link>
          ))}
        </div>
      </section>

      <section id="settle" className="mx-auto max-w-[1240px] scroll-mt-24 px-5 pt-28 md:px-8">
        <SettlementFlow />
      </section>

      <section className="mx-auto max-w-[1240px] px-5 pt-28 md:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2 className="display text-[40px] md:text-[52px]">Measured on testnet, not promised.</h2>
          <Link href="/proof" className="text-[14px] text-clay">
            <span className="link-underline">Run the scenarios yourself</span> →
          </Link>
        </div>
        <LiveNumbers />
      </section>

      <section className="mx-auto max-w-[1240px] px-5 pt-28 md:px-8">
        <div className="grid gap-12 rounded-[22px] bg-card p-8 md:grid-cols-2 md:p-12">
          <div>
            <p className="eyebrow">What the payment guarantees</p>
            <ul className="mt-6 space-y-4 text-[16px] leading-relaxed">
              <li>The store can&apos;t collect until the brand has its full share.</li>
              <li>If the brand can&apos;t be paid, the customer gets the money back.</li>
              <li>The brand&apos;s proceeds sit in its own channel, withdrawable on-chain.</li>
            </ul>
          </div>
          <div>
            <p className="eyebrow">What it doesn&apos;t</p>
            <ul className="mt-6 space-y-4 text-[16px] leading-relaxed text-ink-2">
              <li>Sales made outside a verified Tillshare checkout, cash included.</li>
              <li>A store that pays the brand, then stays offline past the deadline, loses that share.</li>
              <li>Real money: this runs on CKB testnet with fictional demo businesses.</li>
            </ul>
            <Link href="/proof#limits" className="mt-6 inline-block text-[14px] text-clay">
              <span className="link-underline">All limitations</span> →
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}

function StepIcon({ i }: { i: number }) {
  const stroke = i === 2 ? "#e9a27f" : "#a4472b";
  if (i === 0)
    return (
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none" aria-hidden>
        <rect x="12" y="8" width="34" height="44" rx="3" stroke={stroke} strokeWidth="1.5" />
        <path d="M19 20h20M19 27h20M19 34h12" stroke={stroke} strokeWidth="1.5" />
        <circle cx="44" cy="46" r="10" fill="#fbf8f2" stroke={stroke} strokeWidth="1.5" />
        <path d="M39.5 46l3 3 6-6" stroke={stroke} strokeWidth="1.5" />
      </svg>
    );
  if (i === 1)
    return (
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none" aria-hidden>
        <rect x="14" y="28" width="36" height="26" rx="4" stroke={stroke} strokeWidth="1.5" />
        <path d="M22 28v-7a10 10 0 0 1 20 0v7" stroke={stroke} strokeWidth="1.5" />
        <circle cx="32" cy="40" r="3" stroke={stroke} strokeWidth="1.5" />
        <path d="M32 43v4" stroke={stroke} strokeWidth="1.5" />
      </svg>
    );
  return (
    <svg width="64" height="64" viewBox="0 0 64 64" fill="none" aria-hidden>
      <circle cx="22" cy="32" r="10" stroke={stroke} strokeWidth="1.5" />
      <path d="M32 32h22M48 32v7M42 32v5" stroke={stroke} strokeWidth="1.5" />
      <circle cx="22" cy="32" r="3" fill={stroke} />
    </svg>
  );
}
