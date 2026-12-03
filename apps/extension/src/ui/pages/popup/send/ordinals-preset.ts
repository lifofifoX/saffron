import { perform } from '../../../stores/app'
import type { SendPreset } from '../../../stores/navigation'

// An inscription goes back to the wallet's ordinals address, which the wallet reuses by design.
export async function ordinalsPreset(pathIndex: number | null): Promise<SendPreset> {
  const addresses = await perform('wallet.receiveAddresses', {
    listsPayments: false,
    issuePayment: false,
  })

  if (!addresses) throw new Error('Sync this wallet before sending to its protected address.')

  return { recipient: addresses.ordinals, pathIndex }
}
