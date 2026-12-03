import { SigHash } from '@scure/btc-signer'

// What Saffron's signature on a site's input commits to. whole: every input and output
// (SIGHASH_DEFAULT on Taproot, or ALL). listing: its own input and the output at its index
// (SINGLE|ANYONECANPAY), so anyone can take the coin by paying that output, as marketplaces list.
export type SignatureCommitment = 'whole' | 'listing'

export const sighashMessages = {
  none: "Saffron doesn't sign with SIGHASH_NONE: anyone could change where the coins go.",
  single: 'Saffron signs SIGHASH_SINGLE only with ANYONECANPAY, as a listing does.',
  allAnyoneCanPay:
    "Saffron doesn't sign with ALL|ANYONECANPAY: anyone could add inputs that change the fee.",
  defaultOutsideTaproot: 'SIGHASH_DEFAULT is for Taproot inputs only.',
  unknown: "Saffron doesn't know this sighash type.",
  mixed:
    'This PSBT asks for a listing signature and a signature over the whole transaction together. Sign them apart.',
} as const

const singleAnyoneCanPay = SigHash.SINGLE_ANYONECANPAY

// A Taproot signature with the default sighash, which adds no byte.
export const schnorrSignatureLength = 64

// A whole-transaction Taproot signature's sighash type: 64 bytes with SIGHASH_DEFAULT, or 65 ending
// in SIGHASH_ALL.
export function taprootSighashType(signature: Uint8Array): number | undefined {
  if (signature.length === schnorrSignatureLength) return SigHash.DEFAULT
  if (signature.length === schnorrSignatureLength + 1 && signature.at(-1) === SigHash.ALL) {
    return SigHash.ALL
  }

  return undefined
}

export function defaultSighash(taproot: boolean): number {
  return taproot ? SigHash.DEFAULT : SigHash.ALL
}

// The commitment of a signature with this sighash type, or why Saffron refuses it.
export function sighashCommitment(
  sighashType: number,
  taproot: boolean,
): SignatureCommitment | string {
  if (sighashType === SigHash.DEFAULT)
    return taproot ? 'whole' : sighashMessages.defaultOutsideTaproot
  if (sighashType === SigHash.ALL) return 'whole'
  if (sighashType === singleAnyoneCanPay) return 'listing'
  if (sighashType === SigHash.NONE || sighashType === SigHash.NONE_ANYONECANPAY) {
    return sighashMessages.none
  }
  if (sighashType === SigHash.SINGLE) return sighashMessages.single
  if (sighashType === SigHash.ALL_ANYONECANPAY) return sighashMessages.allAnyoneCanPay

  return sighashMessages.unknown
}
