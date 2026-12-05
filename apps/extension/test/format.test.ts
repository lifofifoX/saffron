import { describeInscriptions, formatBitcoin, formatSats, parseBitcoinAmount } from '@saffron/ui'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SendPreview } from '../src/shared/wallet-types'
import { shortenAddress } from '../src/ui/format/address'
import { describeEndpointProblem } from '../src/ui/format/endpoint-problem'
import { parseFeeRate, stepFeeRate } from '../src/ui/format/fee-rate'
import {
  contentKind,
  inscriptionLabel,
  moreInscriptionsMessage,
  shortInscriptionLabel,
} from '../src/ui/format/inscriptions'
import { hasLargePostage } from '../src/ui/format/send-cost'
import { formatDate, formatDateTime, formatRelativeTime } from '../src/ui/format/time'
import { describeSoloKeys } from '../src/ui/format/wallet-path'

describe('formatBitcoin', () => {
  it.each([
    [0n, '0'],
    [1n, '0.00000001'],
    [546n, '0.00000546'],
    [10_000n, '0.0001'],
    [50_010_000n, '0.5001'],
    [100_000_000n, '1'],
    [123_456_789n, '1.23456789'],
    [2_100_000_000_000_000n, '21,000,000'],
    [-150_000_000n, '-1.5'],
  ])('formats %s SATS as %s', (sats, expected) => {
    expect(formatBitcoin(sats)).toBe(expected)
  })
})

describe('formatSats', () => {
  it.each([
    [0n, '0'],
    [999n, '999'],
    [1_000n, '1,000'],
    [123_456_789n, '123,456,789'],
    [-10_000n, '-10,000'],
  ])('formats %s SATS as %s', (sats, expected) => {
    expect(formatSats(sats)).toBe(expected)
  })
})

describe('shortenAddress', () => {
  it('keeps the start and end of a long address', () => {
    expect(shortenAddress('bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr')).toBe(
      'bc1p5cyx…kedrcr',
    )
  })

  it('leaves short strings untouched', () => {
    expect(shortenAddress('bc1qshort')).toBe('bc1qshort')
  })
})

describe('parseBitcoinAmount', () => {
  it.each([
    ['0.1', 10_000_000n],
    ['1', 100_000_000n],
    [' 0.00000546 ', 546n],
    ['1000.5', 100_050_000_000n],
    ['0.', 0n],
  ])('parses %s', (input, expected) => {
    expect(parseBitcoinAmount(input)).toEqual({ sats: expected, error: null })
  })

  it.each([['abc'], ['0.000000001'], ['-1'], [''], ['1e3']])('rejects %s', (input) => {
    expect(parseBitcoinAmount(input)).toEqual({ sats: null, error: 'Enter an amount in BTC' })
  })

  it.each([['0,001'], ['1,000.5'], ['1,5'], [' 0,1 ']])('rejects the comma in %s', (input) => {
    expect(parseBitcoinAmount(input)).toEqual({
      sats: null,
      error: 'Use a dot for decimals, without commas',
    })
  })
})

describe('a date format', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('is built once for the rows that show it, and anew once the clock is in another time zone', () => {
    const now = Date.UTC(2026, 5, 15)
    const lastMonth = now / 1000 - 30 * 86_400
    const offset = vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(0)

    formatRelativeTime(lastMonth, now)

    const built = vi.spyOn(Intl, 'DateTimeFormat')

    formatRelativeTime(lastMonth, now)
    formatRelativeTime(lastMonth - 86_400, now)

    expect(built).not.toHaveBeenCalled()

    offset.mockReturnValue(-330)
    formatRelativeTime(lastMonth, now)
    formatRelativeTime(lastMonth, now)

    expect(built).toHaveBeenCalledTimes(1)
  })

  // Esplora's block time is any whole number, and a formatter throws at one no date can hold.
  it('writes a time no date can hold as the date writes itself', () => {
    const beyondAnyDate = 9e12

    expect(formatDate(beyondAnyDate)).toBe('Invalid Date')
    expect(formatDateTime(beyondAnyDate)).toBe('Invalid Date')
    expect(formatRelativeTime(-beyondAnyDate, 0)).toBe('Invalid Date')
  })
})

