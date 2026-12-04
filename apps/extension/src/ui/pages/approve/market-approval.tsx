import { maximumInscriptionsPerCoin } from '@saffron/core'
import { formatBitcoin, formatFeeRate, formatSats, groupClass, Notice } from '@saffron/ui'
import type { ApprovalView } from '../../../shared/approval-types'
import { firstOutputCount, useFirstRows } from '../../hooks/first-rows'
import type { ApprovalActions } from './approval-app'
import { ApprovalInscriptionCard, CopyableAddress } from './approval-inscriptions'
import { ApprovalLayout, Section } from './approval-layout'
import { OutputRow } from './output-address'

type MarketView = Extract<ApprovalView, { kind: 'market-package' }>

function amount(value: string | bigint) {
  return `${formatBitcoin(BigInt(value))} BTC`
}

export function MarketApproval({ view, actions }: { view: MarketView; actions: ApprovalActions }) {
  const listing = view.operation === 'listing'
  const [payout] = view.payouts
  const singlePayout = listing && view.payouts.length === 1 && payout
  const { shown, showAll } = useFirstRows(view.outputs, view.walletId, firstOutputCount)
  const sellers = new Set(
    view.assets.flatMap(({ sellingWallet }) => (sellingWallet ? [sellingWallet] : [])),
  )

  const summaryLabel = singlePayout
    ? view.assets.length > 1
      ? 'Payout for the whole lot'
      : 'Seller payout'
    : listing
      ? 'Payout if all listings sell'
      : 'Wallet spend'
  const summaryAmount = singlePayout
    ? BigInt(singlePayout.value)
    : listing
      ? view.payouts.reduce((total, item) => total + BigInt(item.value), 0n)
      : BigInt(view.leaving)

  return (
    <ApprovalLayout
      origin={view.origin}
      title={listing ? 'List inscriptions' : 'Buy inscriptions'}
      headerBadge={listing ? 'Listing' : 'Purchase'}
      approveLabel={listing ? 'Sign listing' : 'Sign purchase'}
      walletId={view.walletId}
      walletName={view.walletName}
      actions={actions}
    >
      <div class={groupClass}>
        <section class="px-3.5 py-3">
          <h2 class="text-xs font-medium text-content-muted">{summaryLabel}</h2>
          <p class="mt-1 text-[22px] leading-tight font-semibold tracking-tight tabular-nums">
            {formatBitcoin(summaryAmount)}{' '}
            <span class="text-[15px] font-medium text-content-muted">BTC</span>
          </p>
          {singlePayout && (
            <div class="mt-2.5 flex flex-col gap-1 border-t border-line pt-2.5">
              <span class="inline-flex items-center gap-1.5 text-[11px] font-medium text-content-faint">
                <span class="size-1.5 shrink-0 rounded-full bg-bitcoin" aria-hidden="true" />
                Paid to your address
              </span>
              <CopyableAddress address={singlePayout.address} label="Copy payout address" />
            </div>
          )}
        </section>
        {!listing && (
          <section class="flex items-center justify-between gap-3 rounded-b-[calc(var(--saffron-radius-group)-1px)] border-t border-line balance-parts px-3.5 py-2.5 text-xs">
            <h2 class="font-medium text-content-muted">Network fee</h2>
            <p class="text-right tabular-nums">
              <span class="font-medium">{formatSats(BigInt(view.fee))} SATS</span>{' '}
              <span class="text-content-muted">· up to {formatFeeRate(view.feeRate)}</span>
            </p>
          </section>
        )}
      </div>
      {view.warnings.map((warning) => (
        <Notice key={warning} tone="warning">
          {warning}
        </Notice>
      ))}
      {listing && view.payouts.length > 1 && (
        <Notice tone="warning">
          These listings share one recovery. If one sells, recovering the rest needs extra SATS.
        </Notice>
      )}
      {view.walletsPastRestoreWindow.map(({ id, name }) => (
        <Notice key={id} tone="warning">
          Restoring {name} may miss a payment because its address is beyond the wallet’s recovery
          window.
        </Notice>
      ))}
      {[...sellers].map((name) => (
        <Notice key={name} tone="warning">
          This purchase includes inscriptions from your wallet {name}.
        </Notice>
      ))}
      <Section label={listing ? 'Inscriptions to list' : 'Inscriptions to receive'}>
        {view.assets.map((asset, index) => (
          <div key={asset.outpoint} class={`flex flex-col gap-2.5 px-3.5 py-3 ${groupClass}`}>
            {listing && !singlePayout && view.payouts[index] && (
              <div class="flex flex-col gap-1 border-b border-line pb-2.5 text-xs">
                <span class="text-content-muted">
                  Seller payout{' '}
                  <span class="font-semibold text-content tabular-nums">
                    {amount(view.payouts[index].value)}
                  </span>
                </span>
                <CopyableAddress
                  address={view.payouts[index].address}
                  label="Copy payout address"
                />
              </div>
            )}
            <AssetInscriptions asset={asset} />
          </div>
        ))}
      </Section>
      {!listing && (
        <Section label="Purchase outputs">
          <ul class={`flex flex-col divide-y divide-line ${groupClass}`}>
            {shown.map((output, index) => (
              <OutputRow key={index} output={output} layout="lanes" />
            ))}
          </ul>
          {showAll}
        </Section>
      )}
    </ApprovalLayout>
  )
}

function AssetInscriptions({ asset }: { asset: MarketView['assets'][number] }) {
  const { shown, showAll } = useFirstRows(
    asset.inscriptions,
    asset.outpoint,
    maximumInscriptionsPerCoin,
  )
  const postage = `${formatSats(BigInt(asset.value))} SATS`
  const [only] = shown

  if (asset.inscriptions.length === 1 && only) {
    return (
      <ApprovalInscriptionCard
        inscription={only}
        subtext={postage}
        size="medium"
        idLabel="Inscription ID"
      />
    )
  }

  return (
    <div class="flex flex-col gap-2.5">
      <div class="flex items-center justify-between text-xs text-content-muted tabular-nums">
        <span>{asset.inscriptions.length.toLocaleString('en-US')} inscriptions on this coin</span>
        <span>{postage}</span>
      </div>
      <div class="flex flex-col divide-y divide-line">
        {shown.map((inscription) => (
          <div key={inscription.id} class="py-2.5 first:pt-0 last:pb-0">
            <ApprovalInscriptionCard
              inscription={inscription}
              size="small"
              idLabel="Inscription ID"
            />
          </div>
        ))}
      </div>
      {showAll}
    </div>
  )
}
