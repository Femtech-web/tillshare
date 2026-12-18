# Operations

How the testnet deployment runs and how its evidence is produced. Nothing here is needed to use or verify the product.

## Layout

- **Settlement API and Fiber nodes:** one Fly machine (`fly.toml`, `Dockerfile`).
  - `infra/testnet/entrypoint.sh` supervises one `fnn` v0.10.1 per role in `infra/testnet/roles.env` (hub, store, two demo brands, supplier, demo wallet, pilot), each with RPC bound to localhost.
  - It then starts the settlement service.
  - Node keys and the API's secrets are Fly secrets, never in the repository.
- **Web app:** Vercel, project root `apps/web`.
  - Its only setting is `NEXT_PUBLIC_API_URL=https://tillshare-api.fly.dev`.
  - The web app needs no secrets.

## Local development

```bash
pnpm install
pnpm test
TILLSHARE_NETWORK=devnet pnpm dev:api     # or testnet; FNN_RPC_<ROLE>=http://... overrides each node's RPC URL
NEXT_PUBLIC_API_URL=http://localhost:8787 pnpm dev:web
```

`services/settlement/src/ops/bootstrap.ts` opens the channel plan one channel at a time, so two openings never try to spend the same cell.

## Deploying

- **API:**
  - `scripts/deploy/api.sh` type-checks, runs the tests, deploys to Fly and checks `/api/health`.
  - To roll back, list releases with `fly releases -a tillshare-api --image` and redeploy the previous image with `fly deploy --image <image>`.
- **Web:**
  1. Run `scripts/deploy/check-web.sh` first. It builds the app against the live API and fails if anything under `apps/web` looks like a secret.
  2. Vercel deploys `main`.
- **Checkout tokens:**
  - The pay endpoint accepts the checkout's capability token from the link.
  - Setting `REQUIRE_CHECKOUT_TOKEN=1` on Fly makes it mandatory. Set it only after the web app that sends the token is live.

## Evidence

- **Testnet snapshot:** `scripts/evidence/snapshot.sh` archives scenario runs, node and channel state, metrics, the reconciled ledger, the last steward run and a proof for every sale into `docs/results/testnet/<timestamp>/`.
- **Hold-expiry experiment:** `scripts/experiments/hold-expiry.ts` runs on the testnet machine against the live nodes, using raw Fiber RPC. Its log is `docs/results/testnet/experiments/hold-expiry-20261218.jsonl`.
- **Fresh-channel batch:** `scripts/experiments/evidence-batch.ts` needs four fresh `fnn` nodes funded from the testnet faucet, given as `FNN_CUST`, `FNN_STORE`, `FNN_BRAND` and `FNN_SUPP`.
  1. `open` opens the three channels. Each opener funds 200 CKB, because the acceptor auto-accepts only if the opener can spend at least 100 CKB beyond its own reserve.
  2. `run` runs the sale, the supplier payment and the failed checkout.
  3. `close` closes the channels cooperatively.

  The bundle is written to `docs/results/testnet/batch/bundle.json` and copied to `apps/web/public/evidence/` for the Proof page.
- **Verifier:** `python3 scripts/verify/verify.py --tamper` re-checks the batch from public CKB data. Add `--json` for machine-readable output.

## Testnet liquidity

Money on testnet only flows one way (customer → store → brand), so an operator-run steward returns demo-brand proceeds and store margin above its committed capital to the demo wallet:
- It is triggered with `POST /api/admin/steward/run` and the admin token.
- It never moves a pilot brand's balance and never touches capacity reserved for an open checkout.
