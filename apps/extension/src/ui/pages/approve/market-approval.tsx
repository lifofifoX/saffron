import { maximumInscriptionsPerCoin } from '@saffron/core'
import {
  AddressText,
  formatBitcoin,
  formatFeeRate,
  groupClass,
  InscriptionNames,
  Notice,
} from '@saffron/ui'
import type { ApprovalView } from '../../../shared/approval-types'
import { firstOutputCount, useFirstRows } from '../../hooks/first-rows'
import type { ApprovalActions } from './approval-app'
import { ApprovalLayout, Section } from './approval-layout'
import { OutputRow } from './output-address'

type MarketView = Extract<ApprovalView, { kind: 'market-package' }>

// The site holds the recovery. Its signature authorizes the outputs but leaves other inputs open.
const marketCustodyWarning =
  'The marketplace can move inscriptions before a sale. It holds the signed return to your protected address. Your recovery phrase alone can’t bring them back. Anyone with that signature can send them to a miner or add child inscriptions.'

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

  return (
    <ApprovalLayout
      origin={view.origin}
      title={listing ? 'List inscriptions' : 'Buy inscriptions'}
      approveLabel={listing ? 'Sign listing' : 'Sign purchase'}
      walletId={view.walletId}
      walletName={view.walletName}
      actions={actions}
    >
      {singlePayout ? (
        <Section label={view.assets.length > 1 ? 'Payout for the whole lot' : 'Seller payout'}>
          <p class="font-semibold">{amount(singlePayout.value)}</p>
          <AddressText address={singlePayout.address} />
        </Section>
      ) : listing ? (
        <Section label="Payout if all listings sell">
          <p class="font-semibold">
            {amount(view.payouts.reduce((total, item) => total + BigInt(item.value), 0n))}
          </p>
        </Section>
      ) : (
        <Section label="Wallet spend">
          <p class="font-semibold">{amount(view.leaving)}</p>
        </Section>
      )}
      <Section label={listing ? 'Network fee paid by marketplace anchors' : 'Network fee'}>
        <p>
          {amount(view.fee)} · up to {formatFeeRate(view.feeRate)}
        </p>
      </Section>
      {view.warnings.map((warning) => (
        <Notice key={warning} tone="warning">
          {warning}
        </Notice>
      ))}
      {listing && (
        <Notice tone="warning">
          {marketCustodyWarning}
          {view.payouts.length > 1 && (
            <p class="mt-2">
              These listings share one recovery. If one sells, recovering the rest needs extra SATS.
            </p>
          )}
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
      {view.earlierListings.map((entry, index) => (
        <Notice key={index} tone="warning">
          You signed a listing containing {entry.outpoint} with a payout of {amount(entry.value)}.
        </Notice>
      ))}
      <Section label={listing ? 'Inscriptions to list' : 'Inscriptions to receive'}>
        {view.assets.map((asset, index) => (
          <div
            key={asset.outpoint}
            class={`flex flex-col gap-1.5 px-3 py-2.5 text-sm ${groupClass}`}
          >
            {listing && !singlePayout && view.payouts[index] && (
              <p>
                Seller payout {amount(view.payouts[index].value)} to{' '}
                <AddressText address={view.payouts[index].address} />
              </p>
            )}
            <AssetNames asset={asset} />
            <p class="break-all font-mono text-xs">{asset.outpoint}</p>
            <p>{amount(asset.value)}</p>
            <AddressText address={asset.address} />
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

function AssetNames({ asset }: { asset: MarketView['assets'][number] }) {
  const { shown, showAll } = useFirstRows(
    asset.inscriptions,
    asset.outpoint,
    maximumInscriptionsPerCoin,
  )

  return (
    <>
      <InscriptionNames inscriptions={shown} count={asset.inscriptions.length} />
      {showAll}
    </>
  )
}
