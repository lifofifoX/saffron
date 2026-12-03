import {
  createStandardAccount,
  type InputSignature,
  masterFingerprint,
  mnemonicToSeed,
  networks,
  privateKeysAt,
  type StandardAccount,
  signLegacyMessage,
  withKeyVersions,
} from '@saffron/core'
import type { LedgerAccountKeys } from '@saffron/ledger'
import { base64, hex } from '@scure/base'
import { Transaction } from '@scure/btc-signer'

export const ledgerMnemonic =
  'legal winner thank year wave sausage worth useful legal winner thank yellow'

export type Ledger = { seed: Uint8Array; keys: LedgerAccountKeys; account: StandardAccount }

// Keys as the Bitcoin Test app writes them, in tpub form.
export async function ledgerOf(mnemonic = ledgerMnemonic): Promise<Ledger> {
  const seed = await mnemonicToSeed(mnemonic, '')
  const account = createStandardAccount(seed, networks.regtest)
  const asDevice = (key: string) =>
    withKeyVersions(key, networks.mainnet.extendedKeyVersions, networks.regtest.extendedKeyVersions)

  return {
    seed,
    keys: {
      fingerprint: masterFingerprint(seed),
      ordinalsExtendedPublicKey: asDevice(account.ordinalsExtendedPublicKey),
      paymentExtendedPublicKey: asDevice(account.paymentExtendedPublicKey),
    },
    account,
  }
}

// What the device does: finds its inputs by their key origins and signs each with its own key and
// the input's sighash, leaving every other input alone.
export function signLikeLedger(ledger: Ledger, psbtBase64: string): InputSignature[] {
  const psbt = Transaction.fromPSBT(base64.decode(psbtBase64))
  const signatures: InputSignature[] = []

  for (let inputIndex = 0; inputIndex < psbt.inputsLength; inputIndex++) {
    const input = psbt.getInput(inputIndex)
    const origin = input.bip32Derivation?.[0]?.[1] ?? input.tapBip32Derivation?.[0]?.[1].der

    if (origin?.fingerprint !== Number.parseInt(ledger.keys.fingerprint, 16)) continue

    const steps = origin.path.map((step: number) => (step >= 2 ** 31 ? `${step - 2 ** 31}'` : step))

    psbt.signIdx(
      privateKeyAt(ledger, `m/${steps.join('/')}`),
      inputIndex,
      input.sighashType === undefined ? undefined : [input.sighashType],
    )
    signatures.push(signatureOf(psbt, inputIndex))
  }

  return signatures
}

export function signMessageLikeLedger(ledger: Ledger, path: string, message: string): string {
  return signLegacyMessage(message, privateKeyAt(ledger, path))
}

function privateKeyAt({ seed }: Ledger, path: string): Uint8Array {
  const privateKey = privateKeysAt(seed, [path]).get(path)

  if (!privateKey) throw new Error('No private key')

  return privateKey
}

function signatureOf(psbt: Transaction, inputIndex: number): InputSignature {
  const signed = psbt.getInput(inputIndex)

  if (signed.tapKeySig) {
    return {
      inputIndex,
      publicKey: hex.encode(signed.witnessUtxo?.script.subarray(2) ?? new Uint8Array()),
      signature: hex.encode(signed.tapKeySig),
    }
  }

  const [publicKey, signature] = signed.partialSig?.[0] ?? []

  if (!publicKey || !signature) throw new Error('No signature')

  return { inputIndex, publicKey: hex.encode(publicKey), signature: hex.encode(signature) }
}
