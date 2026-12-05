import type {
  InscriptionAddresses,
  SnapshotInscription,
  WalletSnapshot,
} from '../../shared/wallet-types'
import { coinsElsewhere } from './coins-elsewhere'

export type ListedInscriptions = {
  inscriptions: SnapshotInscription[]
  elsewhere: number // on the wallet's other ordinals addresses, which the list leaves out
  beyond: number // on the coins listed, past the ones a coin lists
}

// The inscriptions Home lists: every one, or those on the primary ordinals address with those on
// payment addresses, which wait to be moved to it. A wallet with one ordinals address has no
// primary to tell apart, so all of its are listed.
export function listInscriptions(
  snapshot: WalletSnapshot,
  primaryAddress: string | null,
  addresses: InscriptionAddresses,
): ListedInscriptions {
  const elsewhereCoins = coinsElsewhere(snapshot.utxos, primaryAddress, addresses)
  const held = snapshot.utxos.reduce((sum, utxo) => sum + utxo.inscriptionCount, 0)

  if (elsewhereCoins.length === 0) {
    return {
      inscriptions: snapshot.inscriptions,
      elsewhere: 0,
      beyond: held - snapshot.inscriptions.length,
    }
  }

  const leftOut = new Set(elsewhereCoins.map((utxo) => utxo.outpoint))
  const inscriptions = snapshot.inscriptions.filter(({ outpoint }) => !leftOut.has(outpoint))
  const elsewhere = elsewhereCoins.reduce((sum, utxo) => sum + utxo.inscriptionCount, 0)

  return { inscriptions, elsewhere, beyond: held - elsewhere - inscriptions.length }
}
