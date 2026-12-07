import { afterEach, beforeEach, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { forgetFeeEstimates } from '../src/ui/stores/fee-estimates'

// Tests keep every retry attempt of a failing chain request, but not the waits between them.
vi.mock('../../../packages/chain/src/http', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../packages/chain/src/http')>()),
  defaultRetryDelaysMilliseconds: [0, 0],
}))

// The fake browser has no getBytesInUse, which counts what keys hold, none for one an area doesn't
// hold, and reads no value: a test that watches an area's reads sees none from it.
for (const area of [fakeBrowser.storage.local, fakeBrowser.storage.session]) {
  const read = area.get.bind(area)

  Object.assign(area, {
    getBytesInUse: async (keys?: string | string[] | null): Promise<number> =>
      Object.entries(await read(keys ?? null)).reduce(
        (bytes, [key, value]) =>
          value === undefined ? bytes : bytes + key.length + JSON.stringify(value).length,
        0,
      ),
  })
}

// The fake browser sets no popup for the toolbar's action and has no side panel. A reset sets both
// again, so they take the call and keep nothing; a test that watches them puts its own in place.
Object.assign(fakeBrowser.action, { setPopup: async () => {} })
Object.assign(fakeBrowser, { sidePanel: { setPanelBehavior: async () => {} } })

// Node has no localStorage, which the pages keep the theme and Home's tab in.
const pageStorage = new Map<string, string>()

Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => pageStorage.get(key) ?? null,
    setItem: (key: string, value: string) => pageStorage.set(key, String(value)),
    removeItem: (key: string) => pageStorage.delete(key),
    clear: () => pageStorage.clear(),
  },
})

beforeEach(() => {
  forgetFeeEstimates()
  pageStorage.clear()
})

// A test that ran as a mainnet build (`asMainnetBuild`) leaves the next one Vitest's own mode.
afterEach(() => {
  vi.unstubAllEnvs()
})
