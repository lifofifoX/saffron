import { Badge, Button, DownloadIcon, downloadFile, groupClass, Notice } from '@saffron/ui'
import { useState } from 'preact/hooks'
import { backupFirstMessage } from '../../../../shared/miniscript-backup'
import type { BackupStep } from '../../../../shared/wallet-types'
import { errorMessage, perform, refreshAppState } from '../../../stores/app'

// The file holds the wallet's script and keys, which a recovery phrase alone can't rebuild. It
// counts once the user says it was saved.
export function BackupPrompt({ walletId, step }: { walletId: string; step: BackupStep }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError(null)

    try {
      await action()
      await refreshAppState()
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  const download = () =>
    run(async () => {
      downloadFile(await perform('wallet.exportBackup', { walletId }), 'text/plain')
    })

  const confirmSaved = () =>
    run(async () => {
      await perform('wallet.confirmBackup', { walletId })
    })

  return (
    <div class="flex flex-col gap-4">
      <p class="text-sm">{backupFirstMessage}</p>
      <p class="text-sm text-content-muted">Keep it with your recovery phrase.</p>
      {step === 'confirm' ? (
        <div class="grid grid-cols-2 gap-2">
          <Button variant="secondary" disabled={busy} onClick={download}>
            Download again
          </Button>
          <Button loading={busy} onClick={confirmSaved}>
            I saved it
          </Button>
        </div>
      ) : (
        <Button fullWidth loading={busy} onClick={download}>
          Download backup
        </Button>
      )}
      {error && <Notice>{error}</Notice>}
    </div>
  )
}

// Another copy of a saved backup, say for a second place to keep it.
export function BackupAgain({ walletId }: { walletId: string }) {
  const [error, setError] = useState<string | null>(null)

  async function download() {
    setError(null)

    try {
      downloadFile(await perform('wallet.exportBackup', { walletId }), 'text/plain')
    } catch (caught) {
      setError(errorMessage(caught))
    }
  }

  return (
    <section class={`flex flex-col gap-2.5 p-3 ${groupClass}`}>
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-sm font-semibold">Backup file</h3>
        <Badge tone="success">Saved</Badge>
      </div>
      <p class="text-xs text-content-muted">Keep the backup file with your recovery phrase.</p>
      <div>
        <Button size="small" variant="secondary" onClick={download}>
          <DownloadIcon size={14} />
          Download backup
        </Button>
      </div>
      {error && <Notice>{error}</Notice>}
    </section>
  )
}
