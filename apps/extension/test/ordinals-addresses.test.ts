import { gapLimit, protectedWindowFullMessage, unusedAddressesMessage } from '@saffron/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { accountOf } from '../src/background/provider/connections'
import {
  keptOrdinalsAddressMessage,
  oneOrdinalsAddressMessage,
  unlistedOrdinalsAddressMessage,
} from '../src/background/services/ordinals-addresses'
import {
  chooseOrdinalsAddress,
  currentReceiveAddresses,
  newOrdinalsAddress,
  removeOrdinalsAddress,
} from '../src/background/services/receive'
import { syncActiveWallet } from '../src/background/services/sync'
import { addPrivateKeyWallet, requireActiveWallet } from '../src/background/services/wallets'
import type { FakeChain } from './fake-chain'
import { activeAccountState, ordinalsAddress, startWallet, syncedAddresses } from './service-setup'

let chain: FakeChain

async function listedIndexes(): Promise<number[]> {
  const { ordinalsAddresses } = await syncedAddresses(currentReceiveAddresses())

  return ordinalsAddresses.map(({ index }) => index)
}

beforeEach(async () => {
  chain = await startWallet()
})

describe('protected addresses', () => {
  it('lists the first alone, and adds none before the first sync', async () => {
    expect(await newOrdinalsAddress()).toBeNull()
    await syncActiveWallet()

    expect(await syncedAddresses(currentReceiveAddresses())).toMatchObject({
      ordinals: await ordinalsAddress(0),
      ordinalsIndex: 0,
      ordinalsAddresses: [{ index: 0, address: await ordinalsAddress(0), removable: false }],
      ordinalsChain: true,
    })
  })

  it('adds the next address on the chain, and keeps the primary it had', async () => {
    await syncActiveWallet()

    expect(await syncedAddresses(newOrdinalsAddress())).toMatchObject({
      ordinals: await ordinalsAddress(0),
      ordinalsIndex: 0,
      ordinalsAddresses: [
        { index: 0, address: await ordinalsAddress(0), removable: false },
        { index: 1, address: await ordinalsAddress(1), removable: true },
      ],
    })
    expect((await activeAccountState()).chosenOrdinalsIndex).toBe(0)
  })

  it('makes a listed address the primary, and none it does not list', async () => {
    await syncActiveWallet()
    await newOrdinalsAddress()

    expect(await syncedAddresses(chooseOrdinalsAddress({ index: 1 }))).toMatchObject({
      ordinals: await ordinalsAddress(1),
      ordinalsIndex: 1,
    })
    expect(await listedIndexes()).toEqual([0, 1])
    expect(await syncedAddresses(chooseOrdinalsAddress({ index: 0 }))).toMatchObject({
      ordinals: await ordinalsAddress(0),
      ordinalsIndex: 0,
    })
    await expect(chooseOrdinalsAddress({ index: 2 })).rejects.toThrow(
      unlistedOrdinalsAddressMessage,
    )
  })

  it('removes an added address nothing has paid, and makes the one before a removed primary the primary', async () => {
    await syncActiveWallet()
    await newOrdinalsAddress()
    await newOrdinalsAddress()
    await chooseOrdinalsAddress({ index: 2 })

    expect(await syncedAddresses(removeOrdinalsAddress({ index: 2 }))).toMatchObject({
      ordinals: await ordinalsAddress(1),
      ordinalsIndex: 1,
    })
    expect(await listedIndexes()).toEqual([0, 1])
    await expect(removeOrdinalsAddress({ index: 0 })).rejects.toThrow(keptOrdinalsAddressMessage)
  })

  it('keeps the primary when another address is removed, and adds the removed one again', async () => {
    await syncActiveWallet()
    await newOrdinalsAddress()
    await newOrdinalsAddress()
    await newOrdinalsAddress()
    await chooseOrdinalsAddress({ index: 3 })

    expect(await syncedAddresses(removeOrdinalsAddress({ index: 2 }))).toMatchObject({
      ordinalsIndex: 3,
    })
    expect(await listedIndexes()).toEqual([0, 1, 3])

    await newOrdinalsAddress()

    expect(await listedIndexes()).toEqual([0, 1, 2, 3])
    expect((await activeAccountState()).chosenOrdinalsIndex).toBe(3)
  })

  it('keeps an address a sync found paid, and lists one paid that was never added', async () => {
    await syncActiveWallet()
    await newOrdinalsAddress()
    chain.fund(await ordinalsAddress(1), 10_000n)
    chain.fund(await ordinalsAddress(4), 10_000n)
    await syncActiveWallet()

    expect(await syncedAddresses(currentReceiveAddresses())).toMatchObject({
      ordinalsIndex: 0,
      ordinalsAddresses: [
        { index: 0, removable: false },
        { index: 1, removable: false },
        { index: 4, address: await ordinalsAddress(4), removable: false },
      ],
    })
    await expect(removeOrdinalsAddress({ index: 1 })).rejects.toThrow(keptOrdinalsAddressMessage)
    await expect(removeOrdinalsAddress({ index: 4 })).rejects.toThrow(keptOrdinalsAddressMessage)
  })

  it('lists a removed address again once it is paid', async () => {
    await syncActiveWallet()
    await newOrdinalsAddress()
    await removeOrdinalsAddress({ index: 1 })
    chain.fund(await ordinalsAddress(1), 10_000n)

    const { snapshot } = await syncActiveWallet()

    expect(snapshot.balances.protected).toBe('10000')
    expect(await listedIndexes()).toEqual([0, 1])
  })

  it('shares the 21st protected address only while confirmed history reaches it', async () => {
    const wallet = await requireActiveWallet()
    const first = await ordinalsAddress(0)
    const payment = chain.fund(first, 10_000n, { confirmed: false })
    await syncActiveWallet()
    for (let index = 1; index < gapLimit; index += 1) await newOrdinalsAddress()
    await expect(newOrdinalsAddress()).rejects.toThrow(protectedWindowFullMessage)

    chain.mine()
    await syncActiveWallet()
    await newOrdinalsAddress()
    await chooseOrdinalsAddress({ index: gapLimit })
    expect(await accountOf(wallet, 'regtest')).toBe(await ordinalsAddress(gapLimit))

    chain.drop(payment.split(':')[0] ?? '')
    await syncActiveWallet()
    const receive = await syncedAddresses(currentReceiveAddresses())
    expect(receive.ordinalsIndex).toBe(0)
    expect(receive.ordinalsAddresses.at(-1)).toMatchObject({ index: gapLimit, unavailable: true })
    expect(await accountOf(wallet, 'regtest')).toBe(first)
    await expect(chooseOrdinalsAddress({ index: gapLimit })).rejects.toThrow(
      protectedWindowFullMessage,
    )
  })

  it('adds none past a full gap of unused addresses, counted from the last used one', async () => {
    const lastRead = 2 + gapLimit

    chain.fund(await ordinalsAddress(2), 10_000n)
    await syncActiveWallet()

    for (let listed = 2; listed <= lastRead; listed += 1) await newOrdinalsAddress()

    expect(await listedIndexes()).toEqual(Array.from({ length: lastRead + 1 }, (_, index) => index))
    await expect(newOrdinalsAddress()).rejects.toThrow(unusedAddressesMessage)
  })

  it('still adds one after every address but the last of a full gap was removed', async () => {
    await syncActiveWallet()

    for (let added = 1; added < gapLimit; added += 1) await newOrdinalsAddress()
    for (let index = 1; index < gapLimit - 1; index += 1) await removeOrdinalsAddress({ index })

    await newOrdinalsAddress()

    expect(await listedIndexes()).toEqual([0, 1, gapLimit - 1])
  })

  it('refuses a wallet of one address', async () => {
    await addPrivateKeyWallet({
      name: '',
      privateKey: '0000000000000000000000000000000000000000000000000000000000000001',
      scriptType: 'p2tr',
    })

    expect(await syncedAddresses(currentReceiveAddresses())).toMatchObject({
      ordinalsChain: false,
      paymentAddresses: [],
    })
    expect(await syncedAddresses(currentReceiveAddresses({ listsPayments: false }))).toMatchObject({
      ordinalsChain: false,
      paymentAddresses: [],
    })
    expect(await listedIndexes()).toEqual([0])
    await expect(newOrdinalsAddress()).rejects.toThrow(oneOrdinalsAddressMessage)
    await expect(chooseOrdinalsAddress({ index: 0 })).rejects.toThrow(oneOrdinalsAddressMessage)
  })
})
