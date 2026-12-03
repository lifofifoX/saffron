import type { PortalDestination } from './wallet-types'

// What a portal gets of a wallet shared with it, said wherever Saffron shares one: in the window a
// portal's Share in portal opens, and where no window comes between, on the wallet's details over
// Share in portal and on Send, whose Continue in portal shares a wallet that isn't at a portal yet.
export const sharedWalletDisclosure =
  "The portal gets the wallet's backup and reads its keys, policy and addresses. Saffron confirms your key there. The portal gets no key that signs."

// Back up on chain opens the portal too, so on a wallet that isn't at one it says that it shares
// the wallet, under what Share in portal says the portal gets.
export const sharesFirstNote = 'Back up on chain shares the wallet with the portal first.'

// What a portal gets with a payment Send hands it. It reads the wallet's coins itself, but which
// of them are locked only Saffron knows, and the proposal has to leave those alone.
export const paymentDisclosure =
  "The portal gets this payment and which of the wallet's coins are locked in Saffron."

// Why Saffron hands no payment over: since Send said where the payment goes, the wallet opens in
// another portal, or is no longer at the one it was at.
export const portalChangedMessage =
  'This wallet now opens in another portal than Send showed. Check where the payment goes, then continue.'

// Where Continue in portal takes a payment, by the portal's host as the address bar will show it,
// and what the portal gets with it.
export function describeHandoff({ origin, shared }: PortalDestination): string {
  const { host } = new URL(origin)

  if (shared) {
    return `Cosigners will sign this proposal in the portal at ${host}. ${paymentDisclosure}`
  }

  return `This wallet isn't at a portal yet. Continue in portal shares it with ${host}, where cosigners will sign this proposal. ${sharedWalletDisclosure} ${paymentDisclosure}`
}
