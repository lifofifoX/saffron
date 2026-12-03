import { hex } from '@scure/base'
import { describe, expect, it } from 'vitest'
import {
  type BackupContent,
  decryptBackup,
  encryptBackup,
  encryptedBackupText,
  privateKeyMessage,
  readBackupHeader,
  readEncryptedBackupText,
} from '../src'
import {
  backupSecrets,
  encodeSecrets,
  encryptPayload,
  readSecrets,
  sealBackup,
} from '../src/bip138'
import {
  ByteReader,
  decodePayload,
  encodeContentType,
  encodeDerivationPaths,
  readContentType,
  readDerivationPaths,
} from '../src/bip138-encoding'
import chachaVectors from './vectors/bip138/chacha20poly1305_encryption.json'
import contentTypeVectors from './vectors/bip138/content_type.json'
import pathVectors from './vectors/bip138/derivation_path.json'
import backupVectors from './vectors/bip138/encrypted_backup.json'
import secretVectors from './vectors/bip138/encryption_secret.json'
import individualSecretVectors from './vectors/bip138/individual_secrets.json'
import payloadVectors from './vectors/bip138/payload.json'

type BackupVector = (typeof backupVectors)[number]

const unspendableKey = hex.decode(
  '50929b74c1a04954b78b4b6035e97a5e078a5a0f28ec96d547bfee9ace803ac0',
)
const firstKey = new Uint8Array(32).fill(1)
const keys = [firstKey, new Uint8Array(32).fill(2), new Uint8Array(32).fill(3)]
const otherKey = new Uint8Array(32).fill(9)
const descriptor: BackupContent = { kind: 'descriptor', text: 'tr(@0/**)#checksum' }
const secretCountOffset = 8 // after the magic, the version and an empty derivation path count
const encryptionOffset = secretCountOffset + 1 + 5 * 32
const lengthOffset = encryptionOffset + 1 + 12

const vectorContents: Record<string, (plaintext: string) => BackupContent> = {
  '01017c': (text) => ({ kind: 'descriptor', text }),
  '010184': (text) => ({ kind: 'policy', text }),
  '010149': (text) => ({ kind: 'bip', number: 329, data: utf8(text) }),
  '0204deadbeef': (text) => ({ kind: 'vendor', tag: hex.decode('deadbeef'), data: utf8(text) }),
}

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

function vectorContentsOf(vector: BackupVector): BackupContent[] {
  return [vector, ...(vector.extra ?? [])].map(({ content, plaintext }) => {
    const contentOf = vectorContents[content]

    if (!contentOf) throw new Error(`No content for type ${content}`)

    return contentOf(plaintext)
  })
}

function vectorSource(vector: BackupVector) {
  return {
    publicKeys: vector.keys.map((key) => hex.decode(key)),
    derivationPaths: vector.derivation_paths,
    contents: vectorContentsOf(vector),
    decoys: vector.decoy_individual_secrets.map((secret) => hex.decode(secret)),
    nonce: hex.decode(vector.nonce),
  }
}

function joined(...parts: Uint8Array[]): Uint8Array {
  return Uint8Array.from(parts.flatMap((part) => [...part]))
}

