import { ChainRequestError } from '@saffron/chain'
import { textOf } from '../error-text'

// Esplora and ord fail on their own, so a failed read says which server it asked.
export function errorMessage(error: unknown): string {
  if (error instanceof ChainRequestError) return `${new URL(error.url).host}: ${error.message}`

  return textOf(error)
}
