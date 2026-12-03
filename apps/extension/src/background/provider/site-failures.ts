import {
  ProviderError,
  type ProviderErrorCode,
  type ProviderFailure,
  providerErrorCodes,
} from '@saffron/provider'
import { isPrivateContactMessage } from '../../shared/address-book'
import { LockedError } from '../services/session'
import { isChainFailure } from '../services/site-sync'
import { lockedError } from './connections'

// All a site hears of a read that failed or a request the server refused. The reason stays in
// Saffron's own windows: it quotes the server's answer and can name the server, and a custom
// server's address can say who runs it, and where.
export const chainFailure: ProviderFailure = {
  code: providerErrorCodes.indexerUnavailable,
  message: "Saffron couldn't read the chain, or its server refused the request.",
}

export const rejected: ProviderFailure = {
  code: providerErrorCodes.userRejected,
  message: 'The request was rejected in Saffron',
}

// The window can explain local contacts and chain failures. Sites receive only public reasons.
export function heardFailure(code: ProviderErrorCode, message: string): ProviderFailure {
  if (isPrivateContactMessage(message)) return rejected
  return code === providerErrorCodes.indexerUnavailable ? chainFailure : { code, message }
}

// What a site hears of an error: its own code and words where it has them, else an internal error.
export function failureOf(error: unknown): ProviderFailure {
  const known = error instanceof LockedError ? lockedError() : error
  if (known instanceof ProviderError) return heardFailure(known.code, known.message)
  if (isChainFailure(error)) return chainFailure

  return heardFailure(
    providerErrorCodes.internal,
    error instanceof Error ? error.message : String(error),
  )
}
