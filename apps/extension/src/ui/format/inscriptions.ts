import { shortInscriptionId } from '@saffron/ui'
import {
  javascriptMediaTypePattern,
  jsonMediaTypePattern,
  mediaTypeOf,
} from '../../sandbox/content'
import type { InscriptionName } from '../../shared/wallet-types'

export { inscriptionLabel, moreInscriptionsMessage } from '@saffron/ui'

export function shortInscriptionLabel({ id, number }: InscriptionName): string {
  return number === null ? shortInscriptionId(id) : `#${number}`
}

const contentKinds: [RegExp, string][] = [
  [/^image\//, 'IMG'],
  [/^text\/html$/, 'HTML'],
  [/^text\/markdown$/, 'MD'],
  [javascriptMediaTypePattern, 'JS'],
  [/^text\//, 'TXT'],
  [jsonMediaTypePattern, 'JSON'],
  [/^application\/pdf$/, 'PDF'],
  [/^video\//, 'VID'],
  [/^audio\//, 'AUD'],
  [/^model\//, '3D'],
]

// A content type in a few letters, for an icon too small to preview it.
export function contentKind(contentType: string | null): string {
  if (!contentType) return '?'

  const mediaType = mediaTypeOf(contentType)

  return contentKinds.find(([pattern]) => pattern.test(mediaType))?.[1] ?? 'FILE'
}
