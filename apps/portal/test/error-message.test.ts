import { ChainRequestError } from '@saffron/chain'
import { expect, it } from 'vitest'
import { errorMessage } from '../src/ui/error-message'

it('names the server a failed chain read asked', () => {
  expect(
    errorMessage(new ChainRequestError('Request timed out', 'https://esplora.example/blocks/tip')),
  ).toBe('esplora.example: Request timed out')
  expect(errorMessage(new Error('The engine stopped'))).toBe('The engine stopped')
})
