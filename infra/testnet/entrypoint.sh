#!/usr/bin/env bash
# Starts one supervised fnn per role, then the settlement service in the foreground.
set -euo pipefail
DATA="${DATA_DIR:-/data}"
HERE="$(cd "$(dirname "$0")" && pwd)"
: "${FIBER_SECRET_KEY_PASSWORD:?set FIBER_SECRET_KEY_PASSWORD}"

run_node() {
  local role="$1" p2p="$2" rpc="$3" dir="$DATA/nodes/$1"
  mkdir -p "$dir/ckb"
  local var="FNN_KEY_${role//-/_}"; var="${var^^}"
  if [ ! -f "$dir/ckb/key" ]; then
    [ -n "${!var:-}" ] || { echo "missing $var for first boot of $role" >&2; return 1; }
    printf '%s' "${!var}" > "$dir/ckb/key"; chmod 600 "$dir/ckb/key"
  fi
  local boot=""
  if [ "$role" = "hub" ]; then
    boot=$'  bootnode_addrs:\n    - "/ip4/54.179.226.154/tcp/8228/p2p/Qmes1EBD4yNo9Ywkfe6eRw9tG1nVNGLDmMud1xJMsoYFKy"\n    - "/ip4/16.163.7.105/tcp/8228/p2p/QmdyQWjPtbK4NWWsvy8s69NGJaQULwgeQDT5ZpNDrTNaeV"\n'
  fi
  P2P_PORT="$p2p" RPC_PORT="$rpc" NODE_NAME="tillshare-$role" BOOTNODES="$boot" \
    envsubst '${P2P_PORT} ${RPC_PORT} ${NODE_NAME} ${BOOTNODES}' < "$HERE/fnn.yml.tmpl" > "$dir/config.yml"
  local extra=()
  [ "$role" = "hub" ] && extra=(env FIBER_AUTO_ACCEPT_CHANNEL_CKB_FUNDING_AMOUNT=0)
  (
    while true; do
      "${extra[@]}" fnn -d "$dir" >> "$dir/fnn.log" 2>&1 || true
      echo "$(date -u +%FT%TZ) fnn $role exited, restarting in 3s" >> "$dir/fnn.log"
      sleep 3
    done
  ) &
}

while read -r role p2p rpc; do
  [[ -z "$role" || "$role" == \#* ]] && continue
  run_node "$role" "$p2p" "$rpc"
done < "$HERE/roles.env"

cd /app/services/settlement
exec node --import tsx src/main.ts
