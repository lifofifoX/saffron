import type { AppClient } from '@ledgerhq/ledger-bitcoin'
import { isRecentEnough, type LedgerNetwork, ledgerApps } from './ledger-apps'
import {
  busyLedgerMessage,
  ledgerErrorMessage,
  noAllowedLedgerMessage,
  noDevicePickedMessage,
  noWebHidMessage,
  openAppMessage,
  outdatedAppMessage,
} from './ledger-errors'

export type LedgerLibrary = typeof import('@ledgerhq/ledger-bitcoin')

// One open connection to a Ledger running the network's Bitcoin app. Everything here runs against
// the app's own client, so the same code drives a device over WebHID and Speculos in tests.
export type LedgerSession = {
  client: AppClient
  library: LedgerLibrary
  network: LedgerNetwork
}

// How the page reaches the device: Chrome's picker, a device it was allowed before, or the picker
// only when there's none.
export type LedgerConnection = 'pick' | 'allowed' | 'allowed-or-pick'

// The Ledger libraries are large and need Node's Buffer, so they load only when someone uses a
// Ledger, after Buffer is in place.
async function loadLibraries() {
  const { Buffer } = await import('buffer')

  globalThis.Buffer ??= Buffer

  const [transport, library] = await Promise.all([
    import('@ledgerhq/hw-transport-webhid'),
    import('@ledgerhq/ledger-bitcoin'),
  ])

  return { TransportWebHID: transport.default, library }
}

type Libraries = Awaited<ReturnType<typeof loadLibraries>>
type HidDevice = Parameters<Libraries['TransportWebHID']['open']>[0]
type Hid = {
  getDevices: () => Promise<HidDevice[]>
  requestDevice: (options: { filters: { vendorId: number }[] }) => Promise<HidDevice[]>
}

// Chrome lists only the allowed devices that are plugged in, and its picker gives none when it's
// closed without a pick.
async function chosenDevice(
  connection: LedgerConnection,
  ledgerVendorId: number,
  network: LedgerNetwork,
): Promise<HidDevice> {
  const { hid } = navigator as Navigator & { hid: Hid }

  if (connection !== 'pick') {
    const allowed = (await hid.getDevices()).find((device) => device.vendorId === ledgerVendorId)

    if (allowed) return allowed
    if (connection === 'allowed') throw new Error(noAllowedLedgerMessage(network))
  }

  const [picked] = await hid.requestDevice({ filters: [{ vendorId: ledgerVendorId }] })

  if (!picked) throw new Error(noDevicePickedMessage)

  return picked
}

// Opens a Ledger, checks it runs the network's Bitcoin app, runs the action and closes the
// connection. Errors come back in plain words.
export async function withLedger<Result>(
  network: LedgerNetwork,
  connection: LedgerConnection,
  action: (session: LedgerSession) => Promise<Result>,
): Promise<Result> {
  if (!canUseLedger()) throw new Error(noWebHidMessage)

  // Chrome shows its picker only soon after a click, so the device is chosen while the large
  // libraries load.
  const loading = loadLibraries()

  loading.catch(() => undefined)

  const { ledgerUSBVendorId } = await import('@ledgerhq/devices')
  const device = await chosenDevice(connection, ledgerUSBVendorId, network)
  const { TransportWebHID, library } = await loading
  // Chrome can't open a device that Ledger Live or another page holds.
  const transport = await TransportWebHID.open(device).catch(() => {
    throw new Error(busyLedgerMessage)
  })

  try {
    const session: LedgerSession = { client: new library.AppClient(transport), library, network }

    await checkLedgerApp(session)

    return await action(session)
  } catch (error) {
    throw new Error(ledgerErrorMessage(error, network))
  } finally {
    // A close that fails, say after an unplug, doesn't change what the action did.
    await transport.close().catch(() => undefined)
  }
}

// A session over a transport the caller opened, such as Speculos's in tests.
export async function sessionOver(
  transport: ConstructorParameters<LedgerLibrary['AppClient']>[0],
  network: LedgerNetwork,
): Promise<LedgerSession> {
  const { library } = await loadLibraries()
  const session: LedgerSession = { client: new library.AppClient(transport), library, network }

  await checkLedgerApp(session)

  return session
}

export function canUseLedger(): boolean {
  return 'hid' in navigator
}

export async function checkLedgerApp({ client, network }: LedgerSession): Promise<void> {
  const { name, version } = await client.getAppAndVersion()

  if (name !== ledgerApps[network].name) throw new Error(openAppMessage(network))
  if (!isRecentEnough(version)) throw new Error(outdatedAppMessage(network, version))
}
