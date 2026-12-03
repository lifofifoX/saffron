import type { SendPreview } from '../../shared/wallet-types'

const largePostageSats = 10_000n

// An inscription's whole coin goes to the recipient, postage and all, unless it stays in the wallet.
export function hasLargePostage(preview: SendPreview): boolean {
  return (
    preview.kind === 'inscription' &&
    preview.recipientCheck.kind !== 'own' &&
    BigInt(preview.amount) > largePostageSats
  )
}
