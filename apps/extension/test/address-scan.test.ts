import { readFileSync } from 'node:fs'
import { defaultEndpoints } from '@saffron/chain'
import { gapLimit, lastIssuableIndex, maximumInscriptionsPerCoin, networks } from '@saffron/core'
import { loadMiniscript } from '@saffron/miniscript'
import { hex } from '@scure/base'
import { Transaction } from '@scure/btc-signer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import {
  activeAddressScanState,
  scanLimitReachedMessage,
  scanMoreActiveAddresses,
  seedWalletOnlyMessage,
  syncBeforeScanMessage,
} from '../src/background/services/address-scan'
import { setEndpoints } from '../src/background/services/endpoints'
import { addMiniscriptWallet, miniscriptKey } from '../src/background/services/miniscript-wallets'
import { currentReceiveAddresses, newReceiveAddress } from '../src/background/services/receive'
import { lock, unlock } from '../src/background/services/session'
import {
  esploraUnreachableMessage,
  movedCoinsMessage,
  ordUnreachableMessage,
  syncActiveWallet,
} from '../src/background/services/sync'
import { cachedWalletTotals } from '../src/background/services/wallet-totals'
import {
  addLedgerWallet,
  addMnemonicWallet,
  addPrivateKeyWallet,
  removeWallet,
  requireActiveWallet,
  selectWallet,
} from '../src/background/services/wallets'
import { updateAccountState } from '../src/background/state/state-store'
import { sessionKeys } from '../src/shared/storage-keys'
import { esploraUrl, externalAddress, fakeInscriptionId, medianTimeAt, ordUrl } from './fake-chain'
import {
  activeAccountState,
  asMainnetBuild,
  ordinalsAddress,
  paymentAddress,
  restartServiceWorker,
  startWallet,
  vaultPassword,
} from './service-setup'
import { ledgerOf } from './software-ledger'

