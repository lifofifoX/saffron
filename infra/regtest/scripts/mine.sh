#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "usage: $(basename "$0") [count=1]  # mine blocks to the miner wallet" >&2
  exit 2
}

[ "$#" -le 1 ] || usage

count="${1:-1}"

case "$count" in
  '' | *[!0-9]* | 0) usage ;;
esac

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

ensure_miner_wallet
mine_blocks "$count"
wait_for_sync esplora ord
bitcoind_height
