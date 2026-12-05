import { lastIssuableIndex, unusedAddressesMessage } from '@saffron/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import {
  currentReceiveAddresses,
  givenOutAddressMessage,
  issueReceiveAddress,
  newReceiveAddress,
  paidAddressMessage,
} from '../src/background/services/receive'
import { lock, unlock } from '../src/background/services/session'
import { syncActiveWallet } from '../src/background/services/sync'
import { requireActiveWallet } from '../src/background/services/wallets'
import { updateAccountState } from '../src/background/state/state-store'
import type { FakeChain } from './fake-chain'
import {
  activeAccountState,
  paymentAddress,
  startWallet,
  syncedAddresses,
  vaultPassword,
} from './service-setup'

let chain: FakeChain

beforeEach(async () => {
  chain = await startWallet()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

async function receiveIndex(address: string | null): Promise<number> {
  for (let index = 0; index < 100; index += 1) {
    if ((await paymentAddress('receive', index)) === address) return index
  }

  return -1
}

async function shownIndex(): Promise<number> {
  return receiveIndex((await syncedAddresses(currentReceiveAddresses())).payment)
}

describe('receive addresses', () => {
  it('shows none before the first sync, then the one after the last used', async () => {
    for (let index = 0; index < 30; index += 1) {
      chain.fund(await paymentAddress('receive', index), 1_000n)
    }

    expect(await currentReceiveAddresses()).toBeNull()
    expect(await newReceiveAddress()).toBeNull()
    await syncActiveWallet()

    expect(await shownIndex()).toBe(30)
  })

  it('gives the address earlier syncs found after the browser restarts, before a new sync', async () => {
    chain.fund(await paymentAddress('receive', 0), 1_000n)
    await syncActiveWallet()
    await lock()
    // Chrome empties session storage, snapshots included, when it quits.
    await fakeBrowser.storage.session.clear()
    await unlock(vaultPassword)

    const before = chain.requests.length

    expect(await shownIndex()).toBe(1)
    expect(chain.requests.length).toBe(before)
  })

  it('asks the chain nothing, and moves on once a sync finds the address used', async () => {
    await syncActiveWallet()

    const before = chain.requests.length

    expect(await shownIndex()).toBe(0)
    expect(chain.requests.length).toBe(before)

    chain.fund(await paymentAddress('receive', 0), 1_000n)

    expect(await shownIndex()).toBe(0)

    await syncActiveWallet()

    expect(await shownIndex()).toBe(1)
  })

  it('keeps showing an issued address above the last used one', async () => {
    await syncActiveWallet()
    await newReceiveAddress()
    await newReceiveAddress()
    chain.fund(await paymentAddress('receive', 0), 1_000n)
    await syncActiveWallet()

    expect(await shownIndex()).toBe(2)
    expect((await activeAccountState()).issuedReceiveIndex).toBe(2)
  })

  it('lists every payment address up to the shown one, and which of them a sync found used', async () => {
    await syncActiveWallet()

    expect((await syncedAddresses(currentReceiveAddresses())).paymentAddresses).toEqual([
      { index: 0, address: await paymentAddress('receive', 0), used: false },
    ])

    await newReceiveAddress()
    await newReceiveAddress()
    chain.fund(await paymentAddress('receive', 1), 1_000n)
    await syncActiveWallet()

    expect((await syncedAddresses(currentReceiveAddresses())).paymentAddresses).toEqual([
      { index: 0, address: await paymentAddress('receive', 0), used: false },
      { index: 1, address: await paymentAddress('receive', 1), used: true },
      { index: 2, address: await paymentAddress('receive', 2), used: false },
    ])

    // The address after the shown one is listed only once it is given out.
    chain.fund(await paymentAddress('receive', 2), 1_000n)
    await syncActiveWallet()

    const { paymentAddresses, paymentIndex } = await syncedAddresses(currentReceiveAddresses())

    expect(paymentIndex).toBe(3)
    expect(paymentAddresses?.map(({ index, used }) => [index, used])).toEqual([
      [0, false],
      [1, true],
      [2, true],
      [3, false],
    ])
  })

  it('previews the header address without issuing it and refuses to copy it after it moves', async () => {
    await syncActiveWallet()
    const address = await paymentAddress('receive', 0)
    expect(
      await currentReceiveAddresses({ listsPayments: false, issuePayment: false }),
    ).toMatchObject({
      payment: address,
      paymentIndex: 0,
      paymentAddresses: [],
    })
    expect((await activeAccountState()).issuedReceiveIndex).toBe(-1)
    await issueReceiveAddress({ address, paymentIndex: 0 })
    expect((await activeAccountState()).issuedReceiveIndex).toBe(0)

    await newReceiveAddress()
    await expect(issueReceiveAddress({ address, paymentIndex: 0 })).rejects.toThrow(
      givenOutAddressMessage,
    )
  })

  it('refuses a header address a sync has found paid since it was listed', async () => {
    const address = await paymentAddress('receive', 0)
    chain.fund(address, 1_000n)
    await syncActiveWallet()
    await expect(issueReceiveAddress({ address, paymentIndex: 0 })).rejects.toThrow(
      paidAddressMessage,
    )
  })

  it('previews and issues the address after a legacy reservation in the header and Receive', async () => {
    await syncActiveWallet()
    const wallet = await requireActiveWallet()
    await updateAccountState(wallet.id, 'regtest', (state) => ({
      ...state,
      reservedReceiveIndex: 34,
    }))

    const address = await paymentAddress('receive', 35)
    const preview = await currentReceiveAddresses({ listsPayments: false, issuePayment: false })
    expect(preview).toMatchObject({ payment: address, paymentIndex: 35 })
    expect((await activeAccountState()).issuedReceiveIndex).toBe(-1)
    await issueReceiveAddress({ address, paymentIndex: 35 })
    expect((await activeAccountState()).issuedReceiveIndex).toBe(35)
    const next = await syncedAddresses(newReceiveAddress())
    expect(next.payment).toBe(await paymentAddress('receive', 36))
    expect(next.paymentAddresses[34]?.unavailable).toBe('legacy-reservation')
  })

  it('stops at the last issuable index even when a payout reserves it', async () => {
    await syncActiveWallet()
    const wallet = await requireActiveWallet()
    await updateAccountState(wallet.id, 'regtest', (state) => ({
      ...state,
      reservedReceiveIndexes: [lastIssuableIndex],
    }))
    const preview = await currentReceiveAddresses({ listsPayments: false, issuePayment: false })
    expect(preview).toMatchObject({ payment: null, paymentIndex: lastIssuableIndex + 1 })
    await expect(newReceiveAddress()).rejects.toThrow('last Bitcoin receive address')
  })

  it('counts the twenty unused addresses from the last used one', async () => {
    chain.fund(await paymentAddress('receive', 5), 1_000n)
    await syncActiveWallet()

    for (let index = 7; index <= 25; index += 1) {
      expect(await receiveIndex((await syncedAddresses(newReceiveAddress())).payment)).toBe(index)
    }

    await expect(newReceiveAddress()).rejects.toThrow(unusedAddressesMessage)
    expect(await shownIndex()).toBe(25)
  })

  it('moves past observed payments even when the recovery window still depends on a confirmation', async () => {
    const twentieth = await paymentAddress('receive', 19)
    const pending = chain.fund(twentieth, 1_000n, { confirmed: false })
    chain.fund(await paymentAddress('receive', 39), 1_000n)

    await syncActiveWallet()
    const next = await paymentAddress('receive', 40)
    expect((await currentReceiveAddresses())?.payment).toBe(next)

    chain.drop(pending.split(':')[0] ?? '')
    await syncActiveWallet()
    expect((await currentReceiveAddresses())?.payment).toBe(next)
    expect((await activeAccountState()).usedReceiveIndexes).toContain(19)

    chain.fund(twentieth, 1_000n)
    await syncActiveWallet()
    expect((await currentReceiveAddresses())?.payment).toBe(next)
  })
})
