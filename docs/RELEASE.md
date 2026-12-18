# Release checklist

Status as of 2026-12-18. ✅ done and verified · ⚠️ done with a caveat · ❌ not done.

## Technical gate

- ✅ Real Fiber execution. Six unmodified `fnn` v0.10.1 nodes on public CKB testnet (Fly). Channel funding transactions link to the testnet explorer from `/api/network`.
- ✅ Supplier-first settlement on testnet. Every testnet sale ran held → paying_brand → brand_paid → settled. First sale: `0x6805021f…c73c` (brand paid 778 ms after hold, store settled 311 ms later).
- ✅ All six live scenarios passed on testnet: protected sale, five tampered checkouts refused, refund after brand failure, continuity with one brand offline, brand pays its supplier, five concurrent sales. Archive: `docs/results/testnet/`.
- ✅ Unit tests: 19 of 19 (verification refusals, state-machine invariants, compare-and-set races). Run with `pnpm test`.
- ✅ Devnet feasibility evidence preserved in `docs/results/devnet-feasibility/` (37 protected sales, crash recovery, force-close on-chain claim).
- ✅ API abuse probes passed on devnet:
  - reserved scenario item refused;
  - missing or forged session refused;
  - cross-brand session refused;
  - concurrent double pay produced a single payment;
  - out-of-range quantity refused.
- ⚠️ Independent adversarial review: the separate reviewer stopped early on an account usage limit and returned no findings. A self-run review replaced it. Known limits are listed in the README and on `/proof#limits`.
- ⚠️ Demo-liquidity steward is deployed. On testnet it triggers only when the demo wallet falls below 2,500 CKB, so it has not fired yet.
- ❌ Timeout-refund path not exercised live (needs a wait of 16 h or more).
- ❌ RUSD flows, mainnet and an audit.

## Product gate

- ✅ Customer: shop → checkout with one verification line → pay → live progress → receipt → proof (browser-tested on devnet).
- ✅ Store workspace: capacity, margin, create checkout with QR, needs-attention queue, recent sales with proofs.
- ✅ Brand workspace: terms, stock, sales, earnings, receiving capacity, pay the supplier from proceeds.
- ✅ Proof hub: evidence tiers, six runnable scenarios, metrics, nodes and channels, devnet record, limits.
- ✅ Production build passes (`scripts/deploy/check-web.sh`, which also scans for secrets).
- ⚠️ Responsive layout checked at 390 px for the landing and proof pages. Other pages are not yet screenshot-checked on mobile.
- ❌ Web app not yet deployed (handoff: `scripts/deploy/WEB-HANDOFF.md`).

## Judge gate

- ❌ Needs the public web URL. Then run a clean-browser pass: open `/`, buy from `/shop`, run a scenario on `/proof`, open a sale proof.
- ✅ No credentials needed: the demo wallet pays, workspaces open with demo sessions, and everything is rate limited.
