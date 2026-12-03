import { extendedKeyPublicKey } from '../keys/extended-keys'
import type { BitcoinNetwork } from '../networks'
import { isCount } from '../numbers'
import { labelledValue } from './labelled-lines'
import { verifyLegacyMessage } from './legacy-message'

// What a member signs with their key of a miniscript wallet, so every member's portal can tell who holds
// which key without trusting the link or the server. It is a legacy signed message by the key's own
// account key, the top of the extended key the wallet names, which Saffron and a Ledger can sign.
// It names the portal, and each member's portal writes its own origin there, so a proof made for
// one portal proves nothing at another.
export type MemberStatement = {
  portal: string // the origin of the portal the wallet is at
  walletId: string
  author: string // the member's name for the relay in this wallet
  slot: number // the key's place in the setup
}

const title = 'I hold this key of a Saffron miniscript wallet'
const identifierPattern = /^[A-Za-z0-9_-]{22}$/

export function memberStatement({ portal, walletId, author, slot }: MemberStatement): string {
  return [
    title,
    '',
    `Portal: ${portal}`,
    `Wallet: ${walletId}`,
    `Member: ${author}`,
    `Slot: ${slot}`,
  ].join('\n')
}

export function parseMemberStatement(text: string): MemberStatement | null {
  const [heading, blank, portalLine, wallet, member, slot, ...rest] = text.split('\n')

  if (heading !== title || blank !== '' || rest.length > 0) return null

  const portal = labelledValue(portalLine, 'Portal')
  const walletId = labelledValue(wallet, 'Wallet')
  const author = labelledValue(member, 'Member')
  const slotValue = Number(labelledValue(slot, 'Slot'))

  if (!portal) return null
  if (!walletId || !identifierPattern.test(walletId)) return null
  if (!author || !identifierPattern.test(author)) return null
  if (!isCount(slotValue)) return null

  const statement = { portal, walletId, author, slot: slotValue }

  return memberStatement(statement) === text ? statement : null
}

// Whether the key a wallet names, by its extended key, signed this statement. Anything that isn't
// a legacy signature by that key, however malformed, doesn't prove it.
export function verifyMemberProof(
  statement: MemberStatement,
  signature: string,
  extendedKey: string,
  network: BitcoinNetwork,
): boolean {
  try {
    return verifyLegacyMessage(
      memberStatement(statement),
      signature,
      extendedKeyPublicKey(extendedKey, network),
    )
  } catch {
    return false
  }
}
