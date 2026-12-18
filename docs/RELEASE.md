# Release checklist

Status as of 2026-12-18 19:00 UTC. ✅ done and verified · ⚠️ done with a caveat · ❌ not done.

## Technical gate

- ✅ **Real Fiber execution.** Seven unmodified `fnn` v0.10.1 nodes on public CKB testnet (Fly, release v13). Channel funding transactions link to the testnet explorer from `/api/network`.
- ✅ **All six scenarios passed on the current build** (18 Dec, 16:20 to 16:28 UTC):
  - protected sale;
  - five tampered checkouts refused;
  - brand fails after payment, with refund release verified in 830 ms;
  - one brand offline;
  - brand pays supplier;
  - five at once.
- ✅ **Failures preserved.** All six failed runs are kept in the history, with explanations on `/proof` and in the README.
- ✅ **Scenarios isolated from visitors.** Fault scenarios are operator-only. Public scenarios use their own items and rate limits.
- ✅ **Reconciled ledger** (snapshot `docs/results/testnet/20261218T162913Z`): 41 settled, 41 of 41 brand-node `Paid`. Figures for customer fee, store fee and margin are read back from the nodes.
- ✅ **Steward proven on testnet.** Two transfers, both final `Success` (brand-a 102.86 CKB, store margin 83.758 CKB). The wallet went from 5,573.67 to 5,760.29 CKB.
- ✅ **Unit, fault-injection and query tests: 29 of 29.** The 3 added in this pass cover sales search, filtering and paging. The rest cover:
  - ambiguous send errors;
  - an unreachable node;
  - acknowledged versus unacknowledged TLC removal;
  - late brand success;
  - missed collection;
  - atomic last-unit reservation;
  - orphan release.
- ✅ **Pilot path on testnet.**
  1. A brand was created, a product listed, and a checkout opened by the store.
  2. The customer paid from a separate browser using the link's pay token.
  3. It settled in 1.6 s.
  4. The supplier was paid from proceeds and 2 units restocked.
  5. The store saw the pilot vendor.
- ✅ **Rollback path.** `fly releases -a tillshare-api`; v10 and v11 are the previous good releases.
- ⚠️ **Checkout pay token is optional on the server** (`REQUIRE_CHECKOUT_TOKEN` unset), so the currently deployed web keeps working. Set it to `1` on Fly once the new web is live.
- ⚠️ **Independent adversarial review.** The earlier reviewer stopped on a usage limit. Codex reviewed commit 8a9e7c8 and confirmed the archived proofs. This release responds to that review.
- ❌ Timeout-refund path not exercised live (needs a wait of 16 h or more).
- ❌ RUSD flows, mainnet, and an audit.

## Product gate

- ✅ **Redesign.** Forest, ivory and citron palette; hang-tag split motif; app shell for workspaces.
- ✅ **Pages checked at 1440, 820 and 390 px** against the testnet API from a production build: landing, pilot, shop, checkout, store, brand, proof and research.
- ✅ **Final UX pass, clean-browser journey** on the local production build against testnet:
  1. A pilot brand was created and its product listed.
  2. The store opened a checkout.
  3. The customer paid from a separate browser at phone width, and it settled in 1.6 s.
  4. The pilot page updated live.
  5. The brand saw 11.00 CKB, paid its supplier 6.00 CKB, and restocked 2 units.
  6. The statement CSV downloaded.
  7. In the store's history, search through a shared URL, the "Refunded" filter (5 of 5), page 2 at 20 rows (21–40 of 52), and the receipt panel (closes with Esc) all worked.
- ✅ **Production build and type-check pass.** `scripts/deploy/check-web.sh` also scans for secrets.
- ❌ **New web not yet on Vercel.** Push `main`; Vercel deploys `apps/web`.

## Judge gate

- ❌ **Clean-browser pass on https://tillshare.vercel.app after the push**:
  1. `/` → `/pilot` through all five steps;
  2. `/shop` purchase;
  3. a public scenario on `/proof`;
  4. a sale's proof page;
  5. both workspaces.
- ✅ **No credentials needed.** The demo wallet pays, workspaces open with demo sessions, and everything is rate limited.
