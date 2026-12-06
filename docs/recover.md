# Recovering a miniscript wallet with Bitcoin Core

These steps spend a Saffron miniscript wallet's bitcoin with Bitcoin Core alone, without Saffron or the portal.
They need Bitcoin Core 29.0 or later, the first to import a descriptor whose keys end in `/<0;1>/*` as receive and change.
`packages/miniscript/regtest/recover-guide.test.ts` runs them against Bitcoin Core 32.1 on regtest.

## What you need

- The wallet's descriptor: **Copy descriptor** on the wallet's details in Saffron, or under **Policy** in the wallet's **Vault** tab in the portal.
  Without either, open the backup file with any BIP138 tool and one of the wallet's keys.
  A wallet backed up on chain has the same text as its inscription's content, which any ord server shows.
- The block height the wallet was created at: `createdAtHeight` in the JSON of the backup's `saffron` vendor item, which a BIP138 tool opens.
  Without it, use 0, and the rescan reads the whole chain.
  Saffron writes 0 for a wallet added from its descriptor, which doesn't say.
  Use 0 too with a backup read from chain that you didn't inscribe yourself, unless you know a height before the wallet's first coin: anyone who knows the wallet's keys can inscribe a backup of it that names a later block.
- A synced Bitcoin Core node that still has every block since then (not pruned past it).
- A spend path you can complete: enough cosigners, its timelock passed, and no hash lock (Bitcoin Core has no command to add a secret to a PSBT).

Receive index 0 is the wallet's ordinals address.
Its coins may carry inscriptions, and Bitcoin Core doesn't know that, so step 4 locks them before anything is spent.
Move inscriptions with an ordinals-aware wallet, not with these steps.
Don't receive to this wallet either: `getnewaddress` doesn't skip receive index 0.

## Steps

The commands are for mainnet; on another network, add its flag, such as `-regtest`, to each.
Words in capitals are yours to fill in.

1. A `'` would end the shell's quotes, so replace each `'` in the descriptor with `h`, which means the same.
   Drop the `#` and the checksum after it, and get the new checksum:

   ```sh
   bitcoin-cli getdescriptorinfo "DESCRIPTOR"
   ```

   Add `#` and the answer's `checksum` to the end of DESCRIPTOR.
   The answer's `descriptor` is only the receive half.

2. Create a watch-only wallet and import the descriptor:

   ```sh
   bitcoin-cli -named createwallet wallet_name=recovery disable_private_keys=true blank=true
   bitcoin-cli -rpcwallet=recovery importdescriptors '[{"desc":"DESCRIPTOR","timestamp":"now","active":true}]'
   ```

   Bitcoin Core imports the receive and change halves, and sends change to the change half.

3. Rescan from the block the wallet was created at, and check that the balance is the wallet's:

   ```sh
   bitcoin-cli -rpcwallet=recovery rescanblockchain HEIGHT
   bitcoin-cli -rpcwallet=recovery getbalances
   ```

   If the balance is short of the wallet's, HEIGHT may be later than its first coin: rescan from 0.

4. Lock the coins at receive index 0, the first address `deriveaddresses` lists.
   List that address's coins, lock each one, and check the locks:

   ```sh
   bitcoin-cli deriveaddresses "DESCRIPTOR" "[0,0]"
   bitcoin-cli -rpcwallet=recovery listunspent 0 9999999 '["ORDINALS_ADDRESS"]'
   bitcoin-cli -rpcwallet=recovery lockunspent false '[{"txid":"TXID","vout":VOUT}]' true
   bitcoin-cli -rpcwallet=recovery listlockunspent
   ```

   The last `true` keeps the lock after a restart.
   Lock any other coin an ordinals explorer shows inscriptions on, and lock again if receive index 0 gets a new coin.

