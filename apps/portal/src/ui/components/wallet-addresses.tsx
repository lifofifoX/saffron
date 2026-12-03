import { BitcoinIcon, CopyValue, groupClass, ShieldIcon } from '@saffron/ui'
import type { ComponentChildren } from 'preact'
import type { BuiltWallet } from '../../setup/wallet-setup'

// Receive 0 takes inscriptions, receive 1 bitcoin, as in Saffron. Each mark is in the colour
// Saffron gives what that address holds, and a click anywhere on a row copies its address.
export function WalletAddresses({ addresses }: { addresses: BuiltWallet['addresses'] }) {
  return (
    <ul class={`flex flex-col divide-y divide-line overflow-hidden ${groupClass}`}>
      <AddressRow
        label="Protected"
        icon={<ShieldIcon size={14} />}
        iconClass="bg-ordinals/15 text-ordinals"
        address={addresses.ordinals}
        testId="ordinals-address"
      />
      <AddressRow
        label="Bitcoin"
        icon={<BitcoinIcon size={14} />}
        iconClass="bg-bitcoin/15 text-bitcoin"
        address={addresses.payment}
        testId="payment-address"
      />
    </ul>
  )
}

type AddressRowProps = {
  label: string
  icon: ComponentChildren
  iconClass: string
  address: string
  testId: string
}

function AddressRow({ label, icon, iconClass, address, testId }: AddressRowProps) {
  return (
    <li>
      <CopyValue value={address} label={`Copy ${label.toLowerCase()} address`} testId={testId}>
        <span class="flex w-28 shrink-0 items-center gap-2.5 text-[13px] font-medium text-content-muted">
          <span
            class={`flex size-6 shrink-0 items-center justify-center rounded-[7px] ${iconClass}`}
            aria-hidden="true"
          >
            {icon}
          </span>
          {label}
        </span>
      </CopyValue>
    </li>
  )
}
