import { computed, effect, signal } from '@preact/signals'
import { type ActivityList, activityPageSize } from '../../shared/wallet-types'
import { activeSyncTarget, errorMessage, perform, snapshot } from './app'

type Target = { target: string }

// The wallet's transactions as far back as Load more last read them, for the wallet on screen.
// The page keeps them only while it shows that wallet unlocked.
const older = signal<(ActivityList & Target) | null>(null)
// The wallets a read is under way for, so one wallet's doesn't hold up Load more on another.
const loading = signal<ReadonlySet<string>>(new Set())
const failure = signal<(Target & { message: string }) | null>(null)

effect(() => {
  const shown = snapshot.value === null ? null : activeSyncTarget.value

  if (older.peek()?.target !== shown) older.value = null
  if (failure.peek()?.target !== shown) failure.value = null
})

const emptyActivity: ActivityList = { activity: [], more: false }

// What Activity lists: the last sync's transactions, then the older ones read that the sync doesn't
// list. The sync's are the newer word on its own, so a pending one only the older read lists has
// been replaced or dropped, and is left out.
export const listedActivity = computed<ActivityList>(() => {
  const current = snapshot.value
  const loaded = older.value

  if (!current) return emptyActivity
  if (loaded?.target !== activeSyncTarget.value) {
    return { activity: current.activity, more: current.moreActivity }
  }

  const synced = new Set(current.activity.map(({ txid }) => txid))
  const rest = loaded.activity.filter(
    ({ txid, confirmations }) => confirmations > 0 && !synced.has(txid),
  )

  return { activity: [...current.activity, ...rest], more: loaded.more }
})

export const activityLoading = computed(() => {
  const target = activeSyncTarget.value

  return target !== null && loading.value.has(target)
})

export const activityError = computed(() =>
  failure.value?.target === activeSyncTarget.value ? failure.value.message : null,
)

// Reads a page more of the wallet's history, however far back the list has got.
export async function loadMoreActivity(): Promise<void> {
  const target = activeSyncTarget.value

  if (target === null || loading.value.has(target)) return

  loading.value = new Set([...loading.value, target])
  failure.value = null

  try {
    const list = await perform('wallet.activity', {
      count: listedActivity.value.activity.length + activityPageSize,
    })

    if (activeSyncTarget.value === target && snapshot.value) older.value = { ...list, target }
  } catch (error) {
    if (activeSyncTarget.value === target) failure.value = { target, message: errorMessage(error) }
  } finally {
    loading.value = new Set([...loading.value].filter((other) => other !== target))
  }
}
