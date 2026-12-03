# Shared helpers for the regtest scripts. Sourced, not executed.

COMPOSE_FILE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/compose.yaml"
SYNC_TIMEOUT_SECONDS="${SYNC_TIMEOUT_SECONDS:-180}"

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

# Usage: wait_for_sync esplora ord — blocks until each indexer reports bitcoind's height.
wait_for_sync() {
  local target deadline service height
  target="$(bitcoind_height)"
  deadline=$((SECONDS + SYNC_TIMEOUT_SECONDS))

  for service in "$@"; do
    until height="$("${service}_height" 2>/dev/null)" && [ "$height" = "$target" ]; do
      if [ "$SECONDS" -ge "$deadline" ]; then
        echo "timed out waiting for $service to reach height $target (at ${height:-unknown})" >&2
        return 1
      fi

      sleep 1
    done
  done
}
