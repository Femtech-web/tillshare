# Deploying the Tillshare web app (for Codex)

The settlement API and the six testnet nodes already run on Fly at https://tillshare-api.fly.dev.
Only the Next.js app needs deploying.

Vercel project settings:

- Framework: Next.js
- Root directory: `apps/web`
- Install command: `pnpm install` (workspace root has `pnpm-workspace.yaml`)
- Build command: `pnpm build` (default)
- Environment variable (Production and Preview): `NEXT_PUBLIC_API_URL=https://tillshare-api.fly.dev`

No secrets are needed by the web app. Do not add `ADMIN_TOKEN` or any node key to Vercel.

Before deploying, run `scripts/deploy/check-web.sh` from the repo root; it builds the app against the
live API and fails if anything under `apps/web` looks like a secret.

After deploying, open `/`, `/shop`, `/proof` in a clean browser and make one purchase from `/shop`.
