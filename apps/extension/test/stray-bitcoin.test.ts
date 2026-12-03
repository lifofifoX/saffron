import { networks } from '@saffron/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { setOutpointLocked } from '../src/background/services/coin-control'
import { syncActiveWallet } from '../src/background/services/sync'
import { walletAddresses } from '../src/background/services/wallet-addresses'
import { requireActiveWallet } from '../src/background/services/wallets'
import { type FakeChain, fakeInscriptionId } from './fake-chain'
import { paymentAddress, startWallet } from './service-setup'

let chain: FakeChain

describe('plain bitcoin on the ordinals address', () => {
  beforeEach(async () => {
    chain = await startWallet()
  })

  it('is marked in the snapshot, locked or dust too, and a coin with inscriptions is not', async () => {
    const ordinals = (
      await walletAddresses(await requireActiveWallet(), networks.regtest)
    ).ordinals(0).address
    const plain = chain.fund(ordinals, 40_000n)
    const locked = chain.fund(ordinals, 30_000n)
    const inscribed = chain.fund(ordinals, 10_000n)
    const [dust] = chain.dust(ordinals, 1)

    chain.inscribe(inscribed, fakeInscriptionId('kept'))
    await setOutpointLocked(locked, true)

    const { utxos } = (await syncActiveWallet()).snapshot
    const stray = new Map(utxos.map((utxo) => [utxo.outpoint, utxo.strayBitcoin]))

    expect(stray.get(plain)).toBe(true)
    expect(stray.get(locked)).toBe(true)
    expect(stray.get(dust ?? '')).toBe(true)
    expect(stray.get(inscribed)).toBe(false)
  })

  it('is not marked elsewhere', async () => {
    const coin = chain.fund(await paymentAddress('receive', 0), 40_000n)
    const { utxos } = (await syncActiveWallet()).snapshot

    expect(utxos.find((utxo) => utxo.outpoint === coin)?.strayBitcoin).toBe(false)
  })
})
