import { chacha20poly1305 } from '@noble/ciphers/chacha.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { concatBytes, utf8ToBytes } from '@noble/hashes/utils.js'
import { toXOnlyPublicKey } from '@saffron/core'
import { base64, hex } from '@scure/base'
import {
  type BackupContent,
  ByteReader,
  compactSize,
  damagedMessage,
  decodePayload,
  encodeDerivationPaths,
  encodePayload,
  isCommonPath,
  maximumCount,
  noContentMessage,
  readDerivationPaths,
} from './bip138-encoding'

// BIP138 encrypted backups: a payload that any one of the wallet's keys opens, knowing only the
// public key. The keys are the x-only roots of the descriptor's allowed key expressions, which
// the caller picks by the BIP's rules.

export type EncryptedBackupSource = {
  publicKeys: Uint8Array[] // x-only, or compressed and normalized here
  derivationPaths?: string[] // key origins such as m/48'/0'/0'/2'
  contents: BackupContent[]
}

export type BackupSecrets = {
  decryptionSecret: Uint8Array
  individualSecrets: Uint8Array[] // by key, in the keys' sorted order
}

// Binary files end in .bip138 and their Base64 text in .txt.
export const encryptedBackupExtensions = { binary: '.bip138', text: '.txt' }

const magic = utf8ToBytes('BIP138')
const version = 0x01
const chacha20Poly1305 = 0x01
const nonceLength = 12
const secretLength = 32
const tagLength = 16
const firstSecretBucket = 5
const unspendableKey = '50929b74c1a04954b78b4b6035e97a5e078a5a0f28ec96d547bfee9ace803ac0' // BIP341's H
const decryptionSecretTag = 'BIP138_DECRYPTION_SECRET'
const individualSecretTag = 'BIP138_INDIVIDUAL_SECRET'
let decryptionSecretTagHash: Uint8Array | null = null
let individualSecretTagHash: Uint8Array | null = null
const notBackupMessage = 'This is not a BIP138 backup'
const noKeysMessage = 'A BIP138 backup needs at least one key that can open it'
const zeroNonceMessage = "This BIP138 backup's nonce is all zeros"
const unknownEncryptionMessage = 'This BIP138 backup uses an unknown encryption'

export type ParsedBackup = {
  derivationPaths: string[]
  secrets: Uint8Array[]
  nonce: Uint8Array
  ciphertext: Uint8Array
}

export function encryptBackup(source: EncryptedBackupSource): Uint8Array {
  const keys = recipientKeys(source.publicKeys)

  return sealBackupForKeys(
    keys,
    source.derivationPaths ?? [],
    source.contents,
    Array.from({ length: secretSlots(keys.length) - keys.length }, () => randomBytes(secretLength)),
    randomNonce(),
  )
}

// encryptBackup with the decoy secrets and nonce given, for the BIP's vectors. The nonce must
// never repeat.
export function sealBackup({
  publicKeys,
  derivationPaths = [],
  contents,
  decoys,
  nonce,
}: EncryptedBackupSource & { decoys: Uint8Array[]; nonce: Uint8Array }): Uint8Array {
  return sealBackupForKeys(recipientKeys(publicKeys), derivationPaths, contents, decoys, nonce)
}

function sealBackupForKeys(
  keys: Uint8Array[],
  derivationPaths: string[],
  contents: BackupContent[],
  decoys: Uint8Array[],
  nonce: Uint8Array,
): Uint8Array {
  const { decryptionSecret, individualSecrets } = secretsForRecipientKeys(keys)
  const ciphertext = encryptPayload(encodePayload(contents), decryptionSecret, nonce)

  return concatBytes(
    magic,
    Uint8Array.of(version),
    encodeDerivationPaths(derivationPaths.filter((path) => !isCommonPath(path))),
    encodeSecrets([...individualSecrets, ...decoys]),
    Uint8Array.of(chacha20Poly1305),
    nonce,
    compactSize(ciphertext.length),
    ciphertext,
  )
}

// What a backup says without a key.
export function readBackupHeader(file: Uint8Array): {
  derivationPaths: string[]
  secretCount: number
} {
  const { derivationPaths, secrets } = readBackup(file)

  return { derivationPaths, secretCount: secrets.length }
}

// The backup's contents, or null when this key isn't one of the backup's. Content types this
// version doesn't know are left out.
export function decryptBackup(file: Uint8Array, publicKey: Uint8Array): BackupContent[] | null {
  return decryptParsedBackup(readBackup(file), publicKey)?.contents ?? null
}

export function decryptParsedBackup(
  parsed: ParsedBackup,
  publicKey: Uint8Array,
): { contents: BackupContent[]; decryptionSecret: Uint8Array } | null {
  const individualSecret = individualSecretFor(publicKey)

  for (const secret of parsed.secrets) {
    const decryptionSecret = xor(secret, individualSecret)
    const payload = openPayload(parsed.ciphertext, decryptionSecret, parsed.nonce)

    if (payload) return { contents: decodePayload(payload), decryptionSecret }
  }

  return null
}

export function individualSecretFor(publicKey: Uint8Array): Uint8Array {
  individualSecretTagHash ??= sha256(utf8ToBytes(individualSecretTag))

  return taggedHash(individualSecretTagHash, toXOnlyPublicKey(publicKey))
}

