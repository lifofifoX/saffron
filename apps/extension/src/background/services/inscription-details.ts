import type { OrdClient, OrdInscription } from '@saffron/chain'
import type { WalletSnapshot } from '../../shared/wallet-types'

export type InscriptionDetails = Pick<OrdInscription, 'number' | 'contentType' | 'parents'>

export const maximumDetailFetches = 200

// Details never change, so the ones the last snapshot has are kept, and only so
// many new ones are fetched per sync. The rest show by ID until a later sync. One ord numbered
// with no content type has none, and isn't asked again.
export async function loadInscriptionDetails(
  ids: readonly string[],
  previous: WalletSnapshot | null,
  ord: OrdClient,
  known?: ReadonlyMap<string, InscriptionDetails>,
): Promise<ReadonlyMap<string, InscriptionDetails>> {
  const details = new Map<string, InscriptionDetails>()

  if (known) {
    for (const id of ids) {
      const existing = known.get(id)
      if (existing) details.set(id, existing)
    }
  }

  for (const inscription of previous?.inscriptions ?? []) {
    if (inscription.number === null || details.has(inscription.id)) continue

    details.set(inscription.id, {
      number: inscription.number,
      contentType: inscription.contentType,
      parents: inscription.parents,
    })
  }

  const missing = ids.filter((id) => !details.has(id)).slice(0, maximumDetailFetches)

  if (missing.length === 0) return details

  for (const inscription of await ord.inscriptions(missing)) {
    details.set(inscription.id, {
      number: inscription.number,
      contentType: inscription.contentType,
      parents: inscription.parents,
    })
  }

  return details
}
