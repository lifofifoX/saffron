import { Button, Notice, TextInput } from '@saffron/ui'
import { minimumPasswordLength, validatePassword } from '@saffron/vault/rules'
import { useState } from 'preact/hooks'
import type { IdentityProof, VaultStatus } from '../../../shared/wallet-types'
import { Sheet } from '../../components/sheet'
import { addPasskeySheetTitle } from '../../passkeys/labels'
import { enrollPasskey, evaluatePasskey, passkeysSupported } from '../../passkeys/webauthn'
import { errorMessage, perform, refreshAppState } from '../../stores/app'

export type UnlockMethodChange =
  | { kind: 'add' }
  | { kind: 'set-password' }
  | { kind: 'remove-password' }
  | { kind: 'remove-passkey'; credentialId: string; label: string }

type UnlockMethodSheetProps = {
  change: UnlockMethodChange | null
  vault: VaultStatus
  onClose: () => void
}

type Wording = { title: string; text: string; withPasskey: string; action: string }

function wordingOf(change: UnlockMethodChange | null, vault: VaultStatus): Wording {
  if (change?.kind === 'set-password') {
    return vault.hasPassword
      ? {
          title: 'Change password',
          text: "Confirm it's you first.",
          withPasskey: 'Confirm with a passkey.',
          action: 'Save',
        }
      : {
          title: 'Set a password',
          text: 'Unlocks Saffron on this device.',
          withPasskey: 'Confirm with a passkey to save it.',
          action: 'Save',
        }
  }

  if (change?.kind === 'remove-password') {
    return {
      title: 'Remove the password?',
      text: 'Only your passkeys will unlock Saffron.',
      withPasskey: 'Confirm with one.',
      action: 'Remove',
    }
  }

  if (change?.kind === 'remove-passkey') {
    return {
      title: `Remove ${change.label}?`,
      text: 'It will no longer unlock Saffron.',
      withPasskey: 'Confirm with another passkey.',
      action: 'Remove',
    }
  }

  return {
    title: addPasskeySheetTitle(vault.passkeys.length > 0),
    text: "Confirm it's you first.",
    withPasskey: 'Use a passkey you already have.',
    action: 'Continue',
  }
}

// Changing how Saffron unlocks asks for the password or a passkey again, and a removal for one
// that stays, so an unlocked Saffron left open can't be given someone else's password or passkey.
export function UnlockMethodSheet({ change, vault, onClose }: UnlockMethodSheetProps) {
  return (
    <Sheet open={change !== null} title={wordingOf(change, vault).title} onClose={onClose}>
      {change && <ChangeForm change={change} vault={vault} onClose={onClose} />}
    </Sheet>
  )
}

type ChangeFormProps = { change: UnlockMethodChange; vault: VaultStatus; onClose: () => void }

// Mounted with the sheet, so each change starts with empty fields and no error.
function ChangeForm({ change, vault, onClose }: ChangeFormProps) {
  const [password, setPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [working, setWorking] = useState<'password' | 'passkey' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const wording = wordingOf(change, vault)
  const settingPassword = change.kind === 'set-password'
  const removed = change.kind === 'remove-passkey' ? change.credentialId : null
  const passkeys = passkeysSupported()
    ? vault.passkeys.filter((passkey) => passkey.credentialId !== removed)
    : []
  const takesPassword = vault.hasPassword && change.kind !== 'remove-password'
  const takesPasskey = passkeys.length > 0
  const tooShort = validatePassword(newPassword) !== null
  const mismatch = confirmation !== '' && confirmation !== newPassword
  const newPasswordReady = !settingPassword || (!tooShort && !mismatch && confirmation !== '')
  const submitDisabled =
    working !== null || !newPasswordReady || (takesPassword ? password === '' : !takesPasskey)

  async function apply(proof: IdentityProof) {
    if (change.kind === 'set-password') {
      await perform('vault.setPassword', { password: newPassword, proof })
      return
    }

    if (change.kind === 'remove-password') {
      await perform('vault.removePassword', { proof })
      return
    }

    if (change.kind === 'remove-passkey') {
      await perform('vault.removePasskey', { credentialId: change.credentialId, proof })
      return
    }

    // Checked before the authenticator makes a passkey, so a wrong password leaves none behind.
    await perform('vault.confirmIdentity', { proof })

    const passkey = await enrollPasskey()

    await perform('vault.addPasskey', { passkey, proof })
  }

  async function confirm(method: 'password' | 'passkey') {
    if (working !== null || !newPasswordReady) return
    if (method === 'password' && password === '') return
    if (method === 'passkey' && !takesPasskey) return

    setWorking(method)
    setError(null)

    try {
      await apply(method === 'password' ? { password } : await evaluatePasskey(passkeys))
      await refreshAppState()
      onClose()
    } catch (caught) {
      setError(errorMessage(caught))
      setWorking(null)
    }
  }

  function submit(event: Event) {
    event.preventDefault()
    confirm(takesPassword ? 'password' : 'passkey')
  }

  return (
    <form class="flex flex-col gap-3" onSubmit={submit}>
      <p class="text-sm text-content-muted">
        {wording.text}
        {!takesPassword && ` ${wording.withPasskey}`}
      </p>
      {takesPassword && (
        <TextInput
          label={settingPassword ? 'Current password' : 'Password'}
          type="password"
          value={password}
          autoFocus
          onValueChange={setPassword}
        />
      )}
      {settingPassword && (
        <>
          <TextInput
            label={vault.hasPassword ? 'New password' : 'Password'}
            type="password"
            value={newPassword}
            autoFocus={!takesPassword}
            hint={`At least ${minimumPasswordLength} characters`}
            onValueChange={setNewPassword}
          />
          <TextInput
            label={vault.hasPassword ? 'Confirm new password' : 'Confirm password'}
            type="password"
            value={confirmation}
            error={mismatch ? "The passwords don't match" : null}
            onValueChange={setConfirmation}
          />
        </>
      )}
      {error && <Notice>{error}</Notice>}
      <div class="grid grid-cols-2 gap-2">
        <Button variant="secondary" disabled={working !== null} onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant={change.kind === 'add' || settingPassword ? 'primary' : 'danger'}
          loading={working === (takesPassword ? 'password' : 'passkey')}
          disabled={submitDisabled}
        >
          {wording.action}
        </Button>
      </div>
      {takesPassword && takesPasskey && (
        <div>
          <Button
            variant="ghost"
            size="small"
            loading={working === 'passkey'}
            disabled={working !== null || !newPasswordReady}
            onClick={() => confirm('passkey')}
          >
            Use a passkey instead
          </Button>
        </div>
      )}
    </form>
  )
}
