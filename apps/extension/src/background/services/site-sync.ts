import { ChainError } from '@saffron/chain'
import type { WalletNetwork } from '../../shared/wallet-types'
import type { WalletRecord } from '../state/wallet-state'
import { LockedError } from './session'
import { otherWalletMessage, recentSyncResult, type SyncResult } from './sync'

// A read of the chain that failed, which a site hears as -1003.
export class ChainReadError extends ChainError {}

export function rethrowAsChainRead(error: unknown): never {
  throw new ChainReadError(error instanceof Error ? error.message : String(error))
}

// A read that failed, a request the server refused or never answered, or an answer Saffron
// wouldn't take, wrapped by a site's read or not.
export function isChainFailure(error: unknown): error is ChainError {
  return error instanceof ChainError
}

// The read a site's request is reviewed against: the site's wallet's, at most this old. A sync
// that fails failed on the chain, unless Saffron locked meanwhile.
export async function siteSync(
  record: WalletRecord,
  network: WalletNetwork,
  maximumAgeMilliseconds: number,
): Promise<SyncResult> {
  const sync = await recentSyncResult(maximumAgeMilliseconds).catch((error: unknown) => {
    if (error instanceof LockedError) throw error

    return rethrowAsChainRead(error)
  })

  if (sync.walletId !== record.id || sync.network !== network) throw new Error(otherWalletMessage)

  return sync
}