describe('BIP138 vectors', () => {
  it.each(contentTypeVectors.filter((vector) => vector.valid))(
    'reads and writes the content type: $description',
    ({ content }) => {
      const reader = new ByteReader(hex.decode(content))
      const type = readContentType(reader)

      expect(reader.remaining).toBe(0)
      expect(type && hex.encode(encodeContentType(type))).toBe(content)
    },
  )

  it.each(contentTypeVectors.filter((vector) => !vector.valid))(
    'refuses the content type: $description',
    ({ content }) => {
      expect(() => readContentType(new ByteReader(hex.decode(content)))).toThrow()
    },
  )

  it.each(payloadVectors)('payload: $description', ({ valid, payload, items }) => {
    if (!valid) {
      expect(() => decodePayload(hex.decode(payload))).toThrow()

      return
    }

    const strings = items?.map((item) => {
      expect(item.type).toBe(0x03)

      return { kind: 'string', text: new TextDecoder().decode(hex.decode(item.content)) }
    })

    expect(decodePayload(hex.decode(payload))).toEqual(strings)
  })

  it.each(pathVectors.map((vector) => ({ ...vector, expected: vector.expected ?? '' })))(
    'derivation paths: $description',
    ({ paths, expected }) => {
      if (!expected) {
        expect(() => encodeDerivationPaths(paths)).toThrow()

        return
      }

      const reader = new ByteReader(hex.decode(expected))

      expect(hex.encode(encodeDerivationPaths(paths))).toBe(expected)
      expect(hex.encode(encodeDerivationPaths(readDerivationPaths(reader)))).toBe(expected)
      expect(reader.remaining).toBe(0)
    },
  )

  it.each(individualSecretVectors)('individual secrets: $description', ({ secrets, expected }) => {
    const encode = () => encodeSecrets(secrets.map((secret) => hex.decode(secret)))

    if (expected === null) {
      expect(encode).toThrow()

      return
    }

    const reader = new ByteReader(hex.decode(expected))

    expect(hex.encode(encode())).toBe(expected)
    expect(hex.encode(encodeSecrets(readSecrets(reader)))).toBe(expected)
    expect(reader.remaining).toBe(0)
  })

  it.each(secretVectors)('encryption secret: $description', (vector) => {
    const secrets = backupSecrets(vector.keys.map((key) => hex.decode(key)))

    expect(hex.encode(secrets.decryptionSecret)).toBe(vector.decryption_secret)
    expect(secrets.individualSecrets.map((secret) => hex.encode(secret))).toEqual(
      vector.individual_secrets,
    )
  })

  it.each(chachaVectors)('ChaCha20-Poly1305: $description', (vector) => {
    const encrypt = () =>
      encryptPayload(
        hex.decode(vector.plaintext),
        hex.decode(vector.secret),
        hex.decode(vector.nonce),
      )

    if (vector.ciphertext === null) {
      expect(encrypt).toThrow()

      return
    }

    expect(hex.encode(encrypt())).toBe(vector.ciphertext)
  })

  it.each(backupVectors.filter((vector) => vector.valid !== false))(
    'writes the backup: $description',
    (vector) => {
      const file = sealBackup(vectorSource(vector))

      expect(hex.encode(file)).toBe(vector.expected)
      expect(encryptedBackupText(file)).toBe(vector.expected_base64)
    },
  )

  it.each(backupVectors.filter((vector) => vector.valid !== false))(
    'reads the backup with each of its keys: $description',
    (vector) => {
      const file = readEncryptedBackupText(vector.expected_base64)
      const withTrailingBytes = joined(file, hex.decode(vector.trailing ?? ''))

      for (const key of vector.keys) {
        expect(decryptBackup(withTrailingBytes, hex.decode(key))).toEqual(vectorContentsOf(vector))
      }

      expect(decryptBackup(file, otherKey)).toBeNull()
      expect(vector.derivation_paths).toEqual(
        expect.arrayContaining(readBackupHeader(file).derivationPaths),
      )
    },
  )

  it('leaves out the account paths recovery tries anyway, as the vectors do', () => {
    const vector = backupVectors.find(({ derivation_paths }) => derivation_paths.length === 2)
    const file = hex.decode(vector?.expected ?? '')

    expect(readBackupHeader(file).derivationPaths).toEqual(["m/0/1'/2/3'"])
  })

  it('reads paths from bytes that are a view into a larger buffer, as Node gives', () => {
    const vector = backupVectors.find(({ derivation_paths }) => derivation_paths.length === 2)
    const file = Buffer.from(hex.decode(vector?.expected ?? ''))

    expect(readBackupHeader(file).derivationPaths).toEqual(["m/0/1'/2/3'"])
  })

  it('refuses the backup with an all-zero nonce', () => {
    const vector = backupVectors.find(({ valid }) => valid === false)

    if (!vector) throw new Error('The vectors have no all-zero nonce')

    const file = hex.decode(vector.expected)
    const key = hex.decode(vector.keys[0] ?? '')

    expect(() => sealBackup(vectorSource(vector))).toThrow(/nonce is all zeros/)
    expect(() => readBackupHeader(file)).toThrow(/nonce is all zeros/)
    expect(() => decryptBackup(file, key)).toThrow(/nonce is all zeros/)
  })
})

