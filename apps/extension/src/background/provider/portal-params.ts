import { maximumPortalTextLength, parseMemberStatement } from '@saffron/core'
import { buildNetwork } from '../../config/network'
import { canTrustPortal } from '../../config/portal'
import type { WalletNetwork } from '../../shared/wallet-types'
import { isTrustedPortal } from '../services/trusted-portals'
import { networkNameMessage, requireOwnNetwork } from './provider-networks'
import { invalidParams, optionsOf } from './provider-params'

export const untrustedPortalMessage = 'Sign in with Saffron on this portal first'

// A proof counts only at the portal its statement names, so Saffron proves a key only to that one.
export function statementOf(origin: string, params: unknown): { statement: string; slot: number } {
  const { statement } = optionsOf(params)
  const parsed =
    typeof statement === 'string' && statement.length <= maximumPortalTextLength
      ? parseMemberStatement(statement)
      : null

  if (!parsed) throw invalidParams("statement must be the portal's member statement")
  if (parsed.portal !== origin) {
    throw invalidParams(`This statement is for ${parsed.portal}, not ${origin}.`)
  }

  return { statement: statement as string, slot: parsed.slot }
}

// The portal's methods answer a portal the user trusts. Signing in is how a portal is trusted, so
// any site that could be one may ask to.
export function requirePortalCandidate(origin: string): void {
  if (!canTrustPortal(origin)) throw invalidParams("Saffron can't use this site as a portal")
}

export async function requireTrustedPortal(origin: string): Promise<void> {
  if (!(await isTrustedPortal(origin))) throw invalidParams(untrustedPortalMessage)
}

// The network a request names, which must be the one Saffron runs.
export function requestedNetwork(params: unknown): WalletNetwork {
  return requireOwnNetwork(optionsOf(params).network, buildNetwork(), networkNameMessage('network'))
}
