import { canUseLedger } from '@saffron/ledger/support'
import { Button, DownloadIcon, downloadFile, Notice } from '@saffron/ui'
import { useState } from 'preact/hooks'
import type { SetupEvent } from '../../events/wallet-events'
import { saffronInBrowser } from '../../saffron'
import { addToSaffron, savedToSaffronMessage } from '../../setup/to-saffron'
import type { BuiltWallet } from '../../setup/wallet-setup'
import { errorMessage } from '../error-message'
import { LedgerButton } from './ledger-section'

type Outcome = { ok: boolean; message: string }

const ordinalsWarning =
  "Other wallets don't protect the ordinals address and may spend inscriptions."

export function hasWalletDevices(): boolean {
  return saffronInBrowser() !== null || canUseLedger()
}

type WalletDevicesProps = { secret: string; setup: SetupEvent; wallet: BuiltWallet }

// Connect or verify the wallet on local signers (Saffron, Ledger). Ledger registration verifies
// address 0 for signing and does not store a backup.
export function WalletDevices({ secret, setup, wallet }: WalletDevicesProps) {
  const [adding, setAdding] = useState(false)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const hasSaffron = saffronInBrowser() !== null
  const hasLedger = canUseLedger()

  if (!hasSaffron && !hasLedger) return null

  async function add() {
    setAdding(true)

    try {
      const saved = await addToSaffron(setup.network, wallet.backup.contents, secret)

      setOutcome({ ok: true, message: savedToSaffronMessage(saved) })
    } catch (caught) {
      setOutcome({ ok: false, message: errorMessage(caught) })
    } finally {
      setAdding(false)
    }
  }

  return (
    <div class="flex flex-col gap-2.5">
      <div class="flex flex-wrap gap-2">
        {hasSaffron && (
          <Button size="small" loading={adding} onClick={add}>
            Save to Saffron
          </Button>
        )}
        {hasLedger && <LedgerButton setup={setup} wallet={wallet} onOutcome={setOutcome} />}
      </div>
      {outcome && <Notice tone={outcome.ok ? 'info' : 'danger'}>{outcome.message}</Notice>}
      {hasLedger && (
        <p class="text-xs leading-relaxed text-content-muted">
          Registering lets your Ledger verify address 0 and sign — it isn't a backup.
        </p>
      )}
    </div>
  )
}

// Recovery files: Saffron's encrypted BIP138 backup and a BIP129 BSMS record.
export function WalletBackupFiles({ wallet }: { wallet: BuiltWallet }) {
  return (
    <div class="flex flex-col gap-2.5">
      <div class="flex flex-wrap gap-2">
        <Button
          size="small"
          variant="secondary"
          onClick={() => downloadFile(wallet.backup, 'text/plain')}
        >
          <DownloadIcon size={13} />
          Download backup
        </Button>
        <Button
          size="small"
          variant="secondary"
          onClick={() => downloadFile(wallet.bsms, 'text/plain')}
        >
          <DownloadIcon size={13} />
          Download BSMS
        </Button>
      </div>
      <p class="text-xs leading-relaxed text-content-muted">
        Every cosigner needs a backup file to recover funds.{' '}
        <span class="text-warning">{ordinalsWarning}</span>
      </p>
    </div>
  )
}