describe('formatRelativeTime', () => {
  const now = Date.UTC(2026, 9, 30, 12)
  const nowSeconds = now / 1000

  it.each([
    [nowSeconds - 30, 'Now'],
    [nowSeconds - 5 * 60, '5m'],
    [nowSeconds - 3 * 3600, '3h'],
    [nowSeconds - 86_400, '1d'],
    [nowSeconds - 6 * 86_400, '6d'],
  ])('formats %s', (seconds, expected) => {
    expect(formatRelativeTime(seconds, now)).toBe(expected)
  })

  it('gives a week or more as a short date, with the year only for another year', () => {
    const thisYear = formatRelativeTime(nowSeconds - 10 * 86_400, now)
    const lastYear = formatRelativeTime(nowSeconds - 365 * 86_400, now)

    expect(thisYear).toMatch(/Oct/)
    expect(thisYear).not.toMatch(/2026/)
    expect(lastYear).toMatch(/2025/)
  })
})

describe('parseFeeRate', () => {
  it.each([
    ['5', 5],
    ['1.5', 1.5],
    [' 12 ', 12],
    ['2.', 2],
    ['0.001', 0.001],
    ['5000', 5_000],
  ])('parses %s', (input, expected) => {
    expect(parseFeeRate(input)).toBe(expected)
  })

  it.each([
    ['0x10'],
    ['1e3'],
    ['+5'],
    ['.5'],
    ['-1'],
    ['0'],
    ['1,5'],
    [''],
    ['abc'],
    ['0.0001'],
    ['6000'],
  ])('rejects %s', (input) => {
    expect(parseFeeRate(input)).toBeNull()
  })
})

describe('stepFeeRate', () => {
  it.each([
    ['2', 1, false, '2.01'],
    ['2', -1, false, '1.99'],
    ['2.5', 1, true, '3.5'],
    ['1.234', 1, false, '1.24'],
    ['0', 1, false, '0.01'],
    ['0.01', -1, false, '0.001'],
    ['0.001', -1, true, '0.001'],
    ['4999.995', 1, true, '5000'],
    ['6000', -1, false, '5000'],
  ] as const)('moves %s by %i (large: %s) to %s', (input, direction, large, expected) => {
    expect(stepFeeRate(input, direction, large)).toBe(expected)
  })

  it('starts an empty or unreadable field from the given rate, or the minimum', () => {
    expect(stepFeeRate('', 1, false, 10.3)).toBe('10.31')
    expect(stepFeeRate('abc', -1, false, 10.3)).toBe('10.29')
    expect(stepFeeRate('', 1, false)).toBe('0.01')
  })
})

describe('send cost', () => {
  function preview(
    kind: SendPreview['kind'],
    amount: string,
    fee: string,
    recipientCheck: SendPreview['recipientCheck'] = { kind: 'first-time' },
  ): SendPreview {
    return {
      planId: 'plan',
      kind,
      picked: false,
      recipient: 'bcrt1q',
      amount,
      fee,
      feeRate: 1,
      virtualSize: 150,
      leaving: (BigInt(amount) + BigInt(fee)).toString(),
      spendPath: null,
      inputs: [],
      outputs: [],
      warnings: [],
      recipientCheck,
      needsRecipientCheck: false,
      bump: null,
    }
  }

  it("doesn't warn about postage that stays in the wallet", () => {
    const own = { kind: 'own', lane: 'ordinals' } as const

    expect(hasLargePostage(preview('inscription', '20000', '500', own))).toBe(false)
  })

  it.each([
    ['inscription', '10001', true],
    ['inscription', '10000', false],
    ['inscription', '546', false],
    ['bitcoin', '1000000', false],
  ] as const)('warns about a %s send of %s SATS: %s', (kind, amount, expected) => {
    expect(hasLargePostage(preview(kind, amount, '500'))).toBe(expected)
  })
})

