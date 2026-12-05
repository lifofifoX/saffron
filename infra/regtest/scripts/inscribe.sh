#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "usage: $(basename "$0") <file> <destination_address> [parent_inscription_id]  # inscribe via ord's wallet, as a child of a parent it holds when one is given, mine, print the inscription id" >&2
  exit 2
}

[ "$#" -eq 2 ] || [ "$#" -eq 3 ] || usage

file="$1"
destination="$2"
parent=()

if [ "$#" -eq 3 ]; then
  parent=(--parent "$3")
fi
minimum_cardinal_sats=1000000

if [ ! -f "$file" ]; then
  echo "no such file: $file" >&2
  exit 1
fi

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

ensure_miner_wallet
lock_ord_wallet
wait_for_sync ord
ensure_ord_wallet

cardinal_sats="$(ord_wallet_json .cardinal balance)"

if [ "$cardinal_sats" -lt "$minimum_cardinal_sats" ]; then
  echo "funding the ord wallet with 1 BTC" >&2
  ord_address="$(ord_wallet_json '.addresses[0]' receive)"
  miner_cli sendtoaddress "$ord_address" 1 >/dev/null
  mine_blocks 1
  wait_for_sync ord
fi

# ord infers the content type from the extension, so keep the original file name.
container_file="/tmp/inscribe-$$-$(basename "$file")"
trap 'compose exec -T ord rm -f "$container_file" >/dev/null 2>&1 || true' EXIT
compose exec -T ord sh -c 'cat > "$1"' sh "$container_file" < "$file"

inscription_id="$(ord_wallet_json '.inscriptions[0].id' inscribe --fee-rate 1 --file "$container_file" --destination "$destination" ${parent[@]+"${parent[@]}"})"
mine_blocks 1
wait_for_sync ord
echo "$inscription_id"
