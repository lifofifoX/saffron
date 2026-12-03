import { PlusIcon, SaffronMark, SearchIcon } from '@saffron/ui'
import { type ListedWallet, walletList } from '../../account/wallet-list'
import { walletIdOf } from '../../events/wallet-keys'
import { VaultMonogram } from '../components/keywords'
import { Link } from '../components/link'
import type { Route } from '../routes'
import { walletPath } from '../routes'
import { type SummaryState, walletSummaries } from '../use-wallet-summaries'
import { awaitsSignature, walletsInOrder } from '../wallet-order'
import { openCommandPalette } from './command-palette'
import { openWallet } from './open-wallet'

type VaultRailProps = {
  route: Route
}

// Persistent desktop workspace rail: brand home link, Cmd+K quick switcher, live wallet list
// grouped by urgency, and a New wallet shortcut away from home and /new. Hidden below lg so
// narrow windows keep the full viewport width for content.
export function VaultRail({ route }: VaultRailProps) {
  const wallets = walletList.value
  const summaries = walletSummaries.value
  const { first, rest } = walletsInOrder(wallets, summaries)
  const activeWalletId = route.kind === 'wallet' ? route.walletId : null
  const shown =
    activeWalletId !== null
      ? wallets.find((wallet) => walletIdOf(wallet.secret) === activeWalletId)
      : undefined
  const unlisted =
    activeWalletId !== null && !shown && openWallet.value?.walletId === activeWalletId
      ? openWallet.value.name
      : null
  const onWallet = shown !== undefined || unlisted !== null

  return (
    <aside
      aria-label="Wallets"
      class="hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-64 lg:shrink-0 lg:flex-col lg:border-r lg:border-line lg:bg-rail"
    >
      <div class="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line px-4">
        {onWallet ? (
          <Link href="/" label="All wallets" class="flex min-w-0 items-center gap-2.5">
            <SaffronMark size={22} />
            <span class="truncate text-[14.5px] font-semibold tracking-tight">
              Saffron <span class="font-normal text-content-muted">portal</span>
            </span>
          </Link>
        ) : (
          <Link href="/" class="flex min-w-0 items-center gap-2.5">
            <SaffronMark size={22} />
            <span class="truncate text-[14.5px] font-semibold tracking-tight">
              Saffron <span class="font-normal text-content-muted">portal</span>
            </span>
          </Link>
        )}
      </div>

      <div class="p-3 pb-2">
        <button
          type="button"
          onClick={openCommandPalette}
          class="sunk flex h-9 w-full items-center gap-2 rounded-control border border-edge px-2.5 text-[13px] text-content-muted transition-colors hover:border-edge-strong hover:text-content"
        >
          <SearchIcon size={13} />
          <span class="flex-1 text-left">Jump to wallet…</span>
          <kbd class="rounded-[5px] border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px] text-content-faint">
            ⌘K
          </kbd>
        </button>
      </div>

      <nav
        aria-label="Wallet list"
        class="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-2.5 py-2"
      >
        {first.length > 0 && (
          <RailGroup
            title="Needs attention"
            wallets={first}
            summaries={summaries}
            activeWalletId={activeWalletId}
          />
        )}
        {rest.length > 0 && (
          <RailGroup
            title={first.length > 0 ? 'All wallets' : 'Wallets'}
            wallets={rest}
            summaries={summaries}
            activeWalletId={activeWalletId}
          />
        )}
        {wallets.length === 0 && (
          <p class="px-2.5 py-2 text-[12.5px] text-content-faint">
            No wallets on this account yet.
          </p>
        )}
      </nav>

      {route.kind !== 'home' && route.kind !== 'new' && (
        <div class="flex shrink-0 border-t border-line px-3 py-2.5">
          <Link
            href="/new"
            class="flex flex-1 items-center justify-center gap-1.5 rounded-control border border-edge bg-surface px-2.5 py-1.5 text-[12.5px] font-medium text-content transition-colors hover:border-edge-strong hover:bg-surface-raised"
          >
            <PlusIcon size={13} />
            New wallet
          </Link>
        </div>
      )}
    </aside>
  )
}

type RailGroupProps = {
  title: string
  wallets: readonly ListedWallet[]
  summaries: ReadonlyMap<string, SummaryState>
  activeWalletId: string | null
}

function RailGroup({ title, wallets, summaries, activeWalletId }: RailGroupProps) {
  return (
    <div class="flex flex-col gap-1">
      <div class="flex items-center justify-between px-2.5 pb-0.5">
        <span class="text-[11px] font-medium tracking-wider text-content-faint uppercase">
          {title}
        </span>
        <span class="font-mono text-[10.5px] text-content-faint tabular-nums">
          {wallets.length}
        </span>
      </div>
      <ul class="flex flex-col gap-0.5">
        {wallets.map((wallet) => {
          const walletId = walletIdOf(wallet.secret)
          const active = walletId === activeWalletId
          const summary = summaries.get(wallet.secret)
          const needsYou = awaitsSignature(summary)
          const tone = railTone(summary, active)

          return (
            <li key={wallet.secret}>
              <Link
                href={walletPath(walletId)}
                current={active}
                class={[
                  'flex items-center gap-2.5 rounded-control border px-2 py-1.5 text-[13px] transition-colors',
                  active
                    ? 'border-edge bg-surface font-semibold text-content'
                    : 'border-transparent text-content-muted hover:bg-surface/70 hover:text-content',
                ].join(' ')}
              >
                <VaultMonogram name={wallet.name} size="sm" tone={tone} />
                <span class="min-w-0 flex-1 truncate">{wallet.name}</span>
                <RailMarker summary={summary} needsYou={needsYou} />
              </Link>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function railTone(
  state: SummaryState | undefined,
  active: boolean,
): 'default' | 'accent' | 'warning' | 'danger' {
  if (active) return 'accent'
  if (state?.kind !== 'read') return 'default'
  if (state.summary.kind === 'replaced') return 'danger'
  if (state.summary.kind === 'keys') return 'warning'
  if (state.summary.kind === 'read' && state.summary.waitingOnYou > 0) return 'accent'

  return 'default'
}

function RailMarker({
  summary,
  needsYou,
}: {
  summary: SummaryState | undefined
  needsYou: boolean
}) {
  if (summary?.kind !== 'read') return null

  const { summary: data } = summary

  if (needsYou && data.kind === 'read') {
    return (
      <span
        aria-hidden="true"
        class="flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-accent px-1 font-mono text-[10px] font-semibold text-accent-content tabular-nums"
      >
        {data.waitingOnYou}
      </span>
    )
  }

  if (data.kind === 'read' && data.ready > 0) {
    return <span aria-hidden="true" class="size-2 shrink-0 rounded-full bg-success" />
  }

  if (data.kind === 'keys') {
    return (
      <span class="shrink-0 font-mono text-[10.5px] text-warning tabular-nums">
        {data.filled}/{data.slots}
      </span>
    )
  }

  return null
}
