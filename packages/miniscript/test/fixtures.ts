import { readFileSync } from 'node:fs'
import { type AddressChain, chainIndex } from '@saffron/core'
import { base64, hex } from '@scure/base'
import { HDKey } from '@scure/bip32'
import { Transaction } from '@scure/btc-signer'
import { loadMiniscript, type SpendPath, type WalletAnalysis } from '../src'

const testVersions = { private: 0x04358394, public: 0x043587cf }
const accountPath = "m/87'/1'/0'"

export const previousTransactionId = '11'.repeat(32)
export const inputAmount = 100_000n
export const outputAmount = 90_000n

export type TestKey = {
  master: HDKey
  expression: string
}

export function loadEngine(): void {
  loadMiniscript(readFileSync(new URL('../wasm/saffron_miniscript_bg.wasm', import.meta.url)))
}

export function testKey(seedByte: number): TestKey {
  return testKeyFromSeed(new Uint8Array(32).fill(seedByte))
}

// A key no earlier run used, for tests whose coins stay on the shared regtest chain.
export function freshTestKey(): TestKey {
  return testKeyFromSeed(crypto.getRandomValues(new Uint8Array(32)))
}

function testKeyFromSeed(seed: Uint8Array): TestKey {
  const master = HDKey.fromMasterSeed(seed, testVersions)
  const fingerprint = master.fingerprint.toString(16).padStart(8, '0')
  const account = master.derive(accountPath)

  return {
    master,
    expression: `[${fingerprint}/87'/1'/0']${account.publicExtendedKey}`,
  }
}

export function privateKeyOf(key: TestKey, chain: AddressChain, index: number): Uint8Array {
  const privateKey = key.master.derive(`${accountPath}/${chainIndex(chain)}/${index}`).privateKey

  if (!privateKey) throw new Error('Test key has no private key')

  return privateKey
}

export function spendingPsbt(path: SpendPath, scriptPubKey: string): string {
  const transaction = new Transaction({ version: 2, lockTime: path.lockTime })
  const script = hex.decode(scriptPubKey)

  transaction.addInput({
    txid: previousTransactionId,
    index: 0,
    sequence: path.sequence,
    witnessUtxo: { script, amount: inputAmount },
  })
  transaction.addOutput({ script, amount: outputAmount })

  return base64.encode(transaction.toPSBT())
}

export function signed(psbt: string, privateKeys: Uint8Array[]): string {
  const transaction = Transaction.fromPSBT(base64.decode(psbt))

  for (const privateKey of privateKeys) transaction.signIdx(privateKey, 0)

  return base64.encode(transaction.toPSBT())
}

export function pathWhere(
  analysis: WalletAnalysis,
  matches: (path: SpendPath) => boolean,
): SpendPath {
  const path = analysis.paths.find(matches)

  if (!path) throw new Error('No such spend path')

  return path
}
