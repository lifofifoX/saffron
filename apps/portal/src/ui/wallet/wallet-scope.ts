import type { ChainTip } from '@saffron/core'
import type { EventLog } from '../../events/use-event-log'
import type { SetupEvent } from '../../events/wallet-events'
import type { BuiltWallet } from '../../setup/wallet-setup'
import type { WalletBuild } from '../use-built-wallet'
import type { SpendingState } from './use-spending'

// What every section of a wallet's page reads: its event log, its build and one read of the chain.
export type WalletScope = {
  secret: string
  walletId: string
  setup: SetupEvent
  log: EventLog
  labels: string[] // each slot's name, or '' when nobody named it
  memberSlots: number[] // the slots this account proved it holds
  build: WalletBuild
  retryBuild: () => void
  chain: SpendingState
}

// The chain's tip as the page last read it: with the wallet's coins, and until such a read lands
// with the wallet's build. A page stays open while blocks arrive, and Check again reads again, so
// what a timelock is held to is not the tip of the build for good. A read that fails takes
// nothing back: a block that passed has passed.
export function tipOf(
  { chain }: { chain: Pick<SpendingState, 'tip'> },
  wallet: { tip: ChainTip },
): ChainTip {
  return chain.tip ?? wallet.tip
}

// Descriptor key positions that this signed-in account has proven it holds.
export function ownKeyPositions(
  { log, memberSlots }: Pick<WalletScope, 'log' | 'memberSlots'>,
  wallet: Pick<BuiltWallet, 'analysis'>,
): ReadonlySet<number> {
  const ownKeys = new Set(memberSlots.flatMap((slot) => log.state.slots[slot]?.key ?? []))
  const positions = new Set<number>()

  wallet.analysis.keys.forEach((key, position) => {
    if (ownKeys.has(key.expression)) positions.add(position)
  })

  return positions
}

// Each key's name as the wallet's page writes it, by where the key stands in the built wallet's
// descriptor. The keys this account proved it holds say so.
export function keyLabelsOf(
  scope: Pick<WalletScope, 'log' | 'memberSlots'>,
  wallet: Pick<BuiltWallet, 'analysis' | 'keyNames'>,
): (position: number) => string {
  const own = ownKeyPositions(scope, wallet)

  return (position) => ownLabel(wallet.keyNames[position] ?? '', own.has(position))
}

export function ownLabel(name: string, own: boolean): string {
  return own ? `${name} (you)` : name
}
