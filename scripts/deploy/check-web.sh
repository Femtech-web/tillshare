#!/usr/bin/env bash
# Builds the web app against the live API and refuses if anything in apps/web looks like a secret.
set -euo pipefail
cd "$(dirname "$0")/../.."
# public/evidence holds published proof: transaction and payment hashes, and secrets of payments already settled.
if grep -rInE "(ADMIN_TOKEN|FIBER_SECRET_KEY_PASSWORD|SESSION_SECRET|FNN_KEY_)\s*=|[0-9a-f]{64}" apps/web --include='*.ts' --include='*.tsx' --include='*.js' --include='*.json' --exclude-dir=node_modules --exclude-dir=.next --exclude-dir=evidence; then
  echo "possible secret found in apps/web; aborting" >&2
  exit 1
fi
curl -fsS https://tillshare-api.fly.dev/api/health >/dev/null || { echo "live API is not healthy" >&2; exit 1; }
(cd apps/web && NEXT_PUBLIC_API_URL=https://tillshare-api.fly.dev pnpm build)
echo "web build ok"
