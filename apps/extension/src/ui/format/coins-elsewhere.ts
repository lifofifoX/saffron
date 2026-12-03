import type { InscriptionAddresses, SnapshotUtxo } from '../../shared/wallet-types'

// The coins on the wallet's other ordinals addresses, which Home's Inscriptions tab and the Coins
// tab leave out until Settings lists every address. A wallet with one ordinals address has no
// primary to tell apart, so none of its coins is elsewhere.
export function coinsElsewhere(
  utxos: readonly SnapshotUtxo[],
  primaryAddress: string | null,
  addresses: InscriptionAddresses,
): SnapshotUtxo[] {
  if (primaryAddress === null || addresses === 'all') return []

  return utxos.filter((utxo) => utxo.role === 'ordinals' && utxo.address !== primaryAddress)
}

export const nothingOnPrimaryMessage = 'Nothing on your primary protected address.'

export function elsewhereMessage(count: number): string {
  return `${count.toLocaleString('en-US')} more on your other protected addresses. Settings can list them too.`
}
