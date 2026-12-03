import { base64 } from '@scure/base'
import { getPrevOut } from '@scure/btc-signer/transaction.js'
import type { BitcoinNetwork } from '../networks'
import { fingerprintNumber, originFields } from './key-origins'
import { addCheckedSignature, type InputSignature } from './sign'
import {
  finishedSitePsbt,
  type PreviousOutput,
  preparedSitePsbt,
  type SignedSitePsbt,
  type SitePsbt,
} from './site-psbt'

// btc-signer deletes a field given as undefined.
const noOrigins = { bip32Derivation: undefined, tapBip32Derivation: undefined } as never

// A site's PSBT as a hardware signer gets it: Saffron's own fields on the inputs it signs, with
// their key origins, and every other key origin taken off, inputs' and outputs' alike, so the
// device signs only those inputs and shows every output. The device needs every input's coin.
export function sitePsbtForDevice(
  site: SitePsbt,
  previousOutputs: ReadonlyMap<string, PreviousOutput>,
  fingerprint: string,
  network: BitcoinNetwork,
): string {
  const transaction = preparedSitePsbt(site, previousOutputs, network)
  const masterFingerprint = fingerprintNumber(fingerprint)
  const signing = new Map(site.signing.map((entry) => [entry.index, entry]))

  for (let index = 0; index < transaction.inputsLength; index++) {
    const input = transaction.getInput(index)
    const own = signing.get(index)

    if (!input.witnessUtxo && !input.nonWitnessUtxo) {
      throw new Error(
        `A Ledger needs every input's coin, and input ${index} of this PSBT doesn't carry its coin.`,
      )
    }

    transaction.updateInput(
      index,
      own ? originFields(own.coin.spend, masterFingerprint) : noOrigins,
      true,
    )
  }

  for (let index = 0; index < transaction.outputsLength; index++) {
    transaction.updateOutput(index, noOrigins, true)
  }

  return base64.encode(transaction.toPSBT(0))
}

// Signs as signSitePsbt does, with signatures a device made: one for each input the review
// covered, and none for any other, each by the coin's own key with the sighash Saffron chose,
// over the transaction Saffron prepared. The signatures go into that, never into a PSBT the
// device or the window sends back.
export function signSitePsbtWithSignatures(
  site: SitePsbt,
  previousOutputs: ReadonlyMap<string, PreviousOutput>,
  signatures: readonly InputSignature[],
  finalize: boolean,
  network: BitcoinNetwork,
): SignedSitePsbt {
  const transaction = preparedSitePsbt(site, previousOutputs, network)
  const byInput = new Map(signatures.map((entry) => [entry.inputIndex, entry]))
  const coins = Array.from({ length: transaction.inputsLength }, (_, index) =>
    getPrevOut(transaction.getInput(index)),
  )
  const scripts = coins.map(({ script }) => script)
  const amounts = coins.map(({ amount }) => amount)

  if (byInput.size !== signatures.length) throw new Error('One input has two signatures')
  if (byInput.size !== site.signing.length) {
    throw new Error('The signatures are for other inputs than Saffron signs')
  }

  for (const { index, coin, sighashType } of site.signing) {
    const entry = byInput.get(index)

    if (!entry) throw new Error(`No signature for input ${index}`)

    addCheckedSignature(transaction, coin, entry, scripts, amounts, sighashType)
  }

  return finishedSitePsbt(transaction, site, finalize)
}
