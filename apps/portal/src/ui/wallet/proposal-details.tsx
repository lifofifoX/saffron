import type { EsploraClient } from '@saffron/chain'
import type { ChainTip } from '@saffron/core'
import {
  AddressText,
  AmountDisplay,
  type BadgeTone,
  Button,
  ChevronDownIcon,
  CopyIconButton,
  downloadFile,
  ExplorerLink,
  formatFeeRate,
  formatSats,
  InscriptionNames,
  MoreIcon,
  Notice,
  SecretFields,
  secretsOf,
  shortTransactionId,
  spendConditionsOf,
  spendPathRow,
  transactionUrl,
} from '@saffron/ui'
import type { ComponentChildren } from 'preact'
import { useId, useState } from 'preact/hooks'
import type { SetupEvent, WalletEvent } from '../../events/wallet-events'
import {
  describeProposal,
  isBroadcast,
  paymentsOf,
  signersOf,
  statusTone,
} from '../../format/proposal-status'
import type { BuiltWallet } from '../../setup/wallet-setup'
import { psbtFile, signaturesFromPsbt } from '../../signers/file-signer'
import type { Signer } from '../../signers/signer'
import { signerChoices } from '../../signers/signers'
import { broadcastProposal, isReplaceable } from '../../spend/proposal-actions'
import type { ProposalView } from '../../spend/proposal-views'
import { BitcoinAmount } from '../components/bitcoin-amount'
import { FileButton } from '../components/file-button'
import { iconButtonClass } from '../components/icon-button-class'
import { SignerKeyword, WalletKeyword } from '../components/keywords'
import { MenuButton, MenuPanel, menuItemClass } from '../components/menu'
import { errorMessage } from '../error-message'

const statusTextClasses: Record<BadgeTone, string> = {
  neutral: 'text-content-muted',
  accent: 'text-accent-strong',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
}

const statusDotClasses: Record<BadgeTone, string> = {
  neutral: 'bg-content-faint',
  accent: 'bg-accent',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
}

type ProposalHeadProps = { view: ProposalView; labelOf: (position: number) => string }

// What a proposal sends, and where it stands, heading the inspector drawer. The status wraps
// freely so full signer lists and invalidity reasons never clip in the drawer.
export function ProposalHead({ view, labelOf }: ProposalHeadProps) {
  const payments = paymentsOf(view)
  const isInscription = payments.some((output) => output.kind === 'inscription')
  const tone = statusTone(view.status)
  const eyebrow =
    payments.length === 0
      ? 'Timelock refresh'
      : isInscription
        ? 'Inscription proposal'
        : 'Spend proposal'

  return (
    <div class="flex flex-col gap-2">
      <span class="text-[11px] font-medium tracking-wider text-content-faint uppercase">
        {eyebrow}
      </span>
      {payments.length === 0 ? (
        <span class="text-[28px] leading-none font-semibold tracking-tight">Refresh</span>
      ) : (
        <AmountDisplay sats={payments.reduce((total, output) => total + output.value, 0n)} />
      )}
      <p class="flex items-start gap-2 pt-0.5 text-[13.5px] leading-snug font-medium">
        <span
          aria-hidden="true"
          class={`mt-[5px] size-2 shrink-0 rounded-full ${statusDotClasses[tone]}`}
        />
        <span class={statusTextClasses[tone]} data-testid="proposal-status">
          {describeProposal(view, labelOf)}
        </span>
      </p>
    </div>
  )
}

type ProposalDetailsProps = {
  view: ProposalView
  setup: SetupEvent
  wallet: BuiltWallet
  tip: ChainTip
  esplora: EsploraClient
  member: boolean // only members' signatures and proposals count
  mine: boolean // only its author can cancel it
  labelOf: (position: number) => string
  ownKeys: ReadonlySet<number>
  post: (event: WalletEvent) => Promise<void>
  broadcasted: () => void
  replace: () => void
}

type Extra = { label: string } & ({ run: () => void } | { file: (file: File) => void })

const outputLabels = { recipient: 'To', inscription: 'Inscription to', change: 'Change' } as const

