import { ledgerApps } from '@saffron/ledger/apps'
import { maximumWalletNameLength } from '@saffron/miniscript/wallet-name'
import { Button, TextInput } from '@saffron/ui'
import { useState } from 'preact/hooks'
import { Screen } from '../../../components/screen'
import { readLedgerKeys } from '../../../ledger/ledger-device'
import { appState, errorMessage } from '../../../stores/app'
import { navigate } from '../../../stores/navigation'
import { finishDraft, needsPassword, updateDraft, walletDraft } from '../../../stores/wallet-draft'

export function ConnectLedgerScreen() {
  const draft = walletDraft.value
  const network = appState.value?.settings.network
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (!draft || !network) return null

  async function connect() {
    if (!network) return

    setBusy(true)
    setError(null)

    try {
      updateDraft({ ledger: { network, keys: await readLedgerKeys(network) } })

      if (needsPassword()) navigate({ name: 'set-password' })
      else await finishDraft(null)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen
      title="Connect a Ledger"
      error={error}
      footer={
        <Button fullWidth loading={busy} onClick={connect}>
          Connect Ledger
        </Button>
      }
    >
      <p class="text-sm">
        Plug in your Ledger, unlock it and open the {ledgerApps[network].name} app. Chrome then asks
        which device Saffron may use.
      </p>
      <p class="text-sm text-content-muted">You check and sign every send on the Ledger.</p>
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
