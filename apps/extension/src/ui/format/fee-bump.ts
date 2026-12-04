import type { WalletLayout } from '@saffron/core'
import type { BumpPreview, SendPreview } from '../../shared/wallet-types'

export const bumpTitles: Record<BumpPreview['kind'], string> = {
  'speed-up': 'Speed up',
  cancel: 'Cancel send',
  child: 'Speed up',
  consolidate: 'Combine coins',
}

export const cancelNotice =
  'Returns coins to this wallet. The original send may still confirm first.'

// Where a cancel returns each coin that may carry assets: the ordinals address, which in a
// single-address wallet is its one address.
export function assetHome(layout: WalletLayout | undefined): string {
  return layout === 'single-address' ? "this wallet's address" : 'your protected address'
}

export function sentTitle(preview: SendPreview): string {
  if (preview.bump?.kind === 'speed-up') return 'Send sped up'
  if (preview.bump?.kind === 'cancel') return 'Cancellation sent'
  if (preview.bump?.kind === 'child') return 'Transaction sped up'
  if (preview.bump?.kind === 'consolidate') return 'Coins combined'

  return preview.kind === 'inscription' ? 'Inscription sent' : 'Bitcoin sent'
}
