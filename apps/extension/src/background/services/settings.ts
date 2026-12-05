import type { ChainEndpoints } from '@saffron/chain'
import { buildNetwork } from '../../config/network'
import { canTrustPortal, isOwnPortal } from '../../config/portal'
import { type AutoLock, autoLockChoices } from '../../shared/auto-lock'
import { localKeys } from '../../shared/storage-keys'
import { type Surface, surfaces } from '../../shared/surface'
import {
  type InscriptionAddresses,
  inscriptionAddressChoices,
  type Settings,
  type WalletNetwork,
} from '../../shared/wallet-types'
import { readStorage, writeStorage } from '../storage/extension-storage'

export const defaultAutoLockMinutes = 15 satisfies AutoLock

const defaultSettings: Omit<Settings, 'network'> = {
  autoLockMinutes: defaultAutoLockMinutes,
  toolbarOpens: 'popup',
  endpoints: {},
  trustedPortals: [],
  defaultPortal: null,
  collections: true,
  inscriptionAddresses: 'primary',
}
const switchedOffListeners = new Set<() => void>()

export function settingsFromStored(stored: Partial<Settings> | null | undefined): Settings {
  return withBuildPortals({ ...defaultSettings, ...stored, network: buildNetwork() })
}

// The network is the build's, whatever an earlier build stored as one.
export async function loadSettings(): Promise<Settings> {
  return settingsFromStored(await readStorage<Partial<Settings>>('local', localKeys.settings))
}

// A portal only another build may trust, such as a local one a development build trusted, is
// dropped. So is this build's own, which an earlier build kept once the user signed in there.
function withBuildPortals(settings: Settings): Settings {
  const trustedPortals = settings.trustedPortals.filter(
    (portal) => canTrustPortal(portal) && !isOwnPortal(portal),
  )
  const { defaultPortal } = settings

  return {
    ...settings,
    trustedPortals,
    defaultPortal: defaultPortal && trustedPortals.includes(defaultPortal) ? defaultPortal : null,
  }
}

export async function setAutoLockMinutes(minutes: AutoLock): Promise<void> {
  if (!autoLockChoices.some((choice) => choice === minutes)) {
    throw new Error('Choose one of the offered auto-lock times')
  }

  const current = await loadSettings()

  if (current.autoLockMinutes === minutes) return

  await writeStorage('local', localKeys.settings, { ...current, autoLockMinutes: minutes })
}

export async function setToolbarOpens(surface: Surface): Promise<void> {
  if (!surfaces.includes(surface)) throw new Error('Choose the popup or the side panel')

  const current = await loadSettings()

  if (current.toolbarOpens === surface) return

  await writeStorage('local', localKeys.settings, { ...current, toolbarOpens: surface })
}

// A read of the collections API under way as they are switched off asks nothing more.
export function onCollectionsSwitchedOff(listener: () => void): void {
  switchedOffListeners.add(listener)
}

export async function setCollections(enabled: boolean): Promise<void> {
  const current = await loadSettings()

  if (current.collections !== enabled) {
    await writeStorage('local', localKeys.settings, { ...current, collections: enabled })
  }

  if (!enabled) for (const listener of switchedOffListeners) listener()
}

export async function setInscriptionAddresses(addresses: InscriptionAddresses): Promise<void> {
  if (!inscriptionAddressChoices.includes(addresses)) {
    throw new Error('Choose the primary address or all addresses')
  }

  const current = await loadSettings()

  if (current.inscriptionAddresses === addresses) return

  await writeStorage('local', localKeys.settings, { ...current, inscriptionAddresses: addresses })
}

export async function saveEndpoints(
  network: WalletNetwork,
  endpoints: ChainEndpoints | null,
): Promise<void> {
  const settings = await loadSettings()
  const { [network]: _replaced, ...others } = settings.endpoints

  await writeStorage('local', localKeys.settings, {
    ...settings,
    endpoints: endpoints ? { ...others, [network]: endpoints } : others,
  })
}

export async function changeSettings(change: (settings: Settings) => Settings): Promise<void> {
  const current = await loadSettings()
  const next = change(current)

  if (next === current) return

  await writeStorage('local', localKeys.settings, next)
}
