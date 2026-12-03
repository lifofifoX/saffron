import { Button, ChevronDownIcon, openerClass } from '@saffron/ui'
import { useId, useState } from 'preact/hooks'
import { type ListedWallet, walletList } from '../../account/wallet-list'
import { walletIdOf } from '../../events/wallet-keys'
import { BackupFile } from '../components/backup-file'
import { FindField } from '../components/find-field'
import { VaultMonogram, WalletKeyword } from '../components/keywords'
import { Link } from '../components/link'
import { MenuButton, MenuPanel, menuItemClass } from '../components/menu'
import { WalletStatus } from '../components/wallet-status'
import { navigate } from '../navigation'
import { walletPath } from '../routes'
import { walletSummaries } from '../use-wallet-summaries'
import { matchesName, walletsInOrder } from '../wallet-order'

type WalletMenuProps = { current: ListedWallet; onForget: (secret: string) => void }

// A list longer than this gets a field to find a wallet by name.
export const findFrom = 8

// The wallet whose page is open names it in the bar, and opens the account's others: those it can
// act on first, then the rest by name. Forgetting drops the open wallet's copy from the list, so
// its row asks first.
export function WalletMenu({ current, onForget }: WalletMenuProps) {
  const id = useId()
  const [typed, setTyped] = useState('')
  const [asking, setAsking] = useState(false)
  const summaries = walletSummaries.value
  const { first, rest } = walletsInOrder(walletList.value, summaries)
  const found = [...first, ...rest].filter((wallet) => matchesName(wallet.name, typed))

  function reset() {
    setTyped('')
    setAsking(false)
  }

  return (
    <>
      <h1 class="flex min-w-0">
        <MenuButton menu={id} anchor="wallet" class={`${openerClass} text-[15px] font-semibold`}>
          <span class="truncate">{current.name}</span>
          <span class="shrink-0 text-content-faint">
            <ChevronDownIcon size={15} />
          </span>
        </MenuButton>
      </h1>
      <MenuPanel
        id={id}
        anchor="wallet"
        label="Wallets"
        role="dialog"
        side="left"
        class="w-[min(22rem,calc(100vw-4rem))]"
        onClose={reset}
      >
        {(close) => (
          <>
            {walletList.value.length >= findFrom && (
              <FindField
                value={typed}
                class="mb-1.5 h-9"
                autoFocus
                onValueChange={setTyped}
                onEnter={() => {
                  if (!found[0]) return

                  close()
                  navigate(walletPath(walletIdOf(found[0].secret)))
                }}
              />
            )}
            {found.length === 0 ? (
              <p class="px-2.5 py-2 text-sm text-content-muted">No wallet by that name.</p>
            ) : (
              <ul class="flex max-h-[min(22.5rem,50vh)] flex-col gap-0.5 overflow-y-auto">
                {found.map((wallet) => {
                  const shown = wallet.secret === current.secret

                  return (
                    <li key={wallet.secret}>
                      <Link
                        href={walletPath(walletIdOf(wallet.secret))}
                        current={shown}
                        onNavigate={close}
                        class={`${menuItemClass} ${shown ? 'bg-content/8' : ''}`}
                      >
                        <VaultMonogram
                          name={wallet.name}
                          size="sm"
                          tone={shown ? 'accent' : 'default'}
                        />
                        <span class="min-w-0 flex-1 truncate font-medium">{wallet.name}</span>
                        <WalletStatus
                          state={summaries.get(wallet.secret)}
                          kept={wallet.backup !== null}
                        />
                      </Link>
                    </li>
                  )
                })}
              </ul>
            )}
            <div class="mt-1.5 flex flex-col gap-px border-t border-line pt-1.5 text-content-muted">
              <Link href="/" onNavigate={close} class={menuItemClass}>
                All wallets
              </Link>
              <Link href="/new" onNavigate={close} class={menuItemClass}>
                New wallet
              </Link>
              <BackupFile class={menuItemClass} onPick={close} />
              {asking ? (
                <div
                  class="flex flex-col gap-2 py-2 pr-1 pl-2.5 text-sm text-content"
                  data-testid="forget-wallet"
                >
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                      <span>Forget </span>
                      <WalletKeyword name={current.name} />
                      <span>?</span>
                    </span>
                    <div class="flex shrink-0 items-center gap-1.5">
                      <Button
                        variant="danger"
                        size="small"
                        onClick={() => {
                          close()
                          onForget(current.secret)
                        }}
                      >
                        Forget
                      </Button>
                      <Button variant="ghost" size="small" onClick={() => setAsking(false)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                  <p class="text-xs text-content-muted">
                    Reopen anytime via invite link, backup, or Saffron.
                  </p>
                </div>
              ) : (
                <button type="button" class={menuItemClass} onClick={() => setAsking(true)}>
                  <span class="truncate">Forget {current.name}…</span>
                </button>
              )}
            </div>
          </>
        )}
      </MenuPanel>
    </>
  )
}
