# What Saffron can learn from Rabby

A study of Rabby's source at release 0.94.14 (MIT, October 2026), for speed, robustness, security and UI/UX. Two read-throughs of the code, one for security and robustness and one for speed and UX, with the key claims checked against the source. Ideas only: nothing here copies Rabby's code, and every idea is restated for Bitcoin and ordinals.

Rabby is an EVM wallet backed by DeBank's servers. Much of its safety comes from server-side simulation and scam lists. Saffron's comes from local, deterministic checks (protection, the sat-flow check, the miniscript engine) and failing fast. So the useful lessons are its interaction patterns and its local guards, not its backend.

## Where Saffron already matches or beats Rabby

- **Origin from the browser, not the page.** Both take the origin from Chrome's sender data. Saffron also limits the provider to top frames.
- **Own-method dispatch.** Both refuse operations reached through the prototype chain (our router test covers `toString`).
- **Key derivation.** Saffron uses Argon2id, calibrated per device. Rabby uses `@metamask/browser-passworder` defaults (PBKDF2).
- **Biometrics.** Saffron's passkeys wrap the data key with WebAuthn PRF output. Rabby derives its key from the credential's `userHandle`, which isn't a secret.
- **Auto-lock.** Saffron defaults to 15 minutes; Rabby defaults to never.
- **Secrets after lock.** Saffron's heap-snapshot test proves no phrase, key or password survives use. Rabby's 2026 audit found keys left in memory after lock.
- **Cached first paint.** Rabby shows cached data and spins a small refresh icon for at least a second, with skeletons only when there's no cache. That is our lesson 6 almost word for word.
- **Simulation.** Saffron's sat-flow check and protection rules are Bitcoin's version of Rabby's balance-change preview, and they run locally.
- **Fail fast.** Rabby broadcasts to every RPC in parallel, falls back to its backend, bumps gas automatically and resubmits, and its migrations swallow errors. We deliberately do none of that.

## Adopt now: small, high value

All nine are built. [architecture.md](../architecture.md) describes each as Saffron does it; where that differs from the idea below, the architecture wins.

1. **A Send draft survives the popup closing.** The popup closes as soon as you click a web page to copy an address. Rabby saves the route and the form in `chrome.storage.session` and reopens there (`pageStateCache.ts`, `SortHat.tsx`). For Saffron:
   - Keep the screen stack and the non-secret fields (recipient, amount, fee choice, chosen path).
   - Clear them on lock.
   - Never keep hash-lock secrets or passphrases.
2. **Recipient checks, all local.** Rabby ranks recipient risks and shows only the top one, with one checkbox before Send enables (`useAddressRisk.ts`, `BottomArea.tsx`). Our checks need no server:
   - **Your own address,** and which kind. Bitcoin sent to your ordinals address, or an inscription sent to a payment address, gets a warning. Plain sends to your own payment addresses get a green note instead.
   - **Never sent here before,** from this wallet's own history.
   - **Looks like a past recipient but isn't.** Same first and last characters, different middle: the address-poisoning pattern that dust payments set up.

   The acknowledgement is tied to the reviewed plan's id, so it can't carry over to another send. As built, only a lookalike and the wrong lane need it; a first-time recipient gets a plain note, since most sends go to new addresses.
3. **Plain-language broadcast errors.** Map the node's reject reasons to sentences: min relay fee not met, mempool min fee, insufficient fee for a replacement, inputs missing or spent, dust, and non-final (a timelock not reached yet). Rabby maps errors by keyword (`errorTxRetry.ts`). We show the sentence and stop; no automatic retry.
4. **Cool down a site that keeps asking.** Our architecture doc says any secure site can reopen the approval window right after a rejection. Rabby offers "block this site for a minute" after two rejections in 60 seconds (`notification.ts`, `CancelApproval.tsx`).
5. **Check stored state on load.** `loadWalletState` decrypts and trusts the shape. Refuse state from a newer `version` (downgrade safety) and a malformed shape, with an error. Rabby validates every persisted store against a schema on write (`persistStore.ts`), and its 2024 audit found store and storage drifting apart.
6. **The copied recovery phrase.** Built. Rabby's 2023 audit flagged a copied secret left on the clipboard. Saffron keeps the Copy button and clears the clipboard 60 seconds after a copy, or as soon as it locks, through an offscreen page (architecture, section 12).
7. **Addresses people actually compare.** Bold the first and last groups of four, and dim the middle (Rabby: `MarkedHeadTailAddress.tsx`). Rabby's copy toast also shows the full copied address to check against (`clipboard.tsx`). Both help against poisoned lookalikes. As built, Receive already shows the whole address beside its Copy button, so after a copy it says which characters the pasted address should end with.
8. **Balances in the Wallets list.** Show each wallet's cached total from its session snapshot, when it has one. Rabby's address rows show cached balances (`AddressItem.tsx`).
9. **Small touches:**
   - Cmd/Ctrl+L locks.
   - The toolbar icon shows when Saffron is locked.
   - Approval windows open at the top right of the current window (`webapi/window.ts`).

## Adopt with Phase 3: the web provider

- **Risk levels with scoped acknowledgements.** Rabby's levels are safe, warning, danger and forbidden. Each warning needs its own "ignore", tied to that request and that evaluation run, and an unfinished or failed evaluation keeps Sign disabled (`actionSecurity.ts`, `securityGate.ts`). Ours would be:
  - **Refuse:** a burned or split inscription, foreign inputs, unsupported sighash types, or a review that couldn't be computed.
  - **Warn and acknowledge:** a first-time recipient, your own ordinals address as a payment target, or a fee that's a large share of the amount.
