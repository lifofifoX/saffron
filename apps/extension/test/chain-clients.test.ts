import { defaultEndpoints } from '@saffron/chain'
import { describe, expect, it } from 'vitest'
import { chainClients } from '../src/background/services/chain-clients'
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
