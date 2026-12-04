import type { BareScript, WalletLayout } from '@saffron/core'
import { AddressText, formatBitcoin } from '@saffron/ui'
import type { ComponentChildren } from 'preact'
import type { ApprovalPsbt } from '../../../shared/approval-types'

type OutputAddressProps = { address: string | null; script: BareScript | null }

// Whom an output pays: its address, or all a window can show of one with none, every byte of its
// script, which a signature covers and the chain keeps, in hex so nothing in it is drawn as text.
function OutputAddress({ address, script }: OutputAddressProps) {
  if (address) return <AddressText address={address} />

  return (
    <>
      <span class="text-xs">No address</span>
      {script && (
        <div class="flex flex-col gap-1 text-xs" data-testid="approval-output-script">
          <span class="text-content-muted">
            {script.data ? 'Writes this data on chain (OP_RETURN)' : 'Pays this script'}
          </span>
          <span class="break-all font-mono text-[13px] leading-relaxed">{script.hex}</span>
        </div>
      )}
    </>
  )
}

type PaidOutput = Pick<ApprovalPsbt['outputs'][number], 'address' | 'value' | 'own'> &
  Partial<Pick<ApprovalPsbt['outputs'][number], 'script'>>

const ownLabels = {
  ordinals: 'Your protected address',
  receive: 'Your payment address',
  change: 'Your change',
}

// A single-address wallet spends bitcoin at its one address, so it isn't a protected one.
export function ownLabelOf(own: PaidOutput['own'], layout: WalletLayout | null): string {
  if (!own) return 'Someone else'
  if (!layout) return 'This wallet'
  if (layout === 'single-address') return 'Your address'

  return ownLabels[own]
}

type OutputRowProps = {
  output: PaidOutput
  layout: WalletLayout | null
  children?: ComponentChildren
}

export function OutputRow({ output, layout, children }: OutputRowProps) {
  return (
    <li class="flex flex-col gap-1 px-3 py-2.5">
      <span class="flex justify-between gap-3 text-xs">
        <span class="font-medium">{ownLabelOf(output.own, layout)}</span>
        <span class="tabular-nums">{formatBitcoin(BigInt(output.value))} BTC</span>
      </span>
      <OutputAddress address={output.address} script={output.script ?? null} />
      {children}
    </li>
  )
}
