# Shared settings for the Ledger scripts. Sourced, not executed.

LEDGER_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LEDGER_CACHE="$LEDGER_ROOT/.cache/ledger"
LEDGER_APP_TAG="2.5.0"
# The commit of LedgerHQ/app-bitcoin that tag names, and the only one build-app.sh builds.
LEDGER_APP_COMMIT="0fec192f13cac736107d15614ccbbe3f2b8446c1"
LEDGER_APP_ELF="$LEDGER_CACHE/bitcoin-test-$LEDGER_APP_TAG.elf"
LEDGER_BUILDER_IMAGE="ghcr.io/ledgerhq/ledger-app-builder/ledger-app-builder-lite@sha256:60a410f79826d3dac87335b6f77908e8d5535b29fc5313ac89f7bf3d037af2e8"
LEDGER_SPECULOS_IMAGE="ghcr.io/ledgerhq/speculos@sha256:028d1e368244631578537e7ca50b6f13ca2932b5f3fd220627289b559c07a886"
LEDGER_SPECULOS_CONTAINER="saffron-speculos"
LEDGER_SPECULOS_PORT="${LEDGER_SPECULOS_PORT:-5005}"
# Speculos's own test seed. Its fingerprint is f5acc2fd. Never fund it on mainnet.
LEDGER_TEST_MNEMONIC="glory promote mansion idle axis finger extra february uncover one trip resource lawn turtle enact monster seven myth punch hobby comfort wild raise skin"
