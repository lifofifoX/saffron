import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChainError, createEsploraClient } from '../src'
import { StaleTipError } from '../src/stale-tip'
import { fakeFetcher } from './fake-fetcher'

const tipHash = '33'.repeat(32)
const medianTime = 1_700_000_000
const hour = 3_600
const esplora = createEsploraClient(
  'http://esplora',
  fakeFetcher({
    'http://esplora/blocks': {
      body: [
        {
          id: tipHash,
          height: 842_017,
          previousblockhash: '22'.repeat(32),
          mediantime: medianTime,
        },
      ],
    },
  }),
  1_000,
  [],
)

function clockAt(secondsPastTip: number): void {
  vi.useFakeTimers({ toFake: ['Date'], now: (medianTime + secondsPastTip) * 1_000 })
}

afterEach(() => {
  vi.useRealTimers()
})

describe('the tip against the clock', () => {
  it('refuses a mainnet tip a day behind, saying what it saw and both causes', async () => {
    clockAt(24 * hour)

    const refusal = esplora.tip('mainnet')

    await expect(refusal).rejects.toThrow(
      "The newest block Esplora returned from http://esplora is 24 hours behind this computer's clock. Either the server has stopped following the chain, or this computer's clock is wrong.",
    )
    await expect(refusal).rejects.toBeInstanceOf(StaleTipError)
    await expect(refusal).rejects.toBeInstanceOf(ChainError)
  })

  it('counts a tip days behind in days', async () => {
    clockAt(75 * hour)

    await expect(esplora.tip('mainnet')).rejects.toThrow('is 3 days behind')
  })

  it('takes a mainnet tip an hour behind, where the median time normally sits', async () => {
    clockAt(hour)

    expect(await esplora.tip('mainnet')).toMatchObject({ height: 842_017, medianTime })
  })

  it('takes a tip 6 hours behind, and refuses it a second later', async () => {
    clockAt(6 * hour)

    expect(await esplora.tip('mainnet')).toMatchObject({ height: 842_017 })

    clockAt(6 * hour + 1)

    await expect(esplora.tip('mainnet')).rejects.toThrow('is 6 hours behind')
  })

  it('takes a regtest tip of any age, since regtest mines on demand', async () => {
    clockAt(365 * 24 * hour)

    expect(await esplora.tip('regtest')).toMatchObject({ height: 842_017 })
  })
})