- **Lead with the net change.** "You send / you receive" in SATS and inscriptions is the first thing in the window, above the decoded detail (`BalanceChange.tsx`). Our planned local PSBT review should open with it.
- **Standing permissions, including open listings.** Rabby lists connected sites with per-site and all-at-once disconnect. The Bitcoin twist matters more: a signed `SINGLE|ANYONECANPAY` listing stays valid until its inscription moves. Saffron should do three things:
  - Record each listing it signs: outpoint, price, site and date.
  - List them beside connected sites.
  - Offer "Cancel listing", which sends the inscription to yourself.
- **Check before any window opens.** Rabby caps typed data at depth 100, 100 KiB and 4,096 expansions, and rejects prototype keys before any UI (`typedDataTypes.ts`). For PSBTs: cap size and input and output counts, refuse unknown or duplicate fields and mismatched UTXO data, and fail before the window opens.
- **Message signing.** Highlight addresses and URLs inside the message, mark the ones that are yours, and keep a "Signed messages" history (`signMessageHighlighter.ts`, `signTextHistory.ts`).
- **One approval settles once.** Resolving must match the request id and its type, a stale window can't approve a newer request, and losing the site closes the window. We already bind windows to request ids; add the type check and test it as Rabby does (`approvalSigning.test.ts`).
- **Side panel.** A card for the current tab's site and its connection status, and a banner for a request waiting on you (`CurrentConnection`, `PendingApproval.tsx`).

## Adopt with Phase 5: RBF and CPFP

- **Group a send with its replacements.** Match them by the outpoints they spend, show them as one item, and say only one can confirm. Only the newest pending one gets Speed up and Cancel, with a reason shown on the others (`TransactionItem.tsx`, `CancelTxPopup.tsx`). Cancel means a replacement that pays yourself.
- **A stuck alert** when a transaction has waited several blocks with a fee rate below what the next block needs, with Speed up right there (`SkipNonceAlert.tsx` is Rabby's version).
- **Sync at once when a pending send confirms**, instead of on the next 30-second tick. Rabby expires every cache for the address when a transaction completes (`background/index.ts`).

## Speed ideas to measure first

- **Encrypted last snapshot at rest.** After a browser restart, the session snapshot is gone, so the first unlock syncs before it paints. Rabby keeps balances in IndexedDB unencrypted, with a 10-minute lifetime. We could keep the last snapshot in `chrome.storage.local`, sealed with the data key, and paint it right after unlock.
- **A first frame without JavaScript.** Rabby sets a dashboard-shaped SVG as the popup's CSS background until the app mounts (`popup.html`). Our bundle is small and the stylesheet already paints the canvas dark, so measure against the performance budget before adding one.
- **Plan while typing.** Rabby prepares fees, nonce and checks while the Send form is filled (`MiniSignV2/state/machine.ts`). We could build the plan, debounced, as the recipient and amount settle, so Review opens at once. Only worth it if Review is visibly slow for large or miniscript wallets.
- **Long lists.** Rabby virtualizes its address list and loads balances only for rows in view (`InViewport.tsx`). Our inscription previews already load lazily; virtualize the gallery once wallets with thousands of inscriptions show up.

## Supply chain

Rabby's production build gives each npm package a capability policy: which packages may touch the DOM, `chrome.*`, `fetch` or WebSockets (`SecSDK/`, `warden-for-js`). Its 2024 audits pushed for runtime supply-chain protection. For Saffron, a LavaMoat-style policy (a library, not Rabby's code) belongs beside the planned reproducible builds, before mainnet marketing and the external audit.

## What Rabby's audits keep finding

Nine published audits (SlowMist 2021–2026, Least Authority 2024–2026) repeat a few themes. Each is worth a test of ours:

- **Password-gated actions bypassed from the UI.** Re-check the password in the service worker for export and for any protection being turned off.
- **Parsing bypasses** in signature and transaction decoding. Saffron rebuilds every PSBT it signs, and keeps doing so.
- **Network or chain mismatches.** A request for the wrong network must fail before any window opens.
- **The clipboard isn't cleared** after a secret is copied. Ours is now (item 6).
- **Secrets left in memory after lock.** The heap-scan test covers this; add new secret kinds to it.
- **Plaintext credentials in storage.** Ours are sealed with the data key.
- **Races that produce an invalid transaction.** Our pending plan and change-index checks guard Send; keep tests on them.

## Don't adopt

- **Server-side simulation and scam lists.** They need a backend that learns users' addresses, and our checks are local and deterministic. An opt-in, downloaded blocklist could come later.
- **Recovery paths:** parallel broadcast to many endpoints, a backend fallback, automatic fee bumps and resubmits, migrations that return their input on error. All conflict with failing fast.
- **A password-gated whitelist** that every new recipient must clear. It's strong but heavy; the local recipient checks cover most of the risk. Revisit if users ask.
- **Rabby-specific surfaces:** watch-only addresses (not planned), reorderable action tiles, a full-tab desktop view (our side panel covers it), per-site chains, and Settings as a sheet.

## Shortlist, ranked

1. Local recipient checks with one acknowledgement tied to the plan (security). Built.
2. Send drafts that survive the popup closing (UX). Built.
3. Plain-language broadcast errors (robustness, UX). Built.
4. A cooldown for sites that keep reopening the approval window (security). Built.
5. Refusing stored state from a newer version or with a bad shape (robustness). Built.
6. Clearing a copied recovery phrase (security). Built.
7. Emphasized address ends, and a copy confirmation that shows the address (security, UX). Built.
8. Cached balances in the Wallets list (UX). Built.
9. Phase 3: risk levels, the net change first, and an open-listings list you can cancel (security).
10. Phase 5: replacement families, stuck alerts, and an immediate sync on confirmation (robustness).
