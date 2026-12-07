import {
  Button,
  groupClass,
  InfoIcon,
  KeyIcon,
  Notice,
  PencilIcon,
  PlusIcon,
  RecoveryPhraseIcon,
  SearchIcon,
  TrashIcon,
  WalletIcon,
} from '@saffron/ui'
import { useLayoutEffect, useState } from 'preact/hooks'
import type { WalletSummary } from '../../../../shared/wallet-types'
import { ConfirmSheet } from '../../../components/confirm-sheet'
import { Screen } from '../../../components/screen'
import {
  applyStateFrom,
  appState,
  errorMessage,
  perform,
  refreshAppState,
} from '../../../stores/app'
import { navigate, resetTo } from '../../../stores/navigation'
import { grouped, type WalletGroup } from './wallet-groups'
import { WalletRow } from './wallet-row'

const keySources = [
  { kind: 'mnemonic', title: 'Recovery phrases', Icon: RecoveryPhraseIcon },
  { kind: 'private-key', title: 'Private keys', Icon: KeyIcon },
  { kind: 'ledger', title: 'Ledger', Icon: WalletIcon },
] as const

const branchClass = [
  'relative pl-2 before:absolute before:inset-y-0 before:left-0 before:border-l before:border-line',
  'last:before:bottom-1/2 after:absolute after:top-1/2 after:left-0 after:w-2 after:border-t after:border-line',
].join(' ')

export function WalletsScreen() {
  const [error, setError] = useState<string | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [removing, setRemoving] = useState<WalletSummary | null>(null)
  const state = appState.value
  const [totals, setTotals] = useState<Record<string, string>>(() =>
    state?.activeWalletId && state.snapshot
      ? { [state.activeWalletId]: state.snapshot.balances.total }
      : {},
  )
  const groups = grouped(state?.wallets ?? [])

  useLayoutEffect(() => {
    let active = true

    perform('wallet.cachedTotals', null)
      .then((loaded) => {
        if (active) setTotals(loaded)
      })
      .catch((caught) => {
        if (active) setError(errorMessage(caught))
      })

    return () => {
      active = false
    }
  }, [])

  async function select(walletId: string) {
    setError(null)

    try {
      const applied = await applyStateFrom(() => perform('wallet.select', { walletId }))

      if (
        applied ||
        (appState.value?.vault.unlocked && appState.value.activeWalletId === walletId)
      ) {
        resetTo({ name: 'home' })
      }
    } catch (caught) {
      setError(errorMessage(caught))
    }
  }

  async function remove(wallet: WalletSummary) {
    setRemoving(null)
    setError(null)

    try {
      await perform('wallet.remove', { walletId: wallet.id })
      await refreshAppState()
    } catch (caught) {
      setError(errorMessage(caught))
    }
  }

  async function rename(wallet: WalletSummary, name: string) {
    setError(null)

    try {
      await perform('wallet.rename', { walletId: wallet.id, name })
      await refreshAppState()
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setRenamingId(null)
    }
  }

  function row(wallet: WalletSummary, miniscriptWallets: WalletSummary[]) {
    return (
      <WalletRow
        wallet={wallet}
        total={totals[wallet.id]}
        active={wallet.id === state?.activeWalletId}
        renaming={wallet.id === renamingId}
        menu={[
          ...(wallet.kind === 'miniscript'
            ? [
                {
                  label: 'Details',
                  icon: <InfoIcon size={14} />,
                  onSelect: () => navigate({ name: 'wallet-details', walletId: wallet.id }),
                },
              ]
            : []),
          {
            label: 'Rename',
            icon: <PencilIcon size={14} />,
            onSelect: () => setRenamingId(wallet.id),
          },
          ...(wallet.kind === 'mnemonic'
            ? [
                {
                  label: 'Show recovery phrase',
                  icon: <KeyIcon size={14} />,
                  onSelect: () => navigate({ name: 'recovery-phrase', walletId: wallet.id }),
                },
                {
                  label: 'Scan more addresses',
                  icon: <SearchIcon size={14} />,
                  onSelect: () => navigate({ name: 'scan-addresses' }),
                  ...(wallet.id !== state?.activeWalletId && {
                    unavailable: 'Switch to this wallet first',
                  }),
                },
              ]
            : []),
          {
            label: 'Remove wallet',
            icon: <TrashIcon size={14} />,
            danger: true,
            onSelect: () => setRemoving(wallet),
            ...(miniscriptWallets.length > 0 && {
              unavailable: 'Remove its miniscript wallets first',
            }),
          },
        ]}
        onSelect={() => select(wallet.id)}
        onBackUp={() => navigate({ name: 'wallet-details', walletId: wallet.id })}
        onRename={(name) => rename(wallet, name)}
        onCancelRename={() => setRenamingId(null)}
      />
    )
  }

  function family({ wallet, miniscriptWallets }: WalletGroup) {
    return (
      <li key={wallet.id} class="py-0.5">
        {row(wallet, miniscriptWallets)}
        {wallet.kind === 'mnemonic' && (
          <ul class="ml-4" aria-label={`Miniscript wallets of ${wallet.name}`}>
            {miniscriptWallets.map((child) => (
              <li key={child.id} class={branchClass}>
                {row(child, [])}
              </li>
            ))}
            <li class={branchClass}>
              <button
                type="button"
                onClick={() => navigate({ name: 'add-miniscript', parentWalletId: wallet.id })}
                aria-label={`Add miniscript wallet to ${wallet.name}`}
                class={[
                  'flex h-8 w-full items-center gap-1.5 rounded-control px-3 text-xs text-content-muted',
                  'transition-colors hover:bg-surface-raised hover:text-content focus-visible:-outline-offset-1',
                ].join(' ')}
              >
                <PlusIcon size={12} />
                Add miniscript wallet
              </button>
            </li>
          </ul>
        )}
      </li>
    )
  }

  return (
    <Screen
      title="Wallets"
      footer={
        <Button fullWidth onClick={() => navigate({ name: 'welcome' })}>
          <PlusIcon size={16} />
          Add wallet
        </Button>
      }
    >
      {error && <Notice>{error}</Notice>}
      <ul class="flex flex-col gap-5" aria-label="Wallets">
        {keySources.map(({ kind, title, Icon }) => {
          const families = groups.filter(({ wallet }) => wallet.kind === kind)
          if (!families.length) return null

          return (
            <li key={kind}>
              <section aria-label={title}>
                <header class="mb-2 flex items-center gap-2 px-1 text-content-muted">
                  <Icon size={15} />
                  <h2 class="text-[13px] font-semibold">{title}</h2>
                  {kind === 'private-key' && (
                    <span class="ml-auto text-xs text-content-faint">One address each</span>
                  )}
                </header>
                <ul aria-label={title} class={`divide-y divide-line p-1 ${groupClass}`}>
                  {families.map(family)}
                </ul>
              </section>
            </li>
          )
        })}
      </ul>
      <ConfirmSheet
        open={removing !== null}
        title={`Remove ${removing?.name ?? 'wallet'}?`}
        confirmLabel="Remove"
        onConfirm={() => removing && remove(removing)}
        onClose={() => setRemoving(null)}
      >
        {removing && removalNote(removing)}
      </ConfirmSheet>
    </Screen>
  )
}

// What removing a wallet loses, asked before it goes.
function removalNote(wallet: WalletSummary): string {
  if (wallet.kind === 'miniscript') return 'Only its descriptor or backup file can add it back.'
  if (wallet.kind === 'ledger')
    return 'Its keys stay on the Ledger. Connect it again to add it back.'

  return 'Only its recovery phrase or private key can add it back.'
}
