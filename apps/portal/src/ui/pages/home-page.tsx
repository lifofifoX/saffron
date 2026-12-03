import { Button, buttonClasses, groupClass, groupRowClass, Notice } from '@saffron/ui'
import { useState } from 'preact/hooks'
import type { PortalSession } from '../../account/session'
import { type ShownWallet, shownWallets } from '../../account/shown-wallets'
import { walletIdOf } from '../../events/wallet-keys'
import { BackupFile } from '../components/backup-file'
import { BitcoinAmount } from '../components/bitcoin-amount'
import { FindField } from '../components/find-field'
import { QuorumTag, VaultMonogram } from '../components/keywords'
import { Link, LinkButton } from '../components/link'
import { WalletStatus } from '../components/wallet-status'
import { walletPath } from '../routes'
import { findFrom } from '../shell/wallet-menu'
import { type SetUp, useSetUp } from '../use-set-up'
import { type SummaryState, useWalletSummaries } from '../use-wallet-summaries'
import { matchesName, walletsInOrder } from '../wallet-order'

// What the wallets under Only in Saffron are, and what sharing one is for.
const onlyInSaffronNote =
  'In your Saffron, not at this portal: share one to sign with cosigners here.'

// On a wallet Saffron keeps an invite link to that the relay has nothing for: sharing sets it up
// at that link again, which whoever was given the link before can open, so the row says so before
// anyone shares it. The whole of it, with the list's other outcome, is its tooltip.
const sharedBeforeNote = 'Sharing reopens it for everyone who has its invite link.'
const sharedBeforeDetail =
  'Saffron keeps the invite link this wallet was shared at before. Sharing sets it up there again, unless your list already has the wallet at another link, which opens instead.'

type WalletHere = Extract<ShownWallet, { kind: 'here' }>
type LocalSaffronItem = { saffronWalletId: string; name: string; secret?: string }

const listClass = `flex flex-col divide-y divide-line overflow-hidden ${groupClass}`
const rowClass = 'flex min-h-[54px] flex-wrap items-center gap-x-3 gap-y-1.5 px-5 py-2.5'

// Every wallet once: those the account can act on, then the rest by name, then Saffron's own
// wallets that can be shared here to coordinate with cosigners.
export function HomePage({ session }: { session: PortalSession }) {
  const [typed, setTyped] = useState('')
  const wallets = shownWallets.value
  const here = wallets.filter((wallet): wallet is WalletHere => wallet.kind === 'here')
  const summaries = useWalletSummaries(here, session)
  const setUp = useSetUp()

  const shared: WalletHere[] = []
  const local: LocalSaffronItem[] = []

  for (const wallet of wallets) {
    if (wallet.kind === 'saffron') {
      local.push({ saffronWalletId: wallet.saffronWalletId, name: wallet.name })
      continue
    }

    // A wallet Saffron keeps an invite link to that the relay has nothing for, such as on a
    // relay that started fresh, with no copy in the list: offer to share it again under that secret.
    if (wallet.saffronWalletId && !wallet.network && isEmpty(summaries.get(wallet.secret))) {
      local.push({
        saffronWalletId: wallet.saffronWalletId,
        name: wallet.name,
        secret: wallet.secret,
      })
      continue
    }

    shared.push(wallet)
  }

  const found = <Wallet extends { name: string }>(list: readonly Wallet[]) =>
    list.filter((wallet) => matchesName(wallet.name, typed))
  const ordered = walletsInOrder(shared, summaries)
  const first = found(ordered.first)
  const rest = found(ordered.rest)
  const foundLocal = found(local)
  const count = shared.length + local.length

  return (
    <section class="flex flex-col gap-6">
      <div class="flex flex-wrap items-center gap-2.5">
        <div class="mr-auto flex items-center gap-2.5">
          <h1 class="text-[22px] leading-tight font-semibold tracking-tight">Wallets</h1>
          {count > 0 && <QuorumTag>{count}</QuorumTag>}
        </div>
        {count >= findFrom && <FindField value={typed} class="w-52" onValueChange={setTyped} />}
        <BackupFile class={buttonClasses('ghost', 'small')} />
        {count > 0 && (
          <LinkButton href="/new" variant="primary" size="small">
            New wallet
          </LinkButton>
        )}
      </div>

      {setUp.error && <Notice>{setUp.error}</Notice>}

      {count === 0 && (
        <div class={`flex flex-col items-start gap-4 p-6 ${groupClass}`}>
          <div class="flex flex-col gap-1">
            <h2 class="text-[15px] font-semibold">No wallets yet</h2>
            <p class="text-[13.5px] text-content-muted">
              Create a new wallet, open a backup file, or follow a cosigner's invite link.
            </p>
          </div>
          <LinkButton href="/new">New wallet</LinkButton>
        </div>
      )}

      {count > 0 && first.length + rest.length + foundLocal.length === 0 && (
        <p class="text-[14px] text-content-muted">No wallet by that name.</p>
      )}

      {first.length > 0 && (
        <section class="flex flex-col gap-2.5">
          <h2 class="text-[12px] font-medium tracking-wider text-content-faint uppercase">
            Needs attention
          </h2>
          <WalletRows wallets={first} summaries={summaries} testId="waiting-list" />
        </section>
      )}

      {rest.length > 0 && (
        <section class="flex flex-col gap-2.5">
          {first.length > 0 && (
            <h2 class="text-[12px] font-medium tracking-wider text-content-faint uppercase">
              All wallets
            </h2>
          )}
          <WalletRows wallets={rest} summaries={summaries} />
        </section>
      )}

      {foundLocal.length > 0 && (
        <section class="flex flex-col gap-2.5">
          <div class="flex flex-col gap-1">
            <h2 class="text-[12px] font-medium tracking-wider text-content-faint uppercase">
              Only in Saffron
            </h2>
            <p class="text-[13px] text-content-muted" data-testid="only-in-saffron-note">
              {onlyInSaffronNote}
            </p>
          </div>
          <ul class={listClass}>
            {foundLocal.map((wallet) => (
              <SaffronRow
                key={wallet.secret ?? wallet.saffronWalletId}
                wallet={wallet}
                secret={wallet.secret}
                setUp={setUp}
              />
            ))}
          </ul>
        </section>
      )}
    </section>
  )
}