export function xorBytes(left: Uint8Array, right: Uint8Array): Uint8Array {
  return xor(left, right)
}

export function encryptedBackupText(file: Uint8Array): string {
  return base64.encode(file)
}

// Base64 text that begins with the BIP's magic bytes, which encode to whole characters.
export function startsAsEncryptedBackupText(text: string): boolean {
  return text.trimStart().startsWith(base64.encode(magic))
}

export function readEncryptedBackupText(text: string): Uint8Array {
  try {
    return base64.decode(text.trim())
  } catch {
    throw new Error(notBackupMessage)
  }
}

export function backupSecrets(publicKeys: Uint8Array[]): BackupSecrets {
  return secretsForRecipientKeys(recipientKeys(publicKeys))
}

function secretsForRecipientKeys(keys: Uint8Array[]): BackupSecrets {
  decryptionSecretTagHash ??= sha256(utf8ToBytes(decryptionSecretTag))
  individualSecretTagHash ??= sha256(utf8ToBytes(individualSecretTag))
  const decryptionSecret = taggedHash(decryptionSecretTagHash, concatBytes(...keys))
  const individualTagHash = individualSecretTagHash

  return {
    decryptionSecret,
    individualSecrets: keys.map((key) => xor(decryptionSecret, taggedHash(individualTagHash, key))),
  }
}

// Sorted and without duplicates, as the BIP asks.
export function encodeSecrets(secrets: Uint8Array[]): Uint8Array {
  const sorted = [...new Set(secrets.map((secret) => hex.encode(secret)))].sort()

  if (sorted.length === 0) throw new Error(noKeysMessage)
  if (sorted.length > maximumCount) {
    throw new Error(`A BIP138 backup holds at most ${maximumCount} secrets`)
  }

  return concatBytes(Uint8Array.of(sorted.length), ...sorted.map((secret) => hex.decode(secret)))
}

export function readSecrets(reader: ByteReader): Uint8Array[] {
  const count = reader.byte()

  if (count === 0) throw new Error(damagedMessage)

  return Array.from({ length: count }, () => reader.take(secretLength))
}

export function encryptPayload(
  payload: Uint8Array,
  secret: Uint8Array,
  nonce: Uint8Array,
): Uint8Array {
  if (payload.length === 0) throw new Error(noContentMessage)
  if (isAllZero(nonce)) throw new Error(zeroNonceMessage)

  return chacha20poly1305(secret, nonce).encrypt(payload)
}

// Normalized to x-only, without duplicates or BIP341's unspendable key, in increasing order.
function recipientKeys(publicKeys: Uint8Array[]): Uint8Array[] {
  const keys = new Set(publicKeys.map((key) => hex.encode(toXOnlyPublicKey(key))))

  keys.delete(unspendableKey)

  if (keys.size === 0) throw new Error(noKeysMessage)
  if (keys.size > maximumCount) {
    throw new Error(`A BIP138 backup holds at most ${maximumCount} keys`)
  }

  return [...keys].sort().map((key) => hex.decode(key))
}

// Real secrets and decoys together fill 5, 10, 20… slots, up to 255, to hide how many keys open it.
export function secretSlots(keyCount: number): number {
  let slots = firstSecretBucket

  while (slots < keyCount) slots *= 2

  return Math.min(slots, maximumCount)
}

export function readBackup(file: Uint8Array): ParsedBackup {
  const reader = new ByteReader(file)

  if (file.length < magic.length || hex.encode(reader.take(magic.length)) !== hex.encode(magic)) {
    throw new Error(notBackupMessage)
  }

  const fileVersion = reader.byte()

  if (fileVersion !== version) {
    throw new Error(`This BIP138 backup is version ${fileVersion}, and only version 1 can be read`)
  }

  const derivationPaths = readDerivationPaths(reader)
  const secrets = readSecrets(reader)

  if (reader.byte() !== chacha20Poly1305) throw new Error(unknownEncryptionMessage)

  const nonce = reader.take(nonceLength)

  if (isAllZero(nonce)) throw new Error(zeroNonceMessage)

  // Bytes after the ciphertext are left for vendor extensions.
  const ciphertext = reader.take(reader.compactSize())

  if (ciphertext.length <= tagLength) throw new Error(noContentMessage)

  return { derivationPaths, secrets, nonce, ciphertext }
}

function openPayload(
  ciphertext: Uint8Array,
  secret: Uint8Array,
  nonce: Uint8Array,
): Uint8Array | null {
  try {
    return chacha20poly1305(secret, nonce).decrypt(ciphertext)
  } catch {
    return null
  }
}

// BIP340's tagged hash with a precomputed tag digest.
function taggedHash(tagHash: Uint8Array, message: Uint8Array): Uint8Array {
  return sha256(concatBytes(tagHash, tagHash, message))
}

function xor(left: Uint8Array, right: Uint8Array): Uint8Array {
  return left.map((byte, index) => byte ^ (right[index] as number))
}

function isAllZero(bytes: Uint8Array): boolean {
  return bytes.every((byte) => byte === 0)
}

function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length))
}

function randomNonce(): Uint8Array {
  const nonce = randomBytes(nonceLength)

  return isAllZero(nonce) ? randomNonce() : nonce
}
