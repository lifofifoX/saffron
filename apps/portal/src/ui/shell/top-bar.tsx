import { Badge, SaffronMark, SearchIcon } from '@saffron/ui'
import type { PortalSession } from '../../account/session'
import { walletList } from '../../account/wallet-list'
import { walletIdOf } from '../../events/wallet-keys'
import { VaultMonogram } from '../components/keywords'
import { Link } from '../components/link'
import type { Route } from '../routes'
import { walletSummaries } from '../use-wallet-summaries'
import { awaitsSignature } from '../wallet-order'
import { AccountMenu } from './account-menu'
import { openCommandPalette } from './command-palette'
import { openWallet } from './open-wallet'
import { ThemeToggle } from './theme-toggle'
import { WalletMenu } from './wallet-menu'

type TopBarProps = {
  session: Pick<PortalSession, 'account' | 'fingerprint'>
  route: Route
  signingOut: boolean
  onSignOut: () => void
  onForget: (secret: string) => void
}

// The workspace header. On desktop (lg+) the brand home link lives in VaultRail, so this bar
// focuses on the open wallet's identity, urgent signature count, theme toggle, and signed-in
// account. On narrower viewports the brand link and quick-switcher button appear right here.
export function TopBar({ session, route, signingOut, onSignOut, onForget }: TopBarProps) {
  const shown =
    route.kind === 'wallet'
      ? walletList.value.find((wallet) => walletIdOf(wallet.secret) === route.walletId)
      : undefined
  const unlisted =
    route.kind === 'wallet' && !shown && openWallet.value?.walletId === route.walletId
      ? openWallet.value.name
      : null
  const waiting = walletList.value.filter((wallet) =>
    awaitsSignature(walletSummaries.value.get(wallet.secret)),
  ).length
  const onWallet = shown !== undefined || unlisted !== null

  return (
    <header class="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b border-line bg-canvas/90 px-4 backdrop-blur-md lg:px-8">
      {onWallet ? (
        <>
          <Link href="/" label="All wallets" class="flex shrink-0 items-center lg:hidden">
            <SaffronMark size={22} />
          </Link>
          <span class="hidden sm:flex">
            <VaultMonogram name={shown?.name ?? unlisted ?? ''} size="sm" tone="accent" />
          </span>
          {shown ? (
            <WalletMenu current={shown} onForget={onForget} />
          ) : (
            <h1 class="min-w-0 truncate text-[15px] font-semibold">{unlisted}</h1>
          )}
        </>
      ) : (
        <>
          <Link href="/" class="mr-1 flex items-center gap-2.5 lg:hidden">
            <SaffronMark size={22} />
            <span class="text-[15px] font-semibold tracking-tight">
              Saffron <span class="font-normal text-content-muted">portal</span>
            </span>
          </Link>
          <span class="hidden text-[13px] font-medium text-content-muted lg:inline">
            {routeContextLabel(route)}
          </span>
        </>
      )}

      {waiting > 0 && route.kind !== 'home' && (
        <Link href="/" class="flex shrink-0 items-center">
          <span class="flex" data-testid="waiting-wallets">
            <Badge tone="accent">{waiting === 1 ? '1 needs you' : `${waiting} need you`}</Badge>
          </span>
        </Link>
      )}

      <div class="ml-auto flex min-w-0 items-center gap-2">
        <button
          type="button"
          aria-label="Quick switcher"
          title="Jump to wallet (⌘K)"
          onClick={openCommandPalette}
          class="flex size-8 shrink-0 items-center justify-center rounded-control border border-line text-content-muted transition-colors hover:border-edge-strong hover:text-content lg:hidden"
        >
          <SearchIcon size={14} />
        </button>
        <ThemeToggle />
        <AccountMenu session={session} signingOut={signingOut} onSignOut={onSignOut} />
      </div>
    </header>
  )
}

function routeContextLabel(route: Route): string {
  switch (route.kind) {
    case 'home':
      return 'Workspace'
    case 'new':
      return 'New wallet'
    case 'open':
      return 'Opening wallet'
    default:
      return 'Wallet'
  }
}
