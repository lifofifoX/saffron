import { defaultEndpoints } from '@saffron/chain'
import { h } from 'preact'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { sessionKeys } from '../src/shared/storage-keys'
import type { AddressScanResult, AddressScanState } from '../src/shared/wallet-types'
import { ScanAddressesScreen } from '../src/ui/pages/popup/wallets/scan-addresses-screen'
import { appState, resetSyncTracking } from '../src/ui/stores/app'
import {
  currentScreen,
  goBack,
  resetTo,
  restoreStack,
  screenStack,
} from '../src/ui/stores/navigation'
import {
  buttonLabelled,
  buttonNamed,
  click,
  fieldLabelled,
  screen,
  serve,
  settle,
  show,
  typeInto,
  walletSnapshot,
  walletState,
} from './popup-render'

function scanState(overrides: Partial<AddressScanState> = {}): AddressScanState {
  return {
    network: 'regtest',
    scanned: true,
    batchSize: 20,
    maximumIndex: 19_980,
    chains: {
      receive: {
        path: "m/84'/1'/0'/0/*",
        scannedThrough: 19,
        next: { start: 20, end: 39 },
        usedCount: 0,
      },
      change: {
        path: "m/84'/1'/0'/1/*",
        scannedThrough: 19,
        next: { start: 20, end: 39 },
        usedCount: 0,
      },
      ordinals: {
        path: "m/86'/1'/0'/0/*",
        scannedThrough: 19,
        next: { start: 20, end: 39 },
        usedCount: 0,
      },
    },
    ...overrides,
  }
}

function scannedFirstBatch(): AddressScanResult {
  const state = scanState()
  const checked = {
    receive: state.chains.receive.next,
    change: state.chains.change.next,
    ordinals: state.chains.ordinals.next,
  }
  for (const chain of Object.values(state.chains)) {
    chain.scannedThrough = 39
    chain.next = { start: 40, end: 59 }
  }
  return {
    state,
    checked,
    found: { receive: [], change: [], ordinals: [] },
    foundSats: '0',
    foundInscriptions: 0,
    foundUnindexedCoins: 0,
    foundOrdinalsCoins: 0,
    snapshot: null,
  }
}

function saveFirstBatchCursor() {
  return fakeBrowser.storage.session.set({
    [sessionKeys.addressScans]: {
      [`first:regtest ${defaultEndpoints.regtest.esploraUrl}`]: {
        receive: 39,
        change: 39,
        ordinals: 39,
      },
    },
  })
}

beforeEach(() => {
  fakeBrowser.reset()
  localStorage.clear()
  resetSyncTracking()
  resetTo({ name: 'scan-addresses' })
  appState.value = walletState()
})

afterEach(async () => {
  await show(null)
  resetTo({ name: 'home' })
})

