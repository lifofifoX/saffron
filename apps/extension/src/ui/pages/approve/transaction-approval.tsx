import {
  AddressText,
  Checkbox,
  changeWaitsAgainMessage,
  formatBitcoin,
  formatFeeRate,
  groupClass,
  InscriptionNames,
  Notice,
  shortTransactionId,
  waitsAgain,
  waitsAgainMessage,
} from '@saffron/ui'
import type { ComponentChild } from 'preact'
import { useState } from 'preact/hooks'
import type { ApprovalOutput, ApprovalView } from '../../../shared/approval-types'
import { PortalRecipientNotice } from '../../components/portal-recipient-notice'
import { describeWalletPath, keyNameOf } from '../../format/wallet-path'
import { firstOutputCount, useFirstRows } from '../../hooks/first-rows'
import type { ApprovalActions } from './approval-app'
import { ApprovalLayout, Section } from './approval-layout'

type TransactionView = Extract<ApprovalView, { kind: 'miniscript-transaction' }>

export function TransactionApproval({
  view,
  actions,
}: {
  view: TransactionView
  actions: ApprovalActions
}) {
  const { transaction } = view
  const [recipientChecked, setRecipientChecked] = useState(false)
  const warnings = transaction?.contactWarnings ?? []
  const { shown, showAll } = useFirstRows(warnings, view.txid, firstOutputCount)

  return (
    <ApprovalLayout
      origin={view.origin}
      title="Sign a transaction"
      approveLabel="Sign"
      walletId={transaction?.parentWalletId ?? null}
      problem={view.problem}
      ready={warnings.length === 0 || recipientChecked}
      actions={{
        ...actions,
        approve: (walletId) => actions.approve(walletId, { recipientChecked }),
      }}
    >
      {transaction ? (
        <TransactionDetails view={view} transaction={transaction}>
          {warnings.length > 0 && (
            <Section label="Check recipient">
              {shown.map((warning, index) => (
                <PortalRecipientNotice key={index} warning={warning} />
              ))}
              {showAll || (
                <label class="flex items-center gap-2 text-sm">
                  <Checkbox checked={recipientChecked} onCheckedChange={setRecipientChecked} />
                  {warnings.length === 1 ? 'I checked this address' : 'I checked these addresses'}
                </label>
              )}
            </Section>
          )}
        </TransactionDetails>
      ) : (
        <p class="text-sm leading-relaxed text-content-muted">
          This site asks Saffron to sign a transaction from a miniscript wallet.
        </p>
      )}
    </ApprovalLayout>
  )
}

function TransactionDetails({
  view,
  transaction,
  children,
}: {
  view: TransactionView
  transaction: NonNullable<TransactionView['transaction']>
  children: ComponentChild
}) {
  const signing = transaction.signingKeys.map((key) => keyNameOf(transaction.keys, key)).join(', ')
  const paysOrdinals = transaction.outputs.some((output) => output.returns === 'ordinals')
  const paysItself = transaction.outputs.some((output) => output.returns !== null)
  const paysChange = transaction.outputs.some((output) => output.kind === 'change')
  const { shown, showAll } = useFirstRows(transaction.outputs, view.txid, firstOutputCount)

  // The site sizes the outputs, so the cost and every warning come before them.
  return (
    <>
      <p class="text-sm leading-relaxed text-content-muted">
        This site asks <span class="font-semibold text-content">{transaction.seedName}</span> to
        sign a transaction from{' '}
        <span class="font-semibold text-content">{transaction.walletName}</span>. Saffron rebuilt it
        from its own read of the wallet's coins.
      </p>
      <Section label="Cost">
        <dl class="flex flex-col gap-1.5 text-sm">
          <div class="flex justify-between gap-3">
            <dt class="text-content-muted">Fee</dt>
            <dd class="tabular-nums">
              {formatBitcoin(BigInt(transaction.fee))} BTC, {formatFeeRate(transaction.feeRate)}
            </dd>
          </div>
          <div class="flex justify-between gap-3">
            <dt class="text-content-muted">Leaves this wallet</dt>
            <dd class="font-semibold tabular-nums" data-testid="approval-leaving">
              {formatBitcoin(BigInt(transaction.leaving))} BTC
            </dd>
          </div>
        </dl>
      </Section>
      {transaction.replaces.map((replaced) => (
        <Notice key={replaced} tone="info">
          Replaces {shortTransactionId(replaced)}. Only one of them can confirm.
        </Notice>
      ))}
      {transaction.drops.length > 0 && (
        <Notice tone="warning">
          Also drops {transaction.drops.map(shortTransactionId).join(', ')}:{' '}
          {transaction.drops.length === 1 ? 'it spends' : 'they spend'} what a replaced transaction
          paid.
        </Notice>
      )}
      {transaction.earlier.map((earlier) => (
        <Notice key={earlier.txid} tone="warning">
          You signed {shortTransactionId(earlier.txid)}, leaving{' '}
          {formatBitcoin(BigInt(earlier.leaving))} BTC. It spends other coins, so both can confirm.
        </Notice>
      ))}
      {waitsAgain(paysItself, transaction.path.older) && (
        <Notice tone="warning">{waitsAgainMessage}</Notice>
      )}
      {waitsAgain(paysChange, transaction.path.older) && (
        <Notice tone="warning">{changeWaitsAgainMessage}</Notice>
      )}
      {paysOrdinals && (
        <Notice tone="warning">
          Pays this wallet's protected address, which Saffron never spends by default.
        </Notice>
      )}
      {children}
      <Section label="Sends">
        <ul
          class={`flex flex-col divide-y divide-line ${groupClass}`}
          data-testid="approval-outputs"
        >
          {shown.map((output, position) => (
            <li key={`${position}-${output.address}`} class="flex flex-col gap-1 px-3 py-2.5">
              <span class="flex justify-between gap-3 text-xs">
                <span class="font-medium">{outputLabel(output, transaction.inscriptionCount)}</span>
                <span class="tabular-nums">{formatBitcoin(BigInt(output.value))} BTC</span>
              </span>
              <AddressText address={output.address} />
              {output.kind === 'inscription' && (
                <InscriptionNames
                  inscriptions={transaction.inscriptions}
                  count={transaction.inscriptionCount}
                  testId="approval-sent-inscriptions"
                />
              )}
            </li>
          ))}
        </ul>
        {showAll}
      </Section>
      <Section label="Spend path">
        <p class="text-sm">{describeWalletPath(transaction.path, transaction.keys)}</p>
        <p class="text-xs text-content-muted">
          {transaction.seedName} signs with {signing}. A signature on this path can also count
          toward another path that needs the same key.
        </p>
      </Section>
      <Section label="Transaction ID">
        <p>
          <AddressText address={view.txid} testId="approval-txid" />
        </p>
      </Section>
      <Notice tone="info">Anyone with enough signatures can broadcast this.</Notice>
    </>
  )
}

function outputLabel(output: ApprovalOutput, inscriptionCount: number): string {
  if (output.kind === 'inscription') {
    return inscriptionCount === 1 ? 'Inscription' : `${inscriptionCount} inscriptions`
  }

  if (output.kind === 'change') return 'Change, back to this wallet'
  if (output.returns === 'ordinals') return "This wallet's protected address"
  if (output.returns === 'receive') return 'Back to this wallet'

  return 'To'
}
