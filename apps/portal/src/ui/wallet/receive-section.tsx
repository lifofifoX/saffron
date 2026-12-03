import { AddressText, CopyButton, groupClass, QrCode, Tabs } from '@saffron/ui'
import { useState } from 'preact/hooks'
import { BuiltPanel } from './wallet-panels'
import type { WalletScope } from './wallet-scope'

type Lane = 'payment' | 'ordinals'

export function ReceiveSection({ scope }: { scope: WalletScope }) {
  const [lane, setLane] = useState<Lane>('payment')

  return (
    <BuiltPanel scope={scope}>
      {(wallet) => {
        const isPayment = lane === 'payment'
        const address = isPayment ? wallet.addresses.payment : wallet.addresses.ordinals
        const testId = isPayment ? 'payment-address' : 'ordinals-address'

        return (
          <section class={`mx-auto flex w-full max-w-md flex-col gap-5 p-6 ${groupClass}`}>
            <Tabs
              label="Address type"
              selected={lane}
              onSelect={setLane}
              tabs={[
                { value: 'payment', label: 'Bitcoin' },
                { value: 'ordinals', label: 'Protected' },
              ]}
              panelClass="flex flex-col items-center gap-5"
            >
              <p class="text-center text-sm text-content-muted">
                {isPayment
                  ? 'For regular bitcoin.'
                  : 'For inscriptions and rare sats. Other wallets may spend it.'}
              </p>
              <div class="rounded-group border border-edge bg-white p-3.5">
                <QrCode value={address} label={`QR code for ${address}`} class="block size-44" />
              </div>
              <p class="max-w-72 text-center">
                <AddressText address={address} testId={testId} />
              </p>
              <CopyButton key={address} value={address} label="Copy address" fullWidth />
            </Tabs>
          </section>
        )
      }}
    </BuiltPanel>
  )
}
