import type { AddressChain, NetworkName, ScriptSignature, ScriptSigningHash } from '@saffron/core'

// These mirror the engine's JSON (rust/src). The engine owns the rules; TypeScript only reads them.

export type MiniscriptNetwork = Extract<NetworkName, 'mainnet' | 'regtest'>

export type SpendBranch =
  | { kind: 'key' }
  | { kind: 'leaf'; leaf: number; depth: number }
  | { kind: 'script' }

export type SignerGroup = {
  threshold: number
  keys: number[] // indexes into WalletAnalysis.keys
}

export type HashLock = {
  kind: 'sha256' | 'hash256' | 'ripemd160' | 'hash160'
  digest: string
}

export type SpendPath = {
  branch: SpendBranch
  signers: SignerGroup[]
  older: number | null // consensus value: core's relativeLockOf reads it
  after: number | null // consensus value: core's absoluteLockOf reads it
  hashes: HashLock[]
  sequence: number
  lockTime: number
  inputWeight: number
}

export type WalletKey = {
  expression: string // BIP388 key information: [fingerprint/path]xpub
  extendedKey: string
  fingerprint: string | null
  originPath: string | null
  unspendable: boolean
}

export type WalletPolicy = {
  template: string
  keys: string[]
}

export type WalletAnalysis = {
  descriptor: string
  checksum: string
  outputType: 'p2tr' | 'p2wsh'
  receiveDescriptor: string
  changeDescriptor: string
  walletPolicy: WalletPolicy
  keys: WalletKey[]
  internalKey: number | null
  paths: SpendPath[]
  signablePaths: number[] // indexes into paths that a spend can be finalized along
}

export type CompileRequest = {
  text: string // keys written as @0, @1… or @0/**, @1/**…
  keys: string[]
  context: 'tr' | 'wsh'
  network: MiniscriptNetwork
}

export type DeriveRequest = {
  descriptor: string
  network: MiniscriptNetwork
  chain: AddressChain
  indexes: number[]
}

export type DerivedScript = {
  index: number
  address: string
  scriptPubKey: string
}

export type PsbtInput = {
  inputIndex: number
  chain: AddressChain
  index: number
}

// An output paying the wallet's change, by its index on the change chain. Filling its key origins
// lets a hardware signer check that the change is the wallet's own.
export type ChangeOutput = {
  outputIndex: number
  index: number
}

export type PsbtRequest = {
  psbt: string // base64
  descriptor: string
  network: MiniscriptNetwork
  path: SpendPath
  inputs: PsbtInput[]
  change?: ChangeOutput
}

// Core signs with them, so it holds their shape.
export type RawSignature = ScriptSignature

// What a signer signs on each input of the path, all computed in one pass over the transaction.
export type SigningHashes = {
  txid: string
  hashes: ScriptSigningHash[]
}

export type CollectRequest = PsbtRequest & {
  psbts: string[] // signed PSBTs to take signatures from, base64
  signatures: RawSignature[]
  events?: RawSignature[][] // posted apart, each left out unless all of it fits and verifies
}

export type CollectedSignatures = {
  psbt: string // the request's PSBT with every signature that verified, base64
  signatures: RawSignature[]
  complete: boolean // the signatures are enough to finalize, given the path's secrets
  counted: boolean[] // for each event, whether its signatures went in
}

// Each secret is 32 bytes as hex. They enter the engine only to be checked against a path
// (checkSecrets) or to finalize, right before broadcasting reveals them.
export type FinalizeRequest = PsbtRequest & {
  preimages: string[]
}

export type SecretsRequest = {
  path: SpendPath
  preimages: string[]
}

export type FinalizedTransaction = {
  transactionHex: string
  txid: string
  virtualSize: number
}
