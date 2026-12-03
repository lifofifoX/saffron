import type { SummaryState } from './use-wallet-summaries'

type Named = { secret: string; name: string }

// A wallet with a proposal that waits on a signature from one of the account's keys.
export function awaitsSignature(state: SummaryState | undefined): boolean {
  return state?.kind === 'read' && state.summary.kind === 'read' && state.summary.waitingOnYou > 0
}

// One the account can act on now: sign, or broadcast what is signed.
export function awaitsAction(state: SummaryState | undefined): boolean {
  if (state?.kind !== 'read' || state.summary.kind !== 'read') return false

  return state.summary.waitingOnYou > 0 || state.summary.ready > 0
}

// The wallets the account can act on, then the rest, each by name: the order of the start page's
// list and of the bar's menu.
export function walletsInOrder<Wallet extends Named>(
  wallets: readonly Wallet[],
  summaries: ReadonlyMap<string, SummaryState>,
): { first: Wallet[]; rest: Wallet[] } {
  const byName = [...wallets].sort((one, other) =>
    one.name.localeCompare(other.name, 'en', { sensitivity: 'base', numeric: true }),
  )

  return {
    first: byName.filter((wallet) => awaitsAction(summaries.get(wallet.secret))),
    rest: byName.filter((wallet) => !awaitsAction(summaries.get(wallet.secret))),
  }
}

// Whether a wallet's name has what was typed to find it, whatever its case.
export function matchesName(name: string, typed: string): boolean {
  return name.toLowerCase().includes(typed.trim().toLowerCase())
}
