#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "usage: $(basename "$0") <destination_address>  # inscribe to ord's wallet, send it at 1 sat/vB without mining, print the inscription id and the transfer's txid" >&2
  exit 2
}

[ "$#" -eq 1 ] || usage

destination="$1"
scripts="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

source "$scripts/lib.sh"

ensure_miner_wallet
lock_ord_wallet
wait_for_sync ord
ensure_ord_wallet

own_address="$(ord_wallet_json '.addresses[0]' receive)"
directory="$(mktemp -d)"
trap 'rm -rf "$directory"' EXIT
printf 'Stuck %s\n' "$(date +%s%N)" > "$directory/stuck.txt"

inscription_id="$("$scripts/inscribe.sh" "$directory/stuck.txt" "$own_address" | tail -n 1)"
txid="$(ord_wallet_json '.txid' send --fee-rate 1 "$destination" "$inscription_id")"
echo "$inscription_id $txid"
