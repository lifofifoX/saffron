import { isCount } from '@saffron/core'
import { sessionKeys } from '../../shared/storage-keys'
import type { SeedScanChain } from '../../shared/wallet-types'
import { LockedError, watchForLock } from '../services/session'
import { readStorage, removeStorage, updateSession } from '../storage/extension-storage'

export type ScanCursor = Partial<Record<SeedScanChain, number>>
type StoredAddressScans = Record<string, ScanCursor>

const scanChains: readonly SeedScanChain[] = ['receive', 'change', 'ordinals']

export async function readAddressScanCursor(key: string): Promise<ScanCursor> {
  const stored = await readStorage<StoredAddressScans>('session', sessionKeys.addressScans)
  const entry = stored?.[key]

  if (!entry || typeof entry !== 'object') return {}

  const cursor: ScanCursor = {}

  for (const chain of scanChains) {
    const value = entry[chain]

    if (isCount(value)) cursor[chain] = value
  }

  return cursor
}

export async function saveAddressScanCursor(
  key: string,
  advance: ScanCursor,
  lockedSince: () => boolean,
  requireCurrent: () => void,
): Promise<void> {
  await updateSession<StoredAddressScans>(sessionKeys.addressScans, (current) => {
    requireCurrent()

    const existing = current?.[key] ?? {}
    const merged: ScanCursor = { ...existing }
    let changed = false

    for (const chain of scanChains) {
      const target = advance[chain]
      const prior = isCount(existing[chain]) ? existing[chain] : -1

      if (target !== undefined && target > prior) {
        merged[chain] = target
        changed = true
      }
    }

    if (!changed && current) return current

    return { ...current, [key]: merged }
  })

  if (lockedSince()) {
    await removeStorage('session', sessionKeys.addressScans)
    throw new LockedError()
  }
}

export async function forgetAddressScans(walletId: string): Promise<void> {
  const lockedSince = watchForLock()
  const prefix = `${walletId}:`

  await updateSession<StoredAddressScans | null>(sessionKeys.addressScans, (current) => {
    if (!current) return current

    const entries = Object.entries(current).filter(([key]) => !key.startsWith(prefix))

    if (entries.length === Object.keys(current).length) return current

    return Object.fromEntries(entries)
  })

  if (lockedSince()) await removeStorage('session', sessionKeys.addressScans)
}
