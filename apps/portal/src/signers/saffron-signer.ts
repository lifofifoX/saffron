import { fingerprintPattern, memberStatement } from '@saffron/core'
import { saffronWalletsOf } from '../account/saffron-wallets'
import { signedInWithSaffron } from '../account/session'
import { requireSaffron, saffronInBrowser } from '../saffron'
import { normalizedKey } from '../setup/key-expression'
import { requireSignable } from '../spend/proposal-actions'
import type { Signer } from './signer'

// Saffron, over window.saffron. Each ask opens Saffron's window, which shows what it gives or signs.
export const saffronSigner: Signer = {
  id: 'saffron',
  name: 'Saffron',
  nameWithArticle: 'Saffron',
  preferred: true,
  keySource: 'saffron',
  asksAccount: false,
  available: () => saffronInBrowser() !== null,
  // The recovery phrase the person picks in Saffron offers its next key. Saffron signs a statement
  // only for a portal it trusts, so an account that signed in with Saffron proves the key in the
  // same approval, and any other shares the key alone and proves it after.
  key: async (network, _account, statement) => {
    const { key, signature } = await requireSaffron().getMiniscriptKey({
      network,
      ...(statement && signedInWithSaffron() ? { statement: memberStatement(statement) } : {}),
    })
    const normalized = normalizedKey(key)

    if (!normalized) throw new Error(`Saffron returned a key the portal can't read: ${key}`)

    return { key: normalized, ...(signature ? { signature } : {}) }
  },
  // Saffron signs only for a key one of its recovery phrases holds, and shows the statement first.
  prove: async (network, key, statement) => {
    const { signature } = await requireSaffron().proveMiniscriptKey({
      network,
      key,
      statement: memberStatement(statement),
    })

    return signature
  },
  // Saffron rebuilds the transaction from its own reads before its window shows it.
  sign: async ({ view, network }) => {
    const open = requireSignable(view)
    const { signatures } = await requireSaffron().signMiniscriptTransaction({
      network,
      transaction: view.proposal.transaction,
      path: open.path,
    })

    return { kind: 'signatures', txid: view.proposal.txid, signatures }
  },
  // Saffron signs with a key it makes for this portal alone.
  signIn: async (text) => {
    const { account, signature, listKey, fingerprint, wallets } =
      await requireSaffron().signInToPortal({
        challenge: text,
      })

    return {
      account,
      signature,
      listKey,
      fingerprint: fingerprintOf(fingerprint),
      saffronWallets: saffronWalletsOf(wallets),
    }
  },
}

function fingerprintOf(value: unknown): string {
  if (value === undefined) throw new Error('Update Saffron to sign in.')
  if (typeof value === 'string' && fingerprintPattern.test(value)) return value

  throw new Error("Saffron returned a fingerprint the portal can't read.")
}
