import { mapWithConcurrency, requestConcurrency } from '@saffron/chain'
import { sessionKeys } from '../../shared/storage-keys'
import type { WalletNetwork } from '../../shared/wallet-types'
import { readStorage, updateSession } from '../storage/extension-storage'

export type SpendScope = { walletId: string; network: WalletNetwork }

type PendingSpend = SpendScope & { outpoint: string; txid: string; broadcastAt: number }

const pendingLifetimeMilliseconds = 30 * 60_000
// Right after a broadcast, one of several servers behind Esplora's name may not have heard of it
// yet, which looks just like a broadcast someone else replaced.
export const replacedAfterMilliseconds = 2 * 60_000

// Coins a broadcast spent stay hidden for a while, in case Esplora still lists
// them, so a new send can't pick them again.
export async function recordPendingSpends(
  scope: SpendScope,
  txid: string,
  outpoints: string[],
): Promise<void> {
  const broadcastAt = Date.now()

  await updateSession<PendingSpend[]>(sessionKeys.pendingSpends, (current) => [
    ...(current ?? []).filter(isRecent),
    ...outpoints.map((outpoint) => ({ ...scope, outpoint, txid, broadcastAt })),
  ])
}

export async function pendingOutpoints(scope: SpendScope): Promise<ReadonlySet<string>> {
  return new Set((await pendingSpenders(scope)).keys())
}

// A broadcast someone else's transaction replaced gave its coins back: Esplora lists them again
// and no longer knows the broadcast. Only a broadcast whose coins Esplora lists is asked about, and
// only once it is old enough for every server behind Esplora to have heard of it. Releasing drops
// every record of that broadcast, and the earlier ones of the coins it gives back.
export async function releaseReplacedSpends(
  scope: SpendScope,
  listed: ReadonlySet<string>,
  isKnown: (txid: string) => Promise<boolean>,
): Promise<ReadonlySet<string>> {
  const byOutpoint = await pendingSpenders(scope)
  const spenders = [...byOutpoint.values()]
  const asked = [
    ...new Set(
      spenders
        .filter((spend) => listed.has(spend.outpoint) && isSettled(spend))
        .map((spend) => spend.txid),
    ),
  ]

  if (asked.length === 0) return new Set(byOutpoint.keys())

  const known = await mapWithConcurrency(asked, requestConcurrency, isKnown)
  const replaced = new Set(asked.filter((_, position) => !known[position]))

  if (replaced.size === 0) return pendingOutpoints(scope)

  const released = new Set(
    spenders.filter((spend) => replaced.has(spend.txid)).map((spend) => spend.outpoint),
  )
  // A broadcast recorded while Esplora was asked is too new to be settled, so it stays.
  const isReleased = (spend: PendingSpend) =>
    inScope(spend, scope) &&
    isSettled(spend) &&
    (replaced.has(spend.txid) || released.has(spend.outpoint))
  let remaining = new Set<string>()

  await updateSession<PendingSpend[]>(sessionKeys.pendingSpends, (current) => {
    const kept = (current ?? []).filter((spend) => !isReleased(spend))

    remaining = new Set(
      kept
        .filter((spend) => inScope(spend, scope) && isRecent(spend))
        .map((spend) => spend.outpoint),
    )

    return kept
  })

  return remaining
}

// Whether a broadcast other than this transaction (any, for one not yet broadcast), and other than
// the ones it is known to replace, spent any of these coins. Two spends of one coin would both go
// out, and the one paying more would replace the other.
export async function spentElsewhere(
  scope: SpendScope,
  outpoints: readonly string[],
  txid: string | null = null,
  ...replaced: string[]
): Promise<boolean> {
  const spenders = await pendingSpenders(scope)
  const expected = new Set([txid, ...replaced])

  return outpoints.some((outpoint) => {
    const spender = spenders.get(outpoint)

    return spender !== undefined && !expected.has(spender.txid)
  })
}

// The newest record of each pending coin, which names the transaction that spent it.
async function pendingSpenders(scope: SpendScope): Promise<ReadonlyMap<string, PendingSpend>> {
  const spends = (await readPendingSpends()).filter(
    (spend) => inScope(spend, scope) && isRecent(spend),
  )

  return new Map(spends.map((spend) => [spend.outpoint, spend]))
}

function inScope(spend: PendingSpend, scope: SpendScope): boolean {
  return spend.walletId === scope.walletId && spend.network === scope.network
}

function isRecent(spend: PendingSpend): boolean {
  return Date.now() - spend.broadcastAt < pendingLifetimeMilliseconds
}

function isSettled(spend: PendingSpend): boolean {
  return Date.now() - spend.broadcastAt > replacedAfterMilliseconds
}

async function readPendingSpends(): Promise<PendingSpend[]> {
  return (await readStorage<PendingSpend[]>('session', sessionKeys.pendingSpends)) ?? []
}
