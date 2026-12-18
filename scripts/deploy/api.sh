#!/usr/bin/env bash
# Redeploys the settlement service and nodes to Fly. Node stores persist on the tillshare_data volume.
set -euo pipefail
cd "$(dirname "$0")/../.."
(cd services/settlement && npx tsc --noEmit && node --test --import tsx test/*.test.ts)
fly deploy --remote-only -a tillshare-api --ha=false
curl -fsS https://tillshare-api.fly.dev/api/health
