import type { StandardLane } from '@saffron/ledger'

const laneCoins: Record<StandardLane, string> = {
  ordinals: 'the coin on your protected address',
  payment: 'your payment coins',
}

const ordinalsPassNote = 'It also lists your own payment addresses here, such as the change.'

// The Bitcoin app signs one script type a pass, and each pass shows the other's coins as external
// inputs, which in this send are the wallet's own. Its Taproot policy doesn't know the payment key,
// so the ordinals pass shows the wallet's payment outputs as a stranger's.
export function ledgerPassMessage(lane: StandardLane, position: number, count: number): string {
  const note = lane === 'ordinals' ? ` ${ordinalsPassNote}` : ''

  if (count === 1) return `Check the send on your Ledger and approve it.${note}`

  const other = laneCoins[lane === 'ordinals' ? 'payment' : 'ordinals']

  if (position === 0) {
    return `Approve on your Ledger, 1 of ${count}: ${laneCoins[lane]}. The external inputs it warns about are ${other}, signed next.${note}`
  }

  return `Approve on your Ledger, ${position + 1} of ${count}: ${laneCoins[lane]}. The external inputs it warns about are ${other}, just signed.${note}`
}

// A site's PSBT can also hold others' inputs, which every pass shows as external.
export function ledgerPsbtPassMessage(
  psbtPosition: number,
  psbtCount: number,
  lane: StandardLane,
  position: number,
  count: number,
): string {
  const psbt = psbtCount > 1 ? `PSBT ${psbtPosition + 1} of ${psbtCount}` : 'the PSBT'
  const pass = count > 1 ? `, pass ${position + 1} of ${count}` : ''
  const note = lane === 'ordinals' ? ` ${ordinalsPassNote}` : ''

  return `Check ${psbt} on your Ledger and approve it${pass}: ${laneCoins[lane]}. The external inputs it warns about are ones this pass doesn't sign.${note}`
}

// It holds for the whole request, so a window with listings says it once.
export const ledgerListingNotice =
  "A Ledger signs a listing only with Sighash types turned on in its Bitcoin app's settings."

export function ledgerMessageStep(position: number, count: number): string {
  if (count === 1) return 'Check the message on your Ledger and sign it.'

  return `Check message ${position + 1} of ${count} on your Ledger and sign it.`
}

export const ledgerShowedMessage = 'Your Ledger shows the same address.'

// Saffron names only change to the device, so a cancel's outputs to the ordinals address show as
// payments out.
export const ledgerOwnOutputsMessage =
  'Your Ledger shows each output to your own address, other than change, as a payment. Check it against the address here.'
