import { ChainError, ChainRequestError } from '@saffron/chain'
import { ProviderError, providerErrorCodes } from '@saffron/provider'
import { describe, expect, it } from 'vitest'
import {
  chainFailure,
  failureOf,
  heardFailure,
  rejected,
} from '../src/background/provider/site-failures'
import { ChainReadError } from '../src/background/services/site-sync'
import { ambiguousContactMessage, localContactMessage } from '../src/shared/address-book'

const server = 'https://node.example.com'

describe('what a site hears of a failure', () => {
  it('keeps contact refusals local', () => {
    for (const message of [ambiguousContactMessage, localContactMessage]) {
      expect(failureOf(new Error(message))).toEqual(rejected)
    }
  })

  // Each of these words is partly a server's, or names it, and a custom server's address can say
  // who runs it, and where.
  it.each([
    [
      'a request the server refused',
      new ChainRequestError(`HTTP 403: Forbidden by ${server}`, server, 403),
    ],
    ['a request that got no answer', new ChainRequestError('Request timed out', server)],
    ["an answer Saffron won't take", new ChainError(`ord returned invalid outputs from ${server}`)],
    [
      "a site's read that failed",
      new ChainReadError(`The ord server returned an error. ${server}`),
    ],
    [
      'a -1003 in other words',
      new ProviderError({ code: providerErrorCodes.indexerUnavailable, message: `from ${server}` }),
    ],
  ])("is Saffron's own words for %s", (_name, error) => {
    expect(failureOf(error)).toEqual(chainFailure)
    expect(chainFailure.message).not.toContain(server)
  })

  it('keeps the code and words of any other error', () => {
    const refused = {
      code: providerErrorCodes.invalidParams,
      message: 'One of these coins was already spent.',
    }

    expect(failureOf(new ProviderError(refused))).toEqual(refused)
    expect(heardFailure(refused.code, refused.message)).toEqual(refused)
    expect(failureOf(new Error('Saffron holds no such wallet'))).toEqual({
      code: providerErrorCodes.internal,
      message: 'Saffron holds no such wallet',
    })
  })
})
