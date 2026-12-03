#!/usr/bin/env bash
# Builds Ledger's Bitcoin Test app for Speculos from a pinned commit, once.
set -euo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

mkdir -p "$LEDGER_CACHE"

source_dir="$LEDGER_CACHE/app-bitcoin-$LEDGER_APP_TAG"

if [ ! -d "$source_dir" ]; then
  git clone --quiet --depth 1 --branch "$LEDGER_APP_TAG" \
    https://github.com/LedgerHQ/app-bitcoin.git "$source_dir"
fi

# A tag can move, so the checkout is checked on every run, the cached one too.
source_commit="$(git --git-dir="$source_dir/.git" rev-parse HEAD)"

if [ "$source_commit" != "$LEDGER_APP_COMMIT" ]; then
  echo "Ledger's Bitcoin app $LEDGER_APP_TAG in $source_dir is at commit $source_commit, not the pinned $LEDGER_APP_COMMIT." >&2
  exit 1
fi

if [ -f "$LEDGER_APP_ELF" ]; then
  exit 0
fi

docker run --rm -v "$source_dir:/app" -w /app "$LEDGER_BUILDER_IMAGE" \
  sh -c 'make -j BOLOS_SDK=$NANOSP_SDK COIN=bitcoin_testnet'

cp "$(find "$source_dir/build" -path '*nanos2/bin/app.elf' | head -n 1)" "$LEDGER_APP_ELF"
