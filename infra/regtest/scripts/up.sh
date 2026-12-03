#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "usage: $(basename "$0")  # start the regtest stack and mine 101 blocks on a fresh chain" >&2
  exit 2
}

[ "$#" -eq 0 ] || usage

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/lib.sh"

compose up -d --wait
ensure_miner_wallet
height="$(bitcoind_height)"

if [ "$height" -lt 101 ]; then
  echo "mining 101 blocks to the miner wallet" >&2
  mine_blocks 101
fi

wait_for_sync esplora ord
"$SCRIPT_DIR/status.sh"
