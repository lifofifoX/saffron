import type { BareScript } from '@saffron/core'
import { AddressText } from '@saffron/ui'

type OutputAddressProps = { address: string | null; script: BareScript | null }

// Whom an output pays: its address, or all a window can show of one with none, every byte of its
// script, which a signature covers and the chain keeps, in hex so nothing in it is drawn as text.
export function OutputAddress({ address, script }: OutputAddressProps) {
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
