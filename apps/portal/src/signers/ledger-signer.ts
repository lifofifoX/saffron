import { accountId, addressAccount, fingerprintPattern, memberStatement } from '@saffron/core'
import { canUseLedger } from '@saffron/ledger/support'
import { portalNetwork } from '../config'
import { normalizedKey } from '../setup/key-expression'
import { requestWithFunding, requireSignable } from '../spend/proposal-actions'
import { signaturesFromPsbt } from './file-signer'
import type { Signer } from './signer'

function loadLedgerWallet() {
  return Promise.all([import('@saffron/ledger'), import('../ledger/ledger-wallet')])
}

// A Ledger, over WebHID. The device shows what it gives or signs.
export const ledgerSigner: Signer = {
  id: 'ledger',
  name: 'Ledger',
  nameWithArticle: 'a Ledger',
  preferred: false,
  keySource: 'ledger',
  asksAccount: true,
  available: canUseLedger,
  // A key goes into the wallet for good, so the member picks the Ledger it comes from.
  key: async (network, account) => {
    if (!Number.isSafeInteger(account)) throw new Error('Enter an account number, such as 0')

    const [{ withLedger }, { ledgerKey }] = await loadLedgerWallet()
    const key = await withLedger(network, 'pick', (session) => ledgerKey(session, account))
    const normalized = normalizedKey(key)

    if (!normalized) throw new Error(`The Ledger returned a key the portal can't read: ${key}`)

    return { key: normalized }
  },
  prove: async (network, key, statement) => {
    const [{ withLedger }, { signWithLedgerKey }] = await loadLedgerWallet()

    return withLedger(network, 'allowed-or-pick', (session) =>
      signWithLedgerKey(session, key, memberStatement(statement)),
    )
  },
  // The Ledger signs this member's own rebuild after showing what leaves the wallet, registering the
  // wallet first if this browser hasn't (without showing address 0, which Register on Ledger does).
  // Its signatures then pass the same check as a signed PSBT's.
  sign: async ({ view, network, walletName, analysis }) => {
    const open = requireSignable(view)
    const signedKeys = open.collected.signatures.map((signature) => signature.key)
    const [{ withLedger }, { checkLedgerCanSign, registeredWallet, signOnLedger }] =
      await loadLedgerWallet()
    const signed = await withLedger(network, 'allowed-or-pick', async (session) => {
      await checkLedgerCanSign(session, analysis, open.path, signedKeys)

      return signOnLedger(
        session,
        await registeredWallet(session, walletName, analysis),
        (await requestWithFunding(open)).psbt,
      )
    })

    return signaturesFromPsbt(view, signed)
  },
  // The Ledger signs with the key of its first payment address, which names the account, and
  // shares its master key fingerprint for the top bar.
  signIn: async (text) => {
    const [{ withLedger }, { signInTextOnLedger }] = await Promise.all([
      import('@saffron/ledger'),
      import('../ledger/ledger-sign-in'),
    ])
    const { address, signature, fingerprint } = await withLedger(
      portalNetwork,
      'allowed-or-pick',
      (session) => signInTextOnLedger(session, text),
    )

    if (!fingerprintPattern.test(fingerprint)) {
      throw new Error("The Ledger returned a fingerprint the portal can't read.")
    }

    return {
      account: accountId(addressAccount(address)),
      signature,
      listKey: null,
      fingerprint,
      saffronWallets: [],
    }
  },
}
