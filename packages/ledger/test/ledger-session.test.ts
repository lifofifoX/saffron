import { afterEach, expect, it } from 'vitest'
import { withLedger } from '../src'
import {
  busyLedgerMessage,
  noAllowedLedgerMessage,
  noDevicePickedMessage,
} from '../src/ledger-errors'

const ledgerVendorId = 0x2c97

function fakeHid(devices: object[], picked: object[] = []) {
  Object.defineProperty(navigator, 'hid', {
    configurable: true,
    value: {
      getDevices: async () => devices,
      requestDevice: async () => picked,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    },
  })
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'hid')
})

it('says no Ledger was picked when the picker closes without one', async () => {
  fakeHid([])

  await expect(withLedger('regtest', 'pick', async () => null)).rejects.toThrow(
    noDevicePickedMessage,
  )
})

it('says how to allow the Ledger again when Chrome lists none', async () => {
  fakeHid([{ vendorId: 0x1234 }])

  await expect(withLedger('regtest', 'allowed', async () => null)).rejects.toThrow(
    noAllowedLedgerMessage('regtest'),
  )
})

it('says to close Ledger Live when Chrome cannot open the device', async () => {
  const held = {
    vendorId: ledgerVendorId,
    open: async () => {
      throw new Error("Failed to execute 'open' on 'HIDDevice': Failed to open the device.")
    },
  }

  fakeHid([held])

  await expect(withLedger('regtest', 'allowed', async () => null)).rejects.toThrow(
    busyLedgerMessage,
  )
})
