# Shared helpers for the regtest scripts. Sourced, not executed.

COMPOSE_FILE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/compose.yaml"
SYNC_TIMEOUT_SECONDS="${SYNC_TIMEOUT_SECONDS:-180}"
ORD_WALLET_TIMEOUT_SECONDS="${ORD_WALLET_TIMEOUT_SECONDS:-180}"
# One file for each compose project, under /tmp so that every checkout of the repo shares it.
ORD_WALLET_LOCK="/tmp/saffron-regtest-ord-wallet${COMPOSE_PROJECT_NAME:+-$COMPOSE_PROJECT_NAME}.lock"

compose() {
  docker compose -f "$COMPOSE_FILE" "$@"
}

bitcoin_cli() {
  compose exec -T bitcoind bitcoin-cli -regtest -rpcuser=saffron -rpcpassword=saffron "$@"
}

miner_cli() {
  bitcoin_cli -rpcwallet=miner "$@"
}

ord_cli() {
  compose exec -T ord ord "$@"
}

# Runs `ord wallet <args>` in the container and extracts one jq filter from its JSON output.
ord_wallet_json() {
  local filter="$1"
  shift

  compose exec -T ord sh -c 'filter="$1"; shift; ord wallet "$@" | jq -er "$filter"' sh "$filter" "$@"
}

bitcoind_height() {
  bitcoin_cli getblockcount
}

esplora_height() {
  compose exec -T esplora curl -fsS http://127.0.0.1:3002/blocks/tip/height
}

ord_height() {
  compose exec -T ord curl -fsS -H 'Accept: application/json' http://127.0.0.1:8080/blockheight
}

wallet_exists() {
  bitcoin_cli listwalletdir | grep -q "\"name\": \"$1\""
}

ensure_miner_wallet() {
  if bitcoin_cli listwallets | grep -q '"miner"'; then
    return
  fi

  if wallet_exists miner; then
    bitcoin_cli loadwallet miner >/dev/null
    return
  fi

  bitcoin_cli -named createwallet wallet_name=miner load_on_startup=true >/dev/null
}

ensure_ord_wallet() {
  if wallet_exists ord; then
    return
  fi

  ord_cli wallet create >/dev/null
}

mine_blocks() {
  local address
  address="$(miner_cli getnewaddress)"
  miner_cli generatetoaddress "$1" "$address" >/dev/null
}

# ord's wallet opens its database for one command at a time, and an inscribe's change is a coin it
# can spend again only once a block confirms it, so the scripts that use the wallet take turns.
# A script holds the lock until it exits, however it ends, and a script it runs shares its turn.
lock_ord_wallet() {
  if [ -n "${ORD_WALLET_LOCKED:-}" ]; then
    return
  fi

  exec 9>>"$ORD_WALLET_LOCK"

  if ! perl -MFcntl=:flock -e '$SIG{ALRM} = sub { exit 1 }; alarm shift; open(LOCK, ">&=", 9) && flock(LOCK, LOCK_EX) or exit 1' "$ORD_WALLET_TIMEOUT_SECONDS"; then
    echo "timed out waiting for the ord wallet, which another script holds ($ORD_WALLET_LOCK)" >&2
    return 1
  fi

  export ORD_WALLET_LOCKED=1
}

# Usage: wait_for_sync esplora ord — blocks until each indexer has reached the height bitcoind had
# at the call. A block another run mines meanwhile takes an indexer past it, which counts too.
wait_for_sync() {
  local target deadline service height
  target="$(bitcoind_height)"
  deadline=$((SECONDS + SYNC_TIMEOUT_SECONDS))

  for service in "$@"; do
    until height="$("${service}_height" 2>/dev/null)" && [ "$height" -ge "$target" ] 2>/dev/null; do
      if [ "$SECONDS" -ge "$deadline" ]; then
        echo "timed out waiting for $service to reach height $target (at ${height:-unknown})" >&2
        return 1
      fi

      sleep 1
    done
  done
}
