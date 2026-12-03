import { h } from 'preact'
import { afterEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { IdentityProof } from '../src/shared/wallet-types'
import { RecoveryPhraseScreen } from '../src/ui/pages/popup/wallets/recovery-phrase-screen'
import { appState } from '../src/ui/stores/app'
import { inputEvent, screen, serve, settle, show, submitEvent, walletState } from './popup-render'

const mnemonic =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

function words(): string[] {
  return [...screen().querySelectorAll('[data-testid="mnemonic-word"]')].map(
    (word) => word.textContent ?? '',
  )
}

async function submitPassword(password: string): Promise<void> {
  const input = screen().querySelector('input[type="password"]')

  if (!(input instanceof window.HTMLInputElement)) throw new Error('No password field')

  input.value = password
  input.dispatchEvent(inputEvent())
  await settle()
  screen().querySelector('form')?.dispatchEvent(submitEvent())
  await settle()
}

function showPhrase(hasPassphrase: boolean) {
  fakeBrowser.reset()
  appState.value = walletState()
  serve((request) => {
    const { proof } = request.payload as { proof: IdentityProof }

    return 'password' in proof && proof.password === 'right password'
      ? { ok: true, result: { mnemonic, hasPassphrase } }
      : { ok: false, error: 'Incorrect password' }
  })

  return show(h(RecoveryPhraseScreen, { walletId: 'first' }))
}

describe('the recovery phrase of a seed wallet', () => {
  afterEach(async () => {
    await show(null)
  })

  it('shows the words only once the password is given again', async () => {
    await showPhrase(false)

    expect(words()).toEqual([])

    await submitPassword('wrong password')

    expect(words()).toEqual([])
    expect(screen().textContent).toContain('Incorrect password')

    await submitPassword('right password')

    expect(words()).toEqual(mnemonic.split(' '))
    expect(screen().textContent).not.toContain('passphrase')
  })

  it('says restoring also needs the passphrase', async () => {
    await showPhrase(true)
    await submitPassword('right password')

    expect(screen().textContent).toContain('also needs its passphrase')
  })
})