const privateKeyHex = `${'01'.repeat(31)}02`
const secondMnemonic = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('additional address scanning for seed wallets', () => {
  it('refuses non-seed wallets', async () => {
    await loadMiniscript(
      readFileSync(
        new URL('../../../packages/miniscript/wasm/saffron_miniscript_bg.wasm', import.meta.url),
      ),
    )
    await startWallet()
    const seed = await requireActiveWallet()
    const { key: firstKey } = await miniscriptKey(seed.id)

    await addMiniscriptWallet({
      name: 'Vault',
      parentWalletId: seed.id,
      text: `wsh(and_v(v:pk(${firstKey}/<0;1>/*),older(10)))`,
    })

    await expect(activeAddressScanState()).rejects.toThrow(seedWalletOnlyMessage)
    await expect(scanMoreActiveAddresses()).rejects.toThrow(seedWalletOnlyMessage)

    await addPrivateKeyWallet({ name: 'Key', privateKey: privateKeyHex, scriptType: 'p2wpkh' })

    await expect(activeAddressScanState()).rejects.toThrow(seedWalletOnlyMessage)
    await expect(scanMoreActiveAddresses()).rejects.toThrow(seedWalletOnlyMessage)

    const { keys } = await ledgerOf()
    await addLedgerWallet({ name: 'Ledger', network: 'regtest', keys })

    await expect(activeAddressScanState()).rejects.toThrow(seedWalletOnlyMessage)
    await expect(scanMoreActiveAddresses()).rejects.toThrow(seedWalletOnlyMessage)
  })

  it('reports unsynced state and refuses manual scans before the first sync', async () => {
    const chain = await startWallet()
    const state = await activeAddressScanState()

    expect(state).toEqual({
      network: 'regtest',
      scanned: false,
      batchSize: gapLimit,
      maximumIndex: lastIssuableIndex,
      chains: {
        receive: { path: "m/84'/1'/0'/0/*", scannedThrough: -1, next: null, usedCount: 0 },
        change: { path: "m/84'/1'/0'/1/*", scannedThrough: -1, next: null, usedCount: 0 },
        ordinals: { path: "m/86'/1'/0'/0/*", scannedThrough: -1, next: null, usedCount: 0 },
      },
    })
    expect(chain.requests).toEqual([])
    await expect(scanMoreActiveAddresses()).rejects.toThrow(syncBeforeScanMessage)
  })

  it('steps forward in 20-address batches without altering normal discovery', async () => {
    const chain = await startWallet()

    await syncActiveWallet()
    chain.requests.length = 0

    const initial = await activeAddressScanState()

    expect(chain.requests).toEqual([])
    expect(initial.chains.receive).toEqual({
      path: "m/84'/1'/0'/0/*",
      scannedThrough: 19,
      next: { start: 20, end: 39 },
      usedCount: 0,
    })

    const askedBatches: string[][] = []
    const baseFetch = chain.fetch

    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.includes('/addresses/txs')) {
        askedBatches.push(JSON.parse(String(init?.body)) as string[])
      }

      return baseFetch(url, init)
    })

    const first = await scanMoreActiveAddresses()

    expect(first.checked).toEqual({
      receive: { start: 20, end: 39 },
      change: { start: 20, end: 39 },
      ordinals: { start: 20, end: 39 },
    })
    expect(first.found).toEqual({ receive: [], change: [], ordinals: [] })
    expect(first.foundSats).toBe('0')
    expect(first.foundInscriptions).toBe(0)
    expect(first.foundOrdinalsCoins).toBe(0)
    expect(first.snapshot).toBeNull()
    expect(first.state.chains.receive.scannedThrough).toBe(39)
    expect(first.state.chains.receive.next).toEqual({ start: 40, end: 59 })
    expect(askedBatches).toEqual([expect.objectContaining({ length: 60 })])

    const second = await scanMoreActiveAddresses()

    expect(second.checked).toEqual({
      receive: { start: 40, end: 59 },
      change: { start: 40, end: 59 },
      ordinals: { start: 40, end: 59 },
    })
    expect(second.state.chains.receive.scannedThrough).toBe(59)
    expect(second.state.chains.change.scannedThrough).toBe(59)
    expect(second.state.chains.ordinals.scannedThrough).toBe(59)

    // Subsequent normal sync must still only query the default 0..19 gap window (60 addresses).
    askedBatches.length = 0
    await syncActiveWallet()

    const queriedDuringSync = new Set(askedBatches.flat())

    expect(queriedDuringSync.size).toBe(60)
    expect(queriedDuringSync.has(await paymentAddress('receive', 19))).toBe(true)
    expect(queriedDuringSync.has(await paymentAddress('receive', 20))).toBe(false)
    expect(queriedDuringSync.has(await paymentAddress('change', 20))).toBe(false)
    expect(queriedDuringSync.has(await ordinalsAddress(20))).toBe(false)
  })

  it('syncs known protected funding after a restart without deriving the skipped gap', async () => {
    const chain = await startWallet()
    chain.fund(await ordinalsAddress(lastIssuableIndex), 5_000n)
    await updateAccountState((await requireActiveWallet()).id, 'regtest', (account) => ({
      ...account,
      scanned: true,
      usedOrdinalsIndexes: [lastIssuableIndex],
    }))
    const worker = await restartServiceWorker()
    const core = await import('@saffron/core')
    const derive = core.ordinalsAddress
    const guarded = vi.spyOn(core, 'ordinalsAddress').mockImplementation((account, index) => {
      if (index !== undefined && index >= gapLimit && index < lastIssuableIndex)
        throw new Error(`Unexpected derivation inside the unused protected gap at ${index}`)
      return derive(account, index)
    })
    try {
      expect((await worker.syncActiveWallet()).snapshot.balances.total).toBe('5000')
    } finally {
      guarded.mockRestore()
    }
  })

  it('yields while rechecking an earlier batch after deep protected scans', async () => {
    const chain = await startWallet()
    const recovered = 200
    chain.fund(await ordinalsAddress(recovered), 5_000n)
    chain.fund(await paymentAddress('receive', 0), 1_000n)
    await updateAccountState((await requireActiveWallet()).id, 'regtest', (account) => ({
      ...account,
      scanned: true,
      usedOrdinalsIndexes: [recovered],
    }))
    await syncActiveWallet()
    // Remember several empty batches beyond the recovered address, then lose the derived keys.
    let through = recovered + gapLimit
    for (let batch = 0; batch < 5; batch++) {
      through = (await scanMoreActiveAddresses()).state.chains.ordinals.scannedThrough
    }
    const worker = await restartServiceWorker()
    await worker.syncActiveWallet()

    const core = await import('@saffron/core')
    const derive = core.ordinalsAddress
    let timerRan = false
    const responsiveThrough: number[] = []
    const observer = vi.spyOn(core, 'ordinalsAddress').mockImplementation((account, index) => {
      if (index === recovered + gapLimit + 1 || index === gapLimit) {
        timerRan = false
        setTimeout(() => {
          timerRan = true
        }, 0)
      }
      if ((index === through || index === recovered - 1) && timerRan) responsiveThrough.push(index)
      return derive(account, index)
    })
    try {
      const scan = await import('../src/background/services/address-scan')
      const recheck = await scan.scanMoreActiveAddresses({ recheckFrom: 0 })
      expect(recheck.snapshot?.balances.total).toBe('6000')
      expect(recheck.state.chains.ordinals.scannedThrough).toBe(through)
      expect(responsiveThrough).toEqual([through, recovered - 1])
    } finally {
      observer.mockRestore()
    }
  })

  it('yields while checking an unfamiliar protected output and reuses the check on the next wake', async () => {
    const chain = await startWallet()
    const recovered = 500
    chain.payIn(
      [
        { address: await ordinalsAddress(recovered), value: 5_000n },
        { address: await ordinalsAddress(800), value: 10_000n },
      ],
      true,
    )
    await updateAccountState((await requireActiveWallet()).id, 'regtest', (account) => ({
      ...account,
      scanned: true,
      usedOrdinalsIndexes: [recovered],
    }))

    const worker = await restartServiceWorker()
    const core = await import('@saffron/core')
    const derive = core.ordinalsAddress
    let yielded = false
    let yieldedBeforeEnd = false
    const firstPass = vi.spyOn(core, 'ordinalsAddress').mockImplementation((account, index) => {
      if (index === gapLimit)
        setTimeout(() => {
          yielded = true
        }, 0)
      if (index === recovered - 1) yieldedBeforeEnd = yielded
      return derive(account, index)
    })
    try {
      expect((await worker.syncActiveWallet()).snapshot.balances.total).toBe('5000')
      expect(yieldedBeforeEnd).toBe(true)
    } finally {
      firstPass.mockRestore()
    }

    const nextWorker = await restartServiceWorker()
    const freshCore = await import('@saffron/core')
    const freshDerive = freshCore.ordinalsAddress
    const nextPass = vi.spyOn(freshCore, 'ordinalsAddress').mockImplementation((account, index) => {
      if (index !== undefined && index > 25 + gapLimit && index < recovered)
        throw new Error(`Repeated derivation inside the checked gap at ${index}`)
      return freshDerive(account, index)
    })
    try {
      expect((await nextWorker.syncActiveWallet()).snapshot.balances.total).toBe('5000')
      chain.payIn(
        [
          { address: await ordinalsAddress(0), value: 1_000n },
          { address: await ordinalsAddress(25), value: 2_000n },
        ],
        true,
      )
      expect((await nextWorker.syncActiveWallet()).snapshot.balances.total).toBe('8000')
    } finally {
      nextPass.mockRestore()
    }
    // A later recovery can bring the other output at 800 inside a new gap.
    chain.fund(await ordinalsAddress(900), 4_000n)
    const latestState = await import('../src/background/state/state-store')
    await latestState.updateAccountState(
      (await requireActiveWallet()).id,
      'regtest',
      (account) => ({
        ...account,
        usedOrdinalsIndexes: [...account.usedOrdinalsIndexes, 900],
      }),
    )
    const expanded = await restartServiceWorker()
    expect((await expanded.syncActiveWallet()).snapshot.balances.total).toBe('22000')
  })

  it.each([0, 2])(
    'counts both outputs of a routine payment to protected indexes %i and 25',
    async (near) => {
      const chain = await startWallet()
      chain.fund(await ordinalsAddress(0), 1_000n)
      chain.fund(await ordinalsAddress(45), 5_000n)
      await syncActiveWallet()
      await scanMoreActiveAddresses()
      await scanMoreActiveAddresses()
      expect((await activeAccountState()).usedOrdinalsIndexes).toEqual([0, 45])

      const txid = chain.payIn(
        [
          { address: await ordinalsAddress(near), value: 10_000n },
          { address: await ordinalsAddress(25), value: 90_000n },
        ],
        true,
      )
      const worker = await restartServiceWorker()
      const { snapshot } = await worker.syncActiveWallet()
      expect(snapshot.balances.total).toBe('106000')
      expect(snapshot.activity.find((entry) => entry.txid === txid)?.netValue).toBe('100000')
      await restartServiceWorker()
      const fresh = await import('./service-setup')
      expect((await fresh.activeAccountState()).usedOrdinalsIndexes).toContain(25)
    },
  )

  it('rechecks a completed batch for a delayed payout and preserves forward progress', async () => {
    const chain = await startWallet()
    await syncActiveWallet()
    await scanMoreActiveAddresses()
    await scanMoreActiveAddresses()

    chain.fund(await paymentAddress('receive', 24), 50_000n)
    expect((await syncActiveWallet()).snapshot.balances.total).toBe('0')

    const rechecked = await scanMoreActiveAddresses({ recheckFrom: 20 })
    expect(rechecked.checked.receive).toEqual({ start: 20, end: 39 })
    expect(rechecked.found.receive).toEqual([24])
    expect(rechecked.snapshot?.balances.total).toBe('50000')
    expect(rechecked.state.chains.receive.next).toEqual({ start: 60, end: 79 })
    expect((await scanMoreActiveAddresses()).checked.change).toEqual({ start: 60, end: 79 })
  })

  it('starts after the completed receive scan when an address was issued since', async () => {
    const chain = await startWallet()
    chain.fund(await paymentAddress('receive', 21), 75_000n)
    await syncActiveWallet()
    expect((await currentReceiveAddresses())?.paymentIndex).toBe(0)
    expect((await syncActiveWallet()).snapshot.balances.total).toBe('0')

    expect((await newReceiveAddress())?.paymentIndex).toBe(1)
    expect((await activeAddressScanState()).chains.receive.scannedThrough).toBe(20)

    const scan = await scanMoreActiveAddresses()
    expect(scan.checked.receive).toEqual({ start: 21, end: 40 })
    expect(scan.found.receive).toEqual([21])
    expect(scan.snapshot?.balances.total).toBe('75000')
  })

  it('finds funds on higher receive indexes, chains past their gap, and keeps tracking them', async () => {
    const chain = await startWallet()
    const highReceive = await paymentAddress('receive', 45)
    const chainedReceive = await paymentAddress('receive', 60)

    chain.fund(highReceive, 50_000n)
    chain.fund(chainedReceive, 25_000n)

    const initialSync = await syncActiveWallet()

    expect(initialSync.snapshot.balances.total).toBe('0')

    // 20..39 is still empty.
    const first = await scanMoreActiveAddresses()

    expect(first.found.receive).toEqual([])
    expect(first.snapshot).toBeNull()

    // 40..59 discovers index 45, and the follow-up sync extends its gap to find index 60 too.
    const second = await scanMoreActiveAddresses()

    expect(second.found).toEqual({ receive: [45, 60], change: [], ordinals: [] })
    expect(second.foundSats).toBe('75000')
    expect(second.foundInscriptions).toBe(0)
    expect(second.foundOrdinalsCoins).toBe(0)
    expect(second.snapshot?.balances.total).toBe('75000')
    expect(second.snapshot?.balances.available).toBe('75000')
    expect(second.state.chains.receive.usedCount).toBe(2)
    expect(second.state.chains.receive.scannedThrough).toBe(60 + gapLimit)
    expect(second.state.chains.receive.next).toEqual({
      start: 60 + gapLimit + 1,
      end: 60 + gapLimit * 2,
    })
    // Empty chains still advance past 40..59 so the next click doesn't repeat them.
    expect(second.state.chains.change.scannedThrough).toBe(59)
    expect(second.state.chains.ordinals.scannedThrough).toBe(59)

    const account = await activeAccountState()

    expect(account.usedReceiveIndexes).toEqual([45, 60])
    expect(account.confirmedReceiveIndex).toBe(-1)

    const wallet = await requireActiveWallet()
    expect((await cachedWalletTotals())[wallet.id]).toBe('75000')

    // Normal sync continues tracking the newly found addresses.
    const laterSync = await syncActiveWallet()
    expect(laterSync.snapshot.balances.total).toBe('75000')
  })

  it('finds funds on higher change and protected addresses, including inscriptions', async () => {
    const chain = await startWallet()
    const highChange = await paymentAddress('change', 28)
    const highOrdinals = await ordinalsAddress(32)

    chain.fund(highChange, 40_000n)
    const inscribedOutpoint = chain.fund(highOrdinals, 10_000n)
    const inscriptionCount = maximumInscriptionsPerCoin + 1
    for (let index = 0; index < inscriptionCount; index += 1) {
      chain.inscribe(inscribedOutpoint, fakeInscriptionId(`higher-ordinal-${index}`))
    }

    await syncActiveWallet()

    const result = await scanMoreActiveAddresses()

    expect(result.found).toEqual({ receive: [], change: [28], ordinals: [32] })
    expect(result.foundSats).toBe('50000')
    expect(result.foundInscriptions).toBe(inscriptionCount)
    expect(result.foundOrdinalsCoins).toBe(1)
    expect(result.snapshot?.balances.available).toBe('40000')
    expect(result.snapshot?.balances.protected).toBe('10000')
    expect(result.snapshot?.inscriptions).toHaveLength(maximumInscriptionsPerCoin)

    const account = await activeAccountState()

    expect(account.usedChangeIndexes).toEqual([28])
    expect(account.usedOrdinalsIndexes).toEqual([32])
    expect(account.confirmedOrdinalsIndex).toBe(-1)
  })

  it('reports the known inscriptions and coins awaiting indexing on discovered addresses', async () => {
    const chain = await startWallet()
    const knownAddress = await paymentAddress('receive', 0)
    chain.fund(knownAddress, 1_000n, { confirmed: false })
    await syncActiveWallet()

    const recovered = await paymentAddress('receive', 25)
    const confirmed = chain.fund(recovered, 10_000n)
    const pending = chain.fund(recovered, 5_000n, { confirmed: false })
    chain.inscribe(confirmed, fakeInscriptionId('confirmed'))
    chain.inscribe(pending, fakeInscriptionId('pending'))

    const result = await scanMoreActiveAddresses()
    expect(result.foundSats).toBe('15000')
    expect(result.foundInscriptions).toBe(1)
    expect(result.foundUnindexedCoins).toBe(1)

    chain.mine()
    expect((await syncActiveWallet()).snapshot.inscriptions).toHaveLength(2)
  })

  it('reports zero unspent SATS when a discovered address was already spent', async () => {
    const chain = await startWallet()
    const spentReceive = await paymentAddress('receive', 25)
    const outpoint = chain.fund(spentReceive, 30_000n)

    chain.spend(outpoint)
    await syncActiveWallet()

    const result = await scanMoreActiveAddresses()

    expect(result.found).toEqual({ receive: [25], change: [], ordinals: [] })
    expect(result.foundSats).toBe('0')
    expect(result.foundInscriptions).toBe(0)
    expect(result.snapshot?.balances.total).toBe('0')
    expect((await activeAccountState()).usedReceiveIndexes).toEqual([25])
  })

  it('leaves cursor and account state untouched when Esplora or ord fails', async () => {
    const chain = await startWallet()
    const highReceive = await paymentAddress('receive', 24)

    chain.fund(highReceive, 12_000n)
    await syncActiveWallet()

    chain.setEsploraDown(true)
    await expect(scanMoreActiveAddresses()).rejects.toThrow(esploraUnreachableMessage)
    expect((await activeAddressScanState()).chains.receive.scannedThrough).toBe(19)
    chain.setEsploraDown(false)

    // Esplora finds index 24, but ord fails during the follow-up sync: nothing is persisted.
    chain.setOrdDown(true)
    await expect(scanMoreActiveAddresses()).rejects.toThrow(ordUnreachableMessage)
    expect((await activeAccountState()).usedReceiveIndexes).toEqual([])
    expect((await activeAddressScanState()).chains.receive.scannedThrough).toBe(19)
    chain.setOrdDown(false)

    // Retrying scans the exact same 20..39 range and succeeds.
    const recovered = await scanMoreActiveAddresses()
    expect(recovered.found.receive).toEqual([24])
    expect(recovered.foundSats).toBe('12000')
  })

  it('refuses to advance on mainnet when Esplora serves a stale tip', async () => {
    const chain = await startWallet()

    asMainnetBuild()
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      chain.fetch(
        url
          .replace(`${defaultEndpoints.mainnet.esploraUrl}/`, esploraUrl)
          .replace(`${defaultEndpoints.mainnet.ordUrl}/`, ordUrl),
        init,
      ),
    )
    vi.useFakeTimers({ toFake: ['Date'] })
    const tipTime = medianTimeAt(chain.tipHeight())
    vi.setSystemTime(tipTime * 1_000)

    await syncActiveWallet()

    vi.setSystemTime((tipTime + 86_400) * 1_000)

    await expect(scanMoreActiveAddresses()).rejects.toThrow("behind this computer's clock")
    expect((await activeAddressScanState()).chains.receive.scannedThrough).toBe(19)
  })

  it('clamps final batches at lastIssuableIndex and stops when every chain reaches the limit', async () => {
    await startWallet()
    await syncActiveWallet()

    const wallet = await requireActiveWallet()

    await updateAccountState(wallet.id, 'regtest', (current) => ({
      ...current,
      usedReceiveIndexes: [lastIssuableIndex - gapLimit],
      scannedReceiveThrough: lastIssuableIndex,
      usedChangeIndexes: [lastIssuableIndex - gapLimit - 5],
      usedOrdinalsIndexes: [lastIssuableIndex - gapLimit - 2],
    }))

    const before = await activeAddressScanState()

    expect(before.chains.receive.next).toBeNull()
    expect(before.chains.change.next).toEqual({
      start: lastIssuableIndex - 4,
      end: lastIssuableIndex,
    })
    expect(before.chains.ordinals.next).toEqual({
      start: lastIssuableIndex - 1,
      end: lastIssuableIndex,
    })

    const start = lastIssuableIndex - 3
    const recheck = await scanMoreActiveAddresses({ recheckFrom: start })
    expect(recheck.checked).toEqual({
      receive: { start, end: lastIssuableIndex },
      change: null,
      ordinals: { start, end: lastIssuableIndex - 2 },
    })
    expect(recheck.state).toEqual(before)
    const finalScan = await scanMoreActiveAddresses()

    expect(finalScan.checked).toEqual({
      receive: null,
      change: { start: lastIssuableIndex - 4, end: lastIssuableIndex },
      ordinals: { start: lastIssuableIndex - 1, end: lastIssuableIndex },
    })
    expect(finalScan.state.chains.receive.next).toBeNull()
    expect(finalScan.state.chains.change.next).toBeNull()
    expect(finalScan.state.chains.ordinals.next).toBeNull()

    await expect(scanMoreActiveAddresses()).rejects.toThrow(scanLimitReachedMessage)
    expect(
      (await scanMoreActiveAddresses({ recheckFrom: lastIssuableIndex })).checked.receive,
    ).toEqual({
      start: lastIssuableIndex,
      end: lastIssuableIndex,
    })
    await expect(scanMoreActiveAddresses({ recheckFrom: lastIssuableIndex + 1 })).rejects.toThrow(
      'Choose a previously scanned index',
    )
  })

  it('clears manual scan progress on lock, wallet removal, and endpoint change', async () => {
    const chain = await startWallet()
    const firstWallet = await requireActiveWallet()

    await syncActiveWallet()
    await scanMoreActiveAddresses()
    expect((await activeAddressScanState()).chains.receive.scannedThrough).toBe(39)

    await lock()
    await unlock(vaultPassword)
    expect((await activeAddressScanState()).chains.receive.scannedThrough).toBe(19)

    // Remove a wallet and verify its stored cursor entry is pruned while another's stays.
    await scanMoreActiveAddresses()
    const second = await addMnemonicWallet({
      name: 'Second',
      mnemonic: secondMnemonic,
      passphrase: '',
    })
    await syncActiveWallet()
    await scanMoreActiveAddresses()
    await removeWallet(second.id)

    const storedAfterRemove = (await fakeBrowser.storage.session.get(sessionKeys.addressScans))[
      sessionKeys.addressScans
    ] as Record<string, unknown> | undefined
    const keysAfterRemove = Object.keys(storedAfterRemove ?? {})

    expect(keysAfterRemove.some((key) => key.startsWith(`${second.id}:`))).toBe(false)
    expect(keysAfterRemove.some((key) => key.startsWith(`${firstWallet.id}:`))).toBe(true)

    await selectWallet(firstWallet.id)
    expect((await activeAddressScanState()).chains.receive.scannedThrough).toBe(39)

    // Switching to custom endpoints clears the previous server's scan cursor.
    const customEsplora = 'http://127.0.0.1:13002'
    const customOrd = 'http://127.0.0.1:18080'

    fakeBrowser.runtime.getManifest = () =>
      ({ host_permissions: ['http://127.0.0.1/*'] }) as ReturnType<
        typeof fakeBrowser.runtime.getManifest
      >
    fakeBrowser.permissions.contains = async () => true
    fakeBrowser.permissions.getAll = async () => ({ origins: ['http://127.0.0.1/*'] })
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      if (url === `${customOrd}/status`) {
        return Promise.resolve(
          Response.json({
            chain: 'regtest',
            height: chain.tipHeight(),
            inscription_index: true,
            sat_index: true,
          }),
        )
      }

      return chain.fetch(
        url.replace(`${customEsplora}/`, esploraUrl).replace(`${customOrd}/`, ordUrl),
        init,
      )
    })

    const saved = await setEndpoints({
      network: 'regtest',
      endpoints: { esploraUrl: customEsplora, ordUrl: customOrd },
    })

    expect(saved.problems).toEqual([])
    expect((await activeAddressScanState()).chains.receive.scannedThrough).toBe(19)
  })

  it('rejects a pending coin whose history confirmed its inscription during recovery', async () => {
    const chain = await startWallet()
    await syncActiveWallet()
    const address = await paymentAddress('receive', 25)
    const first = chain.fund(address, 50_000n, { confirmed: false })
    chain.inscribe(first, fakeInscriptionId('confirmed-during-scan'))
    const stats = chain.hold(`/address/${address}`)
    const coinsUrl = `${esploraUrl}address/${address}/utxo`
    const scan = scanMoreActiveAddresses()
    await stats.held

    chain.mine()
    chain.fund(address, 10_000n, { confirmed: false })
    const coins = (await (await chain.fetch(coinsUrl)).json()) as { txid: string }[]
    const pending = coins.map((coin) => ({ ...coin, status: { confirmed: false } }))
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      url === coinsUrl ? Response.json(pending) : chain.fetch(url, init),
    )
    stats.release()

    await expect(scan).rejects.toThrow(movedCoinsMessage)
    vi.stubGlobal('fetch', chain.fetch)
    expect((await scanMoreActiveAddresses()).foundInscriptions).toBe(1)
  })

  it('rejects a dropped outpoint when the complete address history lists its replacement', async () => {
    const chain = await startWallet()
    await syncActiveWallet()
    const address = await paymentAddress('receive', 25)
    const payerCoin = chain.fund(externalAddress, 50_000n)
    const feeCoin = chain.fund(externalAddress, 2_000n)
    const original = chain.payInMempool(payerCoin, address)
    const coinsUrl = `${esploraUrl}address/${address}/utxo`
    const originalCoins = await chain.fetch(coinsUrl)

    const replacement = new Transaction()
    for (const coin of [payerCoin, feeCoin]) {
      const [txid = '', vout = '0'] = coin.split(':')
      replacement.addInput({ txid, index: Number(vout) })
    }
    replacement.addOutputAddress(address, 49_000n, networks.regtest.addressFormat)
    const broadcast = await chain.fetch(`${esploraUrl}tx`, {
      method: 'POST',
      body: hex.encode(replacement.unsignedTx),
    })
    const replacementId = await broadcast.text()
    chain.drop(original)
    chain.applyBroadcast(replacementId)
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      url === coinsUrl ? originalCoins.clone() : chain.fetch(url, init),
    )

    await expect(scanMoreActiveAddresses()).rejects.toThrow(movedCoinsMessage)
    vi.stubGlobal('fetch', chain.fetch)
    const result = await scanMoreActiveAddresses()
    expect(result.snapshot?.utxos.map(({ outpoint }) => outpoint)).toEqual([`${replacementId}:0`])
  })

  it('shares an in-flight manual scan so double triggers do not skip a batch', async () => {
    const chain = await startWallet()

    await syncActiveWallet()

    const held = chain.hold('/addresses/txs?max_txs=5')
    const first = scanMoreActiveAddresses()

    await held.held

    await expect(scanMoreActiveAddresses({ recheckFrom: 0 })).rejects.toThrow(
      'Another address batch is already being scanned.',
    )
    const second = scanMoreActiveAddresses()

    held.release()

    const [firstResult, secondResult] = await Promise.all([first, second])

    expect(firstResult.checked.receive).toEqual({ start: 20, end: 39 })
    expect(secondResult.checked.receive).toEqual({ start: 20, end: 39 })
    expect((await activeAddressScanState()).chains.receive.scannedThrough).toBe(39)
  })
})