function isEmpty(state: SummaryState | undefined): boolean {
  return state?.kind === 'read' && state.summary.kind === 'empty'
}

type WalletRowsProps = {
  wallets: readonly WalletHere[]
  summaries: ReadonlyMap<string, SummaryState>
  testId?: string
}

function WalletRows({ wallets, summaries, testId }: WalletRowsProps) {
  if (wallets.length === 0) return null

  return (
    <ul class={listClass} data-testid={testId}>
      {wallets.map((wallet) => {
        const state = summaries.get(wallet.secret) ?? { kind: 'reading' as const }

        return (
          <li key={wallet.secret} data-testid="wallet-row">
            <Link
              href={walletPath(walletIdOf(wallet.secret))}
              class={`${rowClass} ${groupRowClass}`}
            >
              <VaultMonogram name={wallet.name} size="md" tone={monogramTone(state)} />
              <span class="min-w-0 truncate text-[14.5px] font-semibold text-wallet-keyword-content">
                {wallet.name}
              </span>
              <span
                class="flex min-w-0 flex-1 flex-wrap items-center gap-2"
                data-testid="wallet-summary"
              >
                <Summary state={state} kept={wallet.network !== null} />
              </span>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

function monogramTone(state: SummaryState): 'default' | 'accent' | 'warning' | 'danger' {
  if (state.kind !== 'read') return 'default'
  if (state.summary.kind === 'replaced') return 'danger'
  if (state.summary.kind === 'keys') return 'warning'
  if (state.summary.kind === 'read' && state.summary.waitingOnYou > 0) return 'accent'

  return 'default'
}

// What the wallet waits on, as tags after its name, and what it holds at the row's end. A wallet
// that holds nothing says so quietly, so the ones that do stand out down a long list.
function Summary({ state, kept }: { state: SummaryState; kept: boolean }) {
  if (state.kind === 'reading') {
    return <span class="ml-auto text-[13px] text-content-muted">Reading…</span>
  }

  if (state.kind === 'failed') {
    return <span class="text-[13px] text-danger">Couldn't read it: {state.message}</span>
  }

  const { summary } = state

  return (
    <>
      <WalletStatus state={state} kept={kept} />
      {summary.kind === 'empty' && !kept && (
        <span class="ml-auto text-[13px] text-content-muted">Empty</span>
      )}
      {summary.kind === 'read' && (
        <BitcoinAmount
          sats={summary.totals.total}
          class={`ml-auto text-[14.5px] ${summary.totals.total === 0n ? 'text-content-faint' : 'font-semibold'}`}
        />
      )}
    </>
  )
}

type SaffronRowProps = {
  wallet: { saffronWalletId: string; name: string }
  secret?: string | undefined // of the invite link Saffron keeps, when the relay has nothing for it
  setUp: SetUp
}

function SaffronRow({ wallet, secret, setUp }: SaffronRowProps) {
  return (
    <li
      class="flex min-h-[54px] flex-wrap items-center gap-3 px-5 py-2.5"
      data-testid="saffron-row"
    >
      <VaultMonogram name={wallet.name} size="md" />
      <span class="min-w-0 truncate text-[14.5px] font-semibold text-wallet-keyword-content">
        {wallet.name}
      </span>
      {secret && (
        <span
          title={sharedBeforeDetail}
          class="min-w-0 text-[12.5px] text-content-muted"
          data-testid="shared-before-note"
        >
          {sharedBeforeNote}
        </span>
      )}
      <span class="ml-auto shrink-0">
        <Button
          size="small"
          variant="secondary"
          disabled={setUp.working !== null}
          onClick={() => setUp.start(wallet.saffronWalletId, secret)}
        >
          {setUp.working === wallet.saffronWalletId ? 'Sharing…' : 'Share in portal'}
        </Button>
      </span>
    </li>
  )
}
