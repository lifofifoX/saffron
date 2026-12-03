#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "usage: $(basename "$0")  # print bitcoind, esplora and ord block heights" >&2
  exit 2
}

[ "$#" -eq 0 ] || usage

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

echo "bitcoind  $(bitcoind_height 2>/dev/null || echo unavailable)"
echo "esplora   $(esplora_height 2>/dev/null || echo unavailable)"
echo "ord       $(ord_height 2>/dev/null || echo unavailable)"
