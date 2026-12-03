import { Badge, Button, ChevronRightIcon, groupClass, groupRowClass, Notice } from '@saffron/ui'
import { useState } from 'preact/hooks'
import { describePasskey, passkeyMethodLabel } from '../../passkeys/labels'
import { passkeysSupported } from '../../passkeys/webauthn'
import { appState } from '../../stores/app'
import { SettingsSection } from './settings-section'
import { type UnlockMethodChange, UnlockMethodSheet } from './unlock-method-sheet'

const rowActionClass =
  'flex shrink-0 items-center gap-1 text-xs font-semibold text-content-muted transition-colors group-hover:text-content'

export function UnlockMethods() {
  const [change, setChange] = useState<UnlockMethodChange | null>(null)
  const vault = appState.value?.vault

  if (!vault) return null

  const supported = passkeysSupported()
  const methodCount = vault.passkeys.length + (vault.hasPassword ? 1 : 0)

  const methodAction = (removal: UnlockMethodChange, label: string) =>
    methodCount < 2 ? (
      <Badge tone="success">Active</Badge>
    ) : (
      <button
        type="button"
        onClick={() => setChange(removal)}
        aria-label={label}
        class="shrink-0 text-xs font-semibold text-content-muted hover:text-danger"
      >
        Remove
      </button>
    )

  return (
    <SettingsSection
      title="Unlock methods"
      aside={
        supported && (
          <Button variant="secondary" size="small" onClick={() => setChange({ kind: 'add' })}>
            Add passkey
          </Button>
        )
      }
    >
      <ul class={`flex flex-col divide-y divide-line ${groupClass}`}>
        {vault.hasPassword ? (
          methodCount < 2 ? (
            <li>
              <button
                type="button"
                onClick={() => setChange({ kind: 'set-password' })}
                aria-label="Change password"
                class={`group flex min-h-10 w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm ${groupRowClass}`}
              >
                <span>Password</span>
                <span class="flex shrink-0 items-center gap-2.5">
                  <Badge tone="success">Active</Badge>
                  <span class={rowActionClass}>
                    Change
                    <ChevronRightIcon size={14} />
                  </span>
                </span>
              </button>
            </li>
          ) : (
            <li class="flex items-stretch">
              <button
                type="button"
                onClick={() => setChange({ kind: 'set-password' })}
                aria-label="Change password"
                class="group flex min-h-10 min-w-0 flex-1 items-center justify-between gap-3 rounded-tl-group py-2 pr-2 pl-3 text-left text-sm transition-colors hover:bg-content/5 focus-visible:-outline-offset-2"
              >
                <span>Password</span>
                <span class={rowActionClass}>Change</span>
              </button>
              <button
                type="button"
                onClick={() => setChange({ kind: 'remove-password' })}
                aria-label="Remove password"
                class="flex min-h-10 shrink-0 items-center rounded-tr-group pr-3 pl-1 text-xs font-semibold text-content-muted transition-colors hover:text-danger focus-visible:-outline-offset-2"
              >
                Remove
              </button>
            </li>
          )
        ) : supported && vault.passkeys.length > 0 ? (
          <li>
            <button
              type="button"
              onClick={() => setChange({ kind: 'set-password' })}
              aria-label="Set password"
              class={`group flex min-h-10 w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm ${groupRowClass}`}
            >
              <span class="flex min-w-0 flex-col">
                <span>Password</span>
                <span class="text-xs text-content-muted">Not set</span>
              </span>
              <span class={rowActionClass}>
                Set
                <ChevronRightIcon size={14} />
              </span>
            </button>
          </li>
        ) : (
          <li class="flex min-h-10 items-center justify-between gap-3 px-3 py-2 text-sm">
            <span class="flex min-w-0 flex-col">
              <span>Password</span>
              <span class="text-xs text-content-muted">Not set</span>
            </span>
          </li>
        )}
        {vault.passkeys.length === 0 && supported && (
          <li>
            <button
              type="button"
              onClick={() => setChange({ kind: 'add' })}
              aria-label={`Add ${passkeyMethodLabel()}`}
              class={`group flex min-h-10 w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm ${groupRowClass}`}
            >
              <span class="flex min-w-0 flex-col">
                <span>{passkeyMethodLabel()}</span>
                <span class="text-xs text-content-muted">Not set</span>
              </span>
              <span class={rowActionClass}>
                Add
                <ChevronRightIcon size={14} />
              </span>
            </button>
          </li>
        )}
        {vault.passkeys.map((passkey) => {
          const { title, detail } = describePasskey(passkey)

          return (
            <li
              key={passkey.credentialId}
              class="flex min-h-10 items-center justify-between gap-3 px-3 py-2 text-sm"
            >
              <span class="flex min-w-0 flex-col">
                <span class="truncate">{title}</span>
                {detail && <span class="text-xs text-content-muted">{detail}</span>}
              </span>
              {methodAction(
                { kind: 'remove-passkey', credentialId: passkey.credentialId, label: title },
                `Remove ${title}`,
              )}
            </li>
          )
        })}
      </ul>
      {!vault.hasPassword && vault.passkeys.length === 1 && (
        <Notice tone="warning">
          One passkey is your only way in. Add another or set a password so a lost device can't lock
          you out.
        </Notice>
      )}
      <UnlockMethodSheet change={change} vault={vault} onClose={() => setChange(null)} />
    </SettingsSection>
  )
}
