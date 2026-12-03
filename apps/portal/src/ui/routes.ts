import { txidPattern } from '@saffron/chain'
import { isWalletId } from '@saffron/relay/protocol'
import { secretOfHash } from '../events/invite-link'
import { isWalletSecret } from '../events/wallet-keys'

// The portal's pages. A wallet's page is named by the wallet's ID, which the relay sees anyway; its
// secret travels only in an invite link's #fragment, which leaves the address bar once opened.

export type ProposalRef = { txid: string; pathIndex: number } // a txid can be proposed along two paths

export type WalletSection =
  | { kind: 'overview' }
  | { kind: 'proposals' }
  | { kind: 'new-proposal' }
  | { kind: 'refresh' }
  | { kind: 'proposal'; proposal: ProposalRef }
  | { kind: 'replace'; proposal: ProposalRef }
  | { kind: 'receive' }
  | { kind: 'settings' }

export type Route =
  | { kind: 'home' }
  | { kind: 'new' }
  | { kind: 'open'; handoff: string } // Saffron opening a wallet
  | { kind: 'invite'; secret: string; draft: string | null }
  | { kind: 'wallet'; walletId: string; section: WalletSection }
  | { kind: 'incomplete' } // an invite link cut short
  | { kind: 'unknown' }

type PlainSection = Extract<WalletSection, { kind: 'proposals' | 'receive' | 'settings' }>

const plainSections: readonly PlainSection['kind'][] = ['proposals', 'receive', 'settings']
const legacySettingsSections = new Set(['keys', 'policy', 'backup'])
const indexPattern = /^(0|[1-9][0-9]{0,3})$/

// The wallet whose page a move from one route to the next leaves. Its sections are one page.
export function walletLeft(from: Route, to: Route): string | null {
  if (from.kind !== 'wallet') return null

  return to.kind === 'wallet' && to.walletId === from.walletId ? null : from.walletId
}

export function parseRoute(url: URL): Route {
  const secret = secretOfHash(url.hash)

  if (secret !== '') {
    return isWalletSecret(secret)
      ? { kind: 'invite', secret, draft: url.searchParams.get('draft') }
      : { kind: 'incomplete' }
  }

  const handoff = url.searchParams.get('open')

  if (handoff !== null) return { kind: 'open', handoff }

  const parts = url.pathname.split('/').filter((part) => part !== '')

  if (parts.length === 0) return { kind: 'home' }
  if (parts.length === 1 && parts[0] === 'new') return { kind: 'new' }

  const [first, walletId, ...rest] = parts

  if (first !== 'wallets' || !walletId || !isWalletId(walletId)) return { kind: 'unknown' }

  const section = sectionOf(rest)

  return section ? { kind: 'wallet', walletId, section } : { kind: 'unknown' }
}

export function walletPath(
  walletId: string,
  section: WalletSection = { kind: 'overview' },
): string {
  return `/wallets/${walletId}${sectionPath(section)}`
}

function sectionPath(section: WalletSection): string {
  switch (section.kind) {
    case 'overview':
      return ''
    case 'new-proposal':
      return '/proposals/new'
    case 'refresh':
      return '/proposals/refresh'
    case 'proposal':
      return `/proposals/${proposalPart(section.proposal)}`
    case 'replace':
      return `/proposals/${proposalPart(section.proposal)}/replace`
    default:
      return `/${section.kind}`
  }
}

function proposalPart({ txid, pathIndex }: ProposalRef): string {
  return `${txid}/${pathIndex}`
}

function sectionOf(parts: readonly string[]): WalletSection | null {
  const [name, ...rest] = parts

  if (name === undefined) return { kind: 'overview' }
  if (name === 'proposals' && rest.length > 0) return proposalSectionOf(rest)
  if (rest.length > 0) return null
  if (legacySettingsSections.has(name)) return { kind: 'settings' }

  const plain = plainSections.find((kind) => kind === name)

  return plain ? { kind: plain } : null
}

function proposalSectionOf(parts: readonly string[]): WalletSection | null {
  const [first, second, third, ...extra] = parts

  if (parts.length === 1 && first === 'new') return { kind: 'new-proposal' }
  if (parts.length === 1 && first === 'refresh') return { kind: 'refresh' }

  const proposal = proposalRefOf(first, second)

  if (!proposal || extra.length > 0) return null
  if (third === undefined) return { kind: 'proposal', proposal }

  return third === 'replace' ? { kind: 'replace', proposal } : null
}

function proposalRefOf(txid: string | undefined, index: string | undefined): ProposalRef | null {
  if (!txid || !index || !txidPattern.test(txid) || !indexPattern.test(index)) return null

  return { txid, pathIndex: Number(index) }
}
