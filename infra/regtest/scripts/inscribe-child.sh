#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "usage: $(basename "$0") <file> <destination_address> [parent_inscription_id]  # inscribe a child of a parent ord's wallet holds, a new parent unless one is given, mine, print the parent's id and the child's" >&2
  exit 2
}

[ "$#" -eq 2 ] || [ "$#" -eq 3 ] || usage

file="$1"
destination="$2"
scripts="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

source "$scripts/lib.sh"

lock_ord_wallet

if [ "$#" -eq 3 ]; then
  parent_id="$3"
else
  ensure_miner_wallet
  wait_for_sync ord
  ensure_ord_wallet

  # ord inscribes a child only under a parent its own wallet holds, and keeps the parent there.
  own_address="$(ord_wallet_json '.addresses[0]' receive)"
  directory="$(mktemp -d)"
  trap 'rm -rf "$directory"' EXIT
  printf 'Parent %s\n' "$(date +%s)-$$" > "$directory/parent.txt"
  parent_id="$("$scripts/inscribe.sh" "$directory/parent.txt" "$own_address" | tail -n 1)"
fi

child_id="$("$scripts/inscribe.sh" "$file" "$destination" "$parent_id" | tail -n 1)"
echo "$parent_id $child_id"
