import { type LedgerNetwork, ledgerApps, minimumAppVersion } from './ledger-apps'

const declinedMessage = 'You declined on the Ledger.'
const lockedMessage = 'Unlock the Ledger, then try again.'
export const busyLedgerMessage =
  "Couldn't open the Ledger. Close Ledger Live and any other page using it, then try again. On Linux, Ledger's udev rules must be installed."
export const noDevicePickedMessage = 'No Ledger was picked. Plug it in, unlock it, and try again.'
export const noWebHidMessage =
  "This browser can't reach a Ledger. Use Chrome or Edge on a computer, with the Ledger plugged in."
export const otherLedgerMessage =
  "This isn't the Ledger this wallet came from. Plug in that one alone, or unlock it with the same PIN or passphrase."

export function openAppMessage(network: LedgerNetwork): string {
  return `Open the ${ledgerApps[network].name} app on the Ledger, then try again.`
}

export function outdatedAppMessage(network: LedgerNetwork, version: string): string {
  return `The ${ledgerApps[network].name} app on this Ledger is version ${version}. Update it to ${minimumAppVersion} or later in Ledger Live. A Nano S can't run that version; use a Nano S Plus, Nano X, Stax, Flex or Apex.`
}

// Chrome lists only devices that are plugged in and that this page was allowed to use.
export function noAllowedLedgerMessage(network: LedgerNetwork): string {
  return `Saffron can't reach your Ledger. Plug it in, unlock it and open the ${ledgerApps[network].name} app. If it still can't, allow it again: Add wallet, then Connect a Ledger.`
}

// Status words the Bitcoin app and the Ledger dashboard answer with.
export function ledgerErrorMessage(error: unknown, network: LedgerNetwork): string {
  const statusCode = statusCodeOf(error)

  if (statusCode === 0x6985) return declinedMessage
  if (statusCode === 0x5515) return lockedMessage
  if (statusCode === 0x6e00 || statusCode === 0x6d00 || statusCode === 0x6511) {
    return openAppMessage(network)
  }
  if (statusCode === 0x6a80) return 'The Ledger refused this request as malformed.'
  if (statusCode === 0x6a82) {
    return "The Ledger's Bitcoin app doesn't support this request, for example a wallet with more than 15 keys (a Taproot wallet's unspendable key counts), one key in two Taproot leaves, or an account above 100."
  }
  if (statusCode !== null) {
    return `The Ledger answered with error 0x${statusCode.toString(16).padStart(4, '0')}.`
  }

  return error instanceof Error ? error.message : String(error)
}

function statusCodeOf(error: unknown): number | null {
  if (typeof error !== 'object' || error === null || !('statusCode' in error)) return null

  return typeof error.statusCode === 'number' ? error.statusCode : null
}
