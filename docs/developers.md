# Building a dApp

How a site finds Saffron, connects, reads the wallet, sends and signs.
The [Provider API](provider-api.md) lists every method and error.

## Find Saffron

```ts
const saffron = window.saffron?.isSaffron ? window.saffron : null
```

- Saffron injects `window.saffron` before the page's scripts run.
- It does so on `https` pages, `http://localhost` and `127.0.0.1`, in the top frame only.
- It sets no other name on the page, so it runs beside any other wallet.
- Wallet pickers find it in `window.wbip_providers` and `window.btc_providers`, under `id: 'saffron'`.

## Connect

```ts
const [ordinals] = await saffron.requestAccounts()
const [ordinalsEntry, paymentEntry] = await saffron.getAddresses()
```

- `requestAccounts()` opens the Connect window, and resolves at once for a connected site.
- A site connects to one wallet.
  When the user switches wallets, the connection changes with it.
- Listen for `accountsChanged` rather than caching the address.
- `disconnect()` removes the site.
  The user can do the same in **Settings → Connected sites**.
- Saffron runs mainnet only: `getNetwork()` answers `livenet`.

## Use the right address

- **The ordinals address** is the site's account.
  Use it for identity and for receiving inscriptions.
- **The payment address** is a fresh receive address.
  Use it for bitcoin and change.
- Never send change to the ordinals address: Saffron protects the coins there and won't spend them as plain bitcoin.
- A wallet can hold several ordinals addresses.
  Read each inscription's own `address` rather than assuming the account's.

## Read the wallet

```ts
const { available } = await saffron.getBalanceV2()
const { list } = await saffron.getInscriptions(0, 20)
const coins = await saffron.getBitcoinUtxos()
```

- Reads answer from Saffron's latest read of the chain, at most 30 seconds old, so polling is cheap.
- `getBitcoinUtxos()` lists only plain bitcoin a send may spend.
  Build PSBTs from it.
  Saffron doesn't support runes, so a coin carrying them is listed as plain bitcoin.
- A failed read answers `-1003`.
  Show an error and let the user try again.

## Send

```ts
const txid = await saffron.sendBitcoin(recipient, 10_000, { feeRate: 3 })
const { txid: inscriptionTxid } = await saffron.sendInscription(recipient, inscriptionId)
```

- Saffron picks the coins, adds change and shows its own review.
- This is the simplest way to move bitcoin or an inscription, and it works with every kind of wallet.
- `-1005` means the broadcast may have gone out.
  Check on chain, or ask the user to look at Activity in Saffron, before asking again: a second send would pay twice.

## Sign a PSBT

For marketplaces and other transactions a site builds itself:

```ts
const signed = await saffron.signPsbt(psbtHex, {
  autoFinalized: true,
  toSignInputs: [{ index: 0, address: ordinals }],
})
const txid = await saffron.pushPsbt(signed)
```

- Pass hex or base64.
  The answer comes back in the same encoding.
- Without `toSignInputs`, Saffron signs every input that is the wallet's coin.
- Pass `autoFinalized: false` when other signers complete the PSBT.
- The Sign PSBT window reviews the transaction.
  What it refuses, the site hears as `-32602` with the reason.
- **Listings.** Set the seller's input's `sighashType` field to `SIGHASH_SINGLE|ANYONECANPAY` (`0x83`).
  When an input uses a different sighash from another in the same PSBT, the window explains what each signature authorizes.
- **Broadcasting.** `pushPsbt(psbt)` and `pushTx({ rawtx })` open a separate **Broadcast** approval and resolve to the txid.
  After `-1005`, push the same transaction again rather than building another.

## Integrate a marketplace

For an Ord.net integration, detect `getMarketAccount`, `signMarketMessages`, `getMarketFundingUtxos`, `getMarketDestinations` and `signMarketPackage` on the connected provider.
Use the stable account keys for sign-in, `getMarketFundingUtxos` pages for payment coins free of inscriptions and known rune balances, and a fresh destination for each payout or change.
Keep the approved PSBTs partial for the marketplace to complete.
[Marketplace package methods](provider-api.md#marketplace-packages) gives the request and response shapes.

## Sign a message

```ts
const signature = await saffron.signMessage(text, 'bip322-simple')
```

- Saffron signs with the ordinals address's key.
- `ecdsa`, the default, is Bitcoin Core's `signmessage` form.
- `bip322-simple` is for Taproot and native SegWit addresses.
- `multiSignMessage([{ text, type }])` signs up to 20 in one window.

## Know the wallet

```ts
const { kind, policy } = await saffron.getWalletInfo()
```

`kind` says what the connected wallet can do, so a site can offer only that:

| | Recovery phrase | Private key | Ledger | Miniscript |
|---|---|---|---|---|
| Connect | Yes | Yes | Yes | Once its backup is saved |
| Read addresses, balances, inscriptions | Yes | Yes | Yes | Yes |
| `getPublicKey`, `getBitcoinUtxos` | Yes | Yes | Yes | `4200` |
| `sendBitcoin`, `sendInscription` | Yes | Yes | On the device | Along a path the user picks |
| `signPsbt`, `signPsbts` | Yes | Yes | On the device | `4200` |
| `signMessage` | Yes | Yes | `ecdsa` only | `4200` |

- `policy` is a miniscript wallet's BIP388 template, and `null` for the others.
- A Ledger signs a listing only with **Sighash types** turned on in its Bitcoin app.

## Listen for changes

```ts
saffron.on('accountsChanged', (accounts) => render(accounts[0] ?? null))
```

- `accountsChanged` fires when the active wallet or its primary protected address changes.
  Clear the displayed address on `[]`.
  The site may have lost its connection, or Saffron may still need to verify the new address.
- `disconnect` fires when the site is disconnected.

## Handle errors

| Code | What to do |
|---|---|
| `4001` | The user said no. Let them try again. |
| `4100` | Ask to connect with `requestAccounts()`. |
| `4200` | The wallet can't do this. Offer what it can, such as `sendBitcoin`. |
| `4901` | Ask for mainnet. |
| `-32002` | Wait for the request that is already open. |
| `-32602` | Show the message: it names the problem. |
| `-1001` | Too little to spend. Show the message. |
| `-1002` | Fix the PSBT's outputs: an inscription would be lost. |
| `-1003` | Show an error and let the user try again. |
| `-1004` | Call a method that opens a window, which unlocks Saffron. |
| `-1005` | Never build the payment again without checking that it didn't go out. |

## Use WBIP

`window.saffron.request(method, params)` takes WBIP's method names and resolves to a JSON-RPC 2.0 response.

- It never rejects: read `error` in the response.
- `wallet_connect`, `getAccounts` and `getAddresses` connect.
- `signPsbt` finalizes only with `broadcast: true`.
- The [Provider API](provider-api.md#wbip) maps each WBIP method to its counterpart.

## Types

`@saffron/provider` holds the types, method names and error codes.
It isn't on npm yet: `pnpm --filter @saffron/provider pack` builds a tarball to install.

## Try it locally

1. Build the extension with `pnpm build`, and load `apps/extension/.output/chrome-mv3` in Chrome as an unpacked extension.
2. Run the test dApp with `pnpm --filter @saffron/extension dapp`, on `http://localhost:5175`.

The test dApp has a button for every method and every WBIP request, with editable arguments.
