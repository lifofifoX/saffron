# Running your own portal

The portal and its relay are one Cloudflare Worker, so anyone can run their own.

- The Worker serves the portal's pages and keeps each wallet's sealed events, the accounts and the index of backups on chain.
- It keeps its data in Durable Objects with SQLite storage.
- It needs nothing else: a portal never asks the collections API (`apps/api`).
- Saffron, the portal and the relay are MIT licensed.

## Deploy

You need a Cloudflare account, and what the README lists for building: Node 24 or later, pnpm 10, Rust through rustup, a clang that targets WebAssembly and wasm-bindgen-cli 0.2.130.

```bash
pnpm install
pnpm --filter @saffron/relay exec wrangler login
PORTAL_ORIGIN=https://saffron-relay.<your-subdomain>.workers.dev pnpm --filter @saffron/relay deploy:worker
```

- `deploy:worker` builds the portal for mainnet, then deploys it together with the relay.
- `PORTAL_ORIGIN` is the origin the Worker answers at.
  Every sign-in names it, and the relay refuses one made for another site.
- The first deploy prints the `workers.dev` address.
  If you guessed it wrong, deploy again with that address.
- To rename the Worker, change `name` in `apps/relay/wrangler.jsonc` before deploying.

## Your own domain

When the domain's zone is on the same Cloudflare account, the deploy attaches it:

```bash
PORTAL_ORIGIN=https://portal.example.com pnpm --filter @saffron/relay deploy:worker --domain portal.example.com
```

Otherwise add the domain in the Cloudflare dashboard (the Worker's **Settings**, then **Domains & Routes**) and deploy with that origin:

```bash
PORTAL_ORIGIN=https://portal.example.com pnpm --filter @saffron/relay deploy:worker
```

Turn on **Always Use HTTPS** for the domain's zone (**SSL/TLS**, then **Edge Certificates**), so nobody loads the portal or signs in over plain HTTP.
It covers every name in the zone.
Browsers reach a `workers.dev` address over HTTPS alone, as they do every `.dev` name.

- Each origin is its own portal: an account and its list belong to the origin it signed in at.
- Members' key proofs name the origin too, and count at no other.
- So pick the domain before members set wallets up there.
- Wallets stay with the Worker.

## Using it with Saffron

1. Sign in with Saffron on your portal.
   The first time, Saffron's window is titled **Sign in to a new portal**, and Saffron trusts the portal from then on.
2. Make it the default in Saffron's Settings → **Portals**, where you can also remove it.

- Deploy with an https origin: a release build of Saffron trusts no other.
  A development build trusts a portal on localhost or 127.0.0.1 too.
- Your portal sees the miniscript wallets that are at your portal or at none yet.
  It sees each one as its backup keeps it, with its descriptor and key names.
- The default portal opens the wallets at none, and its backup index is the one **Find backups on chain** searches.

## What it keeps

The server keeps no wallet in the clear:

- **Wallets.** Each wallet's events are sealed with keys from the invite link's secret, which never reaches the server.
  A wallet with a message is kept for good, and one nobody posts in is deleted after a day.
- **Members.** Each wallet keeps a random secret that names its members to each other, so only the server can tell which account a member is.
- **Account lists.** A Saffron account's list of wallets is sealed with a key only that Saffron derives.
  An account that signs in with Ledger or another wallet keeps its list in the browser instead.
- **Sessions.** Only a hash of each sign-in session.
- **The backup index.** The inscription IDs of wallet backups on chain, filed under each key's lookup tag.
  All of it is public on chain anyway.

What the server does see:

- Which account joins which wallet, when members post, and how large each sealed event and list is.
- It also serves the portal's code, so members who load the portal from it trust you with what's in their wallets, though never with their funds.

`docs/architecture.md` says what a dishonest server could and couldn't do.

## Updating

Pull the new version and run the same `deploy:worker`.
A deploy keeps every wallet, list and session.

- **A fresh Worker**, as on another Cloudflare account, keeps none of it.
  Each wallet's backup sets it up again, an account's list fills again as its wallets are opened, and the index lists no earlier backup.

## Chain servers

- The portal reads the chain from the browser, from Saffron's default servers for mainnet: Esplora at `mempool.ord.net` and ord at `node.ord.net`.
- The relay reads backups' reveals from the same Esplora.
- Pointing a portal at your own servers is planned.

## Limits

- A wallet's events hold at most 8,388,608 characters, each counting as 256 at the least, and an account's list at most 50 wallets.
- There are no rate limits on sign-ins, wallets or the backup index yet, so a portal open to the internet can be made to store junk.
- Limits for a public portal are planned.

## Try it locally

```bash
pnpm --filter @saffron/portal build
```

```bash
pnpm --filter @saffron/relay dev:worker
```

This serves the portal's last build with the relay at `http://127.0.0.1:8788`, with its own storage in `apps/relay/.wrangler/worker`.
