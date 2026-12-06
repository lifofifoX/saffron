import { canUseLedger } from '@saffron/ledger/support'
import { Button, groupClass, Notice, TextInput } from '@saffron/ui'
import { useState } from 'preact/hooks'
import { requireStillSignedIn, signedInSession } from '../../account/session'
import { type OpenedBackup, openWithKey, openWithLedger } from '../../setup/open-backup'
import { restoreWallet } from '../../setup/restore'
import { errorMessage } from '../error-message'
import { showWallet } from '../navigation'

export type BackupText = { name: string; contents: string }

type OpenBackupProps = { file: BackupText; onCancel: () => void }

// A backup opens with any one of the wallet's keys, then sets the wallet up again here.
export function OpenBackup({ file, onCancel }: OpenBackupProps) {
  const [key, setKey] = useState('')
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function open(read: () => OpenedBackup | Promise<OpenedBackup>) {
    setWorking(true)
    setError(null)

    try {
      // The session that asked, whoever is signed in by the time the backup is read, which a Ledger
      // can keep waiting: it is asked for again before anything is written, and before the wallet
      // shows.
      const session = signedInSession()
      const opened = await read()

      requireStillSignedIn(session)

      const secret = await restoreWallet(opened, session)

      requireStillSignedIn(session)
      showWallet(secret)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setWorking(false)
    }
  }

  function openPasted(event: Event) {
    event.preventDefault()
    open(() => openWithKey(file.contents, key))
  }

  return (
    <section class="flex flex-col gap-5">
      <div class="flex flex-col gap-1">
        <h1 class="text-[22px] leading-tight font-semibold tracking-tight">Open backup</h1>
        <p class="font-mono text-xs break-all text-content-muted">{file.name}</p>
      </div>
      <form class={`flex max-w-xl flex-col gap-4 p-5 ${groupClass}`} onSubmit={openPasted}>
        <TextInput
          label="One of the wallet's keys"
          value={key}
          autoFocus
          placeholder="[fingerprint/87'/0'/0']xpub…"
          onValueChange={setKey}
        />
        <div class="flex flex-wrap gap-2">
          <Button type="submit" disabled={key.trim() === ''} loading={working}>
            Open
          </Button>
          {canUseLedger() && (
            <Button
              variant="secondary"
              disabled={working}
              onClick={() => open(() => openWithLedger(file.contents))}
            >
              Use a Ledger
            </Button>
          )}
          <Button variant="ghost" disabled={working} onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
      {error && <Notice>{error}</Notice>}
    </section>
  )
}
