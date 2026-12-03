import type { WalletAnalysis } from '@saffron/miniscript'
import { foldProposals, type Proposal } from '../src/events/proposals'
import {
  foldEvents,
  type PostedEvent,
  type WalletEvent,
  type WalletState,
} from '../src/events/wallet-events'

// Wallets in tests where one member, who proved a key, posts everything.
export const memberAuthor = 'MMMMMMMMMMMMMMMMMMMMMM'
export const testWalletId = 'RRRRRRRRRRRRRRRRRRRRRR'
export const testPortal = 'https://portal.test'
// The wallet as member statements name it.
export const statementWallet = { portal: testPortal, walletId: testWalletId }

export function posted(events: readonly WalletEvent[], author = memberAuthor): PostedEvent[] {
  return events.map((event) => ({ author, event }))
}

export function foldWallet(events: readonly WalletEvent[]): WalletState {
  return foldEvents(posted(events), statementWallet)
}

export function foldAsMember(
  events: readonly WalletEvent[],
  analysis: Pick<WalletAnalysis, 'paths'>,
): Proposal[] {
  return foldProposals(posted(events), analysis, { members: new Map([[memberAuthor, [0]]]) })
}
