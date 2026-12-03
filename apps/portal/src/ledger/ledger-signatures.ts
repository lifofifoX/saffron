import { base64 } from '@scure/base'
import { Transaction } from '@scure/btc-signer'

// What the Ledger returns for each input it signed: an x-only key with a leaf hash in a Taproot
// leaf, an x-only key alone on the key path, a full key in a SegWit v0 script.
export type LedgerSignature = {
  inputIndex: number
  publicKey: Uint8Array
  signature: Uint8Array
  leafHash: Uint8Array | null
}

// The Ledger answers with signatures, not a PSBT, so they go into this member's own PSBT, where the
// engine reads and checks them like any signed PSBT's.
export function withLedgerSignatures(
  psbtBase64: string,
  signatures: readonly LedgerSignature[],
): Uint8Array {
  const psbt = Transaction.fromPSBT(base64.decode(psbtBase64))

  for (const signature of signatures) addSignature(psbt, signature)

  return psbt.toPSBT()
}

function addSignature(
  psbt: Transaction,
  { inputIndex, publicKey, signature, leafHash }: LedgerSignature,
): void {
  if (leafHash) {
    psbt.updateInput(
      inputIndex,
      { tapScriptSig: [[{ pubKey: publicKey, leafHash }, signature]] },
      true,
    )
    return
  }

  if (publicKey.length === 32) {
    psbt.updateInput(inputIndex, { tapKeySig: signature }, true)
    return
  }

  psbt.updateInput(inputIndex, { partialSig: [[publicKey, signature]] }, true)
}
