import { afterEach, expect, it, vi } from 'vitest'
import { withLedger } from '../src'
import { noDevicePickedMessage } from '../src/ledger-errors'

// The app client never finishes loading, as on a slow connection.
vi.mock('@ledgerhq/ledger-bitcoin', () => new Promise(() => undefined))

afterEach(() => {
  Reflect.deleteProperty(navigator, 'hid')
})

it("shows Chrome's picker without waiting for the Ledger libraries", async () => {
  const requestDevice = vi.fn(async () => [])

  Object.defineProperty(navigator, 'hid', {
    configurable: true,
    value: { getDevices: async () => [], requestDevice },
  })

  await expect(withLedger('regtest', 'pick', async () => null)).rejects.toThrow(
    noDevicePickedMessage,
  )
  expect(requestDevice).toHaveBeenCalledOnce()
})
