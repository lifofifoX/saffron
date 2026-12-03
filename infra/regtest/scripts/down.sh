#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "usage: $(basename "$0") [--wipe]  # stop the stack; --wipe also deletes chain and index volumes" >&2
  exit 2
}

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

case "$#:${1:-}" in
  0:) compose down ;;
  1:--wipe) compose down --volumes ;;
  *) usage ;;
esac
