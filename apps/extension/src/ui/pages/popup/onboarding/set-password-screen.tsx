import { Button, TextInput } from '@saffron/ui'
import { minimumPasswordLength, validatePassword } from '@saffron/vault/rules'
import { useState } from 'preact/hooks'
import { Screen } from '../../../components/screen'
import { usePasskeyInsteadLabel } from '../../../passkeys/labels'
import { enrollPasskey, passkeysSupported } from '../../../passkeys/webauthn'
import { errorMessage } from '../../../stores/app'
import { finishDraft } from '../../../stores/wallet-draft'

export function SetPasswordScreen() {
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [enrolling, setEnrolling] = useState(false)
  const tooShort = validatePassword(password) !== null
  const mismatch = confirmation !== '' && confirmation !== password

  async function save(event: Event) {
    event.preventDefault()

    if (tooShort || mismatch || confirmation === '') return

    setSaving(true)
    setError(null)

    try {
      await finishDraft({ password })
    } catch (caught) {
      setError(errorMessage(caught))
      setSaving(false)
    }
  }

  async function usePasskey() {
    setEnrolling(true)
    setError(null)

    try {
      await finishDraft({ passkey: await enrollPasskey() })
    } catch (caught) {
      setError(errorMessage(caught))
      setEnrolling(false)
    }
  }

  return (
    <form class="h-full" onSubmit={save}>
      <Screen
        title="Set a password"
        error={error}
        footer={
          <div class="flex flex-col gap-2">
            <Button
              type="submit"
              fullWidth
              loading={saving}
              disabled={tooShort || mismatch || confirmation === '' || enrolling}
            >
              Create wallet
            </Button>
            {passkeysSupported() && (
              <Button
                variant="ghost"
                fullWidth
                loading={enrolling}
                disabled={saving}
                onClick={usePasskey}
              >
                {usePasskeyInsteadLabel()}
              </Button>
            )}
          </div>
        }
      >
        <p class="text-sm text-content-muted">
          Unlocks Saffron on this device. Only your recovery phrase restores the wallet.
        </p>
        <TextInput
          label="Password"
          type="password"
          value={password}
          autoFocus
          hint={`At least ${minimumPasswordLength} characters`}
          onValueChange={setPassword}
        />
        <TextInput
          label="Confirm password"
          type="password"
          value={confirmation}
          error={mismatch ? 'The passwords don’t match' : null}
          onValueChange={setConfirmation}
        />
      </Screen>
    </form>
  )
}
