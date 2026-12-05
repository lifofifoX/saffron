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

`mine.sh` and `fund.sh` return only once Esplora and ord have reached the height bitcoind had after their block, and `inscribe.sh` once ord has (override the wait with `SYNC_TIMEOUT_SECONDS`, default 180).
`inscribe.sh` creates the `ord` wallet and tops it up from the miner when needed.
ord picks the content type from the file extension.

Several test runs can use the stack at once.
A block that another run mines takes the indexers past the height a script waits for, and that ends its wait too.
ord's wallet opens its database for one command at a time, and it can spend an inscribe's change again only once a block confirms it.
So `inscribe.sh`, `inscribe-child.sh` and `transfer-inscription.sh` take turns: each holds a lock on `/tmp/saffron-regtest-ord-wallet.lock` until it exits, and waits for it for up to `ORD_WALLET_TIMEOUT_SECONDS` (default 180).
A stack under a `COMPOSE_PROJECT_NAME` of its own has a lock of its own, with that name before `.lock`.
The lock is the file's `flock`, taken with `perl`, so it goes when its script does, however that ends.

The ord container takes its settings from `ORD_*` env vars, so ad-hoc commands work directly from the repo root:

```sh
docker compose -f infra/regtest/compose.yaml exec ord ord wallet balance
```

## Marketplace package tests

The shared regtest’s inscription index supports Saffron’s marketplace listings, purchases and funding discovery.
To exercise rune balance checks, enable the rune index when ord first creates its index.
Ord.net also uses the address index to check eligible payment outputs.

From the repository root, run these commands in a separate shell with a **new Compose project name** and three available loopback ports.
Compose creates its own chain and index volumes.
Keep these exports in this shell for every stack command.

```sh
export COMPOSE_PROJECT_NAME=saffron-market-regtest
export REGTEST_RPC_PORT=28443 REGTEST_ESPLORA_PORT=13002 REGTEST_ORD_PORT=18080
export ORD_INDEX_RUNES=true ORD_INDEX_ADDRESSES=true
pnpm regtest:up
curl -fsS -H 'Accept: application/json' "http://127.0.0.1:$REGTEST_ORD_PORT/status" |
  jq -e '.chain == "regtest" and .inscription_index == true and .rune_index == true and .address_index == true'
```

With those exports set, run the read-only funding check from the repository root.
It opens a disposable browser profile, connects the test dApp and verifies the response against that project's ord status.

```sh
pnpm --filter @saffron/extension build:e2e
pnpm --filter @saffron/extension exec playwright test e2e/provider.spec.ts -g 'market funding checks'
```

Use the regtest wallet build and point its Esplora and ord servers to `http://127.0.0.1:13002` and `http://127.0.0.1:18080`.
Point the marketplace fixture at the same two servers and Bitcoin Core at `http://127.0.0.1:28443`.
The scripts above honor the project name when funding, inscribing, mining, or checking the tip.
Run `pnpm regtest:down` in the same shell to stop that project and retain its volumes.
The standard stack is still accessible from a fresh shell with these overrides unset.
Leave `ORD_INDEX_RUNES` and `ORD_INDEX_ADDRESSES` unset to disable those flags.
Ord treats any nonempty value as enabled.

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
