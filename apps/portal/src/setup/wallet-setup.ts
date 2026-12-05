import { createEsploraClient } from '@saffron/chain'
import { type ChainTip, chainTipOf } from '@saffron/core'
import {
  type BackupFile,
  type BsmsFile,
  backupFile,
  bsmsDescriptorRecord,
  type WalletAnalysis,
  type WalletBackup,
} from '@saffron/miniscript'
import { esploraUrl } from '../config'
import { compilePolicy, deriveAddresses } from '../engine/engine-client'
import type { SetupEvent } from '../events/wallet-events'
import { chainProblem } from './chain-checks'
import { compileTextOf, slotLabelsOf } from './setup-text'

export type CompiledWallet = {
  analysis: WalletAnalysis
  addresses: { ordinals: string; payment: string }
  bsms: BsmsFile // the BIP129 descriptor record, for signers that import one
  tip: ChainTip // as of the build
}

// With the names members gave the keys, which change apart from the wallet.
export type BuiltWallet = CompiledWallet & {
  backup: BackupFile
  record: WalletBackup // what the account's list keeps, to set the wallet up again
  keyNames: string[] // what each key shows, by its position in the descriptor
}

// The setup compiled with a key in every slot. The first to ask starts the compile and the rest
// are given that one, so the check against the list's copy and the build that follows it compile
// the wallet once between them.
export type SetupCompile = () => Promise<WalletAnalysis>

// null while a slot has no key.
export function compileOnce(
  setup: SetupEvent,
  slotKeys: readonly (string | null)[],
): SetupCompile | null {
  const keys = slotKeys.flatMap((key) => (key === null ? [] : [key]))

  if (keys.length < slotKeys.length) return null

  let compiling: Promise<WalletAnalysis> | null = null

  return () => {
    compiling ??= compilePolicy({
      text: compileTextOf(setup.text),
      keys,
      context: setup.context,
      network: setup.network,
    })

    return compiling
  }
}

// Every member runs this on their own copy of the events, so a wrong portal or relay shows up as
// different addresses on someone's screen.
export async function buildWallet(
  setup: SetupEvent,
  compiled: SetupCompile,
): Promise<CompiledWallet> {
  // The tip is read while the engine works and awaited after it, so what the engine throws still
  // comes first, and a failed read stays handled until then.
  const tipRead = createEsploraClient(esploraUrl(setup.network)).tip(setup.network)

  tipRead.catch(() => undefined)

  const analysis = await compiled()
  const [ordinals, payment] = await deriveAddresses({
    descriptor: analysis.descriptor,
    network: setup.network,
    chain: 'receive',
    indexes: [0, 1],
  })

  if (!ordinals || !payment) throw new Error('The engine derived no addresses')

  const tip = chainTipOf(await tipRead)
  const problem = chainProblem(setup, tip)

  if (problem) throw new Error(problem)

  return {
    analysis,
    addresses: { ordinals: ordinals.address, payment: payment.address },
    bsms: bsmsDescriptorRecord({ name: setup.name, analysis, firstAddress: ordinals.address }),
    tip,
  }
}

// The backup keeps each slot's name, and none for a key nobody named.
export function namedWallet(
  compiled: CompiledWallet,
  setup: SetupEvent,
  keys: readonly string[],
  names: readonly string[],
): BuiltWallet {
  const { analysis } = compiled
  const record: WalletBackup = {
    name: setup.name,
    network: setup.network,
    descriptor: analysis.descriptor,
    keyNames: analysisKeyNames(analysis, keys, names),
    createdAtHeight: setup.createdAtHeight,
  }

  return {
    ...compiled,
    backup: backupFile({ ...record, analysis }),
    record,
    keyNames: analysisKeyNames(analysis, keys, slotLabelsOf(names)),
  }
}

// The slot label of each key in the engine's analysis, by the key's position there. Taproot's
// unspendable key has none.
export function analysisKeyNames(
  analysis: WalletAnalysis,
  keys: readonly string[],
  labels: readonly string[],
): string[] {
  return analysis.keys.map((key) => {
    if (key.unspendable) return ''

    const slot = keys.indexOf(key.expression)

    if (slot === -1) throw new Error(`The engine returned a key no slot holds: ${key.expression}`)

    return labels[slot] ?? ''
  })
}
