import type { OrdClient } from '@saffron/chain'
import type { InscriptionName, WalletSnapshot } from '../../shared/wallet-types'
import { loadInscriptionDetails } from './inscription-details'
import { rethrowAsChainRead } from './site-sync'

export type InscriptionNamer = (id: string) => InscriptionName

// An inscription as a review names it: by its ID, and by its number and thumbnail source where the
// wallet's read has them, as the gallery shows it. Only the wallet's own inscriptions are read for
// theirs.
export function inscriptionNamer(snapshot: WalletSnapshot): InscriptionNamer {
  const known = new Map(snapshot.inscriptions.map((inscription) => [inscription.id, inscription]))

  return (id) => {
    const inscription = known.get(id)

    if (!inscription) return { id, number: null }

    return {
      id,
      number: inscription.number,
      contentType: inscription.contentType,
      contentUrl: inscription.contentUrl,
    }
  }
}

// More inscriptions to name than ord is asked about at once.
export class UnnamedInscriptionsError extends Error {
  constructor() {
    super('This would move more inscriptions than Saffron names in one review.')
  }
}

// The same, with ord asked for the numbers the wallet's read doesn't have: an inscription a site's
// transaction brings in is the site's choice as much as one it takes out. A number never changes,
// so one read earlier still holds. ord is asked about only so many at once, and one left out would
// show with no number, which a site could arrange by putting enough others ahead of it: so with
// more than that to name, there is no namer.
export async function readInscriptionNamer(
  ids: readonly string[],
  snapshot: WalletSnapshot | null,
  ord: OrdClient,
): Promise<InscriptionNamer> {
  const asked = [...new Set(ids)]
  const details = await loadInscriptionDetails(asked, snapshot, ord).catch(rethrowAsChainRead)

  if (asked.some((id) => !details.has(id))) throw new UnnamedInscriptionsError()

  return (id) => {
    const detail = details.get(id)

    if (!detail) return { id, number: null }

    return {
      id,
      number: detail.number,
      contentType: detail.contentType,
      contentUrl: ord.contentUrl(id),
    }
  }
}
