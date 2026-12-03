import { base64, hex } from '@scure/base'
import { bip32Path, Transaction } from '@scure/btc-signer'
import { equalBytes } from '@scure/btc-signer/utils.js'
import { scriptOutput } from '../addresses/script-output'
import { toXOnlyPublicKey } from '../addresses/taproot'
import { fingerprintPattern } from '../keys/miniscript-keys'
import { networks } from '../networks'
import type { KeySpend, Spend } from '../utxos/types'
import type { TransactionPlan } from './plan'

type Derivation = { fingerprint: number; path: number[] }
type OriginFields = Pick<
  Parameters<Transaction['updateInput']>[1],
  'bip32Derivation' | 'tapBip32Derivation'
>

export const hardwareScriptTypesMessage = 'A Ledger wallet holds only SegWit and Taproot coins'

// A hardware signer finds the inputs it signs, and the change it doesn't show, by their key
// origins: its master key's fingerprint and the path from it.
export function withKeyOrigins(
  plan: TransactionPlan,
  fingerprint: string,
  change: KeySpend | null,
): string {
  const masterFingerprint = fingerprintNumber(fingerprint)
  const transaction = Transaction.fromPSBT(base64.decode(plan.psbtBase64))
  const changeIndex = plan.outputs.findIndex((output) => output.kind === 'change')

  for (const [inputIndex, { spend }] of plan.inputs.entries()) {
    transaction.updateInput(inputIndex, originFields(spend, masterFingerprint))
  }

  if (changeIndex !== -1) {
    if (!change) throw new Error('The change output needs its key')

    const { script } = scriptOutput(
      hex.decode(change.publicKey),
      change.scriptType,
      networks[plan.network],
    )
    const output = transaction.getOutput(changeIndex)

    if (!output.script || !equalBytes(output.script, script)) {
      throw new Error("The change output doesn't pay its key")
    }

    transaction.updateOutput(changeIndex, originFields(change, masterFingerprint))
  }

  return base64.encode(transaction.toPSBT(0))
}

export function fingerprintNumber(fingerprint: string): number {
  if (!fingerprintPattern.test(fingerprint)) throw new Error(`Invalid fingerprint: ${fingerprint}`)

  return Number.parseInt(fingerprint, 16)
}

// The fields that tell a hardware signer an input or output is its own key's.
export function originFields(spend: Spend, fingerprint: number): OriginFields {
  if (spend.kind !== 'key' || !spend.path) throw new Error(hardwareScriptTypesMessage)

  const publicKey = hex.decode(spend.publicKey)
  const derivation: Derivation = { fingerprint, path: bip32Path(spend.path) }

  switch (spend.scriptType) {
    case 'p2wpkh':
      return { bip32Derivation: [[publicKey, derivation]] }
    case 'p2tr':
      return {
        tapBip32Derivation: [[toXOnlyPublicKey(publicKey), { hashes: [], der: derivation }]],
      }
    default:
      throw new Error(hardwareScriptTypesMessage)
  }
}
