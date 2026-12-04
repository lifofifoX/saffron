# Node stack

bitcoind (unpruned, `-txindex=1`) + Esplora (mempool/electrs) + ord (`--index-sats`) for one network, for running your own servers and setting them as custom endpoints in Saffron's Settings.
Saffron's mainnet defaults are ord.net's public servers.
The stack also runs on `signet` and `testnet4`, but Saffron doesn't offer those networks (roadmap, Not planned).
Not used in development; see `../regtest`.

## Running

One stack per network.
Each gets its own compose project (`saffron-node-<network>`), containers and volumes.

```sh
cp .env.example .env.mainnet        # set NETWORK, BITCOIN_RPC_PASSWORD and distinct host ports
docker compose --env-file .env.mainnet up -d
docker compose --env-file .env.mainnet logs -f ord
```

- RPC credentials come only from the env file, which is git-ignored.
  They show up in container process lists, so keep the host locked down.
- All ports bind to 127.0.0.1.
  Put a TLS reverse proxy in front of Esplora (container port 3000) and ord (container port 8080).
- Inside each stack, bitcoind RPC is always on port 8332, whatever the network.
- electrs reads `blk*.dat` from bitcoind's volume (mounted read-only).
  It sits idle until bitcoind leaves initial block download, then builds its index.
  On mainnet, Saffron's Settings refuse it while its tip is more than 6 hours behind the clock (architecture.md, section 7, **Stale tips**).
- The ord image is the official amd64 release binary built from `../regtest/ord/Dockerfile`.
  Run it on amd64 hosts: under emulation, `--index-sats` would take far longer.
- Saffron's marketplace methods work with ord's inscription index alone.
  To check rune balances too, set `ORD_INDEX_RUNES=true` in the env file before ord first starts, as `.env.example` does.
  Adding rune indexing later requires rebuilding the index.
- `bitcoin/bitcoin` and `mempool/electrs` are pinned by digest.
  Bump them deliberately and re-run the regtest e2e suite.

## Disk and sync time

**All figures are rough estimates** for late 2026 on a fast NVMe host with 32 GB+ RAM.
Check current numbers before you buy hardware.

| Network  | bitcoind + txindex | electrs (full) | ord, sat index    | Initial sync, all three |
| -------- | ------------------ | -------------- | ----------------- | ----------------------- |
| mainnet  | ~0.8–1 TB          | ~1–1.5 TB      | ~300–600 GB       | 1–3 weeks               |
| signet   | tens of GB         | tens of GB     | tens of GB        | hours to ~2 days        |
| testnet4 | tens of GB         | tens of GB     | tens of GB        | hours to ~2 days        |

Provision about 4 TB of NVMe for mainnet.
Disks fill as the chain grows, so leave headroom.

**Start ord on mainnet as early as possible.** With `--index-sats`, the first index build is very long (an estimated 1–3+ weeks, bound by disk I/O).
The flag can't be added later without a full re-index, which is why it's on from day one.
bitcoind IBD (1–3 days) and electrs (1–3 days after IBD) finish well before it.
