import { ChainRequestError, defaultEndpoints, type TrackChainRead } from '@saffron/chain'
import { describe, expect, it } from 'vitest'
import { chainClients, withFundingReads } from '../src/background/services/chain-clients'
import { otherNetworkMessage } from '../src/background/state/wallet-state'
import { asMainnetBuild } from './service-setup'

describe('chainClients', () => {
  it("reads the servers of the build's network, and none of another", async () => {
    expect((await chainClients('regtest')).endpoints).toEqual(defaultEndpoints.regtest)
    await expect(chainClients('mainnet')).rejects.toThrow(otherNetworkMessage)

    asMainnetBuild()

    expect((await chainClients('mainnet')).endpoints).toEqual(defaultEndpoints.mainnet)
    await expect(chainClients('regtest')).rejects.toThrow(otherNetworkMessage)
  })
})

describe('withFundingReads', () => {
  it('stops later tracked reads with an abort error rather than rethrowing a ChainRequestError', async () => {
    const failure = new ChainRequestError('HTTP 503', 'http://esplora/tx/aa/hex', 503)
    let savedTrack: TrackChainRead | undefined

    await expect(
      withFundingReads(async (trackRead) => {
        savedTrack = trackRead
        throw failure
      }),
    ).rejects.toBe(failure)

    const stoppedError = await savedTrack?.(async () => 'never').catch((error: unknown) => error)

    expect(stoppedError).toBeDefined()
    expect(stoppedError).not.toBeInstanceOf(ChainRequestError)
  })
})
