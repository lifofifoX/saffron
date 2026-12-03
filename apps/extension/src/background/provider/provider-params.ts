import { type BitcoinNetwork, isCount, parseAddress } from '@saffron/core'
import { ProviderError, providerErrorCodes } from '@saffron/provider'

export type ProviderHandler = (
  origin: string,
  params: unknown,
  requesterGone: AbortSignal,
) => Promise<unknown>

const defaultPageSize = 20
const maximumPageSize = 100

export function optionsOf(params: unknown): Record<string, unknown> {
  if (typeof params !== 'object' || params === null) throw invalidParams('Pass an options object')

  return params as Record<string, unknown>
}

// The common methods' paging: a cursor into the list and how many to answer from it.
export function pageOf(params: unknown): { cursor: number; size: number } {
  const { cursor = 0, size = defaultPageSize } = optionsOf(params)

  if (!isCount(cursor)) {
    throw invalidParams('cursor must be a whole number from 0')
  }

  if (!isCount(size) || size < 1 || size > maximumPageSize) {
    throw invalidParams(`size must be a whole number from 1 to ${maximumPageSize}`)
  }

  return { cursor, size }
}

// An address a site names, as Saffron writes it. A window's refusal may quote it, so anything that
// isn't an address of Saffron's network is refused before one opens.
export function addressOf(value: unknown, network: BitcoinNetwork, refusal: string): string {
  if (typeof value !== 'string') throw invalidParams(refusal)

  try {
    return parseAddress(value, network).address
  } catch {
    throw invalidParams(refusal)
  }
}

export function invalidUnless<Result>(read: () => Result): Result {
  try {
    return read()
  } catch (error) {
    refuseAsInvalid(error)
  }
}

export function refuseAsInvalid(error: unknown): never {
  throw invalidParams(error instanceof Error ? error.message : String(error))
}

export function invalidParams(message: string): ProviderError {
  return new ProviderError({ code: providerErrorCodes.invalidParams, message })
}
