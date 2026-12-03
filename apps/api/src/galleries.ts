import {
  defaultTimeoutMilliseconds,
  fetchWithoutRedirects,
  isInscriptionId,
  joinUrl,
  parsedObject,
  readAnswer,
} from '@saffron/chain'

// A gallery of ten thousand items is a little over 1 MB of ord's JSON.
export const maximumGalleryBytes = 16 * 1024 * 1024

// The inscriptions a gallery inscription lists, as ord reads them from its properties. A gallery
// that lists none is an error, never an empty collection: an ord that left the list out would
// otherwise empty every gallery for good, since each is read only once.
export async function galleryItemsOf(ordUrl: string, galleryId: string): Promise<string[]> {
  const url = joinUrl(ordUrl, `inscription/${galleryId}`)
  const response = await fetchWithoutRedirects(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(defaultTimeoutMilliseconds),
  })

  if (!response.ok) throw new Error(`ord returned HTTP ${response.status} for ${galleryId}`)

  const { properties } = parsedObject(await readAnswer(response, url, maximumGalleryBytes)) ?? {}
  const { gallery } = (properties ?? {}) as { gallery?: unknown }

  if (!Array.isArray(gallery) || gallery.length === 0) {
    throw new Error(`ord lists no gallery items for ${galleryId}`)
  }

  const items = gallery.map((item: { id?: unknown } | null) => item?.id)

  if (!items.every(isInscriptionId)) throw new Error(`ord lists an invalid item for ${galleryId}`)

  return items
}