5. Create the PSBT, which only takes unlocked coins, and check its inputs, outputs and fee before anyone signs:

   ```sh
   bitcoin-cli -rpcwallet=recovery walletcreatefundedpsbt '[]' '[{"ADDRESS":AMOUNT}]' 0 '{"fee_rate":FEE_RATE}'
   bitcoin-cli decodepsbt "PSBT"
   ```

   AMOUNT is in BTC and FEE_RATE in sat/vB.
   Bitcoin Core 32.1 and later write a version 2 PSBT, and `decodepsbt` lists its inputs under `inputs`, each with its `previous_txid` and `previous_vout`; earlier versions write version 0, with the inputs under `tx`.
   A cosigner's wallet in step 6 must be able to read the version you send it.
   To send everything, make AMOUNT the sum of the amounts `listunspent` shows, which leaves out locked coins, and add `"subtractFeeFromOutputs":[0]` to the options.

6. Each cosigner signs the PSBT with a wallet holding their key: any wallet that signs PSBTs, or Bitcoin Core.
   For Bitcoin Core, take the descriptor from step 1 and, in your key `[FINGERPRINT/PATH]xpub…/<0;1>/*`, replace `xpub…` with the `xprv…` at PATH, which BIP39 tools call the account extended private key.
   Get it from your recovery phrase with an offline BIP39 tool you trust, on an offline computer: the signing wallet needs no chain.
   Drop the checksum, get the new one, and sign:

   ```sh
   bitcoin-cli -stdin getdescriptorinfo
   bitcoin-cli -named createwallet wallet_name=signer blank=true
   bitcoin-cli -stdin -rpcwallet=signer importdescriptors
   bitcoin-cli -rpcwallet=signer walletprocesspsbt "PSBT"
   bitcoin-cli unloadwallet signer
   ```

   `-stdin` reads the rest from what you paste next, ending with Ctrl-D, so the private key stays out of the shell's history: PRIVATE_DESCRIPTOR for the first, `[{"desc":"PRIVATE_DESCRIPTOR#CHECKSUM","timestamp":"now"}]` for the third.
   The answer's `psbt` carries your signatures.
   The signer wallet keeps your key unencrypted, so once it has signed, unload it and delete its `signer` folder from the node's `wallets` directory.

7. Combine the signed PSBTs, finalize, and broadcast:

   ```sh
   bitcoin-cli combinepsbt '["SIGNED_PSBT_1","SIGNED_PSBT_2"]'
   bitcoin-cli finalizepsbt "COMBINED_PSBT"
   bitcoin-cli sendrawtransaction HEX
   ```

   `finalizepsbt` answers `"complete": true` and the transaction's `hex` once the signatures complete a spend path.

## Paths with a timelock

Only step 5 changes: the transaction must carry what the path's timelock asks for, or `finalizepsbt` answers `"complete": false`.
N is the number in the path's `older(N)` or `after(N)` in the descriptor, and a path with both needs both.

- `older(N)` needs each input's sequence to be N.
  `listunspent N` lists the unlocked coins with at least N confirmations; name each with its sequence, and Bitcoin Core adds no other coins:

  ```sh
  bitcoin-cli -rpcwallet=recovery listunspent N
  bitcoin-cli -rpcwallet=recovery walletcreatefundedpsbt '[{"txid":"TXID","vout":VOUT,"sequence":N}]' '[{"ADDRESS":AMOUNT}]' 0 '{"fee_rate":FEE_RATE}'
  ```

  An N from 4194304 waits (N − 4194304) × 512 seconds from each coin's block instead, and `listunspent` doesn't count time: run it without N, check each coin's `blocktime` with `gettransaction`, and name only the coins whose wait has passed.

- `after(N)` needs the lock time to be N, the third argument:

  ```sh
  bitcoin-cli -rpcwallet=recovery walletcreatefundedpsbt '[]' '[{"ADDRESS":AMOUNT}]' N '{"fee_rate":FEE_RATE}'
  ```

  The node takes the spend once the chain reaches block N, or, for an N from 500000000, a date, once the median time of the last 11 blocks passes it.

Until then, `sendrawtransaction` refuses the transaction as `non-BIP68-final` (`older`) or `non-final` (`after`); send it again once the path opens.
