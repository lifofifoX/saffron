import { maximumInscriptionsPerCoin } from '@saffron/core'
import {
  ChevronDownIcon,
  formatBitcoin,
  formatFeeRate,
  formatSats,
  groupClass,
  inscriptionLabel,
  Notice,
  WalletIcon,
} from '@saffron/ui'
import { useState } from 'preact/hooks'
import type { ApprovalView } from '../../../shared/approval-types'
import { firstOutputCount, useFirstRows } from '../../hooks/first-rows'
import type { ApprovalActions } from './approval-app'
import {
  ApprovalInscriptionCard,
  ApprovalInscriptionThumb,
  CopyableAddress,
  CopyableInscriptionId,
  eagerApprovalThumbnails,
} from './approval-inscriptions'
import { ApprovalLayout, Section } from './approval-layout'
import { OutputRow } from './output-address'

type MarketView = Extract<ApprovalView, { kind: 'market-package' }>
type MarketAsset = MarketView['assets'][number]

export function MarketApproval({ view, actions }: { view: MarketView; actions: ApprovalActions }) {
  const [addressesOpen, setAddressesOpen] = useState(false)
  const listing = view.operation === 'listing'
  const [payout] = view.payouts
  const singlePayout = listing && view.payouts.length === 1 && payout
  const multiListing = listing && view.payouts.length > 1
  const isLot = Boolean(singlePayout && view.assets.length > 1)
  const totalInscriptions = view.assets.reduce((sum, asset) => sum + asset.inscriptions.length, 0)
  const { shown, showAll } = useFirstRows(view.outputs, view.walletId, firstOutputCount)
  const sellers = new Set(
    view.assets.flatMap(({ sellingWallet }) => (sellingWallet ? [sellingWallet] : [])),
  )

  const title = !listing
    ? 'Buy inscriptions'
    : isLot
      ? `List ${totalInscriptions.toLocaleString('en-US')} inscriptions as a lot`
      : totalInscriptions === 1
        ? 'List inscription'
        : `List ${totalInscriptions.toLocaleString('en-US')} inscriptions`
  const approveLabel = !listing
    ? 'Sign purchase'
    : multiListing
      ? `Sign ${view.payouts.length} listings`
      : 'Sign listing'
  const summaryLabel = !listing
    ? 'Wallet spend'
    : isLot
      ? 'Lot price'
      : singlePayout
        ? 'Listing price'
        : 'Total'
  const summaryCount = multiListing
    ? `${view.payouts.length} listings`
    : isLot
      ? `${totalInscriptions.toLocaleString('en-US')} inscriptions`
      : null
  const summaryAmount = singlePayout
    ? BigInt(singlePayout.value)
    : listing
      ? view.payouts.reduce((total, item) => total + BigInt(item.value), 0n)
      : BigInt(view.leaving)
  const assetsLabel = !listing
    ? 'Inscriptions to receive'
    : multiListing
      ? 'Listings'
      : isLot
        ? 'Included inscriptions'
        : totalInscriptions === 1
          ? 'Inscription'
          : 'Inscriptions'

  const eagerCounts = eagerCountsFor(view.assets)

  return (
    <ApprovalLayout
      origin={view.origin}
      title={title}
      headerBadge={listing ? 'Listing' : 'Purchase'}
      approveLabel={approveLabel}
      walletId={view.walletId}
      walletName={view.walletName}
      actions={actions}
    >
      <div class={groupClass}>
        <section class="px-3.5 py-3">
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-xs font-medium text-content-muted">{summaryLabel}</h2>
            {summaryCount && (
              <span class="text-[11.5px] font-medium text-content-faint tabular-nums">
                {summaryCount}
              </span>
            )}
          </div>
          <p class="mt-1 text-[22px] leading-tight font-semibold tracking-tight tabular-nums">
            {formatBitcoin(summaryAmount)}{' '}
            <span class="text-[15px] font-medium text-content-muted">BTC</span>
          </p>
        </section>
        {listing ? (
          <div class="rounded-b-[calc(var(--saffron-radius-group)-1px)] border-t border-line balance-parts px-3.5 py-2.5">
            {singlePayout ? (
              <div class="flex flex-col gap-1">
                <WalletDestination walletName={view.walletName} />
                <CopyableAddress
                  address={singlePayout.address}
                  label="Copy payout address"
                  compact
                />
              </div>
            ) : (
              <>
                <div class="flex items-center justify-between gap-2">
                  <WalletDestination walletName={view.walletName} />
                  <button
                    type="button"
                    aria-expanded={addressesOpen}
                    onClick={() => setAddressesOpen((open) => !open)}
                    class="-mx-1.5 -my-0.5 inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-content-muted transition-colors duration-150 hover:bg-content/8 hover:text-content"
                  >
                    {addressesOpen ? 'Hide' : 'Addresses'}
                    <span
                      class={`inline-flex transition-transform duration-150 ${addressesOpen ? 'rotate-180' : ''}`}
                      aria-hidden="true"
                    >
                      <ChevronDownIcon size={13} />
                    </span>
                  </button>
                </div>
                {addressesOpen && (
                  <ul class="mt-2 flex flex-col gap-2 border-t border-line pt-2">
                    {view.payouts.map((item, index) => {
                      const asset = view.assets[index]
                      const heading =
                        asset && asset.inscriptions.length > 1
                          ? `Listing ${index + 1} · ${asset.inscriptions.length.toLocaleString('en-US')} inscriptions`
                          : asset?.inscriptions[0]?.number != null
                            ? `Listing ${index + 1} · #${asset.inscriptions[0].number}`
                            : `Listing ${index + 1}`

                      return (
                        <li key={`${index}-${item.address}`} class="flex flex-col gap-0.5">
                          <div class="flex items-center justify-between gap-2 text-[11px] text-content-faint tabular-nums">
                            <span>{heading}</span>
                            <span>{formatBitcoin(BigInt(item.value))} BTC</span>
                          </div>
                          <CopyableAddress
                            address={item.address}
                            label="Copy payout address"
                            compact
                          />
                        </li>
                      )
                    })}
                  </ul>
                )}
              </>
            )}
          </div>
        ) : (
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
      {!listing &&
        view.walletsPastRestoreWindow.map(({ id, name }) => (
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
      <Section label={assetsLabel}>
        {listing ? (
          <ul class={`flex flex-col divide-y divide-line ${groupClass}`}>
            {view.assets.map((asset, index) => (
              <li key={asset.outpoint} class="flex flex-col gap-2 px-3.5 py-3">
                <ListingAsset
                  asset={asset}
                  price={multiListing ? (view.payouts[index]?.value ?? null) : null}
                  eagerCount={eagerCounts[index] ?? 0}
                />
              </li>
            ))}
          </ul>
        ) : (
          view.assets.map((asset, index) => (
            <div key={asset.outpoint} class={`flex flex-col gap-2.5 px-3.5 py-3 ${groupClass}`}>
              <PurchaseAsset asset={asset} eagerCount={eagerCounts[index] ?? 0} />
            </div>
          ))
        )}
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

function WalletDestination({ walletName }: { walletName: string }) {
  return (
    <span class="inline-flex min-w-0 items-center gap-1.5 text-xs font-medium text-content">
      <span class="shrink-0 text-bitcoin" aria-hidden="true">
        <WalletIcon size={14} />
      </span>
      <span class="truncate" title={walletName}>
        {walletName}
      </span>
    </span>
  )
}

function eagerCountsFor(assets: readonly MarketAsset[]): number[] {
  let remaining = eagerApprovalThumbnails

  return assets.map((asset) => {
    const count = Math.min(remaining, asset.inscriptions.length)
    remaining -= count
    return count
  })
}

function ListingAsset({
  asset,
  price,
  eagerCount = 0,
}: {
  asset: MarketAsset
  price: string | null
  eagerCount?: number
}) {
  const { shown, showAll } = useFirstRows(
    asset.inscriptions,
    asset.outpoint,
    maximumInscriptionsPerCoin,
  )
  const coinValue = `${formatSats(BigInt(asset.value))} SATS`
  const [only] = shown
  const priceTag = price !== null && (
    <span class="shrink-0 text-right text-sm leading-snug font-semibold tabular-nums">
      {formatBitcoin(BigInt(price))} <span class="text-xs font-medium text-content-muted">BTC</span>
    </span>
  )

  if (asset.inscriptions.length === 1 && only) {
    const title =
      price !== null
        ? only.number === null
          ? 'Inscription'
          : `#${only.number}`
        : inscriptionLabel(only)

    return (
      <>
        <div class="flex items-center gap-2.5">
          <ApprovalInscriptionThumb
            inscription={only}
            size={price !== null ? 'row' : 'small'}
            eager={eagerCount > 0}
          />
          <div class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="truncate text-sm leading-snug font-semibold">{title}</span>
            <span class="text-[11.5px] text-content-faint tabular-nums">{coinValue}</span>
          </div>
          {priceTag}
        </div>
        <CopyableInscriptionId id={only.id} compact />
      </>
    )
  }

  return (
    <>
      <div class="flex items-baseline justify-between gap-2.5">
        <div class="min-w-0">
          <div class="text-sm leading-snug font-semibold tabular-nums">
            {asset.inscriptions.length.toLocaleString('en-US')} inscriptions on one coin
          </div>
          <div class="text-[11.5px] text-content-faint tabular-nums">{coinValue}</div>
        </div>
        {priceTag}
      </div>
      <div class="flex flex-col divide-y divide-line border-t border-line pt-2">
        {shown.map((inscription, index) => (
          <div key={inscription.id} class="flex flex-col gap-1.5 py-2 first:pt-0 last:pb-0">
            <div class="flex items-center gap-2.5">
              <ApprovalInscriptionThumb
                inscription={inscription}
                size="row"
                eager={index < eagerCount}
              />
              <span class="min-w-0 truncate text-[13px] leading-snug font-semibold">
                {inscriptionLabel(inscription)}
              </span>
            </div>
            <CopyableInscriptionId id={inscription.id} compact />
          </div>
        ))}
      </div>
      {showAll}
    </>
  )
}

function PurchaseAsset({ asset, eagerCount = 0 }: { asset: MarketAsset; eagerCount?: number }) {
  const { shown, showAll } = useFirstRows(
    asset.inscriptions,
    asset.outpoint,
    maximumInscriptionsPerCoin,
  )
  const coinValue = `${formatSats(BigInt(asset.value))} SATS`
  const [only] = shown

  if (asset.inscriptions.length === 1 && only) {
    return (
      <ApprovalInscriptionCard
        inscription={only}
        subtext={coinValue}
        size="medium"
        idLabel="Inscription ID"
        eager={eagerCount > 0}
      />
    )
  }

  return (
    <div class="flex flex-col gap-2.5">
      <div class="flex items-center justify-between text-xs text-content-muted tabular-nums">
        <span>{asset.inscriptions.length.toLocaleString('en-US')} inscriptions on this coin</span>
        <span>{coinValue}</span>
      </div>
      <div class="flex flex-col divide-y divide-line">
        {shown.map((inscription, index) => (
          <div key={inscription.id} class="py-2.5 first:pt-0 last:pb-0">
            <ApprovalInscriptionCard
              inscription={inscription}
              size="small"
              idLabel="Inscription ID"
              eager={index < eagerCount}
            />
          </div>
        ))}
      </div>
      {showAll}
    </div>
  )
}
