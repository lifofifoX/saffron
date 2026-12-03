#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "usage: $(basename "$0") <command> [args...]  # run bitcoin-cli against the regtest node" >&2
  exit 2
}

[ "$#" -ge 1 ] || usage

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

bitcoin_cli "$@"
