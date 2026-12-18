import Link from "next/link";
import { Wordmark } from "./brand-mark";

export function SiteFooter() {
  return (
    <footer className="on-dark bg-forest text-ivory print:hidden">
      <div className="mx-auto grid max-w-[1280px] gap-12 px-5 py-16 md:grid-cols-[1.5fr_1fr_1fr_1fr] md:px-8">
        <div>
          <Wordmark tone="ivory" />
          <p className="mt-5 max-w-sm text-[14px] leading-relaxed text-ivory/70">
            Consignment checkout on Fiber Network. Running as a testnet pilot with test CKB. Every business in the demo is fictional and operated by
            Tillshare; pilot brands you create share a payment account run by Tillshare.
          </p>
        </div>
        <div className="space-y-2.5 text-[14px]">
          <p className="eyebrow mb-4 text-citron">Product</p>
          <Link className="block text-ivory/75 hover:text-ivory" href="/pilot">Set up a test brand</Link>
          <Link className="block text-ivory/75 hover:text-ivory" href="/store">Store workspace</Link>
          <Link className="block text-ivory/75 hover:text-ivory" href="/brands/brand-a">Brand workspace</Link>
          <Link className="block text-ivory/75 hover:text-ivory" href="/shop">Live purchase</Link>
        </div>
        <div className="space-y-2.5 text-[14px]">
          <p className="eyebrow mb-4 text-citron">Evidence</p>
          <Link className="block text-ivory/75 hover:text-ivory" href="/proof">Proof and scenarios</Link>
          <Link className="block text-ivory/75 hover:text-ivory" href="/proof#ledger">Reconciled ledger</Link>
          <Link className="block text-ivory/75 hover:text-ivory" href="/proof#limits">Limitations</Link>
        </div>
        <div className="space-y-2.5 text-[14px]">
          <p className="eyebrow mb-4 text-citron">Built on</p>
          <a className="block text-ivory/75 hover:text-ivory" href="https://github.com/nervosnetwork/fiber/releases/tag/v0.10.1" target="_blank" rel="noreferrer">
            Fiber v0.10.1, unmodified
          </a>
          <a className="block text-ivory/75 hover:text-ivory" href="https://testnet.explorer.nervos.org" target="_blank" rel="noreferrer">
            CKB testnet explorer
          </a>
        </div>
      </div>
    </footer>
  );
}
