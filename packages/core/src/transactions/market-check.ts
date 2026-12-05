import { hex } from '@scure/base'
import { SigHash, type Transaction } from '@scure/btc-signer'
import { getPrevOut } from '@scure/btc-signer/transaction.js'
import { equalBytes } from '@scure/btc-signer/utils.js'
import { addressOfScript } from '../addresses/script-address'
import { toXOnlyPublicKey } from '../addresses/taproot'
import type { BitcoinNetwork } from '../networks'
import type { SpendContext } from '../utxos/protection'
import { outpointOf, type WalletUtxo } from '../utxos/types'
import { type InputUpdateCache, resolvedKeyScript } from './psbt'
import { defaultSighash } from './sighash'
import type { PreviousOutput } from './site-psbt'
import { leastVirtualSize } from './size'
import type { OwnAddress } from './transaction-check'

export type MarketPackage = {
  version: 1
  psbts: string[]
  parents: string[]
} & (
  | { kind: 'listing'; expectedSpendSats?: never }
  | { kind: 'purchase'; expectedSpendSats: number }
)

export type MarketPackageContext = SpendContext & {
  network: BitcoinNetwork
  coins: readonly WalletUtxo[]
  // Independently verified, unspent roots with amounts and scripts. ord sees their assets once mined.
  previousOutputs: ReadonlyMap<string, PreviousOutput>
  ownAddress: (address: string) => OwnAddress | null
  ordinalsAddress: string
  paymentAddresses: readonly string[]
}

export type MarketAsset = {
  outpoint: string
  inscriptions: string[]
  address: string
  value: bigint
}

export type MarketOutput = { address: string | null; script: string; value: bigint }

export type MarketPackageReview = {
  kind: MarketPackage['kind']
  warnings: string[]
  signingCoins: WalletUtxo[]
  assets: MarketAsset[]
  payouts: { address: string; value: bigint }[]
  paymentDestinations: string[]
  changeOutputIndex: number | null
  outputs: MarketOutput[]
  fee: bigint
  feeRate: number
  leaving: bigint
}

export type MarketSigner = {
  index: number
  coin: WalletUtxo
  path: 'ordinary' | 'sale' | 'recovery'
  sighash: number
}

export type MarketTransfer = {
  transaction: Transaction
  txid: string
  assets: MarketAsset[]
  coins: WalletUtxo[]
  outputs: MarketOutput[]
  fee: bigint
  size: number
}

export function requireMarket(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

export function marketOutpoint(transaction: Transaction, index: number): string {
  const input = transaction.getInput(index)

  requireMarket(input.txid && input.index !== undefined, 'Market input is missing an outpoint')

  return outpointOf({ txid: hex.encode(input.txid), vout: input.index })
}

export function marketOutputs(transaction: Transaction, network: BitcoinNetwork): MarketOutput[] {
  return Array.from({ length: transaction.outputsLength }, (_, index) => {
    const output = transaction.getOutput(index)

    requireMarket(output.script && output.amount !== undefined, 'Missing market output')

    return {
      address: addressOfScript(output.script, network),
      script: hex.encode(output.script),
      value: output.amount,
    }
  })
}

export function marketWitness(
  transaction: Transaction,
  index: number,
  output: { value: bigint; scriptPubKey: string },
) {
  const input = transaction.getInput(index)
  const witness = getPrevOut(input)

  requireMarket(
    !input.finalScriptSig?.length &&
      witness.amount === output.value &&
      hex.encode(witness.script) === output.scriptPubKey,
    'Market input differs from the coin it spends',
  )
}

const sharedInputFields = new Set([
  'txid',
  'index',
  'sequence',
  'witnessUtxo',
  'nonWitnessUtxo',
  'bip32Derivation',
  'tapBip32Derivation',
  'requiredHeightLocktime',
  'requiredTimeLocktime',
  'sighashType',
  'unknown',
  'proprietary',
])

export function checkInputFields(
  transaction: Transaction,
  index: number,
  allowed: readonly string[],
) {
  for (const [key, value] of Object.entries(transaction.getInput(index))) {
    if (value === undefined || sharedInputFields.has(key) || allowed.includes(key)) continue

    requireMarket(false, 'Unexpected market signing metadata')
  }
}

export function marketRoot(context: MarketPackageContext, point: string) {
  const root = context.previousOutputs.get(point)

  requireMarket(
    root && root.value >= 0n && (root.inscriptions !== null || root.unconfirmed),
    'Market input lacks a verified coin or its confirmed assets are unindexed',
  )

  return root
}

export function marketFee(inputCount: number, inputTotal: bigint, outputs: MarketOutput[]) {
  const fee = inputTotal - outputs.reduce((sum, output) => sum + output.value, 0n)
  // A lower bound on signed size errs high when checking the fee rate.
  const size = leastVirtualSize({
    inputs: Array<null>(inputCount).fill(null),
    outputScripts: outputs.map((output) => hex.decode(output.script)),
  })

  requireMarket(fee >= 0n, 'Market transaction has an invalid fee')

  return { fee, size }
}

export function ordinarySigner(
  transaction: Transaction,
  index: number,
  coin: WalletUtxo,
  context: MarketPackageContext,
  keyCache?: InputUpdateCache,
): MarketSigner {
  requireMarket(
    coin.spend.kind === 'key' &&
      (coin.spend.scriptType === 'p2tr' || coin.spend.scriptType === 'p2wpkh'),
    'Unexpected market signing key',
  )
  checkInputFields(transaction, index, ['tapInternalKey'])

  const input = transaction.getInput(index)
  const keyEntry = resolvedKeyScript(
    coin.spend.publicKey,
    coin.spend.scriptType,
    context.network,
    keyCache,
  )

  if (keyEntry.scriptHex !== coin.scriptPubKey) {
    throw new Error(`${outpointOf(coin)} scriptPubKey does not match its public key`)
  }

  const taproot = coin.spend.scriptType === 'p2tr'
  const expected = taproot ? toXOnlyPublicKey(keyEntry.publicKey) : undefined

  requireMarket(
    !input.tapInternalKey || (expected && equalBytes(input.tapInternalKey, expected)),
    'Unexpected market internal key',
  )

  const sighash = input.sighashType ?? defaultSighash(taproot)

  requireMarket(
    sighash === SigHash.ALL || (taproot && sighash === SigHash.DEFAULT),
    'Unexpected market payment or transfer sighash',
  )
  marketWitness(transaction, index, coin)
  if (expected && !input.tapInternalKey)
    transaction.updateInput(index, { tapInternalKey: expected }, true)

  return { index, coin, path: 'ordinary', sighash }
}

export function marketEntry<T>(entries: readonly T[], index: number): T {
  const entry = entries.at(index)

  requireMarket(entry !== undefined, 'Market package is missing an expected entry')

  return entry
}

export function marketPayout(output: MarketOutput) {
  requireMarket(output.address, 'Missing seller payout destination')

  return { address: output.address, value: output.value }
}

// A payout or change address the wallet quoted for this package, which no read has found paid.
export function isFreshPayment(
  context: MarketPackageContext,
  address: string,
  paymentSet?: ReadonlySet<string>,
): boolean {
  const listed = paymentSet ? paymentSet.has(address) : context.paymentAddresses.includes(address)

  if (!listed) return false

  const own = context.ownAddress(address)

  return own?.role === 'receive' && !own.used
}
