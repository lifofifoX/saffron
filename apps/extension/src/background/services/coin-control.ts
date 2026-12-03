import { maximumCoinLabelLength } from '../../shared/coin-labels'
import { updateWalletState } from '../state/state-store'
import { type AccountState, accountStateFor, accountStateKey } from '../state/wallet-state'
import { cancelSend } from './send'
import { loadSettings } from './settings'
import { askSiteAgain } from './site-window'
import { StaleReviewError } from './stale-review'
import { invalidateSync, syncActiveWallet } from './sync'
import { requireActiveWallet } from './wallets'

const outpointPattern = /^[0-9a-f]{64}:\d+$/

export const longLabelMessage = `A label can have at most ${maximumCoinLabelLength} characters.`
export const lockedMeanwhileProblem = 'A coin this spends was locked meanwhile.'
export const lockedMeanwhileMessage = `${lockedMeanwhileProblem} ${askSiteAgain}`

// A coin the user locked after a window showed it stays out of what that window signs.
export function requireUnlockedCoins(accountState: AccountState, outpoints: readonly string[]) {
  if (spendsLockedCoin(accountState, outpoints)) throw new StaleReviewError(lockedMeanwhileMessage)
}

export function spendsLockedCoin(
  accountState: AccountState,
  outpoints: readonly string[],
): boolean {
  const locked = new Set(accountState.lockedOutpoints)

  return outpoints.some((outpoint) => locked.has(outpoint))
}

export async function setOutpointLocked(outpoint: string, locked: boolean): Promise<void> {
  await updateActiveAccount(outpoint, (accountState) => {
    const others = accountState.lockedOutpoints.filter((existing) => existing !== outpoint)

    return { ...accountState, lockedOutpoints: locked ? [...others, outpoint] : others }
  })

  // A review built before the change could spend a coin the user just locked.
  // The lock is saved either way, and a failing sync shows its own error.
  await cancelSend()
  invalidateSync()
  syncActiveWallet().catch(() => undefined)
}

// An empty label removes it. Labels change no send, so nothing is synced again.
export async function setOutpointLabel(outpoint: string, label: string): Promise<void> {
  const trimmed = label.trim()

  if (trimmed.length > maximumCoinLabelLength) throw new Error(longLabelMessage)

  await updateActiveAccount(outpoint, (accountState) => {
    const others = Object.fromEntries(
      Object.entries(accountState.coinLabels).filter(([labelled]) => labelled !== outpoint),
    )

    return {
      ...accountState,
      coinLabels: trimmed === '' ? others : { ...others, [outpoint]: trimmed },
    }
  })
}

async function updateActiveAccount(
  outpoint: string,
  change: (accountState: AccountState) => AccountState,
): Promise<void> {
  if (!outpointPattern.test(outpoint)) throw new Error('Invalid outpoint')

  const record = await requireActiveWallet()
  const { network } = await loadSettings()

  await updateWalletState((state) => {
    state.accountStates[accountStateKey(record.id, network)] = change(
      accountStateFor(state, record.id, network),
    )

    return { state, result: undefined }
  })
}
