import { afterEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { appState } from '../src/background/services/app-state'
import { lock, unlock } from '../src/background/services/session'
import { syncActiveWallet } from '../src/background/services/sync'
import { cachedWalletTotals } from '../src/background/services/wallet-totals'
import {
  addPrivateKeyWallet,
  removeWallet,
  requireActiveWallet,
  selectWallet,
} from '../src/background/services/wallets'
import { paymentAddress, startWallet, vaultPassword } from './service-setup'

const privateKey = '0000000000000000000000000000000000000000000000000000000000000001'

describe('cached wallet totals', () => {
  afterEach(async () => {
    await lock()
  })

  it("gives each synced wallet's total, and nothing for one not synced this session", async () => {
    const chain = await startWallet()
    const seed = await requireActiveWallet()

    chain.fund(await paymentAddress('receive', 0), 100_000n)
    await syncActiveWallet()
    await addPrivateKeyWallet({ name: '', privateKey, scriptType: 'p2wpkh' })

    expect(await cachedWalletTotals()).toEqual({ [seed.id]: '100000' })
  })

  it('keeps every synced wallet after switching, and forgets a removed one', async () => {
    const chain = await startWallet()
    const seed = await requireActiveWallet()

    chain.fund(await paymentAddress('receive', 0), 100_000n)
    await syncActiveWallet()

    const single = await addPrivateKeyWallet({ name: '', privateKey, scriptType: 'p2wpkh' })

    await syncActiveWallet()
    await selectWallet(seed.id)
    await syncActiveWallet()

    expect(await cachedWalletTotals()).toEqual({ [seed.id]: '100000', [single.id]: '0' })

    await removeWallet(single.id)

    expect(await cachedWalletTotals()).toEqual({ [seed.id]: '100000' })
  })

  it('keeps them through a lock, and refills them from the sealed snapshots after a restart', async () => {
    const chain = await startWallet()
    const seed = await requireActiveWallet()

    chain.fund(await paymentAddress('receive', 0), 100_000n)
    await syncActiveWallet()
    await lock()
    await unlock(vaultPassword)

    expect(await cachedWalletTotals()).toEqual({ [seed.id]: '100000' })

    await lock()
    await fakeBrowser.storage.session.clear()
    await unlock(vaultPassword)
    await appState()

    expect(await cachedWalletTotals()).toEqual({ [seed.id]: '100000' })
  })
})