describe('ScanAddressesScreen', () => {
  it('returns Home when Back from Wallets restores the scan after removing the active seed', async () => {
    restoreStack([{ name: 'home' }, { name: 'scan-addresses' }, { name: 'wallets' }])
    appState.value = {
      ...walletState({ walletId: 'remaining' }),
      activeWalletId: 'remaining',
      wallets: [
        {
          id: 'remaining',
          name: 'Remaining wallet',
          kind: 'private-key',
          layout: 'single-address',
          parentWalletId: null,
          backupStep: null,
        },
      ],
    }
    goBack()
    expect(currentScreen.value.name).toBe('scan-addresses')

    await show(h(ScanAddressesScreen, {}))
    expect(screenStack.value).toEqual([{ name: 'home' }])
  })

  it('shows derivation paths, a busy scanning state, and quiet empty feedback', async () => {
    const { held } = serve((request) => {
      if (request.operation === 'wallet.addressScanState') return { ok: true, result: scanState() }
      if (request.operation === 'wallet.scanMoreAddresses') return 'hold'

      return 'hold'
    })

    await show(h(ScanAddressesScreen, {}))
    await settle()

    expect(screen().textContent).toContain("m/84'/1'/0'/0/*")
    expect(screen().textContent).toContain("m/84'/1'/0'/1/*")
    expect(screen().textContent).toContain("m/86'/1'/0'/0/*")
    expect(screen().querySelector('[data-testid="scan-row-receive"]')?.textContent).toContain(
      '0–19',
    )

    const scanButton = buttonNamed('Scan next 20 addresses')
    expect(scanButton?.hasAttribute('disabled')).toBe(false)

    await click(scanButton)

    const busyButton = buttonNamed('Scanning 20 addresses…')
    expect(busyButton?.hasAttribute('disabled')).toBe(true)
    expect(busyButton?.getAttribute('aria-busy')).toBe('true')
    expect(screen().textContent).toContain('Scanning…')
    expect(screen().querySelector('[data-testid="scan-row-receive"]')?.textContent).toContain(
      '20–39',
    )
    expect(screen().querySelector('[data-testid="scan-row-receive"]')?.textContent).toContain(
      'Checking',
    )
    expect(screen().querySelector('[data-testid="scan-progress"] .scan-sweep')).not.toBeNull()

    await saveFirstBatchCursor()
    held
      .find((entry) => entry.request.operation === 'wallet.scanMoreAddresses')
      ?.respond({
        ok: true,
        result: scannedFirstBatch(),
      })
    await settle()

    expect(screen().querySelector('[data-testid="scan-result"]')?.textContent).toBe(
      'No activity found at indexes 20–39 on Bitcoin receive, Bitcoin change, or Protected.',
    )
    expect(screen().querySelector('[data-testid="scan-row-receive"]')?.textContent).toContain(
      '0–39',
    )
    expect(screen().querySelector('[data-testid="scan-progress"] .scan-sweep')).toBeNull()
    expect(buttonLabelled('Copy address')).toBeUndefined()
    expect(buttonNamed('Scan next 20 addresses')?.hasAttribute('disabled')).toBe(false)
  })

  it('offers to recheck an earlier batch without advancing the next batch', async () => {
    const firstBatch = scannedFirstBatch()
    const { requests } = serve((request) => {
      if (request.operation === 'wallet.addressScanState')
        return { ok: true, result: firstBatch.state }
      if (request.operation === 'wallet.scanMoreAddresses') return { ok: true, result: firstBatch }
      return 'hold'
    })
    await show(h(ScanAddressesScreen, {}))
    await settle()

    expect(screen().querySelector('summary')?.textContent).toBe('Recheck earlier addresses')
    await click(screen().querySelector('summary') ?? undefined)
    await click(buttonNamed('Recheck indexes 20–39'))
    await settle()
    expect(requests.at(-1)).toMatchObject({
      operation: 'wallet.scanMoreAddresses',
      payload: { recheckFrom: 20 },
    })
    expect(screen().querySelector('[data-testid="scan-result"]')?.textContent).toBe(
      'No activity found at indexes 20–39 on Bitcoin receive, Bitcoin change, or Protected.',
    )
    const index = fieldLabelled('Starting index')
    await typeInto(index, '40')
    expect(buttonNamed('Recheck addresses')?.hasAttribute('disabled')).toBe(true)
    await typeInto(index, '39')
    expect(buttonNamed('Recheck index 39')?.hasAttribute('disabled')).toBe(false)
    await click(buttonNamed('Scan next 20 addresses'))
    expect(requests.at(-1)).toMatchObject({ operation: 'wallet.scanMoreAddresses', payload: null })
  })

  it('names only the paths covered by an empty recheck', async () => {
    const state = scanState()
    state.chains.receive.scannedThrough = 239
    state.chains.receive.next = { start: 240, end: 259 }
    const result = {
      ...scannedFirstBatch(),
      state,
      checked: { receive: { start: 200, end: 219 }, change: null, ordinals: null },
    }
    serve((request) => {
      if (request.operation === 'wallet.addressScanState') return { ok: true, result: state }
      if (request.operation === 'wallet.scanMoreAddresses') return { ok: true, result }
      return 'hold'
    })
    await show(h(ScanAddressesScreen, {}))
    await settle()
    await click(screen().querySelector('summary') ?? undefined)
    await typeInto(fieldLabelled('Starting index'), '200')
    await click(buttonNamed('Recheck indexes 200–219'))
    await settle()

    expect(screen().querySelector('[data-testid="scan-result"]')?.textContent).toBe(
      'No activity found at indexes 200–219 on Bitcoin receive.',
    )
  })

  it('updates the next range after returning while an empty scan is still running', async () => {
    let state = scanState()
    const { held } = serve((request) =>
      request.operation === 'wallet.addressScanState' ? { ok: true, result: state } : 'hold',
    )
    await show(h(ScanAddressesScreen, {}))
    await settle()
    await click(buttonNamed('Scan next 20 addresses'))
    await show(null)
    await show(h(ScanAddressesScreen, {}))
    await settle()
    const receiveRow = () => screen().querySelector('[data-testid="scan-row-receive"]')?.textContent
    expect(receiveRow()).toContain('0–19')

    const completed = scannedFirstBatch()
    state = completed.state
    await saveFirstBatchCursor()
    held
      .find(({ request }) => request.operation === 'wallet.scanMoreAddresses')
      ?.respond({
        ok: true,
        result: completed,
      })
    await settle()

    expect(receiveRow()).toContain('0–39')
    await click(buttonNamed('Scan next 20 addresses'))
    expect(receiveRow()).toContain('40–59')
  })

  it('shows what the discovered addresses hold after a self-transfer reduces the wallet balance', async () => {
    appState.value = walletState({
      balances: { total: '61000', available: '51000', pending: '0', protected: '10000' },
    })
    const nextSnapshot = walletSnapshot({
      syncedAt: 9_999_999,
      balances: { total: '60000', available: '50000', pending: '0', protected: '10000' },
    })
    const foundResult: AddressScanResult = {
      state: scanState({
        chains: {
          receive: {
            path: "m/84'/1'/0'/0/*",
            scannedThrough: 45,
            next: { start: 46, end: 65 },
            usedCount: 1,
          },
          change: {
            path: "m/84'/1'/0'/1/*",
            scannedThrough: 39,
            next: { start: 40, end: 59 },
            usedCount: 0,
          },
          ordinals: {
            path: "m/86'/1'/0'/0/*",
            scannedThrough: 52,
            next: { start: 53, end: 72 },
            usedCount: 1,
          },
        },
      }),
      checked: {
        receive: { start: 20, end: 39 },
        change: { start: 20, end: 39 },
        ordinals: { start: 20, end: 39 },
      },
      found: { receive: [25], change: [], ordinals: [32] },
      foundSats: '60000',
      foundInscriptions: 1,
      foundUnindexedCoins: 0,
      foundOrdinalsCoins: 1,
      snapshot: nextSnapshot,
    }

    serve((request) => {
      if (request.operation === 'wallet.addressScanState') return { ok: true, result: scanState() }
      if (request.operation === 'wallet.scanMoreAddresses') return { ok: true, result: foundResult }

      return 'hold'
    })

    await show(h(ScanAddressesScreen, {}))
    await settle()
    await click(buttonNamed('Scan next 20 addresses'))
    await settle()

    const outcome = screen().querySelector('[data-testid="scan-result"]')?.textContent ?? ''

    expect(outcome).toContain('Found 2 used addresses')
    expect(outcome).toContain('These addresses hold 0.0006 BTC and 1 inscription.')
    expect(outcome).toContain('Settings can list coins on other protected addresses too.')
    expect(screen().querySelector('[data-testid="scan-row-receive"]')?.textContent).toContain('+1')
    expect(screen().querySelector('[data-testid="scan-row-ordinals"]')?.textContent).toContain('+1')
    expect(appState.value?.snapshot?.balances.total).toBe('60000')
  })

  it.each([
    { inscriptions: 1, unindexed: 1, detail: '1 known inscription. 1 coin is awaiting indexing.' },
    {
      inscriptions: 0,
      unindexed: 2,
      detail: '0 known inscriptions. 2 coins are awaiting indexing.',
    },
  ])(
    'qualifies the inscription count when $unindexed recovered coins await indexing',
    async ({ inscriptions, unindexed, detail }) => {
      const result = {
        ...scannedFirstBatch(),
        found: { receive: [25], change: [], ordinals: [] },
        foundSats: '15000',
        foundInscriptions: inscriptions,
        foundUnindexedCoins: unindexed,
      }
      serve((request) => {
        if (request.operation === 'wallet.addressScanState')
          return { ok: true, result: scanState() }
        if (request.operation === 'wallet.scanMoreAddresses') return { ok: true, result }
        return 'hold'
      })

      await show(h(ScanAddressesScreen, {}))
      await settle()
      await click(buttonNamed('Scan next 20 addresses'))
      await settle()

      const outcome = screen().querySelector('[data-testid="scan-result"]')?.textContent
      expect(outcome).toContain(`This address holds 0.00015 BTC and ${detail}`)
    },
  )

  it('reports activity on an already known address when a scan refreshes its balance', async () => {
    const state = scanState()
    state.chains.receive.usedCount = 1
    const result = scannedFirstBatch()
    result.state.chains.receive = {
      ...state.chains.receive,
      scannedThrough: 45,
      next: { start: 46, end: 65 },
    }
    result.snapshot = walletSnapshot({
      syncedAt: 9_999_999,
      balances: { total: '50000', available: '50000', pending: '0', protected: '0' },
    })
    serve((request) => {
      if (request.operation === 'wallet.addressScanState') return { ok: true, result: state }
      if (request.operation === 'wallet.scanMoreAddresses') return { ok: true, result }
      return 'hold'
    })

    await show(h(ScanAddressesScreen, {}))
    await settle()
    await click(buttonNamed('Scan next 20 addresses'))
    await settle()

    expect(screen().querySelector('[data-testid="scan-result"]')?.textContent).toBe(
      'This wallet already tracks every used address in this batch.',
    )
    expect(appState.value?.snapshot?.balances.total).toBe('50000')
  })

  it('notes when newly discovered addresses hold no unspent balance', async () => {
    const spentResult: AddressScanResult = {
      state: scanState(),
      checked: {
        receive: { start: 20, end: 39 },
        change: { start: 20, end: 39 },
        ordinals: { start: 20, end: 39 },
      },
      found: { receive: [22], change: [], ordinals: [] },
      foundSats: '0',
      foundInscriptions: 0,
      foundUnindexedCoins: 0,
      foundOrdinalsCoins: 0,
      snapshot: null,
    }

    serve((request) => {
      if (request.operation === 'wallet.addressScanState') return { ok: true, result: scanState() }
      if (request.operation === 'wallet.scanMoreAddresses') return { ok: true, result: spentResult }

      return 'hold'
    })

    await show(h(ScanAddressesScreen, {}))
    await settle()
    await click(buttonNamed('Scan next 20 addresses'))
    await settle()

    expect(screen().querySelector('[data-testid="scan-result"]')?.textContent).toContain(
      'No unspent balance on this address.',
    )
  })

  it('shows errors without advancing scanned ranges', async () => {
    serve((request) => {
      if (request.operation === 'wallet.addressScanState') return { ok: true, result: scanState() }
      if (request.operation === 'wallet.scanMoreAddresses') {
        return { ok: false, error: "Saffron can't reach the Esplora server." }
      }

      return 'hold'
    })

    await show(h(ScanAddressesScreen, {}))
    await settle()
    await click(buttonNamed('Scan next 20 addresses'))
    await settle()

    expect(screen().textContent).toContain("Saffron can't reach the Esplora server.")
    expect(screen().querySelector('[data-testid="scan-row-receive"]')?.textContent).toContain(
      '0–19',
    )
  })

  it('triggers initial sync when the wallet has not been scanned yet', async () => {
    let syncs = 0

    serve((request) => {
      if (request.operation === 'wallet.addressScanState') {
        return {
          ok: true,
          result: scanState({
            scanned: false,
            chains: {
              receive: { path: "m/84'/1'/0'/0/*", scannedThrough: -1, next: null, usedCount: 0 },
              change: { path: "m/84'/1'/0'/1/*", scannedThrough: -1, next: null, usedCount: 0 },
              ordinals: { path: "m/86'/1'/0'/0/*", scannedThrough: -1, next: null, usedCount: 0 },
            },
          }),
        }
      }
      if (request.operation === 'wallet.sync') {
        syncs += 1
        return 'hold'
      }

      return 'hold'
    })

    await show(h(ScanAddressesScreen, {}))
    await settle()

    expect(syncs).toBe(1)
    expect(screen().textContent).toContain('Finishing initial scan…')
    expect(buttonNamed('Scan next 20 addresses')?.hasAttribute('disabled')).toBe(true)
  })

  it('disables scanning once every chain reaches the ceiling and uses exact partial counts', async () => {
    serve(() => ({
      ok: true,
      result: scanState({
        chains: {
          receive: { path: "m/84'/1'/0'/0/*", scannedThrough: 19_980, next: null, usedCount: 0 },
          change: {
            path: "m/84'/1'/0'/1/*",
            scannedThrough: 19_975,
            next: { start: 19_976, end: 19_980 },
            usedCount: 0,
          },
          ordinals: { path: "m/86'/1'/0'/0/*", scannedThrough: 19_980, next: null, usedCount: 0 },
        },
      }),
    }))

    await show(h(ScanAddressesScreen, {}))
    await settle()

    expect(buttonNamed('Scan next 5 addresses')?.hasAttribute('disabled')).toBe(false)

    await show(null)
    fakeBrowser.reset()
    serve(() => ({
      ok: true,
      result: scanState({
        chains: {
          receive: { path: "m/84'/1'/0'/0/*", scannedThrough: 19_980, next: null, usedCount: 0 },
          change: { path: "m/84'/1'/0'/1/*", scannedThrough: 19_980, next: null, usedCount: 0 },
          ordinals: { path: "m/86'/1'/0'/0/*", scannedThrough: 19_980, next: null, usedCount: 0 },
        },
      }),
    }))

    await show(h(ScanAddressesScreen, {}))
    await settle()

    expect(buttonNamed('Scan limit reached')?.hasAttribute('disabled')).toBe(true)
    expect(screen().textContent).toContain('Every path has been scanned through index 19,980.')
  })

  it('ignores a stale state refresh once a manual scan starts and clears prior results on failure', async () => {
    let stateReads = 0
    let scans = 0
    const { held } = serve((request) => {
      if (request.operation === 'wallet.addressScanState') {
        stateReads += 1
        return stateReads === 1 ? { ok: true, result: scanState() } : 'hold'
      }
      if (request.operation === 'wallet.scanMoreAddresses') {
        scans += 1
        if (scans === 1) {
          return {
            ok: true,
            result: {
              state: scanState({
                chains: {
                  receive: {
                    path: "m/84'/1'/0'/0/*",
                    scannedThrough: 45,
                    next: { start: 46, end: 65 },
                    usedCount: 1,
                  },
                  change: {
                    path: "m/84'/1'/0'/1/*",
                    scannedThrough: 39,
                    next: { start: 40, end: 59 },
                    usedCount: 0,
                  },
                  ordinals: {
                    path: "m/86'/1'/0'/0/*",
                    scannedThrough: 39,
                    next: { start: 40, end: 59 },
                    usedCount: 0,
                  },
                },
              }),
              checked: {
                receive: { start: 20, end: 39 },
                change: { start: 20, end: 39 },
                ordinals: { start: 20, end: 39 },
              },
              found: { receive: [25], change: [], ordinals: [] },
              foundSats: '50000',
              foundInscriptions: 0,
              foundUnindexedCoins: 0,
              foundOrdinalsCoins: 0,
              snapshot: null,
            },
          }
        }
        return { ok: false, error: 'The Esplora server returned an error.' }
      }

      return 'hold'
    })

    await show(h(ScanAddressesScreen, {}))
    await settle()

    // Trigger a passive state refresh (e.g. from another sync) that stays in flight.
    appState.value = walletState({ syncedAt: 5_000_000 })
    await settle()

    await click(buttonNamed('Scan next 20 addresses'))
    await settle()

    // The earlier state read finally resolves with stale 0–19 data and must be ignored.
    held
      .find((entry) => entry.request.operation === 'wallet.addressScanState')
      ?.respond({
        ok: true,
        result: scanState(),
      })
    await settle()

    expect(screen().querySelector('[data-testid="scan-row-receive"]')?.textContent).toContain(
      '0–45',
    )
    expect(screen().querySelector('[data-testid="scan-result"]')?.textContent).toContain(
      'Found 1 used address',
    )
    expect(screen().querySelector('[data-testid="scan-result"]')?.textContent).toContain(
      'This address holds 0.0005 BTC.',
    )

    // Starting a second scan that fails clears the previous scan's success banner.
    await click(buttonNamed('Scan next 20 addresses'))
    await settle()

    expect(screen().querySelector('[data-testid="scan-result"]')).toBeNull()
    expect(screen().textContent).toContain('The Esplora server returned an error.')
  })

  it('shows each checked range when the paths cover different indexes', async () => {
    serve((request) => {
      if (request.operation === 'wallet.addressScanState') return { ok: true, result: scanState() }
      if (request.operation === 'wallet.scanMoreAddresses') {
        return {
          ok: true,
          result: {
            state: scanState(),
            checked: {
              receive: { start: 46, end: 65 },
              change: { start: 40, end: 59 },
              ordinals: { start: 40, end: 59 },
            },
            found: { receive: [], change: [], ordinals: [] },
            foundSats: '0',
            foundInscriptions: 0,
            foundUnindexedCoins: 0,
            foundOrdinalsCoins: 0,
            snapshot: null,
          },
        }
      }

      return 'hold'
    })

    await show(h(ScanAddressesScreen, {}))
    await settle()
    await click(buttonNamed('Scan next 20 addresses'))
    await settle()

    expect(screen().querySelector('[data-testid="scan-result"]')?.textContent).toBe(
      'No activity found on Bitcoin receive (indexes 46–65), Bitcoin change (indexes 40–59), or Protected (indexes 40–59).',
    )
  })
})
