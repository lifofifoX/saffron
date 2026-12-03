# What Saffron can learn from Liana

A study of Liana v16.0 (BSD 3-Clause, commit `ad203b7`, 2 November 2026): its source, docs, release notes and GitHub issues. Ideas only: nothing here copies Liana's code, and each idea is restated for Saffron.

Liana is Wizardsardine's desktop miniscript wallet. Every wallet has a primary path that can always spend, plus recovery paths that open once coins sit unmoved for a while, for a lost key or an heir. It runs against Bitcoin Core, Electrum or Wizardsardine's hosted backend (Liana Connect), and Liana Business adds hosted wallets for companies. Saffron overlaps on shared miniscript wallets. It differs in the rest: a browser extension, ordinals, any miniscript, and a relay that can't read what it stores.

**Status.** Items 1, 2, 3, 5, 6, 7 and 8 are built; BIP138 is Saffron's only backup format, and the JSON backups no longer open. Item 4 (a reminder outside the app) and item 9 (a Recover screen) are planned.

## Where Saffron already matches or beats Liana

- **Unspendable internal key.** Both use BIP341's H point with a chain code hashed from the wallet's other keys, so every member derives the same descriptor.
- **Only the chosen path in a PSBT.** Liana strips other paths' key origins before a device signs (`prune_bip32_derivs`). `updatePsbt` writes only the chosen path's fields from the start.
- **Nothing trusted from a server.** Liana Connect stores the descriptor, PSBTs and balances where Wizardsardine can read them, tied to an email. Saffron's relay holds sealed events, and each member compiles the wallet and checks every proposal and signature itself.
- **Device registration.** Liana gates setup on an "I have registered" checkbox, and counts a Ledger as registered once an hmac is stored. Saffron's **Register on Ledger** checks address 0 on the device.
- **Timelocks.** Liana takes relative block locks only, up to 65,535 blocks. Whether it can go past 15 months is its most common onboarding question, and absolute locks have been an open issue since 2022. Saffron takes relative and absolute locks, in blocks or time.
- **Refresh.** Both warn ahead and offer a one-tap send back to the wallet. Saffron's also leaves inscriptions and locked coins out.
- **Backup before receiving.** Liana gates setup on a checkbox. Saffron shows no address until the file is saved and read back.
- **Key checks.** Liana compares fingerprints. Saffron refuses a key used twice by its x coordinate, and an origin another key claims.
- **Replacements.** Liana refuses to bump a transaction that doesn't verifiably spend its own coins, since its server may lie (`DishonestSpend`). Saffron rebuilds every transaction it signs from its own reads.
- **Failing fast.** Liana retries bitcoind 60 times, and Electrum with backoff for a minute. Saffron shows the error.

## Adopt now: small, high value

1. **Say who still has to sign.** A proposal says "Collecting signatures" and who signed. Liana says, per path, "Requires N more signatures from …". The card should say "Needs 1 more: Bob or Carol", worked out from the path's signer groups.
2. **Warn before a timelocked path pays the wallet itself.** Liana warns when a recovery sends to the same wallet (v16): the coins wait out the lock again, so an heir who recovers into the wallet is locked out for another year. `checkRecipient` and the portal's proposal form should warn when the chosen path has a lock and an output pays one of the wallet's own addresses. Refresh paths have no lock, so Refresh is unaffected.
3. **A refresh warning that scales with the lock.** Liana warns once a tenth of the lock is left. Saffron warns 30 days ahead, so a lock of 30 days or less warns from the first confirmation and never clears (a known low). Warn at the smaller of 30 days and a tenth of the lock (`withinOpeningNotice`).
4. **A reminder outside the app (planned).** Refresh is Liana's top complaint, and only Liana Business emails before a path opens. Saffron reads nothing while closed and has no mail server. Instead, the refresh warning and the Refresh result could offer **Add to calendar**: an `.ics` file with one event 30 days before the soonest opening, estimated at 10 minutes a block for block locks. Nothing leaves the device.
5. **Warn when one Saffron holds a path's threshold.** Liana's rule is that no open path should be signable with keys from one vendor. If one Saffron's seeds together meet every signer group of a path meant for several (two Saffron seeds in a 2-of-3), the `addMiniscriptWallet` window and the details screen say "This Saffron alone can spend along: Any 2 of …". Saffron already finds which seeds hold which keys (`seedsHolding`).
6. **Name what a replacement drops.** Liana lists the transactions a bump or cancel will evict. Saffron's window names the transaction it replaces, but not the mempool transactions spending its outputs (a known low). One outspends read finds them, and the window lists them.
7. **Recover without Saffron.** Liana's `doc/RECOVER.md` restores a wallet with Bitcoin Core alone. Write the same for a Saffron backup: import its descriptor into Bitcoin Core, sign with each keyholder, and keep receive 0, which holds the inscriptions, out of coin selection. `pnpm test:core` runs the guide's commands on regtest, so it can't go stale.

