#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "usage: $(basename "$0") <address> <amount_btc>  # send from the miner wallet, mine 1 block, print the txid" >&2
  exit 2
}

[ "$#" -eq 2 ] || usage

address="$1"
amount="$2"

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

ensure_miner_wallet
txid="$(miner_cli sendtoaddress "$address" "$amount")"
mine_blocks 1
wait_for_sync esplora ord
echo "$txid"