describe('encryptBackup', () => {
  const contents: BackupContent[] = [
    descriptor,
    { kind: 'policy', text: '{"keys":["[00000000/87\'/1\'/0\']tpub"],"policy":"tr(@0/**)"}' },
    { kind: 'string', text: '﻿Saffron ₿' },
    { kind: 'vendor', tag: utf8('saffron'), data: Uint8Array.of(0, 1, 2) },
    { kind: 'bip', number: 329, data: utf8('{"type":"tx"}') },
  ]

  it('opens with each key, x-only or compressed, and with no other', () => {
    const file = encryptBackup({
      publicKeys: keys.map((key) => joined(Uint8Array.of(2), key)),
      contents,
    })

    for (const key of keys) {
      expect(decryptBackup(file, key)).toEqual(contents)
      expect(decryptBackup(file, joined(Uint8Array.of(3), key))).toEqual(contents)
    }

    expect(decryptBackup(file, otherKey)).toBeNull()
    expect(decryptBackup(file, unspendableKey)).toBeNull()
  })

  it('pads the secrets with decoys to 5, 10, 20… up to 255', () => {
    const slotsByKeys = [
      [1, 5],
      [5, 5],
      [6, 10],
      [11, 20],
      [41, 80],
      [200, 255],
      [255, 255],
    ]

    for (const [keyCount, slots] of slotsByKeys) {
      const publicKeys = Array.from({ length: keyCount ?? 0 }, (_, index) =>
        joined(new Uint8Array(30), Uint8Array.of(index >> 8, index & 0xff)),
      )
      const file = encryptBackup({ publicKeys, contents: [descriptor] })

      expect(file[secretCountOffset]).toBe(slots)
    }
  })

  it('counts each x-only key once and leaves out the unspendable key', () => {
    const file = encryptBackup({
      publicKeys: [
        firstKey,
        joined(Uint8Array.of(3), firstKey),
        joined(Uint8Array.of(2), unspendableKey),
      ],
      contents: [descriptor],
    })

    expect(decryptBackup(file, unspendableKey)).toBeNull()
    expect(file[secretCountOffset]).toBe(5)
    expect(() => encryptBackup({ publicKeys: [unspendableKey], contents: [descriptor] })).toThrow(
      /at least one key/,
    )
  })

  it('draws a new nonce each time', () => {
    const first = encryptBackup({ publicKeys: keys, contents: [descriptor] })
    const second = encryptBackup({ publicKeys: keys, contents: [descriptor] })

    expect(hex.encode(first)).not.toBe(hex.encode(second))
  })

  it('keeps only the derivation paths recovery would not try, sorted and once each', () => {
    const file = encryptBackup({
      publicKeys: keys,
      derivationPaths: [
        "m/48'/0'/12'/2'",
        "m/48'/1'/0'/2'",
        'm/84h/0h/0h',
        "m/87'/1'/9'",
        "m/48'/0'/0'/3'",
        "m/1'",
        'm/48h/0h/12h/2h',
      ],
      contents: [descriptor],
    })

    expect(readBackupHeader(file).derivationPaths).toEqual([
      "m/1'",
      "m/48'/0'/0'/3'",
      "m/48'/0'/12'/2'",
    ])
  })

  it('refuses no keys, too many keys, no content, private keys and odd paths', () => {
    const tooManyKeys = Array.from({ length: 256 }, (_, index) =>
      joined(new Uint8Array(30), Uint8Array.of(index >> 8, index & 0xff)),
    )
    const privateKey = `xprv${'9'.repeat(107)}`

    expect(() => encryptBackup({ publicKeys: [], contents: [descriptor] })).toThrow(
      /at least one key/,
    )
    expect(() => encryptBackup({ publicKeys: tooManyKeys, contents: [descriptor] })).toThrow(
      /255 keys/,
    )
    expect(() =>
      encryptBackup({ publicKeys: [new Uint8Array(31)], contents: [descriptor] }),
    ).toThrow()
    expect(() => encryptBackup({ publicKeys: keys, contents: [] })).toThrow(/content item/)
    expect(() =>
      encryptBackup({
        publicKeys: keys,
        contents: [{ kind: 'descriptor', text: `tr(${privateKey})` }],
      }),
    ).toThrow(privateKeyMessage)

    for (const path of ['m', "48'/0'", 'm/2147483648', 'm/1/x', "m/1''"]) {
      expect(() =>
        encryptBackup({ publicKeys: keys, derivationPaths: [path], contents: [descriptor] }),
      ).toThrow(/isn't a derivation path/)
    }
  })
})

describe('reading a backup', () => {
  const file = encryptBackup({ publicKeys: keys, contents: [descriptor] })

  it('ignores bytes after the ciphertext and whitespace around the text', () => {
    const text = `\n${encryptedBackupText(joined(file, Uint8Array.of(0xff, 0)))}\n`

    expect(decryptBackup(readEncryptedBackupText(text), firstKey)).toEqual([descriptor])
    expect(() => readEncryptedBackupText('not base64!')).toThrow('This is not a BIP138 backup')
  })

  it('refuses a file cut short anywhere', () => {
    for (let length = 0; length < file.length; length += 1) {
      expect(() => readBackupHeader(file.slice(0, length))).toThrow()
    }
  })

  it('refuses the wrong magic, version or encryption', () => {
    const withByte = (offset: number, value: number) =>
      file.map((byte, index) => (index === offset ? value : byte))

    expect(() => readBackupHeader(withByte(5, 0x37))).toThrow('This is not a BIP138 backup')
    expect(() => readBackupHeader(withByte(6, 0x02))).toThrow(/version 2/)
    expect(() => readBackupHeader(withByte(encryptionOffset, 0x00))).toThrow(/unknown encryption/)
    expect(() => readBackupHeader(withByte(encryptionOffset, 0x02))).toThrow(/unknown encryption/)
    expect(() => decryptBackup(withByte(6, 0x00), firstKey)).toThrow(/version 0/)
  })

  it('refuses a path with no steps, no secrets and an empty ciphertext', () => {
    const header = (...bytes: number[]) => joined(utf8('BIP138'), Uint8Array.of(1, ...bytes))
    const secret = new Uint8Array(32).fill(1)
    const nonce = new Uint8Array(12).fill(1)

    expect(() => readBackupHeader(header(1, 0))).toThrow('This BIP138 backup is damaged')
    expect(() => readBackupHeader(header(0, 0))).toThrow('This BIP138 backup is damaged')
    expect(() =>
      readBackupHeader(
        joined(
          header(0, 1),
          secret,
          Uint8Array.of(1),
          nonce,
          Uint8Array.of(16),
          new Uint8Array(16),
        ),
      ),
    ).toThrow(/content item/)
  })

  it('refuses a ciphertext length not written in its shortest form', () => {
    const length = file[lengthOffset] ?? 0
    const longer = joined(
      file.slice(0, lengthOffset),
      Uint8Array.of(0xfd, length, 0),
      file.slice(lengthOffset + 1),
    )

    expect(length).toBe(file.length - lengthOffset - 1)
    expect(() => readBackupHeader(longer)).toThrow('This BIP138 backup is damaged')
  })

  it('reads a damaged ciphertext as no key of the backup', () => {
    const damaged = file.map((byte, index) => (index === file.length - 1 ? byte ^ 1 : byte))

    expect(decryptBackup(damaged, firstKey)).toBeNull()
  })
})

describe('decodePayload', () => {
  it('skips content types below 0x80 it does not know, and refuses those above', () => {
    expect(decodePayload(Uint8Array.of(0x04, 1, 0xaa, 1, 0xbb, 0x03, 0, 1, 0x61))).toEqual([
      { kind: 'string', text: 'a' },
    ])
    expect(decodePayload(Uint8Array.of(0x7f, 0, 0))).toEqual([])
    expect(() => decodePayload(Uint8Array.of(0x80, 0, 0))).toThrow(/newer version/)
  })

  it('stops at a 0x00 type and leaves what follows as padding', () => {
    expect(decodePayload(Uint8Array.of(0x03, 0, 1, 0x61, 0, 0x80, 0xff))).toEqual([
      { kind: 'string', text: 'a' },
    ])
    expect(() => decodePayload(Uint8Array.of(0, 0x03, 0, 1, 0x61))).toThrow(/content item/)
    expect(() => decodePayload(new Uint8Array())).toThrow(/content item/)
  })

  it('refuses text that is not UTF-8, and content past the end', () => {
    expect(() => decodePayload(Uint8Array.of(0x03, 0, 1, 0xff))).toThrow(
      'This BIP138 backup is damaged',
    )
    expect(() => decodePayload(Uint8Array.of(0x03, 0, 5, 0x61))).toThrow(
      'This BIP138 backup is damaged',
    )
  })

  it('reads lengths of 253 bytes and more, and refuses them written longer than needed', () => {
    const text = 'a'.repeat(300)
    const long = joined(Uint8Array.of(0x03, 0, 0xfd, 0x2c, 0x01), utf8(text))

    expect(decodePayload(long)).toEqual([{ kind: 'string', text }])
    expect(() => decodePayload(Uint8Array.of(0x03, 0, 0xfd, 1, 0, 0x61))).toThrow(
      'This BIP138 backup is damaged',
    )
  })
})
