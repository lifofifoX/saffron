import { describe, expect, it } from 'vitest'
import { isRecentEnough, ledgerErrorMessage, openAppMessage } from '../src'

const network = 'regtest'

describe('Ledger app checks', () => {
  it('takes app 2.5.0 and later', () => {
    expect(['2.5.0', '2.5.1', '2.10.0', '3.0.0'].map(isRecentEnough)).toEqual([
      true,
      true,
      true,
      true,
    ])
    expect(['2.4.6', '2.2.0', '1.9.9'].map(isRecentEnough)).toEqual([false, false, false])
  })

  it('says what a device error means', () => {
    const status = (statusCode: number) => Object.assign(new Error('status'), { statusCode })

    expect(ledgerErrorMessage(status(0x6985), network)).toBe('You declined on the Ledger.')
    expect(ledgerErrorMessage(status(0x6e00), network)).toBe(openAppMessage(network))
    expect(ledgerErrorMessage(status(0x1234), network)).toBe(
      'The Ledger answered with error 0x1234.',
    )
    expect(ledgerErrorMessage(new Error('Plain'), network)).toBe('Plain')
  })
})
