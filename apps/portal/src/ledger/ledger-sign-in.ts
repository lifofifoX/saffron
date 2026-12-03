import { networks, paymentAccountPath } from '@saffron/core'
import {
  type LedgerSession,
  signStandardMessage,
  standardAccountKeys,
  standardAddress,
} from '@saffron/ledger'

export type LedgerSignIn = { address: string; signature: string; fingerprint: string }

// The Ledger signs with the key of its first payment address, which names the account, and shares
// its master key fingerprint for the top bar.
export async function signInTextOnLedger(
  session: LedgerSession,
  text: string,
): Promise<LedgerSignIn> {
  const keys = await standardAccountKeys(session)
  const path = `${paymentAccountPath(networks[session.network])}/0/0`

  return {
    address: await standardAddress(session, keys, 'payment', 'receive', 0),
    signature: await signStandardMessage(session, keys, path, text),
    fingerprint: keys.fingerprint,
  }
}
