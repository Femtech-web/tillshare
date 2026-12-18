#!/usr/bin/env bash
# Archives the live testnet evidence: scenario runs, node and channel state, metrics, the reconciled ledger,
# the last steward run, and a proof for every sale.
set -euo pipefail
API="${API:-https://tillshare-api.fly.dev/api}"
OUT="$(dirname "$0")/../../docs/results/testnet/$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$OUT/proofs"
curl -fsS "$API/scenarios" > "$OUT/scenarios.json"
curl -fsS "$API/network" > "$OUT/network.json"
curl -fsS "$API/metrics" > "$OUT/metrics.json"
curl -fsS "$API/ledger" > "$OUT/ledger.json"
curl -fsS "$API/steward" > "$OUT/steward.json"
curl -fsS "$API/sales?limit=200" > "$OUT/sales.json"
for h in $(python3 -c "import json,sys; print(' '.join(s['payment_hash'] for s in json.load(open(sys.argv[1]))))" "$OUT/sales.json"); do
  curl -fsS "$API/proof/$h" > "$OUT/proofs/$h.json" || true
done
echo "$OUT"
