import { signal } from '@preact/signals'
import { ChevronRightIcon, PlusIcon, SearchIcon, useBackdropPress } from '@saffron/ui'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { onSessionEnd } from '../../account/session'
import { type ShownWallet, shownWallets } from '../../account/shown-wallets'
import { walletIdOf } from '../../events/wallet-keys'
import { VaultMonogram } from '../components/keywords'
import { WalletStatus } from '../components/wallet-status'
import { navigate } from '../navigation'
import { walletPath } from '../routes'
import { walletSummaries } from '../use-wallet-summaries'
import { matchesName, walletsInOrder } from '../wallet-order'

export const commandPaletteOpen = signal(false)

export function openCommandPalette() {
  commandPaletteOpen.value = true
}

onSessionEnd(() => {
  commandPaletteOpen.value = false
})

type PaletteEntry =
  | {
      id: string
      kind: 'wallet'
      name: string
      secret: string
      kept: boolean
      href: string
    }
  | {
      id: string
      kind: 'saffron'
      name: string
      href: string
    }
  | {
      id: string
      kind: 'action'
      label: string
      href: string
    }

const dialogClass = [
  'afloat mx-auto mt-[min(14vh,6.5rem)] w-[calc(100%-2rem)] max-w-lg overflow-hidden',
  'rounded-group border border-edge-strong bg-surface p-0 text-content',
  'transition-[opacity,scale] duration-150 ease-out',
  'motion-safe:starting:open:scale-98 motion-safe:starting:open:opacity-0',
  'backdrop:bg-scrim backdrop:backdrop-blur-[3px] backdrop:transition-opacity backdrop:duration-150',
  'motion-safe:starting:open:backdrop:opacity-0',
].join(' ')

// Quick wallet switcher opened with Cmd+K / Ctrl+K or the rail's search trigger, and closed by the
// same keys.
export function CommandPalette() {
  const open = commandPaletteOpen.value

  useEffect(() => {
    function pressed(event: KeyboardEvent) {
      if (event.defaultPrevented) return
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
      if (event.key.toLowerCase() !== 'k') return

      // Don't hijack another open modal dialog, such as a proposal sheet.
      if (!commandPaletteOpen.value && document.querySelector('dialog[open]')) return

      event.preventDefault()
      commandPaletteOpen.value = !commandPaletteOpen.value
    }

    window.addEventListener('keydown', pressed)

    return () => window.removeEventListener('keydown', pressed)
  }, [])

  if (!open) return null

  return (
    <PaletteDialog
      onClose={() => {
        commandPaletteOpen.value = false
      }}
    />
  )
}

function PaletteDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const rows = useRef<HTMLUListElement>(null)
  const [typed, setTyped] = useState('')
  const [selected, setSelected] = useState(0)
  const close = () => dialog.current?.close()
  const backdropPress = useBackdropPress(close)
  const summaries = walletSummaries.value
  const shown = shownWallets.value
  const here = shown.filter(
    (wallet): wallet is Extract<ShownWallet, { kind: 'here' }> => wallet.kind === 'here',
  )
  const local = shown.filter(
    (wallet): wallet is Extract<ShownWallet, { kind: 'saffron' }> => wallet.kind === 'saffron',
  )
  const ordered = walletsInOrder(here, summaries)
  const wallets = [...ordered.first, ...ordered.rest].filter((wallet) =>
    matchesName(wallet.name, typed),
  )
  const localOnly = local.filter((wallet) => matchesName(wallet.name, typed))
  const actionCandidates: Extract<PaletteEntry, { kind: 'action' }>[] = [
    { id: 'action-home', kind: 'action', label: 'All wallets', href: '/' },
    { id: 'action-new', kind: 'action', label: 'New wallet', href: '/new' },
  ]
  const actions = actionCandidates.filter(
    (action) => typed.trim() === '' || matchesName(action.label, typed),
  )

  const entries: PaletteEntry[] = [
    ...wallets.map(
      (wallet): PaletteEntry => ({
        id: `wallet-${wallet.secret}`,
        kind: 'wallet',
        name: wallet.name,
        secret: wallet.secret,
        kept: wallet.network !== null,
        href: walletPath(walletIdOf(wallet.secret)),
      }),
    ),
    ...localOnly.map(
      (wallet): PaletteEntry => ({
        id: `saffron-${wallet.saffronWalletId}`,
        kind: 'saffron',
        name: wallet.name,
        href: '/',
      }),
    ),
    ...actions,
  ]
  const activeIndex = entries.length === 0 ? -1 : Math.min(selected, entries.length - 1)

  // Closed as a dialog closes even when its owner takes it off the page, so the focus goes back
  // to what opened it.
  useLayoutEffect(() => {
    const opened = dialog.current

    opened?.showModal()
    input.current?.focus()

    return () => opened?.close()
  }, [])

  function openEntry(entry: PaletteEntry | undefined) {
    if (!entry) return

    close()
    navigate(entry.href)
  }

  // The field's keys alone: the arrows choose a row and Enter opens it. A row that has the focus
  // is a button, and opens as one.
  function handleKey(event: KeyboardEvent) {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0

    if (step !== 0 && entries.length > 0) {
      const next = (activeIndex + step + entries.length) % entries.length

      event.preventDefault()
      setSelected(next)
      rows.current?.children[next]?.scrollIntoView({ block: 'nearest' })
      return
    }

    if (event.key === 'Enter' && activeIndex >= 0) {
      event.preventDefault()
      openEntry(entries[activeIndex])
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-label="Quick switcher"
      data-testid="command-palette"
      onClose={onClose}
      {...backdropPress}
      class={dialogClass}
    >
      <div class="flex items-center gap-2.5 border-b border-line px-4 py-3">
        <span class="shrink-0 text-content-faint" aria-hidden="true">
          <SearchIcon size={15} />
        </span>
        <input
          ref={input}
          type="text"
          autocomplete="off"
          spellcheck={false}
          aria-label="Jump to wallet or action"
          placeholder="Jump to wallet or action…"
          value={typed}
          onKeyDown={handleKey}
          onInput={(event) => {
            setTyped(event.currentTarget.value)
            setSelected(0)
          }}
          class="min-w-0 flex-1 bg-transparent text-[14px] text-content placeholder:text-content-faint focus:outline-none"
        />
        <kbd class="rounded-[5px] border border-line bg-sub-band px-1.5 py-0.5 font-mono text-[10px] text-content-faint">
          ESC
        </kbd>
      </div>

      <div class="max-h-[min(22rem,55vh)] overflow-y-auto p-2">
        {entries.length === 0 ? (
          <p class="px-3 py-6 text-center text-[13px] text-content-muted">No matching wallets.</p>
        ) : (
          <ul ref={rows} class="flex flex-col gap-0.5">
            {entries.map((entry, index) => {
              const active = index === activeIndex

              return (
                <li key={entry.id}>
                  <button
                    type="button"
                    onMouseMove={() => setSelected(index)}
                    onClick={() => openEntry(entry)}
                    class={[
                      'flex w-full items-center gap-2.5 rounded-control px-2.5 py-2 text-left text-[13.5px] transition-colors',
                      active
                        ? 'bg-surface-raised text-content'
                        : 'text-content-muted hover:bg-surface-raised hover:text-content',
                    ].join(' ')}
                  >
                    {entry.kind === 'wallet' && (
                      <>
                        <VaultMonogram
                          name={entry.name}
                          size="sm"
                          tone={active ? 'accent' : 'default'}
                        />
                        <span class="min-w-0 flex-1 truncate font-semibold text-content">
                          {entry.name}
                        </span>
                        <WalletStatus state={summaries.get(entry.secret)} kept={entry.kept} />
                      </>
                    )}
                    {entry.kind === 'saffron' && (
                      <>
                        <VaultMonogram name={entry.name} size="sm" />
                        <span class="min-w-0 flex-1 truncate font-semibold text-content">
                          {entry.name}
                        </span>
                        <span class="shrink-0 text-[11.5px] text-content-faint">
                          Only in Saffron
                        </span>
                      </>
                    )}
                    {entry.kind === 'action' && (
                      <>
                        <span
                          aria-hidden="true"
                          class="flex size-6 shrink-0 items-center justify-center rounded-[6px] border border-line bg-sub-band text-content-muted"
                        >
                          {entry.href === '/new' ? (
                            <PlusIcon size={12} />
                          ) : (
                            <ChevronRightIcon size={12} />
                          )}
                        </span>
                        <span class="min-w-0 flex-1 truncate font-medium text-content">
                          {entry.label}
                        </span>
                      </>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </dialog>
  )
}