describe('inscription wording', () => {
  const id = 'abcdef0123456789i0'

  it.each([
    [42, 'Inscription #42', '#42'],
    [null, 'Inscription', 'abcdef01…'],
  ])('names inscription number %s', (number, label, shortLabel) => {
    expect(inscriptionLabel({ number })).toBe(label)
    expect(shortInscriptionLabel({ id, number })).toBe(shortLabel)
  })

  it('counts one inscription in the singular and more in the plural', () => {
    expect(describeInscriptions([id], 1)).toBe('inscription abcdef01…')
    expect(describeInscriptions([id], 1_235)).toBe('inscriptions abcdef01… and 1,234 more')
    expect(moreInscriptionsMessage(1)).toBe('1 more inscription not shown')
    expect(moreInscriptionsMessage(2)).toBe('2 more inscriptions not shown')
  })

  it.each([
    ['text/javascript', 'JS'],
    ['application/x-javascript', 'JS'],
    ['text/plain;charset=utf-8', 'TXT'],
    ['text/html;charset=utf-8', 'HTML'],
    ['image/png', 'IMG'],
    ['application/octet-stream', 'FILE'],
    [null, '?'],
  ])('marks %s as %s', (contentType, kind) => {
    expect(contentKind(contentType)).toBe(kind)
  })
})

describe('describeEndpointProblem', () => {
  it.each([
    [{ kind: 'ord-behind', blocksBehind: 1 } as const, 'ord is 1 block behind Esplora'],
    [{ kind: 'ord-behind', blocksBehind: 3 } as const, 'ord is 3 blocks behind Esplora'],
    [
      { kind: 'esplora-behind', blocksBehind: 870_000 } as const,
      'Esplora is 870,000 blocks behind ord',
    ],
  ])('describes %o', (problem, expected) => {
    expect(describeEndpointProblem(problem)).toBe(expected)
  })
})

// A key's name is written by whoever made the wallet, so it sits inside Saffron's own sentence,
// with what each path it spends alone along waits for, worded as the path's own row words it.
describe('describeSoloKeys', () => {
  const nothing = { older: null, after: null, hashLocks: 0 }
  const names = ['None', 'Bob', 'Carol']
  const labelOf = (position: number) => names[position] ?? ''

  it.each([
    [[nothing], 'now'],
    [[{ ...nothing, hashLocks: 1 }], 'with a secret that whoever made the wallet may know'],
    [[{ ...nothing, hashLocks: 2 }], 'with 2 secrets that whoever made the wallet may know'],
    [[{ ...nothing, older: 1 }], '1 block after each coin confirms'],
    [[{ ...nothing, older: 144 }], '144 blocks after each coin confirms'],
    [[{ ...nothing, after: 1_000 }], 'after block 1,000'],
    [
      [{ ...nothing, older: 144, hashLocks: 1 }],
      '144 blocks after each coin confirms, with a secret that whoever made the wallet may know',
    ],
    [
      [
        { ...nothing, after: 1_000 },
        { ...nothing, older: 10 },
      ],
      'after block 1,000, or 10 blocks after each coin confirms',
    ],
  ])('says a key spends alone along %o', (paths, when) => {
    expect(describeSoloKeys([{ position: 0, paths }], labelOf)).toBe(
      `This Saffron doesn't hold the key named None, which can spend alone ${when}.`,
    )
  })

  it('says once what keys that spend alone alike wait for', () => {
    expect(
      describeSoloKeys(
        [
          { position: 0, paths: [nothing] },
          { position: 1, paths: [{ ...nothing, older: 144 }] },
          { position: 2, paths: [nothing] },
        ],
        labelOf,
      ),
    ).toBe(
      "This Saffron doesn't hold the keys named None, Carol, each of which can spend alone now, or the key named Bob, which can spend alone 144 blocks after each coin confirms.",
    )
  })
})
