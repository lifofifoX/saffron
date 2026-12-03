import type { WalletLayout } from '@saffron/core'
import { formatFeeRate } from '@saffron/ui'
import type { BumpPreview, PendingBump, SendPreview, StuckBump } from '../../shared/wallet-types'

export const bumpTitles: Record<BumpPreview['kind'], string> = {
  'speed-up': 'Speed up',
  cancel: 'Cancel send',
  child: 'Speed up',
  consolidate: 'Combine coins',
}

// Where a cancel returns each coin that may carry assets: the ordinals address, which in a
// single-address wallet is its one address.
export function assetHome(layout: WalletLayout | undefined): string {
  return layout === 'single-address' ? "this wallet's address" : 'your protected address'
}

export function bumpDescription(kind: StuckBump, layout: WalletLayout | undefined): string {
  switch (kind) {
    case 'speed-up':
      return 'Sends the same transaction again at a higher fee, in place of the waiting one. Its change pays the extra, and plain bitcoin when change runs short.'
    case 'cancel':
      return `Sends its coins back to this wallet at a higher fee, in place of the waiting send. Coins that may carry inscriptions, and coins you locked, return whole to ${assetHome(layout)}. A block may still take the send first.`
    case 'child':
      return 'Spends what this transaction pays you in a new one whose fee pays for both, so a block takes them together. The coin comes back to you whole, never merged with other bitcoin, and plain bitcoin pays the fee.'
  }
}

// What a pending transaction pays now, as miners weigh it.
export function stuckFeeRate(bump: PendingBump): string {
  const rate = formatFeeRate(bump.feeRate)

  return bump.withParent ? `${rate} together with the transaction it pays for` : rate
}

export function sentTitle(preview: SendPreview): string {
  if (preview.bump?.kind === 'speed-up') return 'Send sped up'
  if (preview.bump?.kind === 'cancel') return 'Cancellation sent'
  if (preview.bump?.kind === 'child') return 'Transaction sped up'
  if (preview.bump?.kind === 'consolidate') return 'Coins combined'

  return preview.kind === 'inscription' ? 'Inscription sent' : 'Bitcoin sent'
}