// Visual flow strip, live signer checklist with signer keywords, consensus-first facts table,
// and pinned bottom action bar.
export function ProposalDetails({
  view,
  setup,
  wallet,
  tip,
  esplora,
  member,
  mine,
  labelOf,
  ownKeys,
  post,
  broadcasted,
  replace,
}: ProposalDetailsProps) {
  const menu = useId()
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [secrets, setSecrets] = useState<string[]>([])
  const signingRequest = {
    view,
    network: setup.network,
    walletName: setup.name,
    analysis: wallet.analysis,
  }
  const { proposal, status, open, signable, broadcast } = view
  const ready = signable !== null && status.kind === 'ready'
  const { lead, rest } = signerChoices(member && signable !== null && !ready)
  const signers = signersOf(view)
  const signedSet = new Set(signers)
  const pathKeys = signable
    ? [...new Set(signable.path.signers.flatMap((group) => group.keys))]
    : []
  const pathRow = signable ? spendPathRow(spendConditionsOf(signable.path), labelOf, tip) : null
  const showPathFact =
    signable !== null &&
    (wallet.analysis.paths.length > 1 ||
      signable.path.older !== null ||
      signable.path.after !== null)
  const sentCoin =
    signable?.checked.plan.outputs[0]?.kind === 'inscription'
      ? signable.checked.plan.inputs[0]
      : undefined
  const hashes = signable?.path.hashes ?? []
  const preimages = secretsOf(hashes, secrets)
  // Once a signature verifies, only a replacement can drop a proposal.
  const cancellable = mine && open !== null && open.collected.signatures.length === 0
  const payments = paymentsOf(view)
  const change = view.outputs.filter((output) => output.kind === 'change')
  const plan = signable?.checked.plan ?? broadcast?.checked.plan ?? null
  const firstDestination = payments[0]?.address ?? ''

  async function run(action: () => Promise<void>) {
    setWorking(true)
    setError(null)

    try {
      await action()
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setWorking(false)
    }
  }

  const sign = (signer: Signer) => run(async () => post(await signer.sign(signingRequest)))
  const extras: Extra[] = [
    ...rest.map((signer) => ({ label: `Sign with ${signer.name}`, run: () => sign(signer) })),
    ...(signable
      ? [
          {
            label: 'Download PSBT',
            run: () =>
              run(async () =>
                downloadFile(await psbtFile(view, setup.name), 'application/octet-stream'),
              ),
          },
        ]
      : []),
    ...(signable && member
      ? [
          {
            label: 'Add signed PSBT',
            file: (file: File) =>
              run(async () =>
                post(await signaturesFromPsbt(view, new Uint8Array(await file.arrayBuffer()))),
              ),
          },
        ]
      : []),
    ...(member && isReplaceable(view) ? [{ label: 'Replace', run: replace }] : []),
    ...(cancellable
      ? [
          {
            label: 'Cancel proposal',
            run: () => run(() => post({ kind: 'cancel', txid: proposal.txid })),
          },
        ]
      : []),
  ]
  const [first, ...others] = extras
  // With nothing to broadcast and no signer to lead, as in a browser with no wallet to call or for
  // a reader who is no member, the first of the rest is a button of its own.
  const offered = !ready && !lead && first && 'run' in first ? first : null
  const tucked = offered ? others : extras

  return (
    <div class="flex min-h-full flex-col gap-5" data-testid="proposal" data-txid={proposal.txid}>
      <div class="flex flex-wrap items-center gap-2 rounded-control border border-line bg-sub-band px-3.5 py-2.5 text-[12.5px]">
        <WalletKeyword name={setup.name} withMonogram />
        <span aria-hidden="true" class="text-content-faint">
          →
        </span>
        {payments.length === 0 ? (
          <span class="font-medium text-content-muted">Back to this wallet</span>
        ) : (
          <span class="min-w-0 truncate font-mono text-content-muted">
            {firstDestination.slice(0, 10)}…{firstDestination.slice(-8)}
            {payments.length > 1 ? ` +${payments.length - 1}` : ''}
          </span>
        )}
      </div>

      {signable && (
        <section class="overflow-hidden rounded-control border border-line bg-sub-band/60">
          <div class="flex items-center justify-between gap-2 border-b border-line bg-sub-band px-3.5 py-2">
            <span class="text-[11px] font-medium tracking-wider text-content-faint uppercase">
              Signatures
            </span>
            <span class="truncate text-[12px] text-content-muted" data-testid="proposal-signers">
              {signers.length === 0 ? 'Nobody yet' : signers.map(labelOf).join(', ')}
            </span>
          </div>
          <ul class="divide-y divide-line">
            {pathKeys.map((position) => {
              const hasSigned = signedSet.has(position)
              const own = ownKeys.has(position)

              return (
                <li
                  key={position}
                  class="flex items-center justify-between gap-3 px-3.5 py-2.5 text-[12.5px]"
                >
                  <SignerKeyword
                    name={wallet.keyNames[position] ?? ''}
                    own={own}
                    signed={hasSigned}
                  />
                  <span
                    class={
                      hasSigned
                        ? 'font-medium text-success'
                        : own && status.kind === 'collecting'
                          ? 'font-medium text-accent-strong'
                          : 'text-content-faint'
                    }
                  >
                    {hasSigned
                      ? 'Signed'
                      : own && status.kind === 'collecting'
                        ? 'Waiting on you'
                        : 'Pending'}
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      <dl class="divide-y divide-line overflow-hidden rounded-control border border-line bg-sub-band/60 text-[13.5px]">
        {payments.map((output, position) => (
          <Fact key={`${position}-${output.address}`} label={outputLabels[output.kind]}>
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0 flex-1">
                <AddressText address={output.address} />
                {payments.length > 1 && (
                  <BitcoinAmount
                    sats={output.value}
                    class="mt-0.5 block text-[12.5px] text-content-muted"
                  />
                )}
              </div>
              <CopyIconButton value={output.address} label="Copy recipient address" />
            </div>
          </Fact>
        ))}
        {change.map((output, position) => (
          <Fact key={`${position}-${output.address}`} label={outputLabels.change}>
            <details class="group">
              <summary class="flex cursor-pointer list-none items-center gap-1.5 rounded-control [&::-webkit-details-marker]:hidden">
                <BitcoinAmount sats={output.value} />
                <span class="text-content-muted">back to wallet</span>
                <span class="text-content-faint transition-transform group-open:rotate-180">
                  <ChevronDownIcon size={14} />
                </span>
              </summary>
              <div class="mt-1.5">
                <AddressText address={output.address} />
              </div>
            </details>
          </Fact>
        ))}
        {plan && (
          <Fact label="Fee">
            <span class="flex flex-wrap items-baseline gap-x-1.5 tabular-nums">
              <span class="font-medium text-content">{formatSats(plan.fee)} SATS</span>
              <span class="text-[12.5px] text-content-muted">({formatFeeRate(plan.feeRate)})</span>
            </span>
          </Fact>
        )}
        {showPathFact && pathRow && (
          <Fact label="Spend path">
            <span class="text-content">{pathRow.who}</span>
            {pathRow.when && (
              <span class="text-[12.5px] font-medium text-accent-strong tabular-nums">
                {pathRow.when}
              </span>
            )}
            {pathRow.estimate && (
              <span class="text-[12px] text-content-faint">{pathRow.estimate}</span>
            )}
          </Fact>
        )}
        <Fact label="Transaction">
          <div class="flex items-center justify-between gap-2">
            <span class="font-mono text-[12.5px] text-content-muted">
              <ExplorerLink
                url={isBroadcast(status) ? transactionUrl(setup.network, proposal.txid) : null}
              >
                {shortTransactionId(proposal.txid)}
              </ExplorerLink>
            </span>
            <CopyIconButton value={proposal.txid} label="Copy transaction ID" />
          </div>
        </Fact>
      </dl>

      {sentCoin && (
        <div class="flex flex-col gap-1.5 text-[13px]" data-testid="proposal-inscriptions">
          <span class="font-medium text-content-muted">Moves to recipient</span>
          <InscriptionNames
            inscriptions={sentCoin.inscriptions.map((id) => ({ id, number: null }))}
            count={sentCoin.inscriptionCount}
          />
        </div>
      )}

      {signable && signable.skipped > 0 && (
        <Notice tone="warning">
          Left out {signable.skipped === 1 ? 'one set' : `${signable.skipped} sets`} of signatures
          that don't verify.
        </Notice>
      )}

      {status.kind === 'cancelled' && signable && member && (
        <p class="text-[13px] text-content-muted">
          Cancelled before anyone signed. Signing reopens it.
        </p>
      )}

      {ready && <SecretFields hashes={hashes} values={secrets} onChange={setSecrets} />}
      {error && <Notice>{error}</Notice>}

      {(ready || lead || extras.length > 0) && (
        <div class="sticky -bottom-5 -mx-6 -mb-5 mt-auto flex items-center justify-end gap-2 border-t border-line bg-surface/95 px-6 py-4 backdrop-blur-sm">
          {tucked.length > 0 && (
            <>
              <MenuButton
                menu={menu}
                anchor="proposal"
                label="More"
                testId="proposal-more"
                class={iconButtonClass}
              >
                <MoreIcon size={18} />
              </MenuButton>
              <MenuPanel
                id={menu}
                anchor="proposal"
                label="More"
                role="dialog"
                side="right"
                class="w-52"
              >
                {(close) =>
                  tucked.map((extra) =>
                    'file' in extra ? (
                      <FileButton
                        key={extra.label}
                        label={extra.label}
                        accept=".psbt,.txt"
                        class={menuItemClass}
                        onFile={(file) => {
                          close()
                          extra.file(file)
                        }}
                      />
                    ) : (
                      <button
                        key={extra.label}
                        type="button"
                        class={menuItemClass}
                        disabled={working}
                        onClick={() => {
                          close()
                          extra.run()
                        }}
                      >
                        {extra.label}
                      </button>
                    ),
                  )
                }
              </MenuPanel>
            </>
          )}
          {offered && (
            <Button variant="secondary" disabled={working} onClick={offered.run}>
              {offered.label}
            </Button>
          )}
          {ready && (
            <Button
              loading={working}
              disabled={preimages.some((preimage) => preimage === '')}
              onClick={() =>
                run(async () => {
                  await broadcastProposal(view, esplora, preimages)
                  broadcasted()
                })
              }
            >
              Broadcast
            </Button>
          )}
          {lead && (
            <Button loading={working} onClick={() => sign(lead)}>
              Sign with {lead.name}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

function Fact({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <div class="grid grid-cols-[6.25rem_minmax(0,1fr)] gap-3 px-3.5 py-3">
      <dt class="text-[12.5px] text-content-muted">{label}</dt>
      <dd class="flex min-w-0 flex-col gap-0.5">{children}</dd>
    </div>
  )
}
