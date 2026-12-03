import { parseAccountId } from '@saffron/core'
import type { PortalSession } from './session'

export type AccountLabel = {
  source: 'Saffron' | 'Ledger' | null
  identifier: string | null
}

// How the top bar names the signed-in account: its wallet source and master key fingerprint
// (Saffron or Ledger), or its shortened address for another wallet.
export function accountLabel({
  account,
  fingerprint,
}: Pick<PortalSession, 'account' | 'fingerprint'>): AccountLabel {
  const parsed = parseAccountId(account)

  if (!parsed) return { source: null, identifier: account }
  if (parsed.kind === 'saffron') return { source: 'Saffron', identifier: fingerprint }
  if (fingerprint) return { source: 'Ledger', identifier: fingerprint }

  return {
    source: null,
    identifier: `${parsed.address.slice(0, 8)}…${parsed.address.slice(-6)}`,
  }
}
