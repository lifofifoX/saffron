#!/usr/bin/env bash
# Runs the Ledger tests against Ledger's Bitcoin Test app in Speculos. The extension's test spends
# on regtest, so it needs pnpm regtest:up.
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

"$LEDGER_ROOT/infra/ledger/build-app.sh"

docker run --rm -d --name "$LEDGER_SPECULOS_CONTAINER" \
  -p "127.0.0.1:$LEDGER_SPECULOS_PORT:5000" \
  -v "$LEDGER_CACHE:/speculos/apps:ro" \
  "$LEDGER_SPECULOS_IMAGE" \
  --model nanosp --display headless --api-port 5000 \
  --seed "$LEDGER_TEST_MNEMONIC" \
  "apps/$(basename "$LEDGER_APP_ELF")" >/dev/null

trap 'docker rm -f "$LEDGER_SPECULOS_CONTAINER" >/dev/null' EXIT

for _ in $(seq 60); do
  if curl -fsS "http://127.0.0.1:$LEDGER_SPECULOS_PORT/events?currentscreenonly=true" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

curl -fsS "http://127.0.0.1:$LEDGER_SPECULOS_PORT/events?currentscreenonly=true" >/dev/null

export LEDGER_SPECULOS_URL="http://127.0.0.1:$LEDGER_SPECULOS_PORT"
export LEDGER_TEST_MNEMONIC

pnpm --filter @saffron/ledger test:ledger
pnpm --filter @saffron/portal test:ledger
pnpm --filter @saffron/extension test:e2e ledger.spec.ts
