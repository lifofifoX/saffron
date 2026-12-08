import {
  ChevronDownIcon,
  InfoIcon,
  LockIcon,
  Notice,
  openerClass,
  SaffronMark,
  SearchIcon,
  SettingsIcon,
  SidePanelIcon,
} from '@saffron/ui'
import { useState } from 'preact/hooks'
import { AddressCopyMenu } from '../pages/popup/home/address-copy-menu'
import { lockNow } from '../session/lock'
import { activeWallet, errorMessage, snapshot, syncError } from '../stores/app'
import { currentScreen, navigate } from '../stores/navigation'
import { openSidePanel, surface } from '../stores/surface'
import { IconButton } from './icon-button'
import { Menu, type MenuItem } from './menu'

export type WalletHeaderMode = 'full' | 'minimal'

type WalletHeaderProps = {
  mode?: WalletHeaderMode
  showCopyAddress?: boolean
  bordered?: boolean
}

// The active wallet's bar at the top of Home and wallet-scoped screens. On Review and Sent it
// stays minimal — mark and name alone — so nothing pulls the user away from confirming or
// finishing a send.
export function WalletHeader({
  mode = 'full',
  showCopyAddress = true,
  bordered = false,
}: WalletHeaderProps) {
  const wallet = activeWallet.value
  const [sidePanelError, setSidePanelError] = useState<string | null>(null)
  // As Receive does, the header gives out no address before a first sync, after a failed one, or
  // of a wallet whose backup isn't saved.
  const offersAddresses =
    showCopyAddress &&
    snapshot.value !== null &&
    !syncError.value &&
    wallet !== null &&
    !wallet.backupStep
  const walletTitle = wallet?.fingerprint ? `${wallet.name} (${wallet.fingerprint})` : wallet?.name

  if (mode === 'minimal') {
    return (
      <div
        class={`flex h-14 items-center gap-2 px-4 ${bordered ? 'border-b border-line' : ''}`}
        data-testid="wallet-header"
      >
        <SaffronMark size={24} />
        <span class="min-w-0 truncate text-[15px] font-semibold" title={walletTitle}>
          {wallet?.name ?? 'Wallet'}
        </span>
      </div>
    )
  }

  async function openInSidePanel() {
    setSidePanelError(null)

    try {
      await openSidePanel()
    } catch (caught) {
      setSidePanelError(errorMessage(caught))
    }
  }

  const moreItems: MenuItem[] = [
    ...(surface.value === 'popup'
      ? [{ label: 'Open in side panel', icon: <SidePanelIcon />, onSelect: openInSidePanel }]
      : []),
    ...(wallet?.kind === 'mnemonic' && currentScreen.value.name !== 'scan-addresses'
      ? [
          {
            label: 'Scan more addresses',
            icon: <SearchIcon />,
            onSelect: () => navigate({ name: 'scan-addresses' }),
          },
        ]
      : []),
    { label: 'Settings', icon: <SettingsIcon />, onSelect: () => navigate({ name: 'settings' }) },
  ]

  return (
    <>
      <div
        class={`flex h-14 items-center gap-0.5 px-4 ${bordered ? 'border-b border-line' : ''}`}
        data-testid="wallet-header"
      >
        <button
          type="button"
          onClick={() => navigate({ name: 'wallets' })}
          title={walletTitle}
          class={`${openerClass} -ml-2`}
        >
          <SaffronMark size={24} />
          <span class="truncate text-[15px] font-semibold">{wallet?.name ?? 'Wallet'}</span>
          <span class="text-content-muted">
            <ChevronDownIcon />
          </span>
        </button>
        {wallet?.kind === 'miniscript' && (
          <IconButton
            label="Wallet details"
            onClick={() => navigate({ name: 'wallet-details', walletId: wallet.id })}
          >
            <InfoIcon />
          </IconButton>
        )}
        <div class="flex-1" />
        {offersAddresses && <AddressCopyMenu />}
        <IconButton label="Lock" onClick={lockNow}>
          <LockIcon />
        </IconButton>
        <Menu label="More" items={moreItems} />
      </div>
      {sidePanelError && (
        <div class="px-4 pb-2">
          <Notice>{sidePanelError}</Notice>
        </div>
      )}
    </>
  )
}
