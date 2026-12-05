import { effect } from '@preact/signals'
import { browser } from 'wxt/browser'
import { sessionKeys } from '../../shared/storage-keys'
import type { WalletNetwork } from '../../shared/wallet-types'
import {
  activeNetwork,
  activeWalletId,
  appState,
  currentSessionEpoch,
  isVaultUnlocked,
  onSessionInvalidated,
} from './app'
import { takeAskedPopupMemory } from './early-state'
import { restoreStack, type Screen, screenStack, sendScreens } from './navigation'
import { draftsFor, type SendDraft, sendDrafts } from './send-draft'
import { type ServerDraft, serverDraft } from './server-draft'

type PopupMemory = {
  walletId: string
  network: WalletNetwork
  stack: Screen[]
  drafts: Record<string, SendDraft>
  servers: ServerDraft | null
}

// Onboarding screens hold a new recovery phrase in memory only, and a sent one ends the send, so a
// stack with either isn't kept.
const keptScreens = new Set<Screen['name']>([
  'home',
  'receive',
  'send',
  'refresh',
  'send-inscription',
  'bump',
  'consolidate',
  'review',
  'inscription',
  'collection',
  'wallets',
  'address-book',
  'add-miniscript',
  'settings',
])

// The popup closes as soon as the user clicks a page, say to copy an address, and while Chrome
// asks for access to a new server. With a send under way, or servers typed in Settings but not
// saved, it opens again on the same screens and fields; otherwise on Home. Session storage, which
// a lock clears, keeps them.
export async function restorePopupMemory(): Promise<void> {
  const pending = takeAskedPopupMemory()
  const startedSession = currentSessionEpoch()
  const state = appState.value

  if (!state?.vault.unlocked || !state.activeWalletId) {
    pending?.catch(() => undefined)
    return
  }

  const read = pending ?? browser.storage.session.get(sessionKeys.popupMemory)
  let stopInvalidation = () => {}
  const invalidated = new Promise<null>((resolve) => {
    stopInvalidation = onSessionInvalidated(() => resolve(null))
  })

  read.catch(() => undefined)

  let stored: Record<string, unknown> | null

  try {
    stored = await Promise.race([read, invalidated])
  } catch (error) {
    if (startedSession !== currentSessionEpoch()) return
    throw error
  } finally {
    stopInvalidation()
  }

  if (!stored) return

  const current = appState.value

  if (
    startedSession !== currentSessionEpoch() ||
    !current?.vault.unlocked ||
    current.activeWalletId !== state.activeWalletId ||
    current.settings.network !== state.settings.network
  ) {
    return
  }

  const memory = stored[sessionKeys.popupMemory] as PopupMemory | undefined

  if (memory?.walletId !== current.activeWalletId || memory.network !== current.settings.network) {
    return
  }

  restoreStack(memory.stack)
  sendDrafts.value = memory.drafts
  serverDraft.value = memory.servers
}

export function watchPopupMemory(): () => void {
  let hasStoredMemory = true
  let lastSerialized: string | null = null

  return effect(() => {
    const unlocked = isVaultUnlocked.value
    const walletId = activeWalletId.value
    const network = activeNetwork.value
    const stack = screenStack.value
    const drafts = draftsFor(stack)
    const servers = serverDraft.value
    const inSettings = stack.some((screen) => screen.name === 'settings')

    if (!unlocked || !walletId || !network) return

    const underWay =
      stack.some(
        (screen) =>
          sendScreens.has(screen.name) || (screen.name === 'address-book' && screen.contactDraft),
      ) ||
      (servers !== null && inSettings)

    if (!underWay || !stack.every((screen) => keptScreens.has(screen.name))) {
      if (hasStoredMemory) {
        hasStoredMemory = false
        lastSerialized = null
        browser.storage.session.remove(sessionKeys.popupMemory)
      }
      return
    }

    const memory: PopupMemory = {
      walletId,
      network,
      stack: [...stack],
      drafts,
      servers,
    }
    const serialized = JSON.stringify(memory)

    if (serialized === lastSerialized) return

    hasStoredMemory = true
    lastSerialized = serialized
    browser.storage.session.set({ [sessionKeys.popupMemory]: memory })
  })
}