## Adopt next: bigger

8. **Encrypted backups any keyholder can open (BIP138).** Liana's default backup is a BIP138 file: the descriptor encrypted under a secret derived from the wallet's xpubs. Any keyholder can decrypt it, and nobody else learns the addresses, script or cosigners, so it's safe in cloud storage or email, which a plain descriptor isn't. For Saffron:
   - The backup becomes a BIP138 file in its Base64 text. It holds the descriptor (a bare BIP380 descriptor) and Saffron's own fields (name, network, key names, height) as a vendor item.
   - Saffron decrypts with its seeds' keys. The portal's **Open backup** asks for a key: a pasted one or a Ledger's. Saffron hands the portal its own key with the file.
   - The BIP leaves out the NUMS point, so Taproot's unspendable key can't open it.
   - Written from the BIP with ChaCha20-Poly1305 from `@noble/ciphers` (a new dependency, from the same family as `@noble/hashes`), and checked against the BIP's test vectors.
   - Liana and other BIP138 wallets can open it, which also serves item 7.
   - It hides the wallet from whoever holds the file, not from cosigners or the room, who have the xpubs.
9. **A Recover screen for heirs.** Liana's Recovery page lists each path that has opened with what it can sweep, preselects every open coin and sends to one address. In Saffron, when a seed's only solo paths have locks (a recovery or inheritance key) and coins are open on one, Home offers **Recover**. It's a screen like Refresh: one path, everything open on it, sent to an address the user enters, with item 2's warning. Heirs are rarely Bitcoin experts, and Send's **Spend with** expects them to know which path is theirs.

## Consider later

- **One key in several places.** Liana gives each extra use of a signer its own receive-and-change pair (`<2;3>`, `<4;5>`), so one device can sit in several paths of a `wsh` script. Saffron refuses a key used twice, and Taproot leaves avoid the need. Only worth it if `wsh` wallets need expanding or decaying multisig.
- **Anti-fee-sniping.** Like Bitcoin Core, Liana sets the lock time to the tip unless the tip is over 8 hours old. Saffron's lock time 0 marks its transactions. The engine would accept any lock time at or past the path's `after`.
- **Labels that flow.** Liana's default labels pass from an address to its coins and from a payment to its transaction. This pairs with the BIP329 export planned for after launch.
- **Professional recovery keys.** Liana's Safety Net puts a key agent on the longest lock. Saffron's empty slot already takes any key; a list of providers would be a product decision.

## Don't adopt

- **A server that can read the wallet.** Liana Connect sees addresses, balances and PSBTs, and Business registers descriptors its server builds. Saffron's relay stays sealed.
- **Self-attested registration,** or a stored hmac taken as proof. Checking address 0 on the device costs one step.
- **Retry loops for backends.** They hide outages; Saffron fails fast.
- **A hot key's seed unencrypted on disk.** Saffron's vault seals every secret.
- **Several homes for one constant.** Liana has 4,383 and 4,380 blocks a month, 52,596 and 52,560 a year, and two duration formatters.
- **Four backup formats** (`.bed`, `.bip138`, a JSON wallet backup and plain text). Saffron keeps one backup, BIP138's, and the BSMS record.

## Shortlist, ranked

1. Say who still has to sign (UX).
2. Warn before a timelocked path pays the wallet itself (safety).
3. A refresh warning that scales with the lock (UX, fixes a known low).
4. Warn when one Saffron holds a path's threshold (security).
5. A calendar reminder before coins open (robustness).
6. Name what a replacement drops (safety, fixes a known low).
7. A tested guide to recovering without Saffron (robustness).
8. BIP138 encrypted backups (privacy, interop).
9. A Recover screen for heirs (UX).

## Decisions

- Item 8: BIP138 replaced the JSON backup, and version 2 files no longer open.
- Item 4: left for later. Still open: a calendar file, or a Chrome notification computed from the last sync? A notification needs no download, but fires only while Chrome runs.
