# Regtest stack

Local Bitcoin Core + Esplora (mempool/electrs) + ord for development.
Docker compose project `saffron-regtest`.

| Service  | Host URL                  | Notes                                             |
| -------- | ------------------------- | ------------------------------------------------- |
| bitcoind | `http://127.0.0.1:18443`  | RPC user/password `saffron` / `saffron`           |
| esplora  | `http://127.0.0.1:3002`   | Esplora REST at the root, e.g. `/blocks/tip/height` |
| ord      | `http://127.0.0.1:8080`   | Send `Accept: application/json` for the JSON API  |

All ports bind to 127.0.0.1 only.
Both HTTP APIs return `access-control-allow-origin: *`.

## Scripts

Run them from any directory.

```sh
scripts/up.sh                         # start, wait for health, mine 101 blocks on a fresh chain
scripts/down.sh [--wipe]              # stop; --wipe also deletes the chain and index volumes
scripts/mine.sh [count=1]             # mine to the miner wallet, print the new height
scripts/fund.sh <address> <btc>       # send from the miner wallet, mine 1 block, print the txid
scripts/inscribe.sh <file> <address> [parent id]  # inscribe with ord's wallet, as a child of a parent it holds when given, mine, print the inscription id
scripts/inscribe-child.sh <file> <address> [parent id]  # inscribe a child of a parent ord's wallet keeps, a new parent unless given, mine, print the parent's id and the child's
scripts/transfer-inscription.sh <address>  # inscribe to ord's wallet, send it at 1 sat/vB unmined, print the id and txid
scripts/status.sh                     # bitcoind, esplora and ord heights
scripts/cli.sh <command> [args...]    # bitcoin-cli against the node, e.g. -rpcwallet=miner getbalance
```

`mine.sh` and `fund.sh` return only once Esplora and ord have caught up to bitcoind's tip, and `inscribe.sh` once ord has (override the wait with `SYNC_TIMEOUT_SECONDS`, default 180).
`inscribe.sh` creates the `ord` wallet and tops it up from the miner when needed.
ord picks the content type from the file extension.

The ord container takes its settings from `ORD_*` env vars, so ad-hoc commands work directly from the repo root:

```sh
docker compose -f infra/regtest/compose.yaml exec ord ord wallet balance
```

## Notes

- **ord runs under amd64 emulation.** Upstream ships no aarch64-linux build of ord, so the image pins `platform: linux/amd64` (Docker Desktop emulates it on Apple Silicon).
  The first `up.sh` builds the image from `ord/Dockerfile`, which downloads the 0.29.1 release and checks its sha256.
- **`-maxtipage` on bitcoind.** electrs won't serve while bitcoind reports initial block download, and a regtest chain whose tip is more than a day old always does.
  The large `-maxtipage` keeps it out of IBD.
- **electrs uses `--jsonrpc-import`**, so it needs no access to bitcoind's data directory.
- **No fee estimates.** On regtest `GET /fee-estimates` returns `{}`, so the wallet needs a fallback fee rate.
- **No CORS preflight on electrs.** It answers `OPTIONS` with 404.
  Broadcast with `POST /tx` and `Content-Type: text/plain`, which needs no preflight.
  ord answers preflights for `POST /outputs`.
