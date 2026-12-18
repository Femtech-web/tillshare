import Link from "next/link";

export function SiteFooter() {
  return (
    <footer className="mt-32 border-t hairline">
      <div className="mx-auto grid max-w-[1240px] gap-10 px-5 py-14 md:grid-cols-[1.4fr_1fr_1fr] md:px-8">
        <div>
          <p className="display text-4xl">Tillshare</p>
          <p className="mt-4 max-w-sm text-[14px] leading-relaxed text-ink-2">
            Supplier-first settlement for consignment, on Fiber Network. Running on CKB testnet with test assets; every business shown is a
            fictional demo participant whose node Tillshare operates.
          </p>
        </div>
        <div className="space-y-2 text-[14px]">
          <p className="eyebrow mb-3">Product</p>
          <Link className="block text-ink-2 hover:text-ink" href="/shop">Shop</Link>
          <Link className="block text-ink-2 hover:text-ink" href="/store">Store workspace</Link>
          <Link className="block text-ink-2 hover:text-ink" href="/brands/brand-a">Brand workspace</Link>
        </div>
        <div className="space-y-2 text-[14px]">
          <p className="eyebrow mb-3">Evidence</p>
          <Link className="block text-ink-2 hover:text-ink" href="/proof">Proof and live scenarios</Link>
          <Link className="block text-ink-2 hover:text-ink" href="/proof#limits">What we don&apos;t guarantee</Link>
          <a className="block text-ink-2 hover:text-ink" href="https://github.com/nervosnetwork/fiber/releases/tag/v0.10.1" target="_blank" rel="noreferrer">
            Fiber v0.10.1 (unmodified)
          </a>
        </div>
      </div>
    </footer>
  );
}
