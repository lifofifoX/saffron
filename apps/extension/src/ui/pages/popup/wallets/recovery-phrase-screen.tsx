import { Button, Notice, TextInput } from '@saffron/ui'
import { useEffect, useState } from 'preact/hooks'
import type { IdentityProof, RecoveryPhrase } from '../../../../shared/wallet-types'
import { CopyPhraseButton, MnemonicWords, PhraseWarning } from '../../../components/recovery-phrase'
import { Screen } from '../../../components/screen'
import { evaluatePasskey, passkeysSupported } from '../../../passkeys/webauthn'
import { appState, errorMessage, perform } from '../../../stores/app'
import { goBack } from '../../../stores/navigation'

// The words of a seed wallet that's already set up, shown once the password or a passkey is given
// again.
export function RecoveryPhraseScreen({ walletId }: { walletId: string }) {
  const [password, setPassword] = useState('')
  const [checking, setChecking] = useState<'password' | 'passkey' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [phrase, setPhrase] = useState<RecoveryPhrase | null>(null)
  const vault = appState.value?.vault
  const wallet = appState.value?.wallets.find((summary) => summary.id === walletId)
  const passkeys = vault?.passkeys ?? []
  const canUsePasskey = passkeys.length > 0 && passkeysSupported()

  // Like the unlock screen, it asks for a passkey at once; a dismissed prompt leaves the buttons.
  useEffect(() => {
    if (canUsePasskey && document.hasFocus()) confirmWithPasskey(false)
  }, [])

  async function reveal(
    method: 'password' | 'passkey',
    proof: () => Promise<IdentityProof>,
    showsError = true,
  ) {
    setChecking(method)
    setError(null)

    try {
      setPhrase(await perform('wallet.recoveryPhrase', { walletId, proof: await proof() }))
      setPassword('')
    } catch (caught) {
      if (showsError) setError(errorMessage(caught))
    } finally {
      setChecking(null)
    }
  }

  function confirmWithPassword(event: Event) {
    event.preventDefault()
    reveal('password', async () => ({ password }))
  }

  function confirmWithPasskey(showsError = true) {
    reveal('passkey', () => evaluatePasskey(passkeys), showsError)
  }

  if (!vault || !wallet) return null

  function leave() {
    setPassword('')
    setPhrase(null)
    goBack()
  }

  if (phrase) {
    const words = phrase.mnemonic.split(' ')

    return (
      <Screen
        title="Recovery phrase"
        onBack={leave}
        error={error}
        footer={
          <Button fullWidth onClick={leave}>
            Done
          </Button>
        }
      >
        <p class="text-sm text-content-muted">
          {wallet.name}'s {words.length} words, in order.
        </p>
        <MnemonicWords words={words} />
        <div>
          <CopyPhraseButton words={words} onError={setError} />
        </div>
        <PhraseWarning />
        {phrase.hasPassphrase && (
          <p class="text-sm text-content-muted">
            Restoring it also needs its passphrase, which Saffron doesn't show.
          </p>
        )}
      </Screen>
    )
  }

  return (
    <Screen title="Recovery phrase">
      <form class="flex flex-col gap-4" onSubmit={confirmWithPassword}>
        <p class="text-sm text-content-muted">Confirm it's you to see {wallet.name}'s words.</p>
        {vault.hasPassword && (
          <TextInput
            label="Password"
            type="password"
            value={password}
            autoFocus
            onValueChange={setPassword}
          />
        )}
        <div class="flex flex-wrap gap-2">
          {vault.hasPassword && (
            <Button
              type="submit"
              loading={checking === 'password'}
              disabled={password === '' || checking !== null}
            >
              Show phrase
            </Button>
          )}
          {canUsePasskey && (
            <Button
              variant={vault.hasPassword ? 'secondary' : 'primary'}
              loading={checking === 'passkey'}
              disabled={checking !== null}
              onClick={() => confirmWithPasskey()}
            >
              Use passkey
            </Button>
          )}
        </div>
        {error && <Notice>{error}</Notice>}
      </form>
    </Screen>
  )
}
