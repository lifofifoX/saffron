import { hex } from '@scure/base'
import { HDKey } from '@scure/bip32'
import { mnemonicToSeedSync } from '@scure/bip39'
import { Transaction } from '@scure/btc-signer'
import { RawOldTx } from '@scure/btc-signer/script.js'
import {
  type AddressRole,
  addressForScriptType,
  type KeySpend,
  networks,
  parseAddress,
  type ScriptType,
  type WalletUtxo,
} from '../src'

export const network = networks.regtest

export type FixtureKey = {
  scriptType: ScriptType
  role: AddressRole
  publicKey: string
  path: string
  privateKey: Uint8Array
  address: string
  scriptPubKey: string
}

const mnemonic =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const root = HDKey.fromMasterSeed(mnemonicToSeedSync(mnemonic))

function fixtureKey(path: string, scriptType: ScriptType, role: AddressRole): FixtureKey {
  const node = root.derive(path)

  if (!node.publicKey || !node.privateKey) throw new Error(`No key at ${path}`)

  const address = addressForScriptType(node.publicKey, scriptType, network)

  return {
    scriptType,
    role,
    publicKey: hex.encode(node.publicKey),
    path,
    privateKey: node.privateKey,
    address,
    scriptPubKey: hex.encode(parseAddress(address, network).scriptPubKey),
  }
}

export const keys = {
  ordinals: fixtureKey("m/86'/1'/0'/0/0", 'p2tr', 'ordinals'),
  receive: fixtureKey("m/84'/1'/0'/0/0", 'p2wpkh', 'receive'),
  secondReceive: fixtureKey("m/84'/1'/0'/0/1", 'p2wpkh', 'receive'),
  change: fixtureKey("m/84'/1'/0'/1/0", 'p2wpkh', 'change'),
  secondChange: fixtureKey("m/84'/1'/0'/1/1", 'p2wpkh', 'change'),
  nested: fixtureKey("m/49'/1'/0'/0/0", 'p2sh-p2wpkh', 'single'),
  legacy: fixtureKey("m/44'/1'/0'/0/0", 'p2pkh', 'single'),
}

export const external = {
  taproot: fixtureKey("m/86'/1'/1'/0/0", 'p2tr', 'receive').address,
  segwit: fixtureKey("m/84'/1'/1'/0/0", 'p2wpkh', 'receive').address,
}

export const privateKeys: ReadonlyMap<string, Uint8Array> = new Map(
  Object.values(keys).map((key) => [key.publicKey, key.privateKey]),
)

export function fakeTxid(id: number): string {
  return id.toString(16).padStart(64, '0')
}

export function keySpend(key: FixtureKey): KeySpend {
  return { kind: 'key', scriptType: key.scriptType, publicKey: key.publicKey, path: key.path }
}

export function walletUtxo(
  id: number,
  key: FixtureKey,
  value: bigint,
  overrides: Partial<WalletUtxo> = {},
): WalletUtxo {
  return {
    txid: fakeTxid(id),
    vout: 0,
    value,
    address: key.address,
    scriptPubKey: key.scriptPubKey,
    role: key.role,
    spend: keySpend(key),
    confirmations: 1,
    lockStartTime: 1_700_000_000,
    inscriptions: [],
    inscriptionCount: overrides.inscriptions?.length ?? 0,
    indexed: true,
    ...overrides,
  }
}

// A UTXO with a real previous transaction, as signing any non-p2tr input needs.
export function signableUtxo(
  id: number,
  key: FixtureKey,
  value: bigint,
  overrides: Partial<WalletUtxo> = {},
): WalletUtxo {
  const vout = overrides.vout ?? 0
  const script = hex.decode(key.scriptPubKey)
  const previousTransaction = RawOldTx.encode({
    version: 2,
    inputs: [
      { txid: hex.decode(fakeTxid(id)), index: 0, finalScriptSig: new Uint8Array(), sequence: 0 },
    ],
    outputs: Array.from({ length: vout + 1 }, (_, index) => ({
      amount: index === vout ? value : 1_000n,
      script,
    })),
    lockTime: 0,
  })
  const txid = Transaction.fromRaw(previousTransaction, { allowUnknownInputs: true }).id

  return walletUtxo(id, key, value, {
    ...overrides,
    txid,
    previousTransactionHex: hex.encode(previousTransaction),
  })
}

export function inscriptionId(id: number): string {
  return `${fakeTxid(id)}i0`
}
