import { type ScriptType, singleAddressScriptTypes } from '@saffron/core'
import { maximumWalletNameLength } from '@saffron/miniscript/wallet-name'
import { Button, ChoiceRow, TextArea, TextInput } from '@saffron/ui'
import { useState } from 'preact/hooks'
import { Screen } from '../../../components/screen'
import { errorMessage, perform } from '../../../stores/app'
import { type ImportSource, navigate } from '../../../stores/navigation'
import { finishDraft, needsPassword, updateDraft, walletDraft } from '../../../stores/wallet-draft'

const scriptTypeLabels: Record<ScriptType, string> = {
  p2tr: 'Taproot',
  p2wpkh: 'SegWit',
  'p2sh-p2wpkh': 'Nested',
  p2pkh: 'Legacy',
}

const scriptTypeChoices = [null, ...singleAddressScriptTypes].map((scriptType) => ({
  value: scriptType,
  label: scriptType === null ? 'Detect' : scriptTypeLabels[scriptType],
}))

export function ImportWalletScreen({ source }: { source: ImportSource }) {
  const draft = walletDraft.value
  const [showPassphrase, setShowPassphrase] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const importsKey = source === 'import-private-key'

  if (!draft) return null

  async function continueImport() {
    if (!draft) return

    setBusy(true)
    setError(null)

    try {
      await perform(
        'wallet.validateImport',
        importsKey ? { privateKey: draft.privateKey } : { mnemonic: draft.mnemonic },
      )

      if (needsPassword()) navigate({ name: 'set-password' })
      else await finishDraft(null)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  const ready = importsKey ? draft.privateKey.trim() !== '' : draft.mnemonic.trim() !== ''

  return (
    <Screen
      title={importsKey ? 'Import private key' : 'Import recovery phrase'}
      error={error}
      footer={
        <Button fullWidth disabled={!ready} loading={busy} onClick={continueImport}>
          Continue
        </Button>
      }
    >
      {importsKey ? (
        <>
          <TextArea
            label="Private key"
            value={draft.privateKey}
            rows={3}
            autoFocus
            placeholder="WIF or 64 hex characters"
            hint="A private key makes a single-address wallet: inscriptions and bitcoin share one address."
            onValueChange={(privateKey) => updateDraft({ privateKey })}
          />
          <fieldset class="flex flex-col gap-1.5">
            <legend class="mb-1.5 text-xs font-medium text-content-muted">Address type</legend>
            <ChoiceRow
              choices={scriptTypeChoices}
              selected={draft.scriptType}
              onSelect={(scriptType) => updateDraft({ scriptType })}
            />
          </fieldset>
        </>
      ) : (
        <>
          <TextArea
            label="Recovery phrase"
            value={draft.mnemonic}
            autoFocus
            placeholder="12 or 24 words separated by spaces"
            onValueChange={(mnemonic) => updateDraft({ mnemonic })}
          />
          {showPassphrase ? (
            <TextInput
              label="BIP39 passphrase"
              type="secret"
              value={draft.passphrase}
              hint="Only if you added one when the wallet was created."
              onValueChange={(passphrase) => updateDraft({ passphrase })}
            />
          ) : (
            <button
              type="button"
              onClick={() => setShowPassphrase(true)}
              class="self-start text-xs font-semibold text-accent-strong"
            >
              Add a BIP39 passphrase
            </button>
          )}
        </>
      )}
      <TextInput
        label="Wallet name"
        value={draft.name}
        placeholder="Optional"
        maxLength={maximumWalletNameLength}
        onValueChange={(name) => updateDraft({ name })}
      />
    </Screen>
  )
}
