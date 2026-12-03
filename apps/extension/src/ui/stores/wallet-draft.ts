import { effect, signal } from '@preact/signals'
import type { ScriptType } from '@saffron/core'
import type { LedgerWalletKeys, PasskeyEnrollmentRequest } from '../../shared/wallet-types'
import { appState, perform, refreshAppState } from './app'
import { onboardingScreens, resetTo, screenStack, type WalletSource } from './navigation'

export type WalletDraft = {
  source: WalletSource
  name: string
  mnemonic: string
  passphrase: string
  privateKey: string
  scriptType: ScriptType | null
  ledger: LedgerWalletKeys | null
}

export const walletDraft = signal<WalletDraft | null>(null)

export function startDraft(source: WalletSource, values: Partial<WalletDraft> = {}): void {
  walletDraft.value = {
    source,
    name: '',
    mnemonic: '',
    passphrase: '',
    privateKey: '',
    scriptType: null,
    ledger: null,
    ...values,
  }
}

export function updateDraft(values: Partial<WalletDraft>): void {
  if (!walletDraft.value) return

  walletDraft.value = { ...walletDraft.value, ...values }
}

export function clearDraft(): void {
  walletDraft.value = null
}

// A phrase or key typed in onboarding goes as soon as no onboarding screen is left to use it.
export function watchWalletDraft(): () => void {
  return effect(() => {
    if (!screenStack.value.some((screen) => onboardingScreens.has(screen.name))) clearDraft()
  })
}

export function needsPassword(): boolean {
  return !appState.value?.vault.exists
}

export type VaultUnlockMethod = { password: string } | { passkey: PasskeyEnrollmentRequest }

export async function finishDraft(unlockMethod: VaultUnlockMethod | null): Promise<void> {
  const draft = walletDraft.value

  if (!draft) throw new Error('Start again from the beginning')
  if (unlockMethod && needsPassword()) {
    if ('password' in unlockMethod) await perform('vault.create', unlockMethod)
    else await perform('vault.createWithPasskey', unlockMethod.passkey)

    await refreshAppState()
  }

  if (draft.source === 'import-private-key') {
    await perform('wallet.addPrivateKey', {
      name: draft.name,
      privateKey: draft.privateKey,
      scriptType: draft.scriptType,
    })
  } else if (draft.source === 'ledger') {
    if (!draft.ledger) throw new Error('Connect the Ledger first')

    await perform('wallet.addLedger', { name: draft.name, ...draft.ledger })
  } else {
    await perform('wallet.addMnemonic', {
      name: draft.name,
      mnemonic: draft.mnemonic,
      passphrase: draft.passphrase,
    })
  }

  clearDraft()
  await refreshAppState()
  resetTo({ name: 'home' })
}
