import { ChevronRightIcon } from '@saffron/ui'
import { activeWallet } from '../../../stores/app'
import { navigate } from '../../../stores/navigation'

// While a miniscript wallet's backup is needed, Receive can't show an address, so Home asks for it
// first. The details hold the download.
export function BackupReminder() {
  const wallet = activeWallet.value

  if (wallet?.kind !== 'miniscript' || !wallet.backupStep) return null

  const walletId = wallet.id

  return (
    <button
      type="button"
      onClick={() => navigate({ name: 'wallet-details', walletId })}
      class={[
        'flex h-9 shrink-0 items-center gap-2 rounded-control border border-warning/30 bg-warning/10 px-3 text-left text-xs font-semibold text-warning',
        'transition-colors hover:bg-warning/15 focus-visible:-outline-offset-1',
      ].join(' ')}
      data-testid="backup-reminder"
    >
      <span class="flex-1">Back up this wallet before receiving</span>
      <ChevronRightIcon />
    </button>
  )
}
