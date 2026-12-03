import { maximumWalletNameLength } from '@saffron/miniscript/wallet-name'
import { formatBitcoin } from '@saffron/ui'
import type { WalletSummary } from '../../../../shared/wallet-types'
import { InlineField } from '../../../components/inline-field'
import { listRowButtonClass, listRowClass } from '../../../components/list-classes'
import { Menu, type MenuItem } from '../../../components/menu'
import { shortenAddress } from '../../../format/address'

type WalletRowProps = {
  wallet: WalletSummary
  total: string | undefined // SATS from the wallet's last sync this session
  active: boolean
  renaming: boolean
  menu: MenuItem[]
  onSelect: () => void
  onBackUp: () => void // opens the details, where a miniscript wallet's backup is saved
  onRename: (name: string) => Promise<void>
  onCancelRename: () => void
}

export function WalletRow({
  wallet,
  total,
  active,
  renaming,
  menu,
  onSelect,
  onBackUp,
  onRename,
  onCancelRename,
}: WalletRowProps) {
  const hasSubtitle = Boolean(wallet.singleAddress || wallet.fingerprint)

  return (
    <div
      class={`${listRowClass(active)} ${hasSubtitle ? '@container/wallet-key min-h-12' : 'h-10'}`}
    >
      {renaming ? (
        <div class="flex min-w-0 flex-1 px-3">
          <InlineField
            label="Wallet name"
            value={wallet.name}
            maxLength={maximumWalletNameLength}
            textClass="text-sm font-medium"
            onSave={onRename}
            onCancel={onCancelRename}
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={onSelect}
          aria-current={active ? 'true' : undefined}
          class={`${listRowButtonClass} min-h-[inherit] wallet-pick`}
        >
          <span class="flex min-w-0 flex-1 flex-col gap-0.5 py-1">
            <span class="truncate text-sm font-medium">{wallet.name}</span>
            {wallet.fingerprint && (
              <span
                class="font-mono text-xs text-content-muted"
                title="Master key fingerprint"
                data-testid="wallet-fingerprint"
              >
                {wallet.fingerprint}
              </span>
            )}
            {wallet.singleAddress && (
              <span
                class="wrap-anywhere font-mono text-xs text-content-muted"
                title={wallet.singleAddress}
              >
                {shortenAddress(wallet.singleAddress)}
              </span>
            )}
          </span>
          {total !== undefined && (
            <span class="wallet-row-total shrink-0 text-sm tabular-nums">
              <span data-testid="wallet-total">{formatBitcoin(BigInt(total))}</span>
              <span class="ml-1 text-xs text-content-muted">BTC</span>
            </span>
          )}
          {active && <span class="sr-only">Active wallet</span>}
        </button>
      )}
      {wallet.backupStep && !renaming && (
        <button
          type="button"
          onClick={onBackUp}
          aria-label={`Back up ${wallet.name}`}
          class="ml-1 inline-flex h-6 shrink-0 items-center rounded-full bg-warning/15 px-2.5 text-[11px] font-semibold text-warning transition-colors hover:bg-warning/25"
        >
          Back up
        </button>
      )}
      <Menu label={`Options for ${wallet.name}`} items={menu} />
    </div>
  )
}
