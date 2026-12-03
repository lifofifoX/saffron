import type { SpendPathSummary } from './wallet-types'

export const noSoloPathMessage = "This phrase can't spend alone. Sign with cosigners in the portal."
export const noSignablePathMessage = "This phrase can't sign any of this wallet's spend paths."
export const noSoloBumpMessage =
  "This phrase can't spend alone, which bumping a fee or combining coins here needs."

// The portal picks a proposal's coins and takes one of three fee speeds, so Send hands a draft over
// only once it holds neither picked coins nor a custom rate. What Max sends depends on those coins,
// so the portal works it out too.
export const pickedCoinsHandoffMessage =
  'The portal picks the coins for a proposal. Set Coins to Automatic to continue.'
export const customFeeHandoffMessage =
  'The portal takes Slow, Normal or Fast. Choose one of them to continue.'
export const maximumHandoffMessage = 'The portal works out the most this path can send.'
export const portalRateMessage = 'The portal works out the rate for the speed you choose.'
// Send's rates are from Saffron's own server, and a draft hands over the speed alone.
export const localRatesNote = `These rates are Saffron's estimates. ${portalRateMessage}`

// A path with no timelock opens for every coin, an inscription's included, and one with no secret
// keeps it.
export function isPlainPath({ older, after, hashes }: SpendPathSummary): boolean {
  return older === null && after === null && hashes.length === 0
}
